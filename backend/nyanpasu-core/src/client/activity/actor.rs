//! Mailbox ordering and post-commit output for the activity journal.

use nyanpasu_runtime_values::activity::{
    ActivityReceipt, ActivitySnapshot, ActivitySummary, ClearReceipt, ClearRequest, Epoch,
    NoticeVersion, ReadThrough, RestoreReceipt, RestoreRequest, UndoId, UnixMs,
};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use tokio::{task::AbortHandle, time::Instant};

use super::{
    ActivityArgs, ActivityError, Fact, Producer,
    model::{Log, UNDO_TTL},
};

type Reply<T> = RpcReplyPort<Result<T, ActivityError>>;

pub(super) enum Observation {
    Cycle(super::Cycle),
    Configuration(super::configuration::Input),
    Facts(Vec<Fact>),
    Runtime(super::runtime::Input),
}

pub(super) enum Message {
    Notifications(bool),
    Deadline(u64),
    Register {
        source: Producer,
        instance: String,
    },
    Observe {
        source: Producer,
        instance: String,
        sequence: u64,
        observation: Observation,
    },
    Validate(
        nyanpasu_runtime_values::activity::ActionRequest,
        super::TaskCommand,
        Reply<u64>,
    ),
    Snapshot(Reply<ActivitySnapshot>),
    Summary(Reply<ActivitySummary>),
    Read(ReadThrough, Reply<ActivityReceipt>),
    Dismiss(NoticeVersion, Reply<ActivityReceipt>),
    Clear(String, ClearRequest, Reply<ClearReceipt>),
    Restore(String, RestoreRequest, Reply<RestoreReceipt>),
    Expire(UndoId),
}

pub(super) struct ActivityActor;
pub(super) struct State {
    sync: super::synchronization::SyncRun,
    configuration: super::configuration::Configuration,
    args: ActivityArgs,
    log: Log,
    runtime: super::runtime::Runtime,
    expiry: Option<AbortHandle>,
}

impl State {
    fn publish(&mut self) {
        let Some(batch) = self.log.commit() else {
            return;
        };
        if let Some(events) = &self.args.events
            && events.publish(&batch).is_err()
        {
            tracing::warn!(target:"nyanpasu::activity",revision=batch.full.revision.0,outcome="event_failed");
        }
        if let Some(notifications) = &self.args.notifications
            && notifications.changed(&batch.full).is_err()
        {
            tracing::warn!(target:"nyanpasu::activity",revision=batch.full.revision.0,outcome="notification_failed");
        }
    }

    fn reply<T: Send + 'static>(&mut self, reply: Reply<T>, result: Result<T, ActivityError>) {
        if let Err(error) = &result {
            tracing::warn!(target:"nyanpasu::activity",outcome=?error);
        }
        self.publish();
        let _ = reply.send(result);
    }

    fn cancel_expiry(&mut self) {
        if let Some(handle) = self.expiry.take() {
            handle.abort()
        }
    }
}

impl Actor for ActivityActor {
    type Msg = Message;
    type State = State;
    type Arguments = ActivityArgs;

    async fn pre_start(
        &self,
        _myself: ActorRef<Message>,
        args: ActivityArgs,
    ) -> Result<State, ActorProcessingErr> {
        Ok(State {
            sync: super::synchronization::SyncRun::default(),
            configuration: super::configuration::Configuration::default(),
            log: Log::new(Epoch(nanoid::nanoid!()), args.notifications_enabled),
            args,
            runtime: super::runtime::Runtime::default(),
            expiry: None,
        })
    }

    async fn handle(
        &self,
        myself: ActorRef<Message>,
        message: Message,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        if state.args.shutdown.is_cancelled() {
            return Ok(());
        }
        let now = UnixMs(jiff::Timestamp::now().as_millisecond());
        let log = &mut state.log;
        match message {
            Message::Register { source, instance } => log.register(source, instance),
            Message::Deadline(generation) => {
                state.runtime.due(generation, log, now);
                state.publish();
            }
            Message::Observe {
                source,
                instance,
                sequence,
                observation,
            } => {
                if log.accept(source, &instance, sequence) {
                    match observation {
                        Observation::Cycle(cycle) => {
                            for fact in state.sync.facts(cycle) {
                                log.apply(fact, now)
                            }
                        }
                        Observation::Configuration(input) => {
                            state.configuration.apply(input, log, now)
                        }
                        Observation::Facts(facts) => {
                            for fact in facts {
                                log.apply(fact, now)
                            }
                        }
                        Observation::Runtime(input) => {
                            state.runtime.observe(input, &myself, log, now)
                        }
                    }
                    log.trim();
                    state.publish();
                }
            }
            Message::Validate(request, command, reply) => {
                let result = log.validate(&request, command);
                state.reply(reply, result);
            }
            Message::Notifications(enabled) => {
                if log.full.notifications_enabled != enabled {
                    log.full.notifications_enabled = enabled;
                    log.changes.push(
                        nyanpasu_runtime_values::activity::ActivityChange::Settings {
                            notifications_enabled: enabled,
                        },
                    );
                    state.publish();
                }
            }
            Message::Snapshot(reply) => {
                let _ = reply.send(Ok(log.full.clone()));
            }
            Message::Summary(reply) => {
                let _ = reply.send(Ok(log.summary.snapshot.clone()));
            }
            Message::Read(request, reply) => {
                let result = log.read(request);
                state.reply(reply, result);
            }
            Message::Dismiss(request, reply) => {
                let result = log.dismiss(request);
                state.reply(reply, result);
            }
            Message::Clear(owner, request, reply) => {
                let result = log.clear(owner, request, now, Instant::now());
                if let Ok(ClearReceipt {
                    undo_id: Some(id), ..
                }) = &result
                {
                    let id = id.clone();
                    state.cancel_expiry();
                    state.expiry = Some(
                        myself
                            .send_after(UNDO_TTL, move || Message::Expire(id))
                            .abort_handle(),
                    );
                }
                state.reply(reply, result);
            }
            Message::Restore(owner, request, reply) => {
                let result = log.restore(&owner, request, Instant::now());
                if result.is_ok() {
                    state.cancel_expiry()
                }
                state.reply(reply, result);
            }
            Message::Expire(id) => {
                if log.undo.as_ref().is_some_and(|u| u.id == id) {
                    log.undo = None;
                    log.summary.expire();
                }
            }
        }
        Ok(())
    }

    async fn post_stop(
        &self,
        _myself: ActorRef<Message>,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        state.cancel_expiry();
        Ok(())
    }
}
