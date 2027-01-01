//! Capture update identity before the update owner clears its operation.
//! A download followed immediately by installation stays one visible task.

use super::{ActivityReporter, Fact, NoticeFact, TaskFact, TaskUpdate, actor::Observation, tasks};
use nyanpasu_runtime_values::{
    activity::{
        ActivityAction as Action, ActivityMessage as Text, ActivitySource, DiagnosticCode,
        NoticeKey, Origin, Progress, RunRef, Severity, TaskId, TaskStatus as Status,
        TaskStep as Step,
    },
    app_update::{AppUpdatePhase as Phase, AppUpdateSnapshot},
};

pub(in crate::client) struct UpdateRun {
    id: u64,
    origin: Origin,
    step: Step,
    started: bool,
    finished: bool,
    install_after: bool,
}

impl UpdateRun {
    pub(in crate::client) fn new(
        id: u64,
        step: Step,
        automatic: bool,
        install_after: bool,
    ) -> Self {
        Self {
            id,
            origin: if automatic {
                Origin::Schedule
            } else {
                Origin::User
            },
            step,
            started: false,
            finished: false,
            install_after,
        }
    }
    pub(in crate::client) fn finished(&self) -> bool {
        self.finished
    }

    pub(in crate::client) fn resolve_block(reporter: Option<&ActivityReporter>) {
        if let Some(reporter) = reporter {
            reporter.report(Observation::Facts(vec![Fact::Resolve {
                key: NoticeKey::AppUpdate,
                recovered: None,
            }]));
        }
    }

    pub(in crate::client) fn continues_install(&self) -> bool {
        self.install_after && !self.finished
    }
    pub(in crate::client) fn can_retry(&self, id: u64) -> bool {
        self.id == id && self.finished && matches!(self.step, Step::Downloading | Step::Verifying)
    }

    pub(in crate::client) fn publish(
        &mut self,
        reporter: Option<&ActivityReporter>,
        snapshot: &AppUpdateSnapshot,
        in_flight: bool,
    ) {
        if self.finished {
            return;
        }
        let phase = snapshot.phase;
        if phase == Phase::Idle && in_flight {
            return;
        }
        if phase == Phase::Ready && snapshot.error.is_none() && self.install_after {
            return;
        }
        self.finished = !in_flight;
        let Some(reporter) = reporter else { return };
        let id = TaskId(format!("{}-{}", reporter.instance, self.id));
        let mut actions = vec![];
        let mut error = None;
        let mut facts = vec![];
        let (status, title) = match phase {
            Phase::Checking => (Status::Running, Text::UpdateChecking),
            Phase::Downloading | Phase::Verifying => {
                self.step = if phase == Phase::Downloading {
                    Step::Downloading
                } else {
                    Step::Verifying
                };
                actions.push(Action::Cancel { task: id.clone() });
                (Status::Running, Text::UpdateDownloading)
            }
            Phase::Cancelling => {
                self.step = Step::Cancelling;
                (Status::Running, Text::UpdateDownloading)
            }
            Phase::Installing => {
                self.step = Step::Installing;
                self.install_after = false;
                (Status::Running, Text::UpdateInstalling)
            }
            Phase::Idle if self.step == Step::Installing => {
                (Status::Succeeded, Text::UpdateInstalled)
            }
            Phase::Idle | Phase::Cancelled => (Status::Cancelled, Text::UpdateCancelled),
            Phase::Available => (Status::Succeeded, Text::UpdateAvailable),
            Phase::UpToDate => (Status::Succeeded, Text::UpToDate),
            Phase::Ready if snapshot.error.is_none() => {
                actions.push(Action::Install);
                (Status::Succeeded, Text::UpdateReady)
            }
            Phase::Ready | Phase::Failed => {
                let message = if let Some(reason) = snapshot.core_compatibility {
                    use nyanpasu_contracts::core_compat::BlockReason;
                    if !matches!(reason, BlockReason::InvalidPolicy | BlockReason::Busy) {
                        actions.push(Action::RepairCore);
                    }
                    Text::UpdateBlocked { reason }
                } else if self.step == Step::Installing {
                    error = Some(DiagnosticCode::InstallFailed);
                    Text::InstallFailed
                } else {
                    if self.can_retry(self.id) {
                        error = Some(DiagnosticCode::DownloadFailed);
                        actions.push(Action::Retry { task: id.clone() });
                    }
                    Text::UpdateFailed
                };
                if self.step != Step::Checking || snapshot.core_compatibility.is_some() {
                    actions.push(Action::Update);
                    facts.push(Fact::Active(NoticeFact {
                        task_id: Some(id.clone()),
                        detail: error,
                        ..NoticeFact::new(
                            NoticeKey::AppUpdate,
                            ActivitySource::Update,
                            Severity::Error,
                            message.clone(),
                            actions.clone(),
                        )
                    }));
                }
                (Status::Failed, message)
            }
        };
        if status == Status::Succeeded && (self.step != Step::Checking || phase == Phase::UpToDate)
        {
            facts.push(Fact::Resolve {
                key: NoticeKey::AppUpdate,
                recovered: None,
            });
        }
        let progress = if self.step == Step::Downloading {
            tasks::bytes(
                snapshot.downloaded,
                snapshot.total.unwrap_or_default(),
                snapshot.speed,
            )
        } else {
            Progress::Indeterminate
        };
        let update = TaskUpdate {
            status,
            step: self.step,
            title,
            progress,
            actions,
            error,
        };
        let task = if self.started {
            TaskFact::Update { id, update }
        } else {
            self.started = true;
            TaskFact::Start {
                id,
                parent_id: None,
                run_ref: RunRef::AppUpdate {
                    run: self.id.to_string(),
                },
                source: ActivitySource::Update,
                origin: self.origin,
                update,
            }
        };
        facts.push(Fact::Task(task));
        reporter.report(Observation::Facts(facts));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::activity::{ActivityArgs, ActivityLogClient, Producer, actor::Message};
    use nyanpasu_runtime_values::activity::HistoryItem;
    use tokio_util::{sync::CancellationToken, task::TaskTracker};

    #[tokio::test]
    async fn verified_download_continues_through_install_and_ready_with_error_is_failure() {
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let client = ActivityLogClient::spawn(
            ActivityArgs {
                shutdown: shutdown.clone(),
                events: None,
                notifications: None,
                notifications_enabled: true,
            },
            &tasks,
        )
        .await
        .unwrap();
        let reporter = client.reporter(Producer::AppUpdate);
        let mut run = UpdateRun::new(7, Step::Downloading, false, true);
        let mut snapshot = AppUpdateSnapshot {
            core_compatibility: None,
            revision: 1,
            phase: Phase::Downloading,
            release: None,
            downloaded: 12,
            total: Some(100),
            speed: 5.,
            source: None,
            error: None,
            last_checked_at: None,
            supported: true,
            endpoints: vec![],
        };
        run.publish(Some(&reporter), &snapshot, true);
        snapshot.phase = Phase::Verifying;
        run.publish(Some(&reporter), &snapshot, true);
        snapshot.phase = Phase::Ready;
        run.publish(Some(&reporter), &snapshot, false);
        let pending = client.call(Message::Snapshot).await.unwrap();
        assert_eq!(pending.tasks.len(), 1);
        assert!(pending.history.is_empty());
        snapshot.phase = Phase::Installing;
        run.publish(Some(&reporter), &snapshot, true);
        snapshot.phase = Phase::Ready;
        snapshot.error = Some("private path".into());
        run.publish(Some(&reporter), &snapshot, false);
        let log = client.call(Message::Snapshot).await.unwrap();
        assert_eq!(log.notices[0].message, Text::InstallFailed);
        assert!(log.tasks.is_empty());
        let HistoryItem::Task { task, .. } = &log.history[0].item else {
            panic!("expected the failed task")
        };
        assert_eq!(task.status, Status::Failed);
        assert_eq!(task.id, pending.tasks[0].id);
        assert_eq!(task.actions, vec![Action::Update]);
        assert!(!run.can_retry(7));
        assert!(
            !serde_json::to_string(&log)
                .unwrap()
                .contains("private path")
        );
        for (id, step) in [(8, Step::Checking), (9, Step::Downloading)] {
            let mut blocked = UpdateRun::new(id, step, false, false);
            let reason = nyanpasu_contracts::core_compat::BlockReason::TooOld;
            snapshot.phase = Phase::Failed;
            snapshot.core_compatibility = Some(reason);
            blocked.publish(Some(&reporter), &snapshot, false);
            let log = client.call(Message::Snapshot).await.unwrap();
            assert_eq!(log.notices[0].message, Text::UpdateBlocked { reason });
            assert_eq!(
                log.notices[0].actions,
                vec![Action::RepairCore, Action::Update]
            );
        }
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }
}
