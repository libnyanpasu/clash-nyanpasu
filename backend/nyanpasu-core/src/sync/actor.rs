//! The sync owner: settings, status and one cycle at a time.
//!
//! It is an actor because it owns long-lived mutable state (settings, the
//! status revision, whether a cycle runs) and a long-running operation. The
//! mailbox is what keeps two triggers from starting two cycles; planning and
//! merging stay in the pure engine.

use std::sync::Arc;

use nyanpasu_contracts::sync::{
    ProviderKind, ProviderSecrets, RemoteError, RemoteStoreFactory, SyncSettings,
};
use nyanpasu_runtime_values::{
    activity::Origin,
    sync::{
        SyncAvailability, SyncConflict, SyncConnectionReport, SyncDevice, SyncError, SyncOutcome,
        SyncPhase, SyncResolution, SyncStatus,
    },
};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use tokio_util::sync::CancellationToken;

use super::{
    engine::{CycleError, CycleReport, fetch_head, list_commits, open_store, run_cycle},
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
    Enable(RpcReplyPort<Result<CycleReport, SyncFailure>>),
    Disable(RpcReplyPort<Result<(), SyncFailure>>),
    /// An explicit request from the user: retries refused candidates.
    SyncNow(RpcReplyPort<Result<CycleReport, SyncFailure>>),
    /// A scheduled or change-triggered run: it does not retry a refusal whose
    /// content has not changed.
    SyncScheduled(RpcReplyPort<Result<CycleReport, SyncFailure>>),
    TestConnection {
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
        reply: RpcReplyPort<Result<SyncConnectionReport, SyncFailure>>,
    },
    /// Records every choice, then runs one cycle that consumes them all.
    ResolveConflicts {
        resolutions: Vec<SyncResolution>,
        reply: RpcReplyPort<Result<CycleReport, SyncFailure>>,
    },
    Conflicts(RpcReplyPort<Vec<SyncConflict>>),
    /// The devices that committed to the configured vault, newest first.
    Devices(RpcReplyPort<Result<Vec<SyncDevice>, SyncFailure>>),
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
    async fn cycle(state: &mut State, origin: Origin) -> Result<CycleReport, SyncFailure> {
        state.ports.status.started(origin);
        state.retry_blocked = origin == Origin::User;
        let mut result = Self::run_once(state).await;
        if result
            .as_ref()
            .is_ok_and(|report| report.contended || report.replan)
        {
            state.retry_blocked = false;
            result = Self::run_once(state).await;
        }
        let failed = match &result {
            Err(_) => true,
            Ok(report) => {
                report.contended
                    || report.replan
                    || matches!(
                        report.outcome,
                        Some(SyncOutcome::Failed | SyncOutcome::Degraded)
                    )
            }
        };
        state
            .ports
            .status
            .finished(failed, state.status.open_conflicts);
        result
    }

    async fn run_once(state: &mut State) -> Result<CycleReport, SyncFailure> {
        let adapters = state.adapters.clone().ok_or(SyncFailure::Unsupported)?;
        if !state.settings.enabled {
            return Err(SyncFailure::NotConfigured);
        }
        if state.shutdown.is_cancelled() {
            return Err(SyncFailure::Failed {
                reason: "the application is shutting down".to_owned(),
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
            settings: &state.settings,
            status: &mut status,
            retry_blocked: state.retry_blocked,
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

    /// Checks the endpoint, then reads the head of the vault it holds. The
    /// endpoint may hold a vault this device never joined, so the head is read
    /// without this device's vault identity.
    async fn describe_endpoint(
        store: &dyn nyanpasu_contracts::sync::RemoteStore,
    ) -> Result<SyncConnectionReport, SyncFailure> {
        store
            .check()
            .await
            .map_err(|source| to_failure(&CycleError::Remote { source }))?;
        let head = fetch_head(store, &SyncMeta::default())
            .await
            .map_err(|error| to_failure(&error))?;
        Ok(SyncConnectionReport {
            head: head.as_ref().map(super::status::head_of),
        })
    }

    /// Reads every commit of the vault and keeps each device's newest one.
    async fn list_devices(state: &State) -> Result<Vec<SyncDevice>, SyncFailure> {
        let adapters = state.adapters.as_ref().ok_or(SyncFailure::Unsupported)?;
        if !state.settings.enabled {
            return Err(SyncFailure::NotConfigured);
        }
        let store = open_store(adapters, &state.settings, &Self::secrets(state))
            .map_err(|error| to_failure(&error))?;
        let commits = list_commits(store.as_ref())
            .await
            .map_err(|error| to_failure(&error))?;
        let this_device = state
            .ports
            .state
            .load()
            .ok()
            .and_then(|loaded| loaded.meta.device_id);
        let mut devices: Vec<SyncDevice> = Vec::new();
        // Commits come newest first, so the first one seen per device wins.
        for commit in commits {
            if devices
                .iter()
                .any(|device| device.id == commit.device.id.as_str())
            {
                continue;
            }
            devices.push(SyncDevice {
                id: commit.device.id.as_str().to_owned(),
                name: commit.device.name,
                last_commit_at: commit.created_at,
                generation: commit.generation,
                this_device: this_device.as_ref() == Some(&commit.device.id),
            });
        }
        Ok(devices)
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
        let loaded = args.ports.state.load().ok();
        let availability = if args.adapters.is_some() {
            if args.settings.enabled {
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
        if let Some(loaded) = &loaded {
            status.open_conflicts = loaded
                .conflicts
                .iter()
                .filter(|conflict| conflict.resolution.is_none())
                .count() as u32;
            status.last_success_at = loaded.meta.last_success_at;
        }
        let conflicts = loaded.map(|loaded| loaded.conflicts).unwrap_or_default();
        Ok(State {
            ports: args.ports,
            settings_tx: args.settings_tx,
            settings: args.settings,
            adapters: args.adapters,
            shutdown: args.shutdown,
            status,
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
                settings,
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
            Message::Enable(reply) => {
                let mut settings = state.settings.clone();
                settings.enabled = true;
                state.settings = settings.clone();
                state.status.availability = Self::availability(state);
                let result = match state.ports.settings.save(&settings) {
                    Ok(()) => Self::cycle(state, Origin::User).await,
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
            Message::SyncNow(reply) => {
                let result = Self::cycle(state, Origin::User).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::SyncScheduled(reply) => {
                let result = Self::cycle(state, Origin::Schedule).await;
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
                    Ok(store) => Self::describe_endpoint(store.as_ref()).await,
                    Err(failure) => Err(failure),
                };
                let _ = reply.send(result);
            }
            Message::ResolveConflicts { resolutions, reply } => {
                // Every id must name an open conflict before any choice is
                // recorded, so a stale batch changes nothing.
                if let Some(unknown) = resolutions.iter().find(|resolution| {
                    !state
                        .conflicts
                        .iter()
                        .any(|conflict| conflict.id == resolution.conflict_id)
                }) {
                    let failure = SyncFailure::Failed {
                        reason: format!("no open conflict {:?}", unknown.conflict_id),
                    };
                    let _ = reply.send(Err(failure));
                    return Ok(());
                }
                for resolution in &resolutions {
                    for conflict in &mut state.conflicts {
                        if conflict.id == resolution.conflict_id {
                            conflict.resolution = Some(resolution.choice);
                        }
                    }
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
                let result = Self::cycle(state, Origin::Resolution).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::Conflicts(reply) => {
                let _ = reply.send(state.conflicts.clone());
            }
            Message::Devices(reply) => {
                let _ = reply.send(Self::list_devices(state).await);
            }
            Message::RestoreSnapshot { snapshot_id, reply } => {
                let result = state
                    .ports
                    .snapshots
                    .restore(&snapshot_id)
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
