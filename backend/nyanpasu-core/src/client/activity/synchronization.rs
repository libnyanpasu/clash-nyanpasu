//! The outer owner decides when a run ends. An inner replan may revisit any phase.

use super::{ActivityReporter, Fact, NoticeFact, TaskFact, TaskUpdate, actor::Observation};
use nyanpasu_runtime_values::{
    activity::{
        ActivityAction as Action, ActivityMessage as Text, ActivitySource, DiagnosticCode,
        NoticeKey, Origin, Progress, RunRef, Severity, TaskId, TaskStatus as Status,
        TaskStep as Step,
    },
    sync::{SyncPhase, SyncStatus},
};

pub(crate) enum Cycle {
    Started(Origin),
    Progress(Step, Progress),
    Finished { failed: bool, conflicts: u32 },
}

impl ActivityReporter {
    pub(crate) fn cycle(&self, cycle: Cycle) {
        self.report(Observation::Cycle(cycle))
    }
    pub(crate) fn sync_progress(&self, status: &SyncStatus) {
        let step = match status.phase {
            SyncPhase::Idle => return,
            SyncPhase::Scanning | SyncPhase::Planning | SyncPhase::Fetching => Step::Checking,
            SyncPhase::Downloading => Step::Downloading,
            SyncPhase::Validating | SyncPhase::Confirming => Step::Verifying,
            SyncPhase::Snapshotting
            | SyncPhase::Applying
            | SyncPhase::Uploading
            | SyncPhase::Committing
            | SyncPhase::Finalizing => Step::Synchronizing,
        };
        let progress = status
            .progress
            .as_ref()
            .map_or(Progress::Indeterminate, |p| Progress::Items {
                done: p.done,
                total: p.total,
                failed: 0,
                cancelled: 0,
            });
        self.cycle(Cycle::Progress(step, progress));
    }
}

#[derive(Default)]
pub(super) struct SyncRun(Option<(TaskId, Origin)>);

impl SyncRun {
    pub fn facts(&mut self, cycle: Cycle) -> Vec<Fact> {
        let mut update = TaskUpdate {
            status: Status::Running,
            step: Step::Synchronizing,
            title: Text::Syncing,
            progress: Progress::Indeterminate,
            actions: vec![Action::Sync],
            error: None,
        };
        match cycle {
            Cycle::Started(origin) => {
                let run = nanoid::nanoid!();
                let id = TaskId(run.clone());
                self.0 = Some((id.clone(), origin));
                vec![Fact::Task(TaskFact::Start {
                    id,
                    parent_id: None,
                    run_ref: RunRef::Sync { run },
                    source: ActivitySource::Sync,
                    origin,
                    update,
                })]
            }
            Cycle::Progress(step, progress) => {
                let Some((id, _)) = &self.0 else {
                    return vec![];
                };
                vec![Fact::Task(TaskFact::Update {
                    id: id.clone(),
                    update: TaskUpdate {
                        step,
                        progress,
                        ..update
                    },
                })]
            }
            Cycle::Finished { failed, conflicts } => {
                let Some((id, origin)) = self.0.take() else {
                    return vec![];
                };
                let mut facts = vec![];
                let key = NoticeKey::SyncConfig;
                if conflicts > 0 || failed {
                    update.status = Status::Failed;
                    update.title = if conflicts > 0 {
                        Text::SyncConflicts { count: conflicts }
                    } else {
                        Text::SyncFailed
                    };
                    update.error = Some(DiagnosticCode::SyncFailed);
                    if conflicts > 0 || origin == Origin::Schedule {
                        let severity = if conflicts > 0 {
                            Severity::Warning
                        } else {
                            Severity::Error
                        };
                        facts.push(Fact::Active(NoticeFact {
                            count: conflicts.max(1),
                            task_id: Some(id.clone()),
                            ..NoticeFact::new(
                                key,
                                ActivitySource::Sync,
                                severity,
                                update.title.clone(),
                                vec![Action::Sync],
                            )
                        }));
                    }
                } else {
                    update.status = Status::Succeeded;
                    update.title = Text::Synced;
                    facts.push(Fact::Resolve {
                        key,
                        recovered: Some(Text::Synced),
                    });
                }
                facts.push(Fact::Task(TaskFact::Update { id, update }));
                facts
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replanning_keeps_the_run_and_only_automatic_failures_or_conflicts_prompt() {
        for (origin, conflicts, prompt) in [
            (Origin::User, 0, false),
            (Origin::Schedule, 0, true),
            (Origin::Resolution, 2, true),
        ] {
            let mut run = SyncRun::default();
            let start = run.facts(Cycle::Started(origin));
            let [Fact::Task(TaskFact::Start { id, .. })] = start.as_slice() else {
                panic!("expected start")
            };
            for step in [Step::Downloading, Step::Checking, Step::Downloading] {
                let facts = run.facts(Cycle::Progress(step, Progress::Indeterminate));
                assert!(
                    matches!(&facts[0],Fact::Task(TaskFact::Update{id:current,..}) if id==current)
                );
            }
            let finish = run.facts(Cycle::Finished {
                failed: true,
                conflicts,
            });
            assert_eq!(matches!(&finish[0], Fact::Active(_)), prompt);
            if conflicts > 0 {
                assert!(
                    matches!(&finish[0],Fact::Active(fact) if fact.message==Text::SyncConflicts{count:conflicts})
                );
            }
            assert!(
                matches!(finish.last(),Some(Fact::Task(TaskFact::Update{id:current,update})) if id==current && update.status==Status::Failed)
            );
            assert!(
                run.facts(Cycle::Progress(Step::Checking, Progress::Indeterminate))
                    .is_empty()
            );
        }
    }
}
