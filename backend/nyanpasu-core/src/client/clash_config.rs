use crate::state::mutation::{MutationCoordinator, ports::Attribution};
use std::sync::Arc;

use camino::Utf8PathBuf;
use nyanpasu_config::{
    application::NyanpasuAppConfig,
    clash::config::{
        ClashConfig, ClashConfigPatch, TransparentProxyMode, overrides::ClashGuardOverridesPatch,
    },
};
use nyanpasu_migration::modules::clash_config::ClashConfigFormat;
use nyanpasu_state_engine::{
    PersistentStateManager, PersistentStateManagerSetup, StateSnapshot, error::LoadError,
};
use ractor::{ActorRef, RpcReplyPort, rpc::CallResult};
use snafu::ResultExt as _;
use struct_patch::Patch as _;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::state::{
    clash_config::{
        ClashConfigActor, ClashConfigActorArgs, ClashConfigActorMessage, ClashConfigSnapshot,
    },
    config_error::{ConfigError, OwnerStoppedSnafu},
};
use nyanpasu_runtime_values::mutation::ConfigDomain;

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to load persistent state from {path}"))]
    LoadState {
        path: Utf8PathBuf,
        source: LoadError,
    },
    #[snafu(display("failed to spawn actor"))]
    SpawnActor { source: ractor::SpawnErr },
}

#[derive(Clone)]
pub struct ClashConfigClient {
    inner: Arc<ClashConfigClientInner>,
}

struct ClashConfigClientInner {
    actor_ref: ActorRef<ClashConfigActorMessage>,
    /// Committed state, read straight from the snapshot store so a reader
    /// never queues behind a mutation the actor is still holding open.
    snapshot: StateSnapshot<ClashConfig>,
}

#[allow(dead_code)]
impl ClashConfigClient {
    pub(crate) async fn new(
        mutations: MutationCoordinator,
        config_path: Utf8PathBuf,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, Error> {
        let should_load = config_path.exists();
        let setup = PersistentStateManagerSetup::<ClashConfig, ClashConfigFormat>::builder()
            .config_path(config_path.clone())
            .assemble();
        let manager = if should_load {
            setup
                .load()
                .await
                .context(LoadStateSnafu { path: &config_path })?
        } else {
            setup.from_state(ClashConfig::default())
        };

        Self::from_manager(mutations, manager, shutdown, tasks).await
    }

    /// Takes ownership of an initialized store before spawning its actor.
    pub(crate) async fn from_manager(
        mutations: MutationCoordinator,
        manager: PersistentStateManager<ClashConfig, ClashConfigFormat>,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, Error> {
        let snapshot = manager.snapshot_handle();
        let actor_ref = nyanpasu_owner_support::shutdown::spawn_tracked(
            tasks,
            shutdown.clone(),
            ClashConfigActor,
            ClashConfigActorArgs {
                manager,
                mutations,
                shutdown,
            },
        )
        .await
        .context(SpawnActorSnafu)?;

        Ok(Self {
            inner: Arc::new(ClashConfigClientInner {
                actor_ref,
                snapshot,
            }),
        })
    }

    /// The last committed Clash config. Reads bypass the mailbox, so
    /// an independent check or a source write cannot delay them.
    pub fn snapshot(&self) -> ClashConfigSnapshot {
        ClashConfigSnapshot::from_versioned(&self.inner.snapshot.load())
    }

    /// Read-only handle for collaborators that must observe committed state
    /// without holding a client that could write it.
    pub(crate) fn snapshot_handle(&self) -> StateSnapshot<ClashConfig> {
        self.inner.snapshot.clone()
    }

    pub async fn patch(&self, patch: ClashConfigPatch) -> Result<ClashConfigSnapshot, ConfigError> {
        self.patch_for(patch, Attribution::default()).await
    }

    /// [`Self::patch`] on behalf of `attribution`.
    pub(crate) async fn patch_for(
        &self,
        patch: ClashConfigPatch,
        attribution: Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        self.call(
            |reply| ClashConfigActorMessage::Patch {
                patch,
                attribution,
                reply,
            },
            None,
        )
        .await
    }

    /// Patches after checking what only both configs together can decide:
    /// transparent capture against the selected core and service mode.
    pub(crate) async fn patch_validated(
        &self,
        application: &NyanpasuAppConfig,
        patch: ClashConfigPatch,
        attribution: Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        let mut candidate = self.snapshot().state;
        candidate.apply(patch.clone());
        candidate
            .validate_transparent_proxy(application.core, cfg!(target_os = "linux"))
            .map_err(|source| ConfigError::InvalidTransparentProxy { source })?;
        if candidate.transparent_proxy.mode != TransparentProxyMode::Disabled
            && !application.enable_service_mode
        {
            return Err(ConfigError::TransparentProxyRequiresServiceMode);
        }
        self.patch_for(patch, attribution).await
    }

    pub async fn patch_overrides(
        &self,
        patch: ClashGuardOverridesPatch,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        self.patch_overrides_for(patch, Attribution::default())
            .await
    }

    /// [`Self::patch_overrides`] on behalf of `attribution`.
    pub(crate) async fn patch_overrides_for(
        &self,
        patch: ClashGuardOverridesPatch,
        attribution: Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        self.call(
            |reply| ClashConfigActorMessage::PatchOverrides {
                patch,
                attribution,
                reply,
            },
            None,
        )
        .await
    }

    pub async fn replace(&self, state: ClashConfig) -> Result<ClashConfigSnapshot, ConfigError> {
        self.replace_for(state, None, Attribution::default()).await
    }

    pub(crate) async fn replace_for(
        &self,
        state: ClashConfig,
        expected: Option<nyanpasu_state_engine::Version>,
        attribution: Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        self.call(
            |reply| ClashConfigActorMessage::Replace {
                state,
                expected,
                attribution,
                reply,
            },
            None,
        )
        .await
    }

    pub(crate) async fn validate_sync(
        &self,
        state: ClashConfig,
        expected: nyanpasu_state_engine::Version,
    ) -> Result<(), ConfigError> {
        self.call(
            |reply| ClashConfigActorMessage::Validate {
                state,
                expected,
                reply,
            },
            None,
        )
        .await
    }

    async fn call<F, T: Send + 'static>(
        &self,
        make: F,
        timeout: Option<std::time::Duration>,
    ) -> Result<T, ConfigError>
    where
        F: FnOnce(RpcReplyPort<Result<T, ConfigError>>) -> ClashConfigActorMessage,
    {
        match self.inner.actor_ref.call(make, timeout).await {
            Ok(CallResult::Success(result)) => result,
            Ok(CallResult::SenderError) | Err(_) => OwnerStoppedSnafu {
                domain: ConfigDomain::Clash,
            }
            .fail(),
            Ok(CallResult::Timeout) => {
                unreachable!("clash config calls are made without a timeout")
            }
        }
    }
}

impl Drop for ClashConfigClientInner {
    fn drop(&mut self) {
        self.actor_ref.stop(None);
    }
}

impl super::NyanpasuClient {
    pub(super) async fn clash_outcome(
        &self,
        committed: ClashConfigSnapshot,
    ) -> nyanpasu_runtime_values::runtime::MutationOutcome<()> {
        let settled = if committed.reaches_runtime {
            Some(
                self.inner
                    .reconciler
                    .settled(ConfigDomain::Clash, committed.version)
                    .await,
            )
        } else {
            None
        };
        super::reconciler::status::outcome(
            nyanpasu_runtime_values::runtime::CommitReceipt {
                operation_id: committed.operation_id.map(|id| id.to_string()),
                domain: "clash".into(),
                source_version: *committed.version.as_ref(),
                runtime: nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Unchanged,
            },
            settled,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use struct_patch::Patch;
    use tempfile::{TempDir, tempdir};

    fn temp_config_path(dir: &TempDir) -> Utf8PathBuf {
        Utf8PathBuf::from_path_buf(dir.path().join("clash-config.yaml"))
            .expect("temp path should be UTF-8")
    }

    async fn test_client() -> (ClashConfigClient, TempDir) {
        let dir = tempdir().expect("tempdir should be created");
        let client = ClashConfigClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("clash config client should be created");
        (client, dir)
    }

    #[tokio::test]
    async fn get_patch_and_replace_clash_config() {
        let (client, _dir) = test_client().await;

        let initial = client.snapshot();
        assert!(!initial.state.enable_tun_mode);

        let mut patch = ClashConfig::new_empty_patch();
        patch.enable_tun_mode = Some(true);
        let patched = client.patch(patch).await.expect("patch should succeed");
        assert!(patched.state.enable_tun_mode);

        let replaced = client
            .replace(ClashConfig::default())
            .await
            .expect("replace should succeed");
        assert!(!replaced.state.enable_tun_mode);
    }

    #[tokio::test]
    async fn concurrent_override_patches_preserve_unrelated_fields() {
        let (client, _dir) = test_client().await;
        let before = serde_json::to_value(client.snapshot().state.overrides).unwrap();
        let left = serde_json::from_value(serde_json::json!({"mode":"global"})).unwrap();
        let right = serde_json::from_value(serde_json::json!({"allow-lan":true})).unwrap();
        let (left, right) =
            tokio::join!(client.patch_overrides(left), client.patch_overrides(right));
        left.unwrap();
        right.unwrap();
        let after = serde_json::to_value(client.snapshot().state.overrides).unwrap();
        assert_eq!(after["mode"], "global");
        assert_eq!(after["allow-lan"], true);
        assert_eq!(after["secret"], before["secret"]);
        assert_eq!(after["ipv6"], before["ipv6"]);
    }

    /// Racing patches of sibling sub-fields of one composite field all land:
    /// each nested patch is merged into the latest committed value.
    #[tokio::test]
    async fn concurrent_nested_patches_preserve_sibling_sub_fields() {
        use nyanpasu_config::clash::config::clash_strategy::{
            break_connection::ProxyChangeBreakMode, port::PortStrategyKind,
        };

        let (client, _dir) = test_client().await;
        let before = client.snapshot().state;
        let patch = |value| serde_json::from_value::<ClashConfigPatch>(value).unwrap();
        let (proxy, profile, kind, port) = tokio::join!(
            client.patch(patch(serde_json::json!({
                "break_connection": { "on_proxy_change": "off" }
            }))),
            client.patch(patch(serde_json::json!({
                "break_connection": { "on_profile_change": false }
            }))),
            client.patch(patch(serde_json::json!({
                "mixed_port": { "kind": "random" }
            }))),
            client.patch(patch(serde_json::json!({
                "mixed_port": { "start_port": 7899 }
            }))),
        );
        proxy.unwrap();
        profile.unwrap();
        kind.unwrap();
        port.unwrap();

        let after = client.snapshot().state;
        assert_eq!(
            after.break_connection.on_proxy_change,
            ProxyChangeBreakMode::Off
        );
        assert!(!after.break_connection.on_profile_change);
        assert_eq!(
            after.break_connection.on_mode_change,
            before.break_connection.on_mode_change
        );
        assert_eq!(after.mixed_port.kind, PortStrategyKind::Random);
        assert_eq!(after.mixed_port.start_port, 7899);
    }
}
