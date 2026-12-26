//! Consume sanitized control facts at publication, before watch coalescing.
//! Timers are keyed by incident and invalidated on handoff or recovery.

use std::time::Duration;

use nyanpasu_runtime_values::{
    activity::{
        ActivityAction as Action, ActivityMessage as Text, ActivitySource as Source,
        NoticeKey as Key, Severity, UnixMs,
    },
    core_status::{EndpointConnectivity, ServiceHostStatus, ServicePhase},
    execution_host::ExecutionHost,
    observation::{CoreStateSummary as Core, StopReasonKind},
};
use ractor::ActorRef;
use tokio::task::AbortHandle;

use super::{
    ActivityReporter, Fact, NoticeFact,
    actor::{Message, Observation},
    model::Log,
};
use crate::actor_v2::{CoreStatusProjection, StatusObserver};

pub(super) enum Input {
    Core {
        generation: u64,
        connected: bool,
        degraded: bool,
        local: bool,
        state: Option<Core>,
        healthy: Option<bool>,
    },
    Service(ServicePhase),
    Mode(bool),
}

impl StatusObserver<CoreStatusProjection> for ActivityReporter {
    fn published(&self, value: &CoreStatusProjection) {
        let snapshot = value.snapshot.as_ref();
        self.report(Observation::Runtime(Input::Core {
            generation: value.generation,
            connected: matches!(value.connectivity, EndpointConnectivity::Connected),
            degraded: matches!(value.connectivity, EndpointConnectivity::Degraded { .. }),
            local: value.host == ExecutionHost::Local,
            state: snapshot.and_then(|s| s.state.as_ref().map(Core::from)),
            healthy: snapshot.and_then(|s| s.healthy),
        }));
    }
}

impl StatusObserver<ServiceHostStatus> for ActivityReporter {
    fn published(&self, value: &ServiceHostStatus) {
        self.report(Observation::Runtime(Input::Service(value.phase)));
    }
}

impl ActivityReporter {
    pub(in crate::client) fn service_mode(&self, enabled: bool) {
        self.report(Observation::Runtime(Input::Mode(enabled)));
    }
}

impl NoticeFact {
    pub(super) fn new(
        key: Key,
        source: Source,
        severity: Severity,
        message: Text,
        actions: Vec<Action>,
    ) -> Self {
        Self {
            key,
            source,
            severity,
            message,
            actions,
            count: 1,
            busy: false,
            silent: false,
            task_id: None,
            detail: None,
        }
    }
}

struct Pending {
    fact: NoticeFact,
    generation: u64,
    handle: AbortHandle,
}
impl Drop for Pending {
    fn drop(&mut self) {
        self.handle.abort()
    }
}

#[derive(Default)]
pub(super) struct Runtime {
    generation: Option<u64>,
    local_running: bool,
    service: Option<ServicePhase>,
    mode: bool,
    next_timer: u64,
    pending: Vec<Pending>,
}

impl Runtime {
    fn cancel(&mut self, key: &Key) {
        self.pending.retain(|timer| timer.fact.key != *key)
    }

    fn delay(&mut self, actor: &ActorRef<Message>, log: &Log, fact: NoticeFact, seconds: u64) {
        self.pending
            .retain(|t| t.fact.key != fact.key || t.fact.message == fact.message);
        if self.pending.iter().any(|t| t.fact.key == fact.key)
            || log
                .full
                .notices
                .iter()
                .any(|n| n.key == fact.key && n.message == fact.message)
        {
            return;
        }
        self.next_timer += 1;
        let generation = self.next_timer;
        let handle = actor
            .send_after(Duration::from_secs(seconds), move || {
                Message::Deadline(generation)
            })
            .abort_handle();
        self.pending.push(Pending {
            fact,
            generation,
            handle,
        });
    }

    pub fn due(&mut self, generation: u64, log: &mut Log, now: UnixMs) {
        if let Some(index) = self
            .pending
            .iter()
            .position(|timer| timer.generation == generation)
        {
            let timer = self.pending.remove(index);
            log.apply(Fact::Active(timer.fact.clone()), now);
        }
    }

    pub fn observe(&mut self, input: Input, actor: &ActorRef<Message>, log: &mut Log, now: UnixMs) {
        match input {
            Input::Mode(mode) => self.mode = mode,
            Input::Service(phase) => self.service = Some(phase),
            Input::Core {
                generation,
                connected,
                degraded,
                local,
                state,
                healthy,
            } => {
                if self.generation.replace(generation) != Some(generation) {
                    self.cancel(&Key::CoreHealth);
                    self.cancel(&Key::ServiceConnection);
                }
                let running = connected && matches!(state, Some(Core::Running { .. }));
                self.local_running = running && local;
                if degraded {
                    self.delay(
                        actor,
                        log,
                        NoticeFact::new(
                            Key::ServiceConnection,
                            Source::Service,
                            Severity::Error,
                            Text::HostLost,
                            vec![Action::Service],
                        ),
                        5,
                    );
                } else {
                    self.cancel(&Key::ServiceConnection);
                    log.apply(
                        Fact::Resolve {
                            key: Key::ServiceConnection,
                            recovered: None,
                        },
                        now,
                    );
                }
                if running && healthy == Some(false) {
                    self.delay(
                        actor,
                        log,
                        NoticeFact::new(
                            Key::CoreHealth,
                            Source::Core,
                            Severity::Warning,
                            Text::Unresponsive,
                            vec![Action::Channel, Action::Restart],
                        ),
                        15,
                    );
                } else {
                    self.cancel(&Key::CoreHealth);
                    log.apply(
                        Fact::Resolve {
                            key: Key::CoreHealth,
                            recovered: None,
                        },
                        now,
                    );
                }
                if connected {
                    if let Some(state) = state {
                        apply_core(state, log, now)
                    }
                } else if !degraded {
                    log.apply(
                        Fact::Resolve {
                            key: Key::CoreRuntime,
                            recovered: None,
                        },
                        now,
                    );
                }
            }
        }
        let key = Key::ServiceHost;
        let message = match self.service {
            Some(ServicePhase::Exhausted) => Text::ServiceExhausted,
            Some(ServicePhase::Incompatible) if self.mode => Text::ServiceIncompatible,
            // The preference is saved before the core moves, so a local core is only
            // a fallback once it stays local.
            _ if self.mode && self.local_running => {
                self.delay(
                    actor,
                    log,
                    NoticeFact::new(
                        key,
                        Source::Service,
                        Severity::Warning,
                        Text::ServiceFallback,
                        vec![Action::Service],
                    ),
                    5,
                );
                return;
            }
            Some(ServicePhase::Restarting) => {
                self.delay(
                    actor,
                    log,
                    NoticeFact {
                        busy: true,
                        ..NoticeFact::new(
                            key,
                            Source::Service,
                            Severity::Info,
                            Text::ServiceBusy,
                            vec![Action::Service],
                        )
                    },
                    5,
                );
                return;
            }
            phase => {
                self.cancel(&key);
                let recovered = (phase == Some(ServicePhase::Ready)).then_some(Text::ServiceReady);
                log.apply(Fact::Resolve { key, recovered }, now);
                return;
            }
        };
        self.cancel(&key);
        let (severity, actions) = if message == Text::ServiceExhausted {
            (Severity::Error, vec![Action::Logs, Action::Service])
        } else {
            (Severity::Warning, vec![Action::Service])
        };
        log.apply(
            Fact::Active(NoticeFact::new(
                key,
                Source::Service,
                severity,
                message,
                actions,
            )),
            now,
        );
    }
}

fn apply_core(state: Core, log: &mut Log, now: UnixMs) {
    let key = Key::CoreRuntime;
    let current = log.full.notices.iter().find(|n| n.key == key);
    let fact = match state {
        Core::Restarting { attempt, .. } => Fact::Active(NoticeFact {
            busy: true,
            count: attempt,
            ..NoticeFact::new(
                key,
                Source::Core,
                Severity::Warning,
                Text::Restarting { attempt },
                vec![Action::Logs],
            )
        }),
        Core::Stopped {
            reason_kind: Some(StopReasonKind::Error),
            ..
        } => {
            // A stopped error does not prove the retry budget was exhausted.
            Fact::Active(NoticeFact::new(
                key,
                Source::Core,
                Severity::Error,
                Text::Crashed,
                vec![Action::Logs, Action::Restart],
            ))
        }
        Core::Running { .. } => Fact::Resolve {
            key,
            recovered: Some(Text::Recovered {
                attempts: current.map_or(0, |n| n.count),
            }),
        },
        Core::Starting { .. } if current.is_some() => Fact::Active(NoticeFact {
            busy: true,
            ..NoticeFact::new(
                key,
                Source::Core,
                Severity::Warning,
                Text::RestartRequested,
                vec![],
            )
        }),
        Core::Starting { .. } => return,
        Core::Stopped { .. } | Core::Switching { .. } | Core::Stopping { .. } => Fact::Resolve {
            key,
            recovered: None,
        },
    };
    log.apply(fact, now);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::activity::{ActivityArgs, ActivityLogClient, Producer};
    use nyanpasu_runtime_values::activity::{Epoch, HistoryItem, Revision};
    use tokio_util::{sync::CancellationToken, task::TaskTracker};

    #[test]
    fn error_after_restarts_is_one_crash_without_claiming_exhaustion() {
        let mut log = Log::new(Epoch("epoch".into()), true);
        apply_core(
            Core::Restarting {
                epoch: 1,
                attempt: 1,
            },
            &mut log,
            UnixMs(1),
        );
        let id = log.full.notices[0].id.clone();
        apply_core(
            Core::Restarting {
                epoch: 2,
                attempt: 2,
            },
            &mut log,
            UnixMs(2),
        );
        let stopped = Core::Stopped {
            has_reason: true,
            reason_kind: Some(StopReasonKind::Error),
        };
        apply_core(stopped.clone(), &mut log, UnixMs(3));
        log.commit().unwrap();
        apply_core(stopped, &mut log, UnixMs(4));
        assert!(log.commit().is_none());
        assert_eq!(log.full.notices.len(), 1);
        assert_eq!(log.full.notices[0].id, id);
        assert_eq!(log.full.notices[0].message, Text::Crashed);
        apply_core(Core::Running { epoch: 3 }, &mut log, UnixMs(5));
        assert!(log.full.notices.is_empty());
        assert!(
            matches!(&log.full.history[0].item,HistoryItem::Notice{notice} if notice.id==id && notice.message==Text::Recovered{attempts:2})
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_core_moving_to_the_service_is_not_a_fallback() {
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let client = ActivityLogClient::spawn(
            ActivityArgs {
                shutdown: shutdown.clone(),
                events: None,
                notifications: None,
                notifications_enabled: false,
            },
            &tasks,
        )
        .await
        .unwrap();
        let core = client.reporter(Producer::Core);
        let running = |generation, local| {
            core.report(Observation::Runtime(Input::Core {
                generation,
                connected: true,
                degraded: false,
                local,
                state: Some(Core::Running { epoch: generation }),
                healthy: Some(true),
            }))
        };
        let messages = async || {
            let snapshot = client.call(Message::Snapshot).await.unwrap();
            snapshot
                .notices
                .into_iter()
                .map(|notice| notice.message)
                .collect::<Vec<_>>()
        };

        running(1, true);
        core.service_mode(true);
        assert_eq!(messages().await, []);
        running(2, false);
        messages().await;
        tokio::time::advance(Duration::from_secs(5)).await;
        tokio::task::yield_now().await;
        assert_eq!(messages().await, []);

        running(3, true);
        messages().await;
        tokio::time::advance(Duration::from_secs(5)).await;
        tokio::task::yield_now().await;
        assert_eq!(messages().await, [Text::ServiceFallback]);

        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }

    #[tokio::test(start_paused = true)]
    async fn health_deadline_is_not_extended_by_repeats_or_inherited_on_handoff() {
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let client = ActivityLogClient::spawn(
            ActivityArgs {
                shutdown: shutdown.clone(),
                events: None,
                notifications: None,
                notifications_enabled: false,
            },
            &tasks,
        )
        .await
        .unwrap();
        let core = client.reporter(Producer::Core);
        let running = |generation, healthy| {
            core.report(Observation::Runtime(Input::Core {
                generation,
                connected: true,
                degraded: false,
                local: false,
                state: Some(Core::Running { epoch: generation }),
                healthy: Some(healthy),
            }))
        };
        running(1, false);
        assert_eq!(
            client.call(Message::Snapshot).await.unwrap().revision,
            Revision(0)
        );
        tokio::time::advance(Duration::from_secs(12)).await;
        running(2, false);
        client.call(Message::Snapshot).await.unwrap();
        tokio::time::advance(Duration::from_secs(10)).await;
        running(2, false);
        assert!(
            client
                .call(Message::Snapshot)
                .await
                .unwrap()
                .notices
                .is_empty()
        );
        tokio::time::advance(Duration::from_secs(5)).await;
        tokio::task::yield_now().await;
        let snapshot = client.call(Message::Snapshot).await.unwrap();
        assert_eq!(snapshot.notices[0].message, Text::Unresponsive);
        running(2, true);
        assert!(
            client
                .call(Message::Snapshot)
                .await
                .unwrap()
                .notices
                .is_empty()
        );
        let degraded = CoreStatusProjection {
            generation: 3,
            host: ExecutionHost::Service,
            connectivity: EndpointConnectivity::Degraded {
                desired: ExecutionHost::Service,
                reason: "private endpoint".into(),
            },
            snapshot: None,
        };
        core.published(&degraded);
        assert!(
            client
                .call(Message::Snapshot)
                .await
                .unwrap()
                .notices
                .is_empty()
        );
        tokio::time::advance(Duration::from_secs(5)).await;
        tokio::task::yield_now().await;
        let snapshot = client.call(Message::Snapshot).await.unwrap();
        assert_eq!(snapshot.notices[0].message, Text::HostLost);
        assert!(
            !serde_json::to_string(&snapshot)
                .unwrap()
                .contains("private endpoint")
        );
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }
}
