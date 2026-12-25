use nyanpasu_config::{
    application::NavigationSection,
    state::{PersistentState, PersistentStatePatch},
};
use nyanpasu_state_engine::{PersistentStateManager, VersionedState};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use snafu::ResultExt as _;
use struct_patch::Patch;

use crate::state::config_error::{ConfigError, PersistSessionStateSnafu};

#[derive(Debug, Clone)]
pub struct SessionStateSnapshot {
    pub state: PersistentState,
    pub version: u64,
}

impl SessionStateSnapshot {
    pub(crate) fn from_versioned(versioned: &VersionedState<PersistentState>) -> Self {
        Self {
            state: versioned.state.clone(),
            version: *versioned.version.as_ref(),
        }
    }
}

pub struct SessionStateActorArgs {
    pub manager: PersistentStateManager<PersistentState>,
}

pub struct SessionStateActorState {
    manager: PersistentStateManager<PersistentState>,
}

#[derive(Debug)]
#[allow(dead_code)]
pub enum SessionStateActorMessage {
    SaveWindow {
        label: nyanpasu_config::state::window::WindowLabel,
        geometry: nyanpasu_config::state::window::WindowState,
        /// `None` for a queued save: nobody waits, so a failure is logged.
        reply: Option<RpcReplyPort<Result<SessionStateSnapshot, ConfigError>>>,
    },
    /// Records whether a page is in a window of its own. Nobody waits, so a
    /// failure is logged.
    SetSectionDetached {
        section: NavigationSection,
        detached: bool,
    },
    Patch {
        patch: PersistentStatePatch,
        reply: RpcReplyPort<Result<SessionStateSnapshot, ConfigError>>,
    },
    Replace {
        state: PersistentState,
        reply: RpcReplyPort<Result<SessionStateSnapshot, ConfigError>>,
    },
}

pub struct SessionStateActor;

impl SessionStateActor {
    fn snapshot(state: &SessionStateActorState) -> SessionStateSnapshot {
        SessionStateSnapshot::from_versioned(&state.manager.snapshot_handle().load())
    }

    async fn commit(
        state: &mut SessionStateActorState,
        next: PersistentState,
    ) -> Result<SessionStateSnapshot, ConfigError> {
        state
            .manager
            .upsert(next)
            .await
            .context(PersistSessionStateSnafu)?;
        Ok(Self::snapshot(state))
    }
}

impl Actor for SessionStateActor {
    type Msg = SessionStateActorMessage;
    type State = SessionStateActorState;
    type Arguments = SessionStateActorArgs;

    async fn pre_start(
        &self,
        _myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        Ok(SessionStateActorState {
            manager: args.manager,
        })
    }

    async fn handle(
        &self,
        _myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            SessionStateActorMessage::SaveWindow {
                label,
                mut geometry,
                reply,
            } => {
                let mut next = Self::snapshot(state).state;
                if geometry.maximized || geometry.fullscreen {
                    if let Some(previous) = next.window_state.get(&label) {
                        geometry.width = previous.width;
                        geometry.height = previous.height;
                        geometry.x = previous.x;
                        geometry.y = previous.y;
                    }
                }
                next.window_state.insert(label, geometry);
                let result = Self::commit(state, next).await;
                match reply {
                    Some(reply) => {
                        let _ = reply.send(result);
                    }
                    None => {
                        if let Err(error) = result {
                            tracing::warn!(
                                "failed to save window geometry: {}",
                                snafu::Report::from_error(error)
                            );
                        }
                    }
                }
            }
            SessionStateActorMessage::SetSectionDetached { section, detached } => {
                let mut next = Self::snapshot(state).state;
                let changed = if detached {
                    next.detached_sections.insert(section)
                } else {
                    next.detached_sections.remove(&section)
                };
                if changed && let Err(error) = Self::commit(state, next).await {
                    tracing::warn!(
                        ?section,
                        "failed to save the detached page: {}",
                        snafu::Report::from_error(error)
                    );
                }
            }
            SessionStateActorMessage::Patch { patch, reply } => {
                let result = async {
                    let mut next = state.manager.snapshot_handle().load().state.clone();
                    next.apply(patch);
                    Self::commit(state, next).await
                }
                .await;
                let _ = reply.send(result);
            }
            SessionStateActorMessage::Replace { state: next, reply } => {
                let _ = reply.send(Self::commit(state, next).await);
            }
        }
        Ok(())
    }
}
