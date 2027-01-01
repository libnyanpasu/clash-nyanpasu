use crate::state::mutation::{MutationCoordinator, ports::Attribution};
use std::sync::Arc;

use camino::Utf8PathBuf;
use nyanpasu_config::application::{NyanpasuAppConfig, NyanpasuAppConfigPatch, ReleaseChannel};
use nyanpasu_migration::modules::application::ApplicationFormat;
use nyanpasu_state_engine::{
    PersistentStateManager, PersistentStateManagerSetup, StateSnapshot, Version,
    error::{LoadError, UpsertError},
};
use ractor::{Actor, ActorRef, RpcReplyPort, rpc::CallResult};
use snafu::ResultExt as _;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::state::{
    application::{
        ApplicationActor, ApplicationActorArgs, ApplicationActorMessage, ApplicationSnapshot,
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
    #[snafu(display("failed to persist state"))]
    PersistState { source: UpsertError },
    #[snafu(display("invalid update sources: {reason}"))]
    ValidateUpdateSources { reason: &'static str },
    #[snafu(display("invalid core log settings: {reason}"))]
    ValidateCoreLogs { reason: &'static str },
}

#[derive(Clone)]
pub struct ApplicationClient {
    inner: Arc<ApplicationClientInner>,
}

struct ApplicationClientInner {
    actor_ref: ActorRef<ApplicationActorMessage>,
    /// Committed state, read straight from the snapshot store so a reader
    /// never queues behind a mutation the actor is still holding open.
    snapshot: StateSnapshot<NyanpasuAppConfig>,
    settings_changes: tokio::sync::watch::Receiver<NyanpasuAppConfig>,
}

#[allow(dead_code)]
impl ApplicationClient {
    pub(crate) async fn new(
        mutations: MutationCoordinator,
        build_channel: ReleaseChannel,
        config_path: Utf8PathBuf,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, Error> {
        let mut seed = NyanpasuAppConfig::default();
        seed.release_channel = Some(build_channel.resolve(seed.release_channel));
        let should_load = config_path.exists();
        let setup = PersistentStateManagerSetup::<NyanpasuAppConfig, ApplicationFormat>::builder()
            .config_path(config_path.clone())
            .assemble();
        let mut manager = if should_load {
            setup
                .load()
                .await
                .context(LoadStateSnafu { path: &config_path })?
        } else {
            setup.from_state(seed)
        };

        let mut initial = manager.snapshot_handle().load().state.clone();
        let channel = match initial.release_channel {
            // The preference was saved by a nightly build, so a stable or beta build
            // installed over it follows the channel the user left Nightly for, or its own.
            Some(ReleaseChannel::Nightly) if build_channel != ReleaseChannel::Nightly => {
                initial.nightly_exit_channel.unwrap_or(build_channel)
            }
            preference => build_channel.resolve(preference),
        };
        // Only a nightly build is still waiting to leave Nightly.
        let exit_channel = initial
            .nightly_exit_channel
            .filter(|_| build_channel == ReleaseChannel::Nightly);
        if initial.release_channel != Some(channel) || initial.nightly_exit_channel != exit_channel
        {
            initial.release_channel = Some(channel);
            initial.nightly_exit_channel = exit_channel;
            manager.upsert(initial).await.context(PersistStateSnafu)?;
        }

        Self::from_manager(mutations, manager, build_channel, shutdown, tasks).await
    }

    /// Takes ownership of an already loaded document before spawning its actor.
    pub(crate) async fn from_manager(
        mutations: MutationCoordinator,
        manager: PersistentStateManager<NyanpasuAppConfig, ApplicationFormat>,
        build_channel: ReleaseChannel,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, Error> {
        nyanpasu_config::application::validate_update_sources(
            &manager.snapshot_handle().load().state.update_sources,
        )
        .map_err(|reason| Error::ValidateUpdateSources { reason })?;
        manager
            .snapshot_handle()
            .load()
            .state
            .core_logs
            .validate()
            .map_err(|reason| Error::ValidateCoreLogs { reason })?;
        let snapshot = manager.snapshot_handle();
        let (settings_tx, settings_changes) =
            tokio::sync::watch::channel(snapshot.load().state.clone());
        let actor_ref = Actor::spawn(
            None,
            ApplicationActor,
            ApplicationActorArgs {
                manager,
                mutations,
                build_channel,
                shutdown: shutdown.clone(),
                settings_changes: settings_tx,
            },
        )
        .await
        .context(SpawnActorSnafu)?
        .0;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, actor_ref.get_cell());

        Ok(Self {
            inner: Arc::new(ApplicationClientInner {
                actor_ref,
                snapshot,
                settings_changes,
            }),
        })
    }

    /// The last committed application config. Reads bypass the mailbox, so
    /// an independent check or a source write cannot delay them.
    pub fn snapshot(&self) -> ApplicationSnapshot {
        ApplicationSnapshot::from_versioned(&self.inner.snapshot.load())
    }

    /// Read-only handle for collaborators that must observe committed state
    /// without holding a client that could write it.
    pub(crate) fn snapshot_handle(&self) -> StateSnapshot<NyanpasuAppConfig> {
        self.inner.snapshot.clone()
    }

    /// Receives committed application settings from their serial owner.
    pub(crate) fn subscribe_settings_changes(
        &self,
    ) -> tokio::sync::watch::Receiver<NyanpasuAppConfig> {
        self.inner.settings_changes.clone()
    }

    pub async fn patch(
        &self,
        patch: NyanpasuAppConfigPatch,
    ) -> Result<ApplicationSnapshot, ConfigError> {
        self.patch_for(patch, Attribution::default()).await
    }

    /// [`Self::patch`] on behalf of `attribution`.
    pub(crate) async fn patch_for(
        &self,
        patch: NyanpasuAppConfigPatch,
        attribution: Attribution,
    ) -> Result<ApplicationSnapshot, ConfigError> {
        self.call(
            |reply| ApplicationActorMessage::Patch {
                patch,
                attribution,
                reply,
            },
            None,
        )
        .await
    }

    pub async fn replace(
        &self,
        state: NyanpasuAppConfig,
    ) -> Result<ApplicationSnapshot, ConfigError> {
        self.replace_for(state, None, Attribution::default()).await
    }

    /// Replace on behalf of the caller, optionally requiring its source version.
    pub(crate) async fn replace_for(
        &self,
        state: NyanpasuAppConfig,
        expected: Option<Version>,
        attribution: Attribution,
    ) -> Result<ApplicationSnapshot, ConfigError> {
        self.call(
            |reply| ApplicationActorMessage::Replace {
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
        state: NyanpasuAppConfig,
        expected: Version,
    ) -> Result<(), ConfigError> {
        self.call(
            |reply| ApplicationActorMessage::Validate {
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
        F: FnOnce(RpcReplyPort<Result<T, ConfigError>>) -> ApplicationActorMessage,
    {
        match self.inner.actor_ref.call(make, timeout).await {
            Ok(CallResult::Success(result)) => result,
            Ok(CallResult::SenderError) | Err(_) => OwnerStoppedSnafu {
                domain: ConfigDomain::Application,
            }
            .fail(),
            Ok(CallResult::Timeout) => {
                unreachable!("application config calls are made without a timeout")
            }
        }
    }
}

impl Drop for ApplicationClientInner {
    fn drop(&mut self) {
        self.actor_ref.stop(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use struct_patch::Patch;
    use tempfile::{TempDir, tempdir};

    fn temp_config_path(dir: &TempDir) -> Utf8PathBuf {
        Utf8PathBuf::from_path_buf(dir.path().join("application.yaml"))
            .expect("temp path should be UTF-8")
    }

    async fn test_client() -> (ApplicationClient, TempDir) {
        let dir = tempdir().expect("tempdir should be created");
        let client = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Stable,
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("application client should be created");
        (client, dir)
    }

    #[tokio::test]
    async fn get_patch_and_replace_application_config() {
        let (client, _dir) = test_client().await;

        let initial = client.snapshot();
        assert!(!initial.state.enable_system_proxy);

        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.enable_system_proxy = Some(true);
        let patched = client.patch(patch).await.expect("patch should succeed");
        assert!(patched.state.enable_system_proxy);

        let mut replacement = NyanpasuAppConfig::default();
        replacement.enable_silent_start = true;
        let replaced = client
            .replace(replacement)
            .await
            .expect("replace should succeed");
        assert!(replaced.state.enable_silent_start);
    }

    #[tokio::test]
    async fn a_write_after_shutdown_is_refused_as_shutting_down() {
        let dir = tempdir().expect("tempdir should be created");
        let shutdown = tokio_util::sync::CancellationToken::new();
        let client = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Stable,
            temp_config_path(&dir),
            shutdown.clone(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("application client should be created");
        shutdown.cancel();

        assert!(matches!(
            client.patch(NyanpasuAppConfig::new_empty_patch()).await,
            Err(ConfigError::ShuttingDown {
                domain: ConfigDomain::Application
            })
        ));
    }

    #[tokio::test]
    async fn invalid_public_ip_probe_sources_are_not_committed() {
        use nyanpasu_config::application::{StunServer, StunServerCapabilities};
        let (client, _dir) = test_client().await;
        let committed_version = client.snapshot().version;
        let server = StunServer {
            host: "stun.example.com".into(),
            port: 3478,
            enabled: true,
            capabilities: StunServerCapabilities::default(),
            builtin: false,
        };

        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.stun_servers = Some(vec![server.clone(), server]);

        assert!(matches!(
            client.patch(patch).await,
            Err(ConfigError::InvalidPublicIpProbeSources { .. })
        ));
        assert_eq!(client.snapshot().version, committed_version);
    }

    #[tokio::test]
    async fn update_sources_preserve_order_and_reject_invalid_writes() {
        use nyanpasu_config::application::UpdateSource;
        let (client, dir) = test_client().await;
        let selected = vec![
            UpdateSource::Ghfast,
            UpdateSource::Sourceforge,
            UpdateSource::Github,
            UpdateSource::Nyanpasu,
        ];
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.update_sources = Some(selected.clone());
        assert_eq!(
            client.patch(patch).await.unwrap().state.update_sources,
            selected
        );
        let committed_version = client.snapshot().version;
        for invalid in [
            vec![],
            vec![UpdateSource::Github, UpdateSource::Github],
            vec![UpdateSource::Ghfast, UpdateSource::Ghfast],
            vec![UpdateSource::Sourceforge, UpdateSource::Sourceforge],
        ] {
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.update_sources = Some(invalid.clone());
            assert!(matches!(
                client.patch(patch).await,
                Err(ConfigError::InvalidUpdateSources { .. })
            ));
            let mut replacement = client.snapshot().state;
            replacement.update_sources = invalid;
            assert!(matches!(
                client.replace(replacement).await,
                Err(ConfigError::InvalidUpdateSources { .. })
            ));
            assert_eq!(client.snapshot().version, committed_version);
            assert_eq!(client.snapshot().state.update_sources, selected);
        }
        drop(client);
        let reloaded = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Stable,
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        assert_eq!(reloaded.snapshot().state.update_sources, selected);
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.update_sources = Some(vec![UpdateSource::Github]);
        assert_eq!(
            reloaded.patch(patch).await.unwrap().state.update_sources,
            vec![UpdateSource::Github]
        );
    }

    #[tokio::test]
    async fn latency_timeout_outside_range_is_rejected() {
        let (client, _dir) = test_client().await;
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.default_latency_timeout_ms = Some(500);
        assert!(matches!(
            client.patch(patch).await,
            Err(ConfigError::InvalidLatencyTimeout { .. })
        ));
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.default_latency_timeout_ms = Some(8000);
        assert_eq!(
            client
                .patch(patch)
                .await
                .unwrap()
                .state
                .default_latency_timeout_ms,
            8000
        );
    }

    #[tokio::test]
    async fn theme_contrast_level_outside_range_is_rejected() {
        let (client, _dir) = test_client().await;
        let committed_version = client.snapshot().version;
        for invalid in [-1.01, 1.01, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.theme_contrast_level = Some(invalid);
            assert!(matches!(
                client.patch(patch).await,
                Err(ConfigError::InvalidThemeContrastLevel { .. })
            ));
            assert_eq!(client.snapshot().version, committed_version);
            assert_eq!(client.snapshot().state.theme_contrast_level, 0.0);
        }
        for valid in [-1.0, 0.5, 1.0] {
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.theme_contrast_level = Some(valid);
            assert_eq!(
                client
                    .patch(patch)
                    .await
                    .unwrap()
                    .state
                    .theme_contrast_level,
                valid
            );
        }
    }

    #[tokio::test]
    async fn release_channel_persists_and_non_nightly_builds_can_choose_nightly() {
        let (client, _dir) = test_client().await;
        for channel in [
            ReleaseChannel::Beta,
            ReleaseChannel::Stable,
            ReleaseChannel::Nightly,
        ] {
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.release_channel = Some(Some(channel));
            assert_eq!(
                client.patch(patch).await.unwrap().state.release_channel,
                Some(channel)
            );
        }
    }

    #[tokio::test]
    async fn non_nightly_build_installed_over_nightly_follows_its_own_channel() {
        for build in [ReleaseChannel::Stable, ReleaseChannel::Beta] {
            let (client, dir) = test_client().await;
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.release_channel = Some(Some(ReleaseChannel::Nightly));
            client.patch(patch).await.unwrap();
            drop(client);

            let reloaded = ApplicationClient::new(
                crate::state::mutation::MutationCoordinator::isolated(),
                build,
                temp_config_path(&dir),
                tokio_util::sync::CancellationToken::new(),
                &tokio_util::task::TaskTracker::new(),
            )
            .await
            .unwrap();
            assert_eq!(reloaded.snapshot().state.release_channel, Some(build));
            // The corrected channel is persisted, not only held in memory.
            drop(reloaded);
            let persisted = ApplicationClient::new(
                crate::state::mutation::MutationCoordinator::isolated(),
                build,
                temp_config_path(&dir),
                tokio_util::sync::CancellationToken::new(),
                &tokio_util::task::TaskTracker::new(),
            )
            .await
            .unwrap();
            assert_eq!(persisted.snapshot().state.release_channel, Some(build));
        }
    }

    async fn open_client(dir: &TempDir, build: ReleaseChannel) -> ApplicationClient {
        ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            build,
            temp_config_path(dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn a_nightly_build_keeps_its_exit_channel_until_it_returns_to_nightly() {
        let dir = tempdir().unwrap();
        let nightly = open_client(&dir, ReleaseChannel::Nightly).await;
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.nightly_exit_channel = Some(Some(ReleaseChannel::Beta));
        nightly.patch(patch).await.unwrap();
        drop(nightly);

        let nightly = open_client(&dir, ReleaseChannel::Nightly).await;
        let state = nightly.snapshot().state;
        assert_eq!(state.release_channel, Some(ReleaseChannel::Nightly));
        assert_eq!(state.nightly_exit_channel, Some(ReleaseChannel::Beta));

        // Nightly is not a channel to leave for.
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.nightly_exit_channel = Some(Some(ReleaseChannel::Nightly));
        let state = nightly.patch(patch).await.unwrap().state;
        assert_eq!(state.nightly_exit_channel, None);
    }

    #[tokio::test]
    async fn only_a_nightly_build_records_an_exit_channel() {
        for build in [ReleaseChannel::Stable, ReleaseChannel::Beta] {
            let dir = tempdir().unwrap();
            let client = open_client(&dir, build).await;
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.nightly_exit_channel = Some(Some(ReleaseChannel::Stable));
            let state = client.patch(patch).await.unwrap().state;
            assert_eq!(state.nightly_exit_channel, None);
        }
    }

    #[tokio::test]
    async fn a_release_installed_over_nightly_adopts_the_exit_channel() {
        // A beta user's build may be the stable release the beta feed offered.
        for (build, exit) in [
            (ReleaseChannel::Stable, ReleaseChannel::Beta),
            (ReleaseChannel::Beta, ReleaseChannel::Stable),
        ] {
            let dir = tempdir().unwrap();
            let nightly = open_client(&dir, ReleaseChannel::Nightly).await;
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.nightly_exit_channel = Some(Some(exit));
            nightly.patch(patch).await.unwrap();
            drop(nightly);

            drop(open_client(&dir, build).await);
            let persisted = open_client(&dir, build).await.snapshot().state;
            assert_eq!(persisted.release_channel, Some(exit));
            assert_eq!(persisted.nightly_exit_channel, None);
        }
    }

    #[tokio::test]
    async fn nightly_build_cannot_leave_nightly() {
        let dir = tempdir().unwrap();
        let nightly = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Nightly,
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        for channel in [ReleaseChannel::Stable, ReleaseChannel::Beta] {
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.release_channel = Some(Some(channel));
            assert!(matches!(
                nightly.patch(patch).await,
                Err(ConfigError::LeaveNightlyChannel { to }) if to == channel
            ));
            let mut replacement = NyanpasuAppConfig::default();
            replacement.release_channel = Some(channel);
            assert!(matches!(
                nightly.replace(replacement).await,
                Err(ConfigError::LeaveNightlyChannel { to }) if to == channel
            ));
        }
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.release_channel = Some(None);
        assert_eq!(
            nightly.patch(patch).await.unwrap().state.release_channel,
            Some(ReleaseChannel::Nightly)
        );
    }

    #[tokio::test]
    async fn release_channel_compiled_nightly_overrides_saved_stable() {
        let (client, dir) = test_client().await;
        assert_eq!(
            client.snapshot().state.release_channel,
            Some(ReleaseChannel::Stable)
        );
        let nightly = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Nightly,
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        assert_eq!(
            nightly.snapshot().state.release_channel,
            Some(ReleaseChannel::Nightly)
        );
    }
    #[tokio::test]
    async fn window_close_patches_merge_by_field_and_reach_no_runtime() {
        use nyanpasu_config::application::{WindowCloseBehavior, WindowCloseOverride};
        let (client, _dir) = test_client().await;
        let mut first = NyanpasuAppConfig::new_empty_patch();
        first.window_close.global = Some(WindowCloseBehavior::Hide);
        client.patch(first).await.unwrap();

        let mut second = NyanpasuAppConfig::new_empty_patch();
        second.window_close.tray_menu = Some(WindowCloseOverride::Hide);
        let snapshot = client.patch(second).await.unwrap();

        assert_eq!(
            snapshot.state.window_close.global,
            WindowCloseBehavior::Hide
        );
        assert_eq!(
            snapshot.state.window_close.tray_menu,
            WindowCloseOverride::Hide
        );
        // No runtime transaction was opened for it.
        assert_eq!(snapshot.operation_id, None);
    }

    #[tokio::test]
    async fn release_channel_migrates_old_beta_config_and_keeps_explicit_stable() {
        let dir = tempdir().unwrap();
        let manager =
            PersistentStateManagerSetup::<NyanpasuAppConfig, ApplicationFormat>::builder()
                .config_path(temp_config_path(&dir))
                .assemble()
                .from_state(NyanpasuAppConfig::default());
        drop(manager);
        let beta = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Beta,
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        assert_eq!(
            beta.snapshot().state.release_channel,
            Some(ReleaseChannel::Beta)
        );
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.release_channel = Some(Some(ReleaseChannel::Stable));
        beta.patch(patch).await.unwrap();
        drop(beta);
        let reloaded = ApplicationClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            ReleaseChannel::Beta,
            temp_config_path(&dir),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        assert_eq!(
            reloaded.snapshot().state.release_channel,
            Some(ReleaseChannel::Stable)
        );
    }
}
