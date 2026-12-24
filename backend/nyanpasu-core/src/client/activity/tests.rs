use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use nyanpasu_runtime_values::activity::{
    ActivityChange, ActivityDelta, ActivityMessage, ActivitySource, ActivitySummaryChange,
    ClearRequest, Epoch, HistoryItem, HistoryVersion, NoticeKey, NoticeVersion, Origin, Progress,
    ReadThrough, RestoreRequest, Revision, RunRef, Severity, TaskId, TaskStatus, TaskStep, UnixMs,
};
use tokio::time::Instant;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::{
    ActivityArgs, ActivityError, ActivityEventSink, ActivityLogClient, ActivityNotificationSink,
    CommittedActivity, Fact, NoticeFact, Producer, PublishFailure, TaskFact, TaskUpdate,
    actor::Message,
    model::{CAPACITY, Log, UNDO_TTL},
};

fn log() -> Log {
    Log::new(Epoch("epoch".into()), true)
}

fn restart(count: u32) -> NoticeFact {
    NoticeFact {
        key: NoticeKey::CoreRuntime,
        source: ActivitySource::Core,
        severity: Severity::Warning,
        message: ActivityMessage::Restarting { attempt: count },
        count,
        busy: true,
        silent: false,
        actions: vec![],
        task_id: None,
        detail: None,
    }
}

fn recovered() -> Fact {
    Fact::Resolve {
        key: NoticeKey::CoreRuntime,
        recovered: Some(ActivityMessage::Recovered { attempts: 2 }),
    }
}

fn selection(log: &Log) -> ClearRequest {
    ClearRequest {
        epoch: log.full.epoch.clone(),
        items: log
            .full
            .history
            .iter()
            .map(|row| HistoryVersion {
                id: row.id.clone(),
                revision: row.revision,
            })
            .collect(),
    }
}

#[test]
fn dismissal_survives_counts_but_not_escalation_or_recurrence() {
    let mut log = log();
    log.apply(Fact::Active(restart(1)), UnixMs(9));
    log.commit().unwrap();
    let first = log.full.notices[0].clone();
    let request = NoticeVersion {
        epoch: log.full.epoch.clone(),
        id: first.id.clone(),
        revision: first.revision,
    };
    log.dismiss(request.clone()).unwrap();
    assert!(log.commit().unwrap().summary.is_none());
    log.apply(Fact::Active(restart(2)), UnixMs(8));
    log.commit().unwrap();
    assert_eq!(log.full.dismissed, std::slice::from_ref(&request));
    assert_eq!(log.dismiss(request), Err(ActivityError::StaleTarget));
    log.apply(
        Fact::Active(NoticeFact {
            message: ActivityMessage::Crashed,
            busy: false,
            severity: Severity::Error,
            ..restart(1)
        }),
        UnixMs(7),
    );
    log.commit().unwrap();
    assert!(log.full.dismissed.is_empty());
    assert_eq!(log.full.notices.len(), 1);
    let current = &log.full.notices[0];
    assert_eq!(current.id, first.id);
    assert_eq!(current.first_at, UnixMs(9));
    assert_eq!(current.count, 2);
    let read = ReadThrough {
        epoch: log.full.epoch.clone(),
        through: log.full.revision,
    };
    log.read(read.clone()).unwrap();
    assert!(log.commit().unwrap().summary.is_none());
    assert!(!log.read(read).unwrap().changed);
    assert_eq!(
        log.read(ReadThrough {
            epoch: log.full.epoch.clone(),
            through: log.next()
        }),
        Err(ActivityError::InvalidSelection)
    );
    log.apply(recovered(), UnixMs(6));
    log.commit().unwrap();
    assert!(log.full.notices.is_empty());
    log.apply(Fact::Active(restart(1)), UnixMs(5));
    assert_ne!(log.full.notices[0].id, first.id);
}

#[test]
fn private_eviction_is_invisible_to_the_public_projection() {
    let mut log = log();
    log.apply(Fact::Archive(restart(1)), UnixMs(1));
    log.commit().unwrap();
    let public = log.summary.snapshot.clone();
    for i in 0..CAPACITY {
        log.apply(
            Fact::Archive(NoticeFact {
                key: NoticeKey::AppUpdate,
                source: ActivitySource::Update,
                message: ActivityMessage::UpdateFailed,
                ..restart(1)
            }),
            UnixMs(-(i as i64)),
        );
        log.trim();
        assert!(log.commit().unwrap().summary.is_none());
    }
    assert_eq!(log.full.history.len(), CAPACITY);
    assert_eq!(log.full.history[0].revision, Revision(2));
    assert_eq!(log.summary.snapshot, public);
}

#[test]
fn clear_is_versioned_and_undo_is_caller_bound_single_use_and_monotonic() {
    let mut log = log();
    let now = Instant::now();
    log.apply(Fact::Archive(restart(1)), UnixMs(40));
    log.commit().unwrap();
    let selected = selection(&log);
    log.apply(Fact::Archive(restart(2)), UnixMs(30));
    log.commit().unwrap();
    let cleared = log
        .clear("a".into(), selected.clone(), UnixMs(20), now)
        .unwrap();
    let request = RestoreRequest {
        epoch: cleared.epoch,
        undo_id: cleared.undo_id.unwrap(),
    };
    log.commit().unwrap();
    assert_eq!(log.full.history.len(), 1);
    assert_eq!(
        log.clear("a".into(), selected, UnixMs(20), now)
            .unwrap()
            .skipped,
        1
    );
    log.apply(Fact::Archive(restart(3)), UnixMs(10));
    log.commit().unwrap();
    assert_eq!(
        log.restore("b", request.clone(), now),
        Err(ActivityError::WrongOwner)
    );
    assert_eq!(
        log.restore("a", request.clone(), now).unwrap().restored_ids,
        cleared.removed_ids
    );
    log.commit().unwrap();
    assert_eq!(log.full.history.len(), 3);
    assert_eq!(log.summary.snapshot.history.len(), 3);
    assert_eq!(log.full.history[0].archived_at, UnixMs(40));
    assert_eq!(
        log.restore("a", request, now),
        Err(ActivityError::UndoExpired)
    );
    let clear = log
        .clear("a".into(), selection(&log), UnixMs(1), now)
        .unwrap();
    let expired = RestoreRequest {
        epoch: clear.epoch,
        undo_id: clear.undo_id.unwrap(),
    };
    assert_eq!(
        log.restore("a", expired, now + UNDO_TTL),
        Err(ActivityError::UndoExpired)
    );
}

fn task_update(status: TaskStatus) -> TaskUpdate {
    TaskUpdate {
        status,
        step: TaskStep::Downloading,
        title: ActivityMessage::CoreDownloading,
        progress: Progress::Indeterminate,
        actions: vec![],
        error: None,
    }
}

#[test]
fn commands_require_the_right_epoch_task_run_and_current_action() {
    use super::TaskCommand;
    use nyanpasu_runtime_values::activity::{ActionRequest, ActivityAction};

    let mut log = log();
    let task = TaskId("selected".into());
    let mut request = ActionRequest {
        epoch: log.full.epoch.clone(),
        task_id: task.clone(),
        expected_run: RunRef::AppUpdate { run: "7".into() },
    };
    log.apply(
        Fact::Task(TaskFact::Start {
            id: task.clone(),
            parent_id: None,
            run_ref: request.expected_run.clone(),
            source: ActivitySource::Update,
            origin: Origin::User,
            update: TaskUpdate {
                actions: vec![ActivityAction::Cancel { task: task.clone() }],
                ..task_update(TaskStatus::Running)
            },
        }),
        UnixMs(1),
    );
    assert_eq!(log.validate(&request, TaskCommand::Cancel), Ok(7));
    assert_eq!(
        log.validate(&request, TaskCommand::Retry),
        Err(ActivityError::StaleTarget)
    );
    request.expected_run = RunRef::AppUpdate { run: "8".into() };
    assert_eq!(
        log.validate(&request, TaskCommand::Cancel),
        Err(ActivityError::StaleTarget)
    );
    request.expected_run = RunRef::AppUpdate { run: "7".into() };
    log.apply(
        Fact::Task(TaskFact::Update {
            id: task.clone(),
            update: TaskUpdate {
                actions: vec![ActivityAction::Retry { task }],
                ..task_update(TaskStatus::Failed)
            },
        }),
        UnixMs(2),
    );
    assert_eq!(
        log.validate(&request, TaskCommand::Cancel),
        Err(ActivityError::StaleTarget)
    );
    assert_eq!(log.validate(&request, TaskCommand::Retry), Ok(7));
    request.epoch = Epoch("other".into());
    assert_eq!(
        log.validate(&request, TaskCommand::Retry),
        Err(ActivityError::EpochMismatch)
    );
}

#[test]
fn parent_archives_children_once_and_ignores_late_progress() {
    for last in [TaskStatus::Failed, TaskStatus::Cancelled] {
        let mut log = log();
        for id in ["parent", "a", "b"] {
            log.apply(
                Fact::Task(TaskFact::Start {
                    id: TaskId(id.into()),
                    parent_id: (id != "parent").then(|| TaskId("parent".into())),
                    run_ref: RunRef::Sync { run: id.into() },
                    source: ActivitySource::Sync,
                    origin: Origin::User,
                    update: task_update(TaskStatus::Running),
                }),
                UnixMs(1),
            );
            log.commit().unwrap();
        }
        for (id, status) in [("a", TaskStatus::Cancelled), ("b", last)] {
            log.apply(
                Fact::Task(TaskFact::Update {
                    id: TaskId(id.into()),
                    update: task_update(status),
                }),
                UnixMs(2),
            );
            log.commit().unwrap();
        }
        assert!(log.full.tasks.is_empty());
        let HistoryItem::Task { task, children } = &log.full.history[0].item else {
            panic!("missing parent")
        };
        assert_eq!(children.len(), 2);
        assert_eq!(task.status, last);
        log.apply(
            Fact::Task(TaskFact::Update {
                id: TaskId("b".into()),
                update: task_update(TaskStatus::Running),
            }),
            UnixMs(3),
        );
        assert!(log.commit().is_none());
    }
}

#[derive(Default)]
struct FailedEvents(AtomicUsize);
impl ActivityEventSink for FailedEvents {
    fn publish(&self, _batch: &CommittedActivity) -> Result<(), PublishFailure> {
        Err(PublishFailure)
    }
}
impl ActivityNotificationSink for FailedEvents {
    fn changed(&self, _delta: &ActivityDelta) -> Result<(), PublishFailure> {
        self.0.fetch_add(1, Ordering::Relaxed);
        Ok(())
    }
}

#[tokio::test(start_paused = true)]
async fn actor_rejects_old_sources_and_survives_output_failure() {
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let sink = Arc::new(FailedEvents::default());
    let client = ActivityLogClient::spawn(
        ActivityArgs {
            shutdown: shutdown.clone(),
            events: Some(sink.clone()),
            notifications: Some(sink.clone()),
            notifications_enabled: true,
        },
        &tasks,
    )
    .await
    .unwrap();
    let old = client.reporter(Producer::Core);
    let current = client.reporter(Producer::Core);
    current.observe(2, vec![Fact::Active(restart(2))]);
    current.observe(2, vec![recovered()]);
    current.observe(1, vec![recovered()]);
    current.observe(3, vec![Fact::Active(restart(2))]);
    old.observe(4, vec![recovered()]);
    let snapshot = client.call(Message::Snapshot).await.unwrap();
    assert_eq!(snapshot.revision, Revision(1));
    assert_eq!(snapshot.notices[0].count, 2);
    assert_eq!(sink.0.load(Ordering::Relaxed), 1);
    shutdown.cancel();
    assert_eq!(
        client.call(Message::Snapshot).await,
        Err(ActivityError::Unavailable)
    );
    tasks.close();
    tasks.wait().await;
}

#[test]
fn replay_matches_both_snapshots_across_update_and_resolution() {
    let mut log = log();
    let mut full = log.full.clone();
    let mut public = log.summary.snapshot.clone();
    for fact in [
        Fact::Active(restart(1)),
        Fact::Active(restart(2)),
        recovered(),
    ] {
        log.apply(fact, UnixMs(10));
        let batch = log.commit().unwrap();
        assert_eq!(batch.full.base_revision, full.revision);
        full.revision = batch.full.revision;
        for edit in batch.full.changes {
            match edit {
                ActivityChange::PutNotice { value } => {
                    full.notices.retain(|n| n.id != value.id);
                    full.notices.push(value)
                }
                ActivityChange::RemoveNotice { id } => full.notices.retain(|n| n.id != id),
                ActivityChange::PutHistory { value } => full.history.push(value),
                other => panic!("unexpected edit {other:?}"),
            }
        }
        let delta = batch.summary.unwrap();
        assert_eq!(delta.base_revision, public.revision);
        public.revision = delta.revision;
        for edit in delta.changes {
            match edit {
                ActivitySummaryChange::PutNotice { value } => {
                    public.notices.retain(|n| n.id != value.id);
                    public.notices.push(value)
                }
                ActivitySummaryChange::RemoveNotice { id } => public.notices.retain(|n| n.id != id),
                ActivitySummaryChange::PutHistory { value } => public.history.push(value),
                other => panic!("unexpected edit {other:?}"),
            }
        }
        assert_eq!(log.full, full);
        assert_eq!(log.summary.snapshot, public);
    }
}
