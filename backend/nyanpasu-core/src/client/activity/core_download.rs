//! Correlate updater ids with activity tasks, including installations that outlive the page.
use super::{ActivityReporter, Fact, TaskFact, TaskUpdate, actor::Observation, tasks};
use nyanpasu_config::application::ClashCore;
use nyanpasu_runtime_values::activity::{
    ActivityMessage as Text, ActivitySource, DiagnosticCode, Origin, RunRef, TaskId,
    TaskStatus as Status, TaskStep as Step,
};
use nyanpasu_updater::{UpdaterObserver, UpdaterProgressState as State, UpdaterProgressSummary};

impl UpdaterObserver for ActivityReporter {
    fn changed(&self, core: ClashCore, summary: UpdaterProgressSummary) {
        let (status, step, title) = match summary.state {
            State::Idle => (Status::Queued, Step::Waiting, Text::CoreDownloading),
            State::Downloading => (Status::Running, Step::Downloading, Text::CoreDownloading),
            State::Decompressing => (Status::Running, Step::Decompressing, Text::CoreDownloading),
            State::Replacing => (Status::Running, Step::Replacing, Text::CoreDownloading),
            State::Restarting => (Status::Running, Step::Restarting, Text::CoreDownloading),
            State::Done => (Status::Succeeded, Step::Installing, Text::CoreUpdated),
            State::Failed => (Status::Failed, Step::Installing, Text::CoreDownloadFailed),
        };
        let id = TaskId(format!("{}-{}", self.instance, summary.id));
        let bytes = summary.downloader;
        let update = TaskUpdate {
            status,
            step,
            title,
            progress: tasks::bytes(bytes.downloaded, bytes.total, bytes.speed),
            actions: vec![],
            error: (status == Status::Failed).then_some(DiagnosticCode::DownloadFailed),
        };
        let task = if status == Status::Queued {
            TaskFact::Start {
                id,
                parent_id: None,
                run_ref: RunRef::CoreDownload {
                    updater_id: summary.id.to_string(),
                    core,
                },
                source: ActivitySource::Update,
                origin: Origin::User,
                update,
            }
        } else {
            TaskFact::Update { id, update }
        };
        self.report(Observation::Facts(vec![Fact::Task(task)]));
    }
}
