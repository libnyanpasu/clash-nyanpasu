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

impl State {
    fn replica(&self, id: &str) -> Result<&SyncReplica, SyncFailure> {
        self.settings
            .replicas
            .iter()
            .find(|target| target.id == id && id != self.settings.primary_id)
            .ok_or(SyncFailure::NotConfigured)
    }

    fn cancel(&mut self, id: &str) {
        if let Some((_, cancel)) = self.mirrors.remove(id) {
            cancel.cancel();
        }
    }

    pub(super) fn cancel_all(&mut self) {
        for (_, cancel) in std::mem::take(&mut self.mirrors).into_values() {
            cancel.cancel();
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
        blocking::join(
            tokio::task::spawn_blocking(move || {
                let mut state = store.load()?;
                state.meta.targets = targets;
                store.save_baseline(&state.meta, &state.baseline, &state.baseline_documents)
            })
            .await,
        )
        .map_err(|error| SyncFailure::failed(&error))
    }

    pub(super) async fn record(
        &mut self,
        id: &str,
        result: Result<CommitManifest, SyncFailure>,
    ) -> Result<(), SyncFailure> {
        let head = result.as_ref().ok().map(status::summarize_head);
        self.observe(id, result.map(|commit| (head, Some(commit.id.to_string()))))
            .await
    }

    async fn observe(
        &mut self,
        id: &str,
        result: Result<
            (
                Option<nyanpasu_runtime_values::sync::SyncHead>,
                Option<String>,
            ),
            SyncFailure,
        >,
    ) -> Result<(), SyncFailure> {
        let target = self.status.targets.entry(id.to_owned()).or_default();
        let result = result.map(|(head, copied)| {
            if target.head != head {
                target.copied_commit = None;
            }
            target.head = head;
            if let Some(commit) = copied {
                target.copied_commit = Some(commit);
                target.last_success_at = Some(clock::now_unix());
            }
        });
        target.last_error = result.as_ref().err().map(super::to_error);
        let saved = self.save_targets().await;
        if let Err(error) = &saved
            && let Some(target) = self.status.targets.get_mut(id)
        {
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
        if primary == &provider
            || state
                .settings
                .replicas
                .iter()
                .any(|target| Some(&target.id) != id.as_ref() && target.provider == provider)
        {
            return Err(changed());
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
        let slot = Self::slot(state, &id)?;
        state.cancel(&id);
        let saved = previous.as_ref().map(|t| &t.provider);
        Self::persist(state, settings, slot, saved, Some(&provider), secrets).await?;
        if saved != Some(&provider) {
            state.status.targets.remove(&id);
            if let Err(error) = state.save_targets().await {
                tracing::warn!(%error, "could not reset replica status");
            }
        }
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
        blocking::join(tokio::task::spawn_blocking(move || slot.clear()).await)
            .map_err(|error| SyncFailure::failed(&error))?;
        state.save_targets().await
    }

    async fn commit_roles(state: &mut State, settings: SyncSettings) -> Result<(), SyncFailure> {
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
                .map(|report| (report.head, None))
        }
        .await;
        state.observe(id, result).await
    }

    pub(super) async fn promote(state: &mut State, id: &str) -> Result<(), SyncFailure> {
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
            Err(error) => return state.observe(id, Err(error)).await,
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
                copied_commit: None,
            },
        );
        let promoted = state.status.targets.entry(id.to_owned()).or_default();
        promoted.head.clone_from(&head);
        promoted.last_error = None;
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

    pub(super) async fn mirror_now(state: &mut State, id: &str) -> Result<(), SyncFailure> {
        state.replica(id)?;
        state.cancel(id);
        let result = async {
            let meta = state.meta().await?;
            let (vault, commit) = meta
                .vault_id
                .zip(meta.baseline_commit)
                .ok_or(SyncFailure::NotConfigured)?;
            let secrets = Self::secrets(state, &state.settings).await?;
            let primary = Self::open_remote(
                state.adapters.clone().ok_or(SyncFailure::Unsupported)?,
                state.settings.clone(),
                secrets,
            )
            .await?;
            let target = Self::open_replica(state, id).await?;
            engine::copy_head(primary.as_ref(), target.as_ref(), &vault, &commit)
                .await
                .map_err(|error| super::to_failure(&error))
        }
        .await;
        state.record(id, result).await
    }

    pub(super) fn mirror_automatically(
        state: &mut State,
        source: Arc<dyn RemoteStore>,
        vault: &VaultId,
        commit: &CommitId,
    ) {
        for replica in &state.settings.replicas {
            let id = replica.id.clone();
            if replica.role != ReplicaRole::Mirror
                || state
                    .status
                    .targets
                    .get(&id)
                    .is_some_and(|target| target.copied_commit.as_deref() == Some(commit.as_str()))
            {
                continue;
            }
            // A slow copy must survive unrelated polls of the same head.
            if state
                .mirrors
                .get(&id)
                .is_some_and(|(running, _)| running == commit)
            {
                continue;
            }
            if let Some((_, previous)) = state.mirrors.remove(&id) {
                previous.cancel();
            }
            let cancel = state.shutdown.child_token();
            state
                .mirrors
                .insert(id.clone(), (commit.clone(), cancel.clone()));
            let source = source.clone();
            let actor = state.actor.clone();
            let adapters = state.adapters.clone();
            let slot = Self::slot(state, &id);
            let provider = replica.provider.clone();
            let network = replica.network;
            let vault = vault.clone();
            let commit = commit.clone();
            state.tasks.spawn(async move {
                let copy = async {
                    let secrets = Self::read_credentials(slot?, &provider).await?;
                    let settings = SyncSettings {
                        provider: Some(provider),
                        network,
                        ..Default::default()
                    };
                    let target = Self::open_remote(
                        adapters.ok_or(SyncFailure::Unsupported)?,
                        settings,
                        secrets,
                    )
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
}
