//! The journal and both projections are mutated in one mailbox turn.
//! A transaction publishes only the edits it made, never a diff of two snapshots.

use std::{collections::HashMap, mem, time::Duration};

use nyanpasu_runtime_values::activity::{
    ActivityAction, ActivityChange, ActivityDelta, ActivityMessage, ActivityReceipt,
    ActivitySnapshot, ActivitySource, ClearReceipt, ClearRequest, DiagnosticCode, Epoch,
    HistoryEntry, HistoryId, HistoryItem, Notice, NoticeKey, NoticeState, NoticeVersion,
    OccurrenceId, ReadThrough, RestoreReceipt, RestoreRequest, Revision, Severity, TaskId, UndoId,
    UnixMs,
};
use tokio::time::Instant;

use super::{ActivityError, CommittedActivity, summary::Projection, tasks::TaskFact};

pub(super) const CAPACITY: usize = 200;
pub(super) const UNDO_TTL: Duration = Duration::from_secs(60);

/// Independent serial producers. A replacement owner has a new instance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Producer {
    Core,
    Service,
    Mode,
    Profiles,
    Effects,
    Guard,
    Sync,
    AppUpdate,
    CoreDownload,
    Network,
}

/// A committed domain observation. Equality excludes delivery time and stream revision.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NoticeFact {
    pub key: NoticeKey,
    pub source: ActivitySource,
    pub severity: Severity,
    pub message: ActivityMessage,
    pub count: u32,
    pub busy: bool,
    pub silent: bool,
    pub actions: Vec<ActivityAction>,
    pub task_id: Option<TaskId>,
    pub detail: Option<DiagnosticCode>,
}

/// One producer may settle a task and its associated notice in the same transaction.
pub enum Fact {
    Active(NoticeFact),
    Archive(NoticeFact),
    Resolve {
        key: NoticeKey,
        recovered: Option<ActivityMessage>,
    },
    Task(TaskFact),
}

pub(super) struct Undo {
    pub id: UndoId,
    pub deadline: Instant,
    owner: String,
    pub rows: Vec<HistoryEntry>,
}

pub(super) struct Log {
    pub full: ActivitySnapshot,
    pub summary: Projection,
    pub undo: Option<Undo>,
    sources: HashMap<Producer, (String, u64)>,
    pub changes: Vec<ActivityChange>,
}

impl Log {
    pub fn new(epoch: Epoch, notifications_enabled: bool) -> Self {
        Self {
            summary: Projection::new(epoch.clone()),
            full: ActivitySnapshot {
                epoch,
                revision: Revision(0),
                notices: vec![],
                tasks: vec![],
                history: vec![],
                read_through: Revision(0),
                dismissed: vec![],
                notifications_enabled,
            },
            undo: None,
            sources: HashMap::new(),
            changes: vec![],
        }
    }

    pub fn register(&mut self, source: Producer, instance: String) {
        self.sources.insert(source, (instance, 0));
    }

    pub fn accept(&mut self, source: Producer, instance: &str, sequence: u64) -> bool {
        let Some((current, last)) = self.sources.get_mut(&source) else {
            return false;
        };
        if current != instance || sequence <= *last {
            tracing::trace!(target:"nyanpasu::activity",?source,outcome="stale");
            return false;
        }
        *last = sequence;
        true
    }

    pub fn next(&self) -> Revision {
        Revision(self.full.revision.0 + 1)
    }

    pub fn commit(&mut self) -> Option<CommittedActivity> {
        if self.changes.is_empty() {
            return None;
        }
        let base_revision = self.full.revision;
        self.full.revision = self.next();
        let full = ActivityDelta {
            epoch: self.full.epoch.clone(),
            base_revision,
            revision: self.full.revision,
            changes: mem::take(&mut self.changes),
        };
        tracing::debug!(target:"nyanpasu::activity",epoch=%full.epoch.0,revision=full.revision.0,outcome="committed");
        Some(CommittedActivity {
            full,
            summary: self.summary.commit(),
        })
    }

    pub fn apply(&mut self, fact: Fact, now: UnixMs) {
        match fact {
            Fact::Task(task) => self.task(task, now),
            Fact::Active(fact) => self.put(fact, now),
            Fact::Archive(fact) => {
                let mut notice = self.notice(fact, now);
                notice.persistent = false;
                notice.state = NoticeState::History;
                self.archive(HistoryItem::Notice { notice }, now);
            }
            Fact::Resolve { key, recovered } => {
                let Some(index) = self.full.notices.iter().position(|n| n.key == key) else {
                    return;
                };
                let mut notice = self.full.notices.remove(index);
                self.changes.push(ActivityChange::RemoveNotice {
                    id: notice.id.clone(),
                });
                self.forget_dismissal(&notice.id);
                notice.revision = self.next();
                notice.updated_at = now;
                notice.busy = false;
                notice.silent = true;
                notice.persistent = false;
                notice.actions.clear();
                notice.state = NoticeState::History;
                if let Some(message) = recovered {
                    notice.message = message;
                    notice.severity = Severity::Success;
                    notice.state = NoticeState::Resolved;
                }
                self.archive(HistoryItem::Notice { notice }, now);
            }
        }
    }

    fn notice(&self, fact: NoticeFact, now: UnixMs) -> Notice {
        Notice {
            id: OccurrenceId(nanoid::nanoid!()),
            key: fact.key,
            source: fact.source,
            revision: self.next(),
            state: NoticeState::Active,
            severity: fact.severity,
            message: fact.message,
            count: fact.count.max(1),
            first_at: now,
            updated_at: now,
            task_id: fact.task_id,
            persistent: true,
            busy: fact.busy,
            silent: fact.silent,
            actions: fact.actions.into_iter().take(2).collect(),
            detail: fact.detail,
            version: None,
        }
    }

    fn put(&mut self, fact: NoticeFact, now: UnixMs) {
        let mut value = self.notice(fact, now);
        if let Some(index) = self.full.notices.iter().position(|n| n.key == value.key) {
            let old = &self.full.notices[index];
            value.id = old.id.clone();
            value.first_at = old.first_at;
            value.count = value.count.max(old.count);
            value.updated_at = old.updated_at;
            value.revision = old.revision;
            if old == &value {
                return;
            }
            if old.severity < value.severity || old.busy != value.busy {
                self.forget_dismissal(&value.id);
            }
            value.updated_at = now;
            value.revision = self.next();
            self.full.notices[index] = value.clone();
        } else {
            self.full.notices.push(value.clone());
        }
        tracing::debug!(target:"nyanpasu::activity",occurrence_id=%value.id.0,notice_key=<&'static str>::from(&value.key),source=?value.source,outcome="active");
        self.summary.put(&value);
        self.changes.push(ActivityChange::PutNotice { value });
    }

    pub fn archive(&mut self, item: HistoryItem, now: UnixMs) {
        let value = HistoryEntry {
            id: HistoryId(nanoid::nanoid!()),
            revision: self.next(),
            archived_at: now,
            item,
        };
        if let HistoryItem::Notice { notice } = &value.item {
            self.summary.archive(&value.id, notice);
        }
        tracing::debug!(target:"nyanpasu::activity",revision=value.revision.0,outcome="archived");
        self.full.history.push(value.clone());
        self.changes.push(ActivityChange::PutHistory { value });
    }

    fn protected(notices: &[Notice], row: &HistoryEntry) -> bool {
        matches!(&row.item,HistoryItem::Task{task,..} if notices.iter().any(|n|n.task_id.as_ref()==Some(&task.id)))
    }

    pub fn trim(&mut self) -> Vec<HistoryId> {
        let mut evicted = vec![];
        let mut clearable = 0;
        for index in (0..self.full.history.len()).rev() {
            if Self::protected(&self.full.notices, &self.full.history[index]) {
                continue;
            }
            clearable += 1;
            if clearable > CAPACITY {
                let id = self.full.history.remove(index).id;
                tracing::debug!(target:"nyanpasu::activity",revision=self.next().0,outcome="evicted");
                self.changes
                    .push(ActivityChange::RemoveHistory { id: id.clone() });
                evicted.push(id);
            }
        }
        evicted
    }

    pub(super) fn validate(
        &self,
        request: &nyanpasu_runtime_values::activity::ActionRequest,
        command: super::TaskCommand,
    ) -> Result<u64, ActivityError> {
        use nyanpasu_runtime_values::activity::{ActivityAction, RunRef};
        self.check(&request.epoch)?;
        let id = &request.task_id;
        let task = match command {
            super::TaskCommand::Cancel => self.full.tasks.iter().find(|task| {
                task.id == *id
                    && task
                        .actions
                        .contains(&ActivityAction::Cancel { task: id.clone() })
            }),
            super::TaskCommand::Retry => self.full.history.iter().find_map(|row| match &row.item {
                HistoryItem::Task { task, .. }
                    if task.id == *id
                        && task
                            .actions
                            .contains(&ActivityAction::Retry { task: id.clone() }) =>
                {
                    Some(task)
                }
                _ => None,
            }),
        }
        .filter(|task| task.run_ref == request.expected_run)
        .ok_or(ActivityError::StaleTarget)?;
        let RunRef::AppUpdate { run } = &task.run_ref else {
            return Err(ActivityError::StaleTarget);
        };
        run.parse().map_err(|_| ActivityError::StaleTarget)
    }

    fn check(&self, epoch: &Epoch) -> Result<(), ActivityError> {
        if *epoch == self.full.epoch {
            Ok(())
        } else {
            Err(ActivityError::EpochMismatch)
        }
    }

    fn view(&mut self) {
        self.changes.push(ActivityChange::View {
            read_through: self.full.read_through,
            dismissed: self.full.dismissed.clone(),
        });
    }

    fn forget_dismissal(&mut self, id: &OccurrenceId) {
        let before = self.full.dismissed.len();
        self.full.dismissed.retain(|v| v.id != *id);
        if before != self.full.dismissed.len() {
            self.view()
        }
    }

    fn receipt(&self) -> ActivityReceipt {
        let changed = !self.changes.is_empty();
        ActivityReceipt {
            epoch: self.full.epoch.clone(),
            changed,
            revision: if changed {
                self.next()
            } else {
                self.full.revision
            },
        }
    }

    pub fn read(&mut self, request: ReadThrough) -> Result<ActivityReceipt, ActivityError> {
        self.check(&request.epoch)?;
        if request.through > self.full.revision {
            return Err(ActivityError::InvalidSelection);
        }
        if request.through > self.full.read_through {
            self.full.read_through = request.through;
            self.view();
        }
        Ok(self.receipt())
    }

    pub fn dismiss(&mut self, request: NoticeVersion) -> Result<ActivityReceipt, ActivityError> {
        self.check(&request.epoch)?;
        if !self
            .full
            .notices
            .iter()
            .any(|n| n.id == request.id && n.revision == request.revision)
        {
            return Err(ActivityError::StaleTarget);
        }
        if !self.full.dismissed.iter().any(|v| v.id == request.id) {
            self.full.dismissed.push(request);
            self.view();
        }
        Ok(self.receipt())
    }

    pub fn clear(
        &mut self,
        owner: String,
        request: ClearRequest,
        now: UnixMs,
        instant: Instant,
    ) -> Result<ClearReceipt, ActivityError> {
        self.check(&request.epoch)?;
        if request.items.len() > CAPACITY {
            return Err(ActivityError::InvalidSelection);
        }
        let mut rows = vec![];
        self.full.history.retain(|row| {
            if Self::protected(&self.full.notices, row)
                || !request
                    .items
                    .iter()
                    .any(|v| v.id == row.id && v.revision == row.revision)
            {
                return true;
            }
            rows.push(row.clone());
            self.changes
                .push(ActivityChange::RemoveHistory { id: row.id.clone() });
            false
        });
        let removed_ids: Vec<_> = rows.iter().map(|r| r.id.clone()).collect();
        let mut result = ClearReceipt {
            epoch: request.epoch,
            revision: self.receipt().revision,
            skipped: (request.items.len() - rows.len()) as u32,
            removed_ids,
            undo_id: None,
            expires_at: None,
        };
        if !rows.is_empty() {
            let id = UndoId(nanoid::nanoid!());
            result.undo_id = Some(id.clone());
            result.expires_at = Some(UnixMs(now.0 + UNDO_TTL.as_millis() as i64));
            self.summary.clear(&result.removed_ids);
            self.undo = Some(Undo {
                id,
                owner,
                rows,
                deadline: instant + UNDO_TTL,
            });
        }
        Ok(result)
    }

    pub fn restore(
        &mut self,
        owner: &str,
        request: RestoreRequest,
        now: Instant,
    ) -> Result<RestoreReceipt, ActivityError> {
        self.check(&request.epoch)?;
        let undo = self
            .undo
            .as_ref()
            .filter(|u| u.id == request.undo_id && u.deadline > now)
            .ok_or(ActivityError::UndoExpired)?;
        if undo.owner != owner {
            return Err(ActivityError::WrongOwner);
        }
        let rows = self.undo.take().expect("validated undo").rows;
        let total = rows.len();
        let mut restored_ids = vec![];
        for value in rows {
            if self
                .full
                .history
                .iter()
                .any(|current| current.id == value.id || same_day(current, &value))
            {
                continue;
            }
            restored_ids.push(value.id.clone());
            self.full.history.push(value.clone());
            self.changes.push(ActivityChange::PutHistory { value });
        }
        self.full.history.sort_by_key(|r| r.revision);
        let evicted_ids = self.trim();
        restored_ids.retain(|id| !evicted_ids.contains(id));
        self.summary.restore();
        Ok(RestoreReceipt {
            epoch: request.epoch,
            revision: self.receipt().revision,
            skipped: (total - restored_ids.len()) as u32,
            restored_ids,
            evicted_ids,
        })
    }
}

fn same_day(a: &HistoryEntry, b: &HistoryEntry) -> bool {
    matches!((&a.item,&b.item),(HistoryItem::Notice{notice:left},HistoryItem::Notice{notice:right})
        if matches!(left.key,NoticeKey::RefreshDay{..}) && left.key==right.key)
}
