use crate::state::{
    config_error::{ConfigError, ShuttingDownSnafu},
    mutation::{
        DomainChange, MutationCoordinator, impact,
        ports::{Attribution, CheckPass, OwnerOutcomes, RuntimeCandidate, TraySetting},
    },
};
use nyanpasu_core_manager::OperationId;
use nyanpasu_runtime_values::mutation::ConfigDomain;

use nyanpasu_config::clash::config::{
    ClashConfig, ClashConfigPatch, overrides::ClashGuardOverridesPatch,
};
use nyanpasu_migration::modules::clash_config::ClashConfigFormat;
use nyanpasu_state_engine::{PersistentStateManager, ReplaceIfVersionResult, VersionedState};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use struct_patch::Patch;
use tokio_util::sync::CancellationToken;

/// Snapshot of the saved Clash configuration domain, not live Clash runtime API state.
#[derive(Debug, Clone)]
pub struct ClashConfigSnapshot {
    pub state: ClashConfig,
    /// The engine version published before this owner answered.
    pub version: nyanpasu_state_engine::Version,
    /// Whether this commit changed an input consumed by the runtime.
    pub reaches_runtime: bool,
    pub(crate) operation_id: Option<OperationId>,
}

impl ClashConfigSnapshot {
    pub(crate) fn from_versioned(versioned: &VersionedState<ClashConfig>) -> Self {
        Self {
            reaches_runtime: false,
            operation_id: None,
            state: versioned.state.clone(),
            version: versioned.version,
        }
    }
}

pub struct ClashConfigActorArgs {
    pub(crate) mutations: MutationCoordinator,
    pub manager: PersistentStateManager<ClashConfig, ClashConfigFormat>,
    /// Once cancelled, every write is refused.
    pub shutdown: CancellationToken,
}

pub struct ClashConfigActorState {
    mutations: MutationCoordinator,
    manager: PersistentStateManager<ClashConfig, ClashConfigFormat>,
    shutdown: CancellationToken,
    outcomes: OwnerOutcomes,
}

#[derive(Debug)]
#[allow(dead_code)]
pub enum ClashConfigActorMessage {
    Patch {
        patch: ClashConfigPatch,
        attribution: Attribution,
        reply: RpcReplyPort<Result<ClashConfigSnapshot, ConfigError>>,
    },
    PatchOverrides {
        patch: ClashGuardOverridesPatch,
        attribution: Attribution,
        reply: RpcReplyPort<Result<ClashConfigSnapshot, ConfigError>>,
    },
    Validate {
        state: ClashConfig,
        expected: nyanpasu_state_engine::Version,
        reply: RpcReplyPort<Result<(), ConfigError>>,
    },
    Replace {
        state: ClashConfig,
        expected: Option<nyanpasu_state_engine::Version>,
        attribution: Attribution,
        reply: RpcReplyPort<Result<ClashConfigSnapshot, ConfigError>>,
    },
}

/// Actor-owned persistent Clash configuration. Runtime Clash API state stays in the core/API path.
pub struct ClashConfigActor;

impl ClashConfigActor {
    async fn patch(
        state: &mut ClashConfigActorState,
        patch: ClashConfigPatch,
        attribution: Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        let mut next = state.manager.snapshot_handle().load().state.clone();
        next.apply(patch);
        Self::commit(state, next, attribution).await
    }

    /// Decides `next` and reports the outcome before anyone hears of it,
    /// so the record follows this owner's order whatever its callers do.
    async fn commit(
        state: &mut ClashConfigActorState,
        next: ClashConfig,
        attribution: Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        let before = state.manager.snapshot_handle().load().state.clone();
        let result = Self::decide(state, next, attribution).await;
        if state.mutations.ensure_ready().is_ok() {
            let record = state.mutations.outcomes();
            match &result {
                Ok(snapshot) => state.outcomes.committed(
                    record.as_ref(),
                    attribution,
                    TraySetting::changed_clash(&before, &snapshot.state),
                    snapshot.version,
                ),
                Err(error) => state.outcomes.failed(
                    record.as_ref(),
                    attribution,
                    state.manager.snapshot_handle().load().version,
                    error,
                    error.candidate_snapshot_id(),
                ),
            }
        }
        result
    }

    fn snapshot(state: &ClashConfigActorState) -> ClashConfigSnapshot {
        ClashConfigSnapshot::from_versioned(&state.manager.snapshot_handle().load())
    }

    async fn validate(
        state: &ClashConfigActorState,
        next: &ClashConfig,
    ) -> Result<(bool, CheckPass), ConfigError> {
        state.mutations.ensure_ready()?;
        let current = state.manager.snapshot_handle().load();
        let reaches_runtime = impact::reaches_runtime(&current.state, next, &[]);
        let gate = state.mutations.runtime();
        let pass = if reaches_runtime {
            gate.check(RuntimeCandidate {
                background: None,
                change: DomainChange::Clash {
                    candidate: std::sync::Arc::new(next.clone()),
                },
                staged: Default::default(),
            })
            .await
            .map_err(|error| ConfigError::runtime_check_failure(ConfigDomain::Clash, error))?
        } else {
            CheckPass::default()
        };
        Ok((reaches_runtime, pass))
    }

    async fn decide(
        state: &mut ClashConfigActorState,
        next: ClashConfig,
        attribution: crate::state::mutation::ports::Attribution,
    ) -> Result<ClashConfigSnapshot, ConfigError> {
        let version = state.manager.snapshot_handle().load().version;
        let (reaches_runtime, pass) = Self::validate(state, &next).await?;
        let operation_id = reaches_runtime.then(OperationId::generate);
        let gate = state.mutations.runtime();
        let result = state.manager.replace_if_version(version, next).await;
        match result {
            Ok(ReplaceIfVersionResult::Replaced) => {
                let mut snapshot = Self::snapshot(state);
                state
                    .mutations
                    .effects()
                    .clash_committed(attribution, (&snapshot.state).into());
                snapshot.reaches_runtime = reaches_runtime;
                snapshot.operation_id = operation_id;
                if reaches_runtime {
                    gate.committed(ConfigDomain::Clash, snapshot.version);
                }
                Ok(snapshot)
            }
            Ok(ReplaceIfVersionResult::Conflict { actual_version }) => Err(pass
                .keep_for(ConfigError::VersionConflict {
                    domain: ConfigDomain::Clash,
                    expected: *version.as_ref(),
                    actual: *actual_version.as_ref(),
                    candidate_snapshot_id: None,
                })
                .await),
            Err(error) => Err(pass
                .keep_for(ConfigError::commit_failure(ConfigDomain::Clash, error))
                .await),
        }
    }
}

impl Actor for ClashConfigActor {
    type Msg = ClashConfigActorMessage;
    type State = ClashConfigActorState;
    type Arguments = ClashConfigActorArgs;

    async fn pre_start(
        &self,
        _myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        Ok(ClashConfigActorState {
            mutations: args.mutations,
            manager: args.manager,
            shutdown: args.shutdown,
            outcomes: OwnerOutcomes::default(),
        })
    }

    async fn handle(
        &self,
        _myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            ClashConfigActorMessage::Validate {
                state: next,
                expected,
                reply,
            } => {
                let actual = state.manager.snapshot_handle().load().version;
                let result = if state.shutdown.is_cancelled() {
                    ShuttingDownSnafu {
                        domain: ConfigDomain::Clash,
                    }
                    .fail()
                } else if actual != expected {
                    Err(ConfigError::VersionConflict {
                        domain: ConfigDomain::Clash,
                        expected: *expected.as_ref(),
                        actual: *actual.as_ref(),
                        candidate_snapshot_id: None,
                    })
                } else {
                    Self::validate(state, &next).await.map(|_| ())
                };
                let _ = reply.send(result);
            }
            ClashConfigActorMessage::Patch { reply, .. }
            | ClashConfigActorMessage::PatchOverrides { reply, .. }
            | ClashConfigActorMessage::Replace { reply, .. }
                if state.shutdown.is_cancelled() =>
            {
                let _ = reply.send(
                    ShuttingDownSnafu {
                        domain: ConfigDomain::Clash,
                    }
                    .fail(),
                );
            }
            ClashConfigActorMessage::Patch {
                patch,
                attribution,
                reply,
            } => {
                let _ = reply.send(Self::patch(state, patch, attribution).await);
            }
            ClashConfigActorMessage::PatchOverrides {
                patch,
                attribution,
                reply,
            } => {
                let mut next = state.manager.snapshot_handle().load().state.clone();
                next.overrides.apply(patch);
                let _ = reply.send(Self::commit(state, next, attribution).await);
            }
            ClashConfigActorMessage::Replace {
                state: next,
                expected,
                attribution,
                reply,
            } => {
                let actual = state.manager.snapshot_handle().load().version;
                let result = match expected {
                    Some(expected) if expected != actual => Err(ConfigError::VersionConflict {
                        domain: ConfigDomain::Clash,
                        expected: *expected.as_ref(),
                        actual: *actual.as_ref(),
                        candidate_snapshot_id: None,
                    }),
                    _ => Self::commit(state, next, attribution).await,
                };
                let _ = reply.send(result);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
