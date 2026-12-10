//! The sync owner: settings, status and one cycle at a time.
//!
//! It is an actor because it owns long-lived mutable state (settings, the
//! status revision, whether a cycle runs) and a long-running operation. The
//! mailbox is what keeps two triggers from starting two cycles; planning and
//! merging stay in the pure engine.

use std::sync::Arc;

use nyanpasu_contracts::sync::{
    JoinStrategy, ProviderKind, ProviderSecrets, RemoteError, RemoteStoreFactory, SyncSettings,
};
use nyanpasu_runtime_values::sync::{
    ConflictChoice, SyncAvailability, SyncConflict, SyncError, SyncOutcome, SyncPhase, SyncStatus,
};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use tokio_util::sync::CancellationToken;

use super::{
    engine::{CycleError, CycleReport, open_store, run_cycle},
    ports::SyncPorts,
    state::SyncMeta,
};

pub(super) enum Message {
    Status(RpcReplyPort<SyncStatus>),
    Settings(RpcReplyPort<SettingsReply>),
    Configure {
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
        reply: RpcReplyPort<Result<(), SyncFailure>>,
    },
    Enable {
        strategy: Option<JoinStrategy>,
        reply: RpcReplyPort<Result<CycleReport, SyncFailure>>,
    },
    Disable(RpcReplyPort<Result<(), SyncFailure>>),
    /// An explicit request from the user: retries refused candidates.
    SyncNow {
        approved_deletions: Option<String>,
        reply: RpcReplyPort<Result<CycleReport, SyncFailure>>,
    },
    AcknowledgeVaultChange(RpcReplyPort<Result<(), SyncFailure>>),
    /// A scheduled or change-triggered run: it does not retry a refusal whose
    /// content has not changed.
    SyncScheduled(RpcReplyPort<Result<CycleReport, SyncFailure>>),
    TestConnection {
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
        reply: RpcReplyPort<Result<(), SyncFailure>>,
    },
    ResolveConflict {
        conflict_id: String,
        choice: ConflictChoice,
        reply: RpcReplyPort<Result<CycleReport, SyncFailure>>,
    },
    Conflicts(RpcReplyPort<Vec<SyncConflict>>),
    RestoreSnapshot {
        snapshot_id: String,
        reply: RpcReplyPort<Result<(), SyncFailure>>,
    },
}

/// What `sync_settings` answers: the settings and whether a secret exists.
#[derive(Debug, Clone)]
pub struct SettingsReply {
    pub settings: SyncSettings,
    pub credentials_present: bool,
    pub provider_kinds: Vec<ProviderKind>,
}

/// A failure the actor reports to a caller.
#[derive(Debug, Clone, PartialEq, Eq, snafu::Snafu)]
#[snafu(visibility(pub))]
pub enum SyncFailure {
    #[snafu(display("sync is not available in this build"))]
    Unsupported,
    #[snafu(display("sync is not enabled"))]
    NotConfigured,
    #[snafu(display("the remote is unreachable"))]
    Unreachable,
    #[snafu(display("the remote rejected the credentials"))]
    Unauthorized,
    #[snafu(display("the vault was written by a newer application"))]
    VaultTooNew { found: u32, supported: u32 },
    #[snafu(display("sync failed: {reason}"))]
    Failed { reason: String },
}

pub struct Args {
    pub(crate) ports: SyncPorts,
    /// The facade watches this to keep the job schedule in step.
    pub(crate) settings_tx: tokio::sync::watch::Sender<SyncSettings>,
    pub(crate) settings: SyncSettings,
    /// `None` when the shell supplied no sync adapters.
    pub(crate) adapters: Option<Arc<dyn RemoteStoreFactory>>,
    pub(crate) shutdown: CancellationToken,
}

pub(super) struct State {
    ports: SyncPorts,
    /// Publishes committed settings so the facade can follow them.
    settings_tx: tokio::sync::watch::Sender<SyncSettings>,
    settings: SyncSettings,
    adapters: Option<Arc<dyn RemoteStoreFactory>>,
    shutdown: CancellationToken,
    status: SyncStatus,
    meta: SyncMeta,
    conflicts: Vec<SyncConflict>,
    /// Set for one cycle after an explicit sync-now, so a refused candidate is
    /// retried even though its content did not change.
    retry_blocked: bool,
}

pub(super) struct SyncActor;

impl State {
    fn publish(&mut self) {
        self.status.revision = self.status.revision.wrapping_add(1);
        self.ports.status.publish(&self.status);
    }

    fn fail(&mut self, failure: &SyncFailure) {
        self.status.last_result = Some(SyncOutcome::Failed);
        self.status.last_error = Some(to_error(failure));
        self.status.phase = SyncPhase::Idle;
        self.status.progress = None;
        self.publish();
    }
}

impl SyncActor {
    fn availability(state: &State) -> SyncAvailability {
        if state.adapters.is_none() {
            SyncAvailability::Unsupported
        } else if state.ports.state.load().is_err() {
            SyncAvailability::Paused
        } else if state.settings.enabled {
            SyncAvailability::Enabled
        } else {
            SyncAvailability::Disabled
        }
    }

    fn secrets(state: &State) -> ProviderSecrets {
        state
            .ports
            .secrets
            .load()
            .ok()
            .flatten()
            .unwrap_or_default()
    }

    /// Runs a cycle. An exclusive generation claimed elsewhere, or an owner
    /// that moved during the cycle, is retried once: nothing local is
    /// discarded, so replanning against the current state converges.
    async fn cycle(
        state: &mut State,
        retry_blocked: bool,
        approved_deletions: Option<&str>,
    ) -> Result<CycleReport, SyncFailure> {
        state.retry_blocked = retry_blocked;
        let report = Self::run_once(state, approved_deletions).await?;
        if !report.contended && !report.replan {
            return Ok(report);
        }
        state.retry_blocked = false;
        Self::run_once(state, approved_deletions).await
    }

    async fn run_once(
        state: &mut State,
        approved_deletions: Option<&str>,
    ) -> Result<CycleReport, SyncFailure> {
        let adapters = state.adapters.clone().ok_or(SyncFailure::Unsupported)?;
        if !state.settings.enabled {
            return Err(SyncFailure::NotConfigured);
        }
        if state.shutdown.is_cancelled() {
            return Err(SyncFailure::Failed {
                reason: "the application is shutting down".to_owned(),
            });
        }
        if let Err(error) = state.ports.state.load() {
            state.status.availability = SyncAvailability::Paused;
            return Err(SyncFailure::Failed {
                reason: error.to_string(),
            });
        }
        let secrets = Self::secrets(state);
        let store =
            open_store(&adapters, &state.settings, &secrets).map_err(|error| to_failure(&error))?;
        let mut status = state.status.clone();
        status.availability = SyncAvailability::Enabled;
        let report = run_cycle(super::engine::CycleInput {
            ports: &state.ports,
            store,
            meta: &state.meta,
            settings: &state.settings,
            status: &mut status,
            retry_blocked: state.retry_blocked,
            approved_deletions,
        })
        .await
        .map_err(|error| to_failure(&error))?;
        state.status = status;
        state.status.availability = SyncAvailability::Enabled;
        state.conflicts = merge_resolutions(&state.conflicts, report.conflicts.clone());
        state.status.open_conflicts = state
            .conflicts
            .iter()
            .filter(|conflict| conflict.resolution.is_none())
            .count() as u32;
        if report.head.is_some() {
            state.status.last_success_at = Some(super::clock::now_unix());
        }
        state.publish();
        Ok(report)
    }

    /// Tells the facade the committed settings, so it can re-register the job.
    fn publish_settings(state: &State) {
        state.settings_tx.send_replace(state.settings.clone());
    }

    fn settings_reply(state: &State) -> SettingsReply {
        SettingsReply {
            settings: state.settings.clone(),
            credentials_present: state
                .ports
                .secrets
                .load()
                .ok()
                .flatten()
                .is_some_and(|secrets| !secrets.is_empty()),
            provider_kinds: state
                .adapters
                .as_ref()
                .map(|adapters| adapters.kinds())
                .unwrap_or_default(),
        }
    }
}

/// Keeps a recorded choice when the same conflict reappears after a cycle.
fn merge_resolutions(previous: &[SyncConflict], current: Vec<SyncConflict>) -> Vec<SyncConflict> {
    current
        .into_iter()
        .map(|mut conflict| {
            if conflict.resolution.is_none()
                && let Some(recorded) = previous
                    .iter()
                    .find(|old| old.id == conflict.id)
                    .and_then(|old| old.resolution)
            {
                conflict.resolution = Some(recorded);
            }
            conflict
        })
        .collect()
}

impl Actor for SyncActor {
    type Msg = Message;
    type State = State;
    type Arguments = Args;

    async fn pre_start(
        &self,
        _myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        let loaded = args.ports.state.load();
        let availability = if args.adapters.is_some() {
            if loaded.is_err() {
                SyncAvailability::Paused
            } else if args.settings.enabled {
                SyncAvailability::Enabled
            } else {
                SyncAvailability::Disabled
            }
        } else {
            SyncAvailability::Unsupported
        };
        let mut status = SyncStatus {
            availability,
            ..SyncStatus::default()
        };
        if let Ok(loaded) = &loaded {
            status.open_conflicts = loaded
                .conflicts
                .iter()
                .filter(|conflict| conflict.resolution.is_none())
                .count() as u32;
            status.last_success_at = loaded.meta.last_success_at;
            status.vault_changed = loaded.meta.vault_change_pending;
        } else if let Err(error) = &loaded {
            status.last_error = Some(SyncError::Storage {
                reason: error.to_string(),
            });
        }
        let meta = loaded
            .as_ref()
            .map(|loaded| loaded.meta.clone())
            .unwrap_or_default();
        let mut conflicts = loaded.map(|loaded| loaded.conflicts).unwrap_or_default();
        for conflict in &mut conflicts {
            if conflict.resolution == Some(ConflictChoice::KeepBoth) {
                conflict.resolution = None;
            }
        }
        status.open_conflicts = conflicts
            .iter()
            .filter(|conflict| conflict.resolution.is_none())
            .count() as u32;
        Ok(State {
            ports: args.ports,
            settings_tx: args.settings_tx,
            settings: args.settings,
            adapters: args.adapters,
            shutdown: args.shutdown,
            status,
            meta,
            conflicts,
            retry_blocked: true,
        })
    }

    async fn handle(
        &self,
        _myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            Message::Status(reply) => {
                let _ = reply.send(state.status.clone());
            }
            Message::Settings(reply) => {
                let _ = reply.send(Self::settings_reply(state));
            }
            Message::Configure {
                mut settings,
                secrets,
                reply,
            } => {
                let result =
                    (|| {
                        if let Some(secrets) = &secrets {
                            state.ports.secrets.save(secrets).map_err(|error| {
                                SyncFailure::Failed {
                                    reason: error.to_string(),
                                }
                            })?;
                        }
                        if state.settings.join_strategy.is_some() {
                            settings.join_strategy = state.settings.join_strategy;
                        }
                        state.ports.settings.save(&settings).map_err(|error| {
                            SyncFailure::Failed {
                                reason: error.to_string(),
                            }
                        })?;
                        state.settings = settings;
                        state.status.availability = Self::availability(state);
                        state.publish();
                        Ok(())
                    })();
                let _ = reply.send(result);
            }
            Message::Enable { strategy, reply } => {
                let mut settings = state.settings.clone();
                settings.enabled = true;
                if settings.join_strategy.is_none() {
                    settings.join_strategy = Some(strategy.unwrap_or_default());
                }
                state.settings = settings.clone();
                state.status.availability = Self::availability(state);
                let result = match state.ports.settings.save(&settings) {
                    Ok(()) => Self::cycle(state, true, None).await,
                    Err(error) => Err(SyncFailure::Failed {
                        reason: error.to_string(),
                    }),
                };
                Self::publish_settings(state);
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::Disable(reply) => {
                let mut settings = state.settings.clone();
                settings.enabled = false;
                state.settings = settings.clone();
                state.status.availability = Self::availability(state);
                let result =
                    state
                        .ports
                        .settings
                        .save(&settings)
                        .map_err(|error| SyncFailure::Failed {
                            reason: error.to_string(),
                        });
                state.publish();
                let _ = reply.send(result);
            }
            Message::SyncNow {
                approved_deletions,
                reply,
            } => {
                let result = Self::cycle(state, true, approved_deletions.as_deref()).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::SyncScheduled(reply) => {
                let result = Self::cycle(state, false, None).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::TestConnection {
                settings,
                secrets,
                reply,
            } => {
                let result = (|| {
                    let adapters = state.adapters.as_ref().ok_or(SyncFailure::Unsupported)?;
                    let secrets = secrets
                        .or_else(|| state.ports.secrets.load().ok().flatten())
                        .unwrap_or_default();
                    let store = open_store(adapters, &settings, &secrets)
                        .map_err(|error| to_failure(&error))?;
                    Ok(store)
                })();
                let result = match result {
                    Ok(store) => {
                        let check = store.check().await;
                        check.map_err(|source| to_failure(&CycleError::Remote { source }))
                    }
                    Err(failure) => Err(failure),
                };
                let _ = reply.send(result);
            }
            Message::ResolveConflict {
                conflict_id,
                choice,
                reply,
            } => {
                if choice == ConflictChoice::KeepBoth {
                    let _ = reply.send(Err(SyncFailure::Failed {
                        reason: "keep both is not implemented".to_owned(),
                    }));
                    return Ok(());
                }
                let mut found = false;
                for conflict in &mut state.conflicts {
                    if conflict.id == conflict_id {
                        conflict.resolution = Some(choice);
                        found = true;
                    }
                }
                if !found {
                    let failure = SyncFailure::Failed {
                        reason: format!("no open conflict {conflict_id:?}"),
                    };
                    let _ = reply.send(Err(failure));
                    return Ok(());
                }
                state.status.open_conflicts = state
                    .conflicts
                    .iter()
                    .filter(|conflict| conflict.resolution.is_none())
                    .count() as u32;
                if let Err(error) = state.ports.state.save_conflicts(&state.conflicts) {
                    let failure = SyncFailure::Failed {
                        reason: error.to_string(),
                    };
                    state.fail(&failure);
                    let _ = reply.send(Err(failure));
                    return Ok(());
                }
                state.publish();
                let result = Self::cycle(state, false, None).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::Conflicts(reply) => {
                let _ = reply.send(state.conflicts.clone());
            }
            Message::AcknowledgeVaultChange(reply) => {
                let result = (|| {
                    let mut loaded =
                        state
                            .ports
                            .state
                            .load()
                            .map_err(|error| SyncFailure::Failed {
                                reason: error.to_string(),
                            })?;
                    loaded.meta.vault_change_pending = false;
                    state
                        .ports
                        .state
                        .save_baseline(&loaded.meta, &loaded.baseline, &loaded.baseline_documents)
                        .map_err(|error| SyncFailure::Failed {
                            reason: error.to_string(),
                        })?;
                    state.status.vault_changed = false;
                    state.publish();
                    Ok(())
                })();
                let _ = reply.send(result);
            }
            Message::RestoreSnapshot { snapshot_id, reply } => {
                let result = state
                    .ports
                    .snapshots
                    .restore(&snapshot_id)
                    .await
                    .map_err(|error| SyncFailure::Failed {
                        reason: error.to_string(),
                    });
                let _ = reply.send(result);
            }
        }
        Ok(())
    }
}

fn to_failure(error: &CycleError) -> SyncFailure {
    match error {
        CycleError::Remote { source } => match source {
            RemoteError::Unauthorized { .. } => SyncFailure::Unauthorized,
            RemoteError::Unavailable { .. } => SyncFailure::Unreachable,
            RemoteError::Unsupported { .. } => SyncFailure::Unsupported,
            other => SyncFailure::Failed {
                reason: other.to_string(),
            },
        },
        CycleError::VaultTooNew { found, supported } => SyncFailure::VaultTooNew {
            found: *found,
            supported: *supported,
        },
        other => SyncFailure::Failed {
            reason: other.to_string(),
        },
    }
}

fn to_error(failure: &SyncFailure) -> SyncError {
    match failure {
        SyncFailure::Unauthorized => SyncError::Unauthorized,
        SyncFailure::Unreachable | SyncFailure::Unsupported | SyncFailure::NotConfigured => {
            SyncError::Unreachable
        }
        SyncFailure::VaultTooNew { found, supported } => SyncError::VaultTooNew {
            found: *found,
            supported: *supported,
        },
        SyncFailure::Failed { reason } => SyncError::Storage {
            reason: reason.clone(),
        },
    }
}
