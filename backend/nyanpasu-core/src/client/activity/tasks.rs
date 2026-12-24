//! Domain owners start a run explicitly. A progress frame can never resurrect it.

use nyanpasu_runtime_values::activity::{
    ActivityAction, ActivityChange, ActivityMessage, ActivitySource, DiagnosticCode, HistoryItem,
    Origin, Progress, RunRef, Task, TaskId, TaskStatus, TaskStep, UnixMs,
};

use super::model::Log;

/// Owners retain the same id and run reference until a terminal report.
pub enum TaskFact {
    Start {
        id: TaskId,
        parent_id: Option<TaskId>,
        run_ref: RunRef,
        source: ActivitySource,
        origin: Origin,
        update: TaskUpdate,
    },
    Update {
        id: TaskId,
        update: TaskUpdate,
    },
}

/// Only an owner may report completion. Bytes are advisory.
pub struct TaskUpdate {
    pub status: TaskStatus,
    pub step: TaskStep,
    pub title: ActivityMessage,
    pub progress: Progress,
    pub actions: Vec<ActivityAction>,
    pub error: Option<DiagnosticCode>,
}

fn terminal(status: TaskStatus) -> bool {
    matches!(
        status,
        TaskStatus::Succeeded | TaskStatus::Failed | TaskStatus::Cancelled
    )
}

pub(super) fn bytes(downloaded: u64, total: u64, speed: f64) -> Progress {
    use nyanpasu_runtime_values::activity::ByteCount;
    if total == 0
        || downloaded > total
        || !speed.is_finite()
        || speed < 0.
        || speed >= u64::MAX as f64
    {
        return Progress::Indeterminate;
    }
    Progress::Bytes {
        done: ByteCount(downloaded),
        total: ByteCount(total),
        per_second: (speed > 0.).then(|| ByteCount(speed.round() as u64)),
    }
}

fn progress(value: Progress) -> Progress {
    match value {
        Progress::Bytes { done, total, .. } if total.0 == 0 || done.0 > total.0 => {
            Progress::Indeterminate
        }
        Progress::Items {
            done,
            total,
            failed,
            cancelled,
        } if total == 0
            || u64::from(done) + u64::from(failed) + u64::from(cancelled) > u64::from(total) =>
        {
            Progress::Indeterminate
        }
        other => other,
    }
}

impl Log {
    pub(super) fn task(&mut self, fact: TaskFact, now: UnixMs) {
        let (index, mut value) = match fact {
            TaskFact::Start {
                id,
                parent_id,
                run_ref,
                source,
                origin,
                update,
            } => {
                if self
                    .full
                    .tasks
                    .iter()
                    .any(|t| t.id == id || t.run_ref == run_ref)
                {
                    return;
                }
                if let Some(parent) = &parent_id
                    && !self
                        .full
                        .tasks
                        .iter()
                        .any(|t| t.id == *parent && t.parent_id.is_none())
                {
                    return;
                }
                (
                    None,
                    Task {
                        id,
                        parent_id,
                        run_ref,
                        source,
                        origin,
                        revision: self.next(),
                        status: update.status,
                        step: update.step,
                        title: update.title,
                        progress: progress(update.progress),
                        started_at: now,
                        updated_at: now,
                        finished_at: None,
                        actions: update.actions,
                        error: update.error,
                    },
                )
            }
            TaskFact::Update { id, update } => {
                let Some(index) = self
                    .full
                    .tasks
                    .iter()
                    .position(|t| t.id == id && !terminal(t.status))
                else {
                    return;
                };
                let old = &self.full.tasks[index];
                if old.status == TaskStatus::Running && update.status == TaskStatus::Queued {
                    return;
                }
                let mut value = Task {
                    status: update.status,
                    step: update.step,
                    title: update.title,
                    progress: progress(update.progress),
                    actions: update.actions,
                    error: update.error,
                    ..old.clone()
                };
                if old == &value {
                    return;
                }
                value.updated_at = now;
                value.revision = self.next();
                (Some(index), value)
            }
        };
        value.actions.truncate(2);
        let done = terminal(value.status);
        if done {
            value.finished_at = Some(now)
        }
        let parent = value.parent_id.clone();
        let id = value.id.clone();
        tracing::debug!(target:"nyanpasu::activity",task_id=%id.0,source=?value.source,outcome=?value.status);
        if let Some(index) = index {
            self.full.tasks[index] = value.clone()
        } else {
            self.full.tasks.push(value.clone())
        }
        if !done || parent.is_some() {
            self.changes.push(ActivityChange::PutTask { value })
        }
        if let Some(parent) = parent {
            self.aggregate(&parent, now);
        } else if done {
            self.finish(&id, now);
        }
    }

    fn aggregate(&mut self, id: &TaskId, now: UnixMs) {
        let mut done = 0;
        let mut failed = 0;
        let mut cancelled = 0;
        let mut total = 0;
        for child in self
            .full
            .tasks
            .iter()
            .filter(|t| t.parent_id.as_ref() == Some(id))
        {
            total += 1;
            match child.status {
                TaskStatus::Succeeded => done += 1,
                TaskStatus::Failed => failed += 1,
                TaskStatus::Cancelled => cancelled += 1,
                TaskStatus::Queued | TaskStatus::Running => {}
            }
        }
        let revision = self.next();
        let Some(parent) = self.full.tasks.iter_mut().find(|t| t.id == *id) else {
            return;
        };
        if let Progress::Items {
            total: expected, ..
        } = parent.progress
        {
            total = total.max(expected)
        }
        parent.progress = Progress::Items {
            done,
            total,
            failed,
            cancelled,
        };
        parent.updated_at = now;
        parent.revision = revision;
        if done + failed + cancelled < total {
            self.changes.push(ActivityChange::PutTask {
                value: parent.clone(),
            });
            return;
        }
        parent.status = if failed > 0 {
            TaskStatus::Failed
        } else if cancelled > 0 {
            TaskStatus::Cancelled
        } else {
            TaskStatus::Succeeded
        };
        parent.finished_at = Some(now);
        parent.actions.clear();
        self.finish(id, now);
    }

    fn finish(&mut self, id: &TaskId, now: UnixMs) {
        let Some(index) = self.full.tasks.iter().position(|t| t.id == *id) else {
            return;
        };
        let task = self.full.tasks.remove(index);
        self.changes
            .push(ActivityChange::RemoveTask { id: id.clone() });
        let mut children = vec![];
        self.full.tasks.retain(|child| {
            if child.parent_id.as_ref() != Some(id) {
                return true;
            }
            children.push(child.clone());
            self.changes.push(ActivityChange::RemoveTask {
                id: child.id.clone(),
            });
            false
        });
        self.archive(HistoryItem::Task { task, children }, now);
    }
}
