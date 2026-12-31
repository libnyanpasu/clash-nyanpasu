//! Desktop policy. A notification only contains an allowlisted class and count.
//! All state is scoped to a single log. Restoring an old row never starts a timer.

use super::{ActivityNotificationSink, PublishFailure};
use nyanpasu_runtime_values::activity::{
    ActivityChange, ActivityDelta, ActivityMessage as Text, ActivitySource, HistoryEntry,
    HistoryId, HistoryItem, Notice, OccurrenceId, Origin, Revision, Severity, TaskStatus,
};
use ractor::{Actor, ActorProcessingErr, ActorRef};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

const GROUP_DELAY: Duration = Duration::from_millis(800);
const LONG_TASK_MS: i64 = 10_000;

/// Only these templates can leave the application.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, strum::IntoStaticStr, strum::VariantArray)]
#[strum(serialize_all = "snake_case")]
pub enum NotificationClass {
    CoreBlocked,
    CoreStopped,
    Unresponsive,
    ServiceLost,
    ServiceFailed,
    RefreshFailed,
    ProxyFailed,
    SyncConflict,
    SyncFailed,
    UpdateFailed,
    TaskFinished,
}

/// No exception, profile name, URL or domain key may reach the desktop.
pub struct SystemNotice {
    pub class: NotificationClass,
    pub count: u32,
}

/// Unknown and unavailable are deliberately fail-closed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Availability {
    Visible,
    Hidden,
    Minimized,
    Absent,
    Unknown,
    Unsupported,
    Denied,
}

impl Availability {
    /// A visible but unfocused window counts as visible.
    pub fn hidden(self) -> bool {
        matches!(self, Self::Hidden | Self::Minimized | Self::Absent)
    }
}

/// Submission is not proof of display.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeliveryOutcome {
    Submitted,
    Suppressed,
    Unsupported,
    Denied,
    Failed,
}

/// Hosts recheck visibility, cancellation, permission and portable mode at delivery.
#[async_trait::async_trait]
pub trait OsNotificationPort: Send + Sync + 'static {
    /// Inspect the actual main window on the UI thread.
    async fn availability(&self) -> Availability;
    /// Never show a dialog on failure.
    async fn show_if_hidden(
        &self,
        notice: SystemNotice,
        revoked: CancellationToken,
    ) -> DeliveryOutcome;
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum Subject {
    Incident(OccurrenceId),
    History(HistoryId),
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Signature {
    class: NotificationClass,
    severity: Severity,
}
struct Candidate {
    subject: Subject,
    signature: Signature,
    revision: Revision,
    count: u32,
}

fn incident(notice: &Notice) -> Option<Candidate> {
    if notice.busy || notice.silent || notice.severity < Severity::Warning {
        return None;
    }
    let class = match notice.message {
        Text::Crashed | Text::Exhausted => NotificationClass::CoreStopped,
        Text::Unresponsive => NotificationClass::Unresponsive,
        Text::HostLost => NotificationClass::ServiceLost,
        Text::ServiceExhausted | Text::ServiceIncompatible | Text::ServiceFallback => {
            NotificationClass::ServiceFailed
        }
        Text::RefreshFailed => NotificationClass::RefreshFailed,
        Text::EffectBlocked { .. } | Text::GuardWriteFailed => NotificationClass::ProxyFailed,
        Text::SyncConflicts { .. } => NotificationClass::SyncConflict,
        Text::SyncFailed => NotificationClass::SyncFailed,
        Text::InstallFailed | Text::UpdateFailed | Text::UpdateBlocked { .. } => {
            NotificationClass::UpdateFailed
        }
        _ => return None,
    };
    Some(Candidate {
        subject: Subject::Incident(notice.id.clone()),
        signature: Signature {
            class,
            severity: notice.severity,
        },
        revision: notice.revision,
        count: notice.count,
    })
}

fn terminal(row: &HistoryEntry, revision: Revision) -> Option<Candidate> {
    if row.revision != revision {
        return None;
    }
    let HistoryItem::Task { task, .. } = &row.item else {
        return None;
    };
    if task.origin != Origin::User || task.parent_id.is_some() {
        return None;
    }
    let (class, severity) = match task.status {
        TaskStatus::Failed if task.title == Text::CoreDownloadFailed => {
            (NotificationClass::UpdateFailed, Severity::Error)
        }
        TaskStatus::Succeeded
            if task.finished_at?.0.saturating_sub(task.started_at.0) >= LONG_TASK_MS
                && (task.source == ActivitySource::Sync
                    || matches!(
                        task.title,
                        Text::CoreUpdated | Text::UpdateReady | Text::UpdateInstalled
                    )) =>
        {
            (NotificationClass::TaskFinished, Severity::Success)
        }
        _ => return None,
    };
    Some(Candidate {
        subject: Subject::History(row.id.clone()),
        revision,
        signature: Signature { class, severity },
        count: 1,
    })
}

struct Group {
    generation: u64,
    items: Vec<Candidate>,
    revoked: CancellationToken,
    submitted: bool,
}

impl Drop for Group {
    fn drop(&mut self) {
        self.revoked.cancel()
    }
}

#[derive(Default)]
struct Policy {
    live: bool,
    enabled: bool,
    generation: u64,
    seen: HashMap<Subject, Signature>,
    groups: HashMap<NotificationClass, Group>,
}

impl Policy {
    fn remove(&mut self, target: &Subject) {
        self.groups.retain(|_, group| {
            if group.submitted
                && group
                    .items
                    .iter()
                    .any(|candidate| candidate.subject == *target)
            {
                return false;
            }
            group.items.retain(|candidate| candidate.subject != *target);
            !group.items.is_empty()
        });
    }

    fn observe(&mut self, change: &ActivityChange, revision: Revision) -> Option<Candidate> {
        let (subject, candidate) = match change {
            ActivityChange::Settings {
                notifications_enabled,
            } => {
                self.enabled = *notifications_enabled;
                if !self.enabled {
                    self.groups.clear()
                }
                return None;
            }
            ActivityChange::View {
                read_through,
                dismissed,
            } => {
                self.groups.retain(|_, group| {
                    let before = group.items.len();
                    group.items.retain(|item| {
                        item.revision > *read_through
                            && !dismissed
                                .iter()
                                .any(|d| item.subject == Subject::Incident(d.id.clone()))
                    });
                    !group.items.is_empty() && (!group.submitted || group.items.len() == before)
                });
                tracing::debug!(
                    target: "nyanpasu::activity",
                    gate = "G4", outcome = "view_changed", revision = revision.0
                );
                return None;
            }
            ActivityChange::RemoveNotice { id } => (Subject::Incident(id.clone()), None),
            ActivityChange::RemoveHistory { id } => (Subject::History(id.clone()), None),
            ActivityChange::PutNotice { value } => {
                (Subject::Incident(value.id.clone()), incident(value))
            }
            ActivityChange::PutHistory { value } => (
                Subject::History(value.id.clone()),
                terminal(value, revision),
            ),
            ActivityChange::Invalidate
            | ActivityChange::PutTask { .. }
            | ActivityChange::RemoveTask { .. } => {
                tracing::trace!(
                    target: "nyanpasu::activity",
                    gate = "G2", outcome = "suppressed", reason = "nonterminal"
                );
                return None;
            }
        };
        let Some(candidate) = candidate else {
            self.remove(&subject);
            if matches!(
                change,
                ActivityChange::RemoveNotice { .. } | ActivityChange::RemoveHistory { .. }
            ) {
                self.seen.remove(&subject);
            }
            tracing::trace!(
                target: "nyanpasu::activity",
                gate = "G3", outcome = "suppressed", reason = "ineligible"
            );
            return None;
        };
        let previous = self.seen.insert(subject.clone(), candidate.signature);
        if !self.live || !self.enabled {
            tracing::debug!(
                target: "nyanpasu::activity",
                gate = "G1", outcome = "suppressed", live = self.live, enabled = self.enabled
            );
            return None;
        }
        if previous == Some(candidate.signature) {
            if let Some(item) = self
                .groups
                .get_mut(&candidate.signature.class)
                .and_then(|group| group.items.iter_mut().find(|item| item.subject == subject))
            {
                item.count = candidate.count;
                item.revision = candidate.revision;
            }
            tracing::debug!(
                target: "nyanpasu::activity",
                gate = "G4", outcome = "suppressed", reason = "duplicate"
            );
            return None;
        }
        if previous.is_some_and(|old| {
            old.class != candidate.signature.class
                || self.groups.get(&old.class).is_some_and(|g| g.submitted)
        }) {
            self.remove(&subject)
        }
        Some(candidate)
    }

    fn enqueue(&mut self, candidate: Candidate) -> Option<u64> {
        let class = candidate.signature.class;
        if let Some(group) = self.groups.get_mut(&class)
            && !group.submitted
        {
            group.items.retain(|item| item.subject != candidate.subject);
            group.items.push(candidate);
            tracing::debug!(
                target: "nyanpasu::activity",
                gate = "G5", outcome = "replaced", ?class
            );
            return None;
        }
        self.generation += 1;
        self.groups.insert(
            class,
            Group {
                generation: self.generation,
                items: vec![candidate],
                revoked: CancellationToken::new(),
                submitted: false,
            },
        );
        Some(self.generation)
    }
}

enum Message {
    Live,
    Changed(ActivityDelta),
    Due(NotificationClass, u64),
    Finished(NotificationClass, u64),
}
struct NotificationActor;
struct State {
    policy: Policy,
    port: Arc<dyn OsNotificationPort>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
}

impl Actor for NotificationActor {
    type Msg = Message;
    type State = State;
    type Arguments = State;
    async fn pre_start(
        &self,
        _: ActorRef<Message>,
        state: State,
    ) -> Result<State, ActorProcessingErr> {
        Ok(state)
    }
    async fn handle(
        &self,
        myself: ActorRef<Message>,
        message: Message,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        let policy = &mut state.policy;
        if state.shutdown.is_cancelled() {
            policy.groups.clear();
            return Ok(());
        }
        match message {
            Message::Live => policy.live = true,
            Message::Changed(delta) => {
                for change in &delta.changes {
                    let Some(candidate) = policy.observe(change, delta.revision) else {
                        continue;
                    };
                    let class = candidate.signature.class;
                    let availability = state.port.availability().await;
                    if !availability.hidden() {
                        policy.groups.clear();
                        tracing::debug!(
                            target: "nyanpasu::activity",
                            gate = "G5", outcome = "suppressed", reason = ?availability
                        );
                        continue;
                    }
                    if let Some(generation) = policy.enqueue(candidate) {
                        tracing::debug!(
                            target: "nyanpasu::activity",
                            gate = "G5", outcome = "queued", ?class, generation
                        );
                        let _timer =
                            myself.send_after(GROUP_DELAY, move || Message::Due(class, generation));
                    }
                }
            }
            Message::Due(class, generation) => {
                let Some(group) = policy
                    .groups
                    .get_mut(&class)
                    .filter(|g| g.generation == generation && !g.submitted)
                else {
                    tracing::debug!(
                        target: "nyanpasu::activity",
                        gate = "G6", outcome = "suppressed", reason = "stale"
                    );
                    return Ok(());
                };
                group.submitted = true;
                let count = group
                    .items
                    .iter()
                    .fold(0u32, |n, item| n.saturating_add(item.count));
                let revoked = group.revoked.clone();
                let port = state.port.clone();
                state.tasks.spawn(async move {
                    let availability = port.availability().await;
                    if revoked.is_cancelled() || !availability.hidden() {
                        tracing::debug!(
                            target: "nyanpasu::activity",
                            gate = "G7", outcome = "suppressed", reason = ?availability
                        );
                    } else {
                        let outcome = port
                            .show_if_hidden(SystemNotice { class, count }, revoked)
                            .await;
                        tracing::debug!(
                            target: "nyanpasu::activity",
                            gate = "G8", ?class, ?outcome
                        );
                    }
                    let _ = myself.cast(Message::Finished(class, generation));
                });
            }
            Message::Finished(class, generation) => {
                if policy
                    .groups
                    .get(&class)
                    .is_some_and(|g| g.generation == generation)
                {
                    policy.groups.remove(&class);
                }
            }
        }
        Ok(())
    }
}

/// Desktop-only policy owner. Activation follows successful host initialization.
pub struct NotificationClient(ActorRef<Message>);
impl NotificationClient {
    /// Start with delivery suppressed until the window registry is ready.
    pub async fn spawn(
        port: Arc<dyn OsNotificationPort>,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, ractor::SpawnErr> {
        let state = State {
            port,
            shutdown: shutdown.clone(),
            tasks: tasks.clone(),
            policy: Policy {
                enabled: true,
                ..Policy::default()
            },
        };
        let (actor, _handle) = Actor::spawn(None, NotificationActor, state).await?;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, actor.get_cell());
        Ok(Self(actor))
    }
    /// Only subsequent changes may generate candidates.
    pub fn activate(&self) {
        if self.0.cast(Message::Live).is_err() {
            tracing::warn!(
                target: "nyanpasu::activity",
                gate = "G1", outcome = "unavailable"
            )
        }
    }
}

impl ActivityNotificationSink for NotificationClient {
    fn changed(&self, delta: &ActivityDelta) -> Result<(), PublishFailure> {
        self.0
            .cast(Message::Changed(delta.clone()))
            .map_err(|_| PublishFailure)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_runtime_values::activity::{
        Epoch, NoticeKey, NoticeState, NoticeVersion, Progress, RunRef, Task, TaskId, TaskStep,
        UnixMs,
    };

    fn alert(id: &str, revision: u64, message: Text) -> ActivityChange {
        ActivityChange::PutNotice {
            value: Notice {
                id: OccurrenceId(id.into()),
                key: NoticeKey::CoreRuntime,
                source: ActivitySource::Core,
                revision: Revision(revision),
                state: NoticeState::Active,
                severity: Severity::Error,
                message,
                count: 1,
                first_at: UnixMs(0),
                updated_at: UnixMs(0),
                task_id: None,
                persistent: true,
                busy: false,
                silent: false,
                actions: vec![],
                detail: None,
                version: None,
            },
        }
    }

    fn live() -> Policy {
        Policy {
            live: true,
            enabled: true,
            ..Policy::default()
        }
    }

    #[test]
    fn eligibility_suppresses_seed_restart_recovery_and_replay() {
        let mut policy = Policy {
            enabled: true,
            ..Policy::default()
        };
        let incident = alert("old", 1, Text::Crashed);
        assert!(policy.observe(&incident, Revision(1)).is_none());
        policy.live = true;
        assert!(policy.observe(&incident, Revision(2)).is_none());
        for message in [
            Text::Restarting { attempt: 2 },
            Text::Recovered { attempts: 2 },
            Text::ServiceBusy,
            Text::Synced,
        ] {
            assert!(
                policy
                    .observe(&alert("silent", 3, message), Revision(3))
                    .is_none()
            )
        }
        let task = Task {
            id: TaskId("t".into()),
            parent_id: None,
            run_ref: RunRef::Sync { run: "sync".into() },
            source: ActivitySource::Sync,
            origin: Origin::User,
            revision: Revision(4),
            status: TaskStatus::Succeeded,
            step: TaskStep::Synchronizing,
            title: Text::Synced,
            progress: Progress::Indeterminate,
            started_at: UnixMs(0),
            updated_at: UnixMs(10000),
            finished_at: Some(UnixMs(10000)),
            actions: vec![],
            error: None,
        };
        let mut row = HistoryEntry {
            id: HistoryId("h".into()),
            revision: Revision(4),
            archived_at: UnixMs(10000),
            item: HistoryItem::Task {
                task,
                children: vec![],
            },
        };
        assert!(terminal(&row, Revision(4)).is_some());
        assert!(terminal(&row, Revision(5)).is_none());
        if let HistoryItem::Task { task, .. } = &mut row.item {
            task.finished_at = Some(UnixMs(9999));
        }
        assert!(terminal(&row, Revision(4)).is_none());
    }

    #[test]
    fn one_deadline_per_group_and_view_changes_revoke_it() {
        let mut policy = live();
        let class = NotificationClass::RefreshFailed;
        for id in ["a", "b"] {
            let change = alert(id, 1, Text::RefreshFailed);
            let candidate = policy.observe(&change, Revision(1)).unwrap();
            assert_eq!(policy.enqueue(candidate).is_some(), id == "a");
            assert!(policy.observe(&change, Revision(2)).is_none());
        }
        let revoked = policy.groups[&class].revoked.clone();
        assert_eq!(policy.groups[&class].items.len(), 2);
        policy.observe(
            &ActivityChange::View {
                read_through: Revision(0),
                dismissed: vec![NoticeVersion {
                    epoch: Epoch("e".into()),
                    id: OccurrenceId("a".into()),
                    revision: Revision(1),
                }],
            },
            Revision(3),
        );
        assert_eq!(policy.groups[&class].items.len(), 1);
        policy.observe(
            &ActivityChange::View {
                read_through: Revision(1),
                dismissed: vec![],
            },
            Revision(4),
        );
        assert!(revoked.is_cancelled());
        assert!(policy.groups.is_empty());
    }

    struct FakePort {
        views: tokio::sync::mpsc::UnboundedSender<()>,
        submissions: tokio::sync::mpsc::UnboundedSender<NotificationClass>,
    }
    #[async_trait::async_trait]
    impl OsNotificationPort for FakePort {
        async fn availability(&self) -> Availability {
            self.views.send(()).unwrap();
            Availability::Absent
        }
        async fn show_if_hidden(
            &self,
            notice: SystemNotice,
            revoked: CancellationToken,
        ) -> DeliveryOutcome {
            assert!(!revoked.is_cancelled());
            self.submissions.send(notice.class).unwrap();
            DeliveryOutcome::Submitted
        }
    }

    #[tokio::test(start_paused = true)]
    async fn absent_window_allows_one_submission_and_disabling_cancels_the_next() {
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let (views, mut checked) = tokio::sync::mpsc::unbounded_channel();
        let (submissions, mut sent) = tokio::sync::mpsc::unbounded_channel();
        let client = NotificationClient::spawn(
            Arc::new(FakePort { views, submissions }),
            shutdown.clone(),
            &tasks,
        )
        .await
        .unwrap();
        client.activate();
        let send = |n, change| {
            client
                .changed(&ActivityDelta {
                    epoch: Epoch("test".into()),
                    base_revision: Revision(n - 1),
                    revision: Revision(n),
                    changes: vec![change],
                })
                .unwrap()
        };
        send(1, alert("first", 1, Text::Crashed));
        checked.recv().await.unwrap();
        tokio::time::advance(Duration::from_millis(799)).await;
        assert!(sent.try_recv().is_err());
        send(2, alert("first", 2, Text::Crashed));
        tokio::time::advance(Duration::from_millis(1)).await;
        assert_eq!(sent.recv().await, Some(NotificationClass::CoreStopped));
        checked.recv().await.unwrap();
        send(3, alert("second", 3, Text::Crashed));
        checked.recv().await.unwrap();
        send(
            4,
            ActivityChange::Settings {
                notifications_enabled: false,
            },
        );
        tokio::task::yield_now().await;
        tokio::time::advance(GROUP_DELAY).await;
        tokio::task::yield_now().await;
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
        assert!(sent.try_recv().is_err());
    }

    #[test]
    fn only_definitely_hidden_windows_are_eligible() {
        for view in [
            Availability::Absent,
            Availability::Minimized,
            Availability::Hidden,
        ] {
            assert!(view.hidden());
        }
        for view in [
            Availability::Visible,
            Availability::Denied,
            Availability::Unknown,
            Availability::Unsupported,
        ] {
            assert!(!view.hidden());
        }
    }
}
