//! The sync owner commits role changes and records isolated copy results.
//! Workers receive immutable endpoints and never write the local baseline.

use std::sync::Arc;

use nyanpasu_contracts::sync::{
    ProviderConfig, ProviderSecrets, RemoteStore, ReplicaRole, SyncNetwork, SyncReplica,
    SyncSettings,
};
use nyanpasu_owner_support::blocking;
use nyanpasu_runtime_values::sync::{SyncError, SyncTargetStatus};

use super::{Message, State, SyncActor, SyncFailure};
use crate::sync::{
    clock,
    commit::{CommitId, CommitManifest, VaultId},
    engine,
    state::SyncMeta,
    status,
};

fn changed() -> SyncFailure {
    SyncFailure::Confirmation {
        review: SyncError::PlanChanged,
    }
}

pub(super) fn fingerprints(settings: &SyncSettings) -> std::collections::BTreeMap<String, String> {
    let primary = settings
        .provider
        .iter()
        .map(|p| (&settings.primary_id, p, settings.network));
    let replicas = settings
        .replicas
        .iter()
        .map(|r| (&r.id, &r.provider, r.network));
    primary
        .chain(replicas)
        .filter_map(|(id, provider, network)| {
            crate::sync::settings::fingerprint(provider, network).map(|hash| (id.clone(), hash))
        })
        .collect()
}

type CopyReply = ractor::RpcReplyPort<Result<(), SyncFailure>>;

pub(super) struct CopyTask {
    commit: CommitId,
    cancel: tokio_util::sync::CancellationToken,
    replies: Vec<CopyReply>,
}

impl CopyTask {
    fn finish(self, result: Result<(), SyncFailure>) {
        for reply in self.replies {
            let _ = reply.send(result.clone());
        }
    }

    fn cancel(self) {
        self.cancel.cancel();
        self.finish(Err(changed()));
    }
}

impl State {
    fn replica(&self, id: &str) -> Result<&SyncReplica, SyncFailure> {
        self.settings
            .replicas
            .iter()
            .find(|target| target.id == id && id != self.settings.primary_id)
            .ok_or(SyncFailure::NotConfigured)
    }

    fn cancel(&mut self, id: &str) {
        if let Some(task) = self.mirrors.remove(id) {
            task.cancel();
        }
    }

    pub(super) fn cancel_all(&mut self) {
        for task in std::mem::take(&mut self.mirrors).into_values() {
            task.cancel();
        }
    }

    async fn meta(&self) -> Result<SyncMeta, SyncFailure> {
        let store = self.ports.state.clone();
        blocking::join(tokio::task::spawn_blocking(move || store.load()).await)
            .map(|loaded| loaded.meta)
            .map_err(|error| SyncFailure::failed(&error))
    }

    async fn save_targets(&self) -> Result<(), SyncFailure> {
        let store = self.ports.state.clone();
        let targets = self.status.targets.clone();
        let versions = fingerprints(&self.settings);
        blocking::join(
            tokio::task::spawn_blocking(move || {
                let mut state = store.load()?;
                state.meta.targets = targets;
                state.meta.target_fingerprints = versions;
                store.save_baseline(&state.meta, &state.baseline, &state.baseline_documents)
            })
            .await,
        )
        .map_err(|error| SyncFailure::failed(&error))
    }

    pub(super) async fn complete_copy(
        &mut self,
        id: &str,
        result: Result<CommitManifest, SyncFailure>,
    ) {
        let Some(task) = self.mirrors.remove(id) else {
            return;
        };
        let target = self.status.targets.entry(id.to_owned()).or_default();
        target.copied_commit = None;
        let result = result.map(|commit| {
            target.head = Some(status::summarize_head(&commit));
            target.copied_commit = Some(commit.id.to_string());
            target.last_success_at = Some(clock::now_unix());
            target.connection_error = None;
        });
        target.last_error = result.as_ref().err().map(super::to_error);
        let result = self.save_observation(id, result).await;
        if let Err(error) = &result {
            tracing::warn!(%id, %error, "sync mirror failed");
        }
        task.finish(result);
    }

    async fn save_observation(
        &mut self,
        id: &str,
        result: Result<(), SyncFailure>,
    ) -> Result<(), SyncFailure> {
        let saved = self.save_targets().await;
        if let Err(error) = &saved
            && let Some(target) = self.status.targets.get_mut(id)
        {
            target.copied_commit = None;
            target.last_error = Some(super::to_error(error));
        }
        self.publish();
        result.and(saved)
    }
}

impl SyncActor {
    pub(super) async fn save_replica(
        state: &mut State,
        id: Option<String>,
        provider: ProviderConfig,
        role: ReplicaRole,
        network: SyncNetwork,
        secrets: Option<ProviderSecrets>,
    ) -> Result<(), SyncFailure> {
        let primary = state
            .settings
            .provider
            .as_ref()
            .ok_or(SyncFailure::NotConfigured)?;
        if primary.same_location(&provider)
            || state.settings.replicas.iter().any(|target| {
                Some(&target.id) != id.as_ref() && target.provider.same_location(&provider)
            })
        {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::DuplicateStorage,
            });
        }
        let mut settings = state.settings.clone();
        let previous = id
            .as_deref()
            .map(|id| state.replica(id).cloned())
            .transpose()?;
        let id = id.unwrap_or_else(|| nanoid::nanoid!());
        let next = SyncReplica {
            id: id.clone(),
            provider: provider.clone(),
            role,
            network,
        };
        if let Some(replica) = settings.replicas.iter_mut().find(|t| t.id == id) {
            *replica = next;
        } else {
            settings.replicas.push(next);
        }
        let saved = previous.as_ref().map(|t| &t.provider);
        if !provider.has_safe_endpoint() {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint,
            });
        }
        if saved.is_some()
            && !Self::same_credential_target(saved, Some(&provider))
            && let Some(key) = Self::credential_key(Some(&provider))
            && secrets.as_ref().and_then(|s| s.get(key)).is_none()
        {
            return Err(SyncFailure::Unauthorized);
        }
        let slot = Self::slot(state, &id)?;
        state.cancel(&id);
        let result = Self::persist(state, settings, slot, saved, Some(&provider), secrets).await;
        if previous.as_ref() != state.settings.replicas.iter().find(|r| r.id == id)
            && (saved != Some(&provider) || previous.as_ref().is_some_and(|r| r.network != network))
        {
            state.status.targets.remove(&id);
            if let Err(error) = state.save_targets().await {
                tracing::warn!(%error, "could not reset replica status");
            }
        }
        result?;
        state.publish();
        Self::publish_settings(state);
        Ok(())
    }

    pub(super) async fn remove_replica(state: &mut State, id: &str) -> Result<(), SyncFailure> {
        state.replica(id)?;
        let slot = Self::slot(state, id)?;
        let mut settings = state.settings.clone();
        settings.replicas.retain(|target| target.id != id);
        state.cancel(id);
        Self::commit_roles(state, settings).await?;
        state.status.targets.remove(id);
        state.publish();
        Self::publish_settings(state);
        let cleared = blocking::join(tokio::task::spawn_blocking(move || slot.clear()).await)
            .map_err(|error| SyncFailure::failed(&error));
        cleared.and(state.save_targets().await)
    }

    async fn commit_roles(state: &mut State, settings: SyncSettings) -> Result<(), SyncFailure> {
        if !settings.has_safe_endpoints() {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint,
            });
        }
        let store = state.ports.settings.clone();
        let next = settings.clone();
        blocking::join(tokio::task::spawn_blocking(move || store.save(&next)).await)
            .map_err(|error| SyncFailure::failed(&error))?;
        state.settings = settings;
        Ok(())
    }

    async fn open_replica(state: &State, id: &str) -> Result<Arc<dyn RemoteStore>, SyncFailure> {
        let replica = state.replica(id)?;
        let secrets = Self::read_credentials(Self::slot(state, id)?, &replica.provider).await?;
        let settings = SyncSettings {
            provider: Some(replica.provider.clone()),
            network: replica.network,
            ..Default::default()
        };
        Self::open_remote(
            state.adapters.clone().ok_or(SyncFailure::Unsupported)?,
            settings,
            secrets,
        )
        .await
    }

    pub(super) async fn test_replica(state: &mut State, id: &str) -> Result<(), SyncFailure> {
        state.replica(id)?;
        let result = async {
            let target = Self::open_replica(state, id).await?;
            Self::describe_endpoint(target.as_ref())
                .await
                .map(|report| report.head)
        }
        .await;
        let target = state.status.targets.entry(id.to_owned()).or_default();
        target.connection_error = result.as_ref().err().map(super::to_error);
        let result = result.map(|head| {
            if target.head != head {
                target.copied_commit = None;
            }
            target.head = head;
        });
        state.save_observation(id, result).await
    }

    pub(super) async fn promote(state: &mut State, id: &str) -> Result<(), SyncFailure> {
        if state.settings.primary_requires_repair {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint,
            });
        }
        let mut settings = state.settings.clone();
        state.replica(id)?;
        state.cancel(id);
        let checked = async {
            let target = Self::open_replica(state, id).await?;
            engine::check_promotion(target.as_ref(), &state.meta().await?)
                .await
                .map_err(|error| super::to_failure(&error))
        }
        .await;
        let head = match checked {
            Ok(head) => head.as_ref().map(status::summarize_head),
            Err(error) => {
                let target = state.status.targets.entry(id.to_owned()).or_default();
                target.copied_commit = None;
                target.last_error = Some(super::to_error(&error));
                return state.save_observation(id, Err(error)).await;
            }
        };
        let target = settings
            .replicas
            .iter_mut()
            .find(|target| target.id == id)
            .ok_or_else(changed)?;
        std::mem::swap(
            &mut target.provider,
            settings
                .provider
                .as_mut()
                .ok_or(SyncFailure::NotConfigured)?,
        );
        std::mem::swap(&mut target.id, &mut settings.primary_id);
        std::mem::swap(&mut target.network, &mut settings.network);
        target.role = ReplicaRole::Standby;
        let old_id = target.id.clone();
        Self::commit_roles(state, settings).await?;
        state.cancel_all();
        state.status.targets.insert(
            old_id,
            SyncTargetStatus {
                head: state.status.head.take(),
                last_success_at: state.status.last_success_at,
                last_error: state.status.last_error.take(),
                connection_error: None,
                copied_commit: None,
            },
        );
        let promoted = state.status.targets.entry(id.to_owned()).or_default();
        promoted.head.clone_from(&head);
        promoted.last_error = None;
        promoted.connection_error = None;
        state.status.head = head;
        state.status.last_success_at = promoted.last_success_at;
        state.status.last_result = None;
        state.status.last_changes = None;
        state.status.blocked_items.clear();
        state.status.diverged = false;
        state.pending_rejoin = None;
        state.publish();
        Self::publish_settings(state);
        if let Err(error) = state.save_targets().await {
            tracing::warn!(%error, "could not persist target status after promotion");
        }
        Ok(())
    }

    pub(super) async fn mirror_now(state: &mut State, id: &str, reply: CopyReply) {
        let request = async {
            let replica = state.replica(id)?.clone();
            let meta = state.meta().await?;
            let (vault, commit) = meta
                .vault_id
                .zip(meta.baseline_commit)
                .ok_or(SyncFailure::NotConfigured)?;
            let secrets = Self::secrets(state, &state.settings).await?;
            let adapters = state.adapters.clone().ok_or(SyncFailure::Unsupported)?;
            Ok((
                replica,
                vault,
                commit,
                Self::open_remote(adapters, state.settings.clone(), secrets),
            ))
        }
        .await;
        match request {
            Ok((replica, vault, commit, source)) => {
                Self::start_copy(state, replica, source, vault, commit, Some(reply))
            }
            Err(error) => {
                if state.replica(id).is_ok() {
                    let target = state.status.targets.entry(id.to_owned()).or_default();
                    target.copied_commit = None;
                    target.last_error = Some(super::to_error(&error));
                    let _ = state.save_observation(id, Ok(())).await;
                }
                let _ = reply.send(Err(error));
            }
        }
    }

    pub(super) fn mirror_automatically(
        state: &mut State,
        source: Arc<dyn RemoteStore>,
        vault: &VaultId,
        commit: &CommitId,
    ) {
        for replica in state.settings.replicas.clone() {
            if replica.role == ReplicaRole::Mirror
                && !state
                    .status
                    .targets
                    .get(&replica.id)
                    .is_some_and(|target| target.copied_commit.as_deref() == Some(commit.as_str()))
            {
                Self::start_copy(
                    state,
                    replica,
                    std::future::ready(Ok(source.clone())),
                    vault.clone(),
                    commit.clone(),
                    None,
                );
            }
        }
    }

    fn start_copy(
        state: &mut State,
        replica: SyncReplica,
        source: impl Future<Output = Result<Arc<dyn RemoteStore>, SyncFailure>> + Send + 'static,
        vault: VaultId,
        commit: CommitId,
        reply: Option<CopyReply>,
    ) {
        let id = replica.id;
        // Manual retries of an in-flight head wait for the same verified result.
        if let Some(running) = state.mirrors.get_mut(&id)
            && running.commit == commit
        {
            running.replies.extend(reply);
            return;
        }
        state.cancel(&id);
        let cancel = state.shutdown.child_token();
        state.mirrors.insert(
            id.clone(),
            CopyTask {
                commit: commit.clone(),
                cancel: cancel.clone(),
                replies: reply.into_iter().collect(),
            },
        );
        let actor = state.actor.clone();
        let adapters = state.adapters.clone();
        let slot = Self::slot(state, &id);
        state.tasks.spawn(async move {
            let copy = async {
                let source = source.await?;
                let secrets = Self::read_credentials(slot?, &replica.provider).await?;
                let settings = SyncSettings {
                    provider: Some(replica.provider),
                    network: replica.network,
                    ..Default::default()
                };
                let target =
                    Self::open_remote(adapters.ok_or(SyncFailure::Unsupported)?, settings, secrets)
                        .await?;
                engine::copy_head(source.as_ref(), target.as_ref(), &vault, &commit)
                    .await
                    .map_err(|error| super::to_failure(&error))
            };
            tokio::select! {
                biased;
                () = cancel.cancelled() => {}
                result = copy => {
                    let _ = actor.cast(Message::Mirrored {id, cancel, result});
                }
            }
        });
    }
}
