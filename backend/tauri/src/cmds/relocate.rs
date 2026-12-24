//! `relocate-storage`: runs a scheduled storage relocation, or the cleanup after one, with
//! its progress window. The relocation runs on a worker thread and the window on the main
//! thread; the startup parent waits for this process before opening any store.

use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
};

use camino::Utf8Path;
use clap::Args;
use nyanpasu_crash_reporter::{
    RelocationMove, RelocationPlan, RelocationProgress, RelocationRoot, RelocationStep,
    RelocationText, ReporterError,
};
use nyanpasu_migration::relocation::{
    self, Event, ExecuteError, FsVolumes, Outcome, Pending, Ports, RelocationFailure, Step,
};
use nyanpasu_paths::{PathResolver, Root};
use rust_i18n::t;
use serde::{Deserialize, Serialize};

use crate::adapters::legacy_config_dir::RegistryConfigDir;

#[derive(Debug, Args)]
pub struct RelocateOpts {
    /// Where to write how the run ended, for the startup parent.
    #[arg(long, hide = true)]
    result_file: Option<PathBuf>,
    /// The log the parent collects this process's output in, for the window's "View log".
    #[arg(long, hide = true)]
    log: Option<PathBuf>,
}

/// How a run ended, as the startup parent reads it from `--result-file`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ChildResult {
    Nothing,
    Relocated,
    Cancelled,
    Failed,
}

impl ChildResult {
    pub(crate) fn read(path: &Path) -> Option<Self> {
        let bytes = std::fs::read(path).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    fn write(self, path: &Path) -> std::io::Result<()> {
        std::fs::write(path, serde_json::to_vec(&self)?)
    }
}

pub fn parse(opts: &RelocateOpts, paths: &PathResolver) {
    // The parent collects stderr into the log.
    let _ = tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_ansi(false)
        .try_init();
    let result = run(
        paths,
        opts.log.clone(),
        nyanpasu_crash_reporter::show_relocation,
        |cancel, progress| {
            let legacy = RegistryConfigDir::new(crate::host_paths::APP_NAME);
            let ports = Ports {
                legacy: &legacy,
                volumes: &FsVolumes,
            };
            relocation::execute(paths, ports, progress, cancel)
        },
    );
    tracing::info!(?result, "storage relocation finished");
    if let Some(path) = &opts.result_file
        && let Err(error) = result.write(path)
    {
        eprintln!("failed to write the relocation result: {error}");
    }
}

/// Runs what is pending with `execute` on a worker thread while `show` presents it. A
/// window that cannot open leaves the run going without one.
fn run<S, E>(paths: &PathResolver, log: Option<PathBuf>, show: S, execute: E) -> ChildResult
where
    S: FnOnce(
        RelocationText,
        RelocationPlan,
        mpsc::Receiver<RelocationProgress>,
        mpsc::Sender<()>,
    ) -> Result<(), ReporterError>,
    E: FnOnce(&AtomicBool, &mut dyn FnMut(Event)) -> Result<Outcome, ExecuteError> + Send,
{
    let pending = match relocation::pending(paths) {
        Ok(Some(pending)) => pending,
        Ok(None) => return ChildResult::Nothing,
        Err(error) => {
            tracing::error!(error = %snafu::Report::from_error(&error), "cannot read the pending relocation");
            return ChildResult::Failed;
        }
    };
    let plan = window_plan(&pending, paths, log);
    let moves = plan.moves.clone();
    let (events, received) = mpsc::channel();
    let (cancel_sender, cancel_received) = mpsc::channel::<()>();
    let cancel = Arc::new(AtomicBool::new(false));
    std::thread::scope(|scope| {
        // Ends when the window, which owns the sender, is gone.
        let flag = cancel.clone();
        scope.spawn(move || {
            if cancel_received.recv().is_ok() {
                flag.store(true, Ordering::Relaxed);
            }
        });
        let worker = scope.spawn(move || {
            let mut progress = |event: Event| {
                let _ = events.send(progress_event(event, &moves));
            };
            let outcome = execute(&cancel, &mut progress);
            let (last, result) = last_event(&outcome);
            let _ = events.send(last);
            result
        });
        if let Err(error) = show(relocation_text(), plan, received, cancel_sender) {
            tracing::error!(error = %snafu::Report::from_error(&error), "the relocation window is unavailable");
        }
        match worker.join() {
            Ok(result) => result,
            Err(panic) => std::panic::resume_unwind(panic),
        }
    })
}

/// The moves and steps the window lists before the first event.
fn window_plan(pending: &Pending, paths: &PathResolver, log: Option<PathBuf>) -> RelocationPlan {
    let moves = match pending {
        Pending::Relocation(intent) => intent
            .moves
            .iter()
            .map(|dir_move| RelocationMove {
                root: window_root(dir_move.root),
                from: dir_move.from.clone().into_std_path_buf(),
                to: dir_move.to.clone().into_std_path_buf(),
            })
            .collect(),
        Pending::Cleanup(ledger) => ledger
            .sections
            .iter()
            .map(|section| RelocationMove {
                root: window_root(section.root),
                from: section.source.clone().into_std_path_buf(),
                to: paths
                    .location(section.root)
                    .path
                    .clone()
                    .into_std_path_buf(),
            })
            .collect(),
    };
    RelocationPlan {
        moves,
        steps: pending.steps().into_iter().map(window_step).collect(),
        log,
    }
}

fn window_root(root: Root) -> RelocationRoot {
    match root {
        Root::Config => RelocationRoot::Config,
        Root::Data => RelocationRoot::Data,
    }
}

fn window_step(step: Step) -> RelocationStep {
    match step {
        Step::CheckSpace => RelocationStep::CheckSpace,
        Step::CopyConfig => RelocationStep::CopyConfig,
        Step::CopyData => RelocationStep::CopyData,
        Step::Verify => RelocationStep::Verify,
        Step::Switch => RelocationStep::Switch,
        Step::Cleanup => RelocationStep::Cleanup,
    }
}

/// A file is shown relative to the directory of its move.
fn progress_event(event: Event, moves: &[RelocationMove]) -> RelocationProgress {
    match event {
        Event::Step(step) => RelocationProgress::Step(window_step(step)),
        Event::Bytes { copied, total } => RelocationProgress::Bytes {
            done: copied,
            total,
        },
        Event::File(path) => RelocationProgress::File(relative_file(&path, moves)),
    }
}

fn relative_file(path: &Utf8Path, moves: &[RelocationMove]) -> String {
    moves
        .iter()
        .flat_map(|dir_move| [&dir_move.from, &dir_move.to])
        .find_map(|dir| path.as_std_path().strip_prefix(dir).ok())
        .unwrap_or(path.as_std_path())
        .display()
        .to_string()
}

/// The window's last event, and the result for the parent. A cancelled run left
/// everything as it was, so the window just closes.
fn last_event(outcome: &Result<Outcome, ExecuteError>) -> (RelocationProgress, ChildResult) {
    match outcome {
        Ok(Outcome::Nothing) => (RelocationProgress::Finished, ChildResult::Nothing),
        Ok(Outcome::Relocated { .. }) => (RelocationProgress::Finished, ChildResult::Relocated),
        Ok(Outcome::Cancelled) => (RelocationProgress::Finished, ChildResult::Cancelled),
        Ok(Outcome::Failed(failure)) => (
            RelocationProgress::Failed {
                reason: failure_reason(failure),
                cleanup: match failure {
                    RelocationFailure::Stale => t!("dialog.relocation.unchanged"),
                    _ => t!("dialog.relocation.rolled_back"),
                }
                .into_owned(),
            },
            ChildResult::Failed,
        ),
        Err(error) => (
            RelocationProgress::Failed {
                reason: snafu::Report::from_error(error).to_string(),
                cleanup: t!("dialog.relocation.unchanged").into_owned(),
            },
            ChildResult::Failed,
        ),
    }
}

fn failure_reason(failure: &RelocationFailure) -> String {
    use nyanpasu_diagnose::report::format_bytes;
    match failure {
        RelocationFailure::InsufficientSpace { volume } => t!(
            "dialog.relocation.failure.insufficient_space",
            path = volume.path,
            required = format_bytes(volume.required),
            available = format_bytes(volume.available)
        ),
        RelocationFailure::TargetNotEmpty { path } => {
            t!("dialog.relocation.failure.target_not_empty", path = path)
        }
        RelocationFailure::Copy { path, message } => {
            t!(
                "dialog.relocation.failure.copy",
                path = path,
                message = message
            )
        }
        RelocationFailure::Verify { path } => t!("dialog.relocation.failure.verify", path = path),
        RelocationFailure::Commit { path, message } => {
            t!(
                "dialog.relocation.failure.commit",
                path = path,
                message = message
            )
        }
        RelocationFailure::Interrupted => t!("dialog.relocation.failure.interrupted"),
        RelocationFailure::Stale => t!("dialog.relocation.failure.stale"),
    }
    .into_owned()
}

fn relocation_text() -> RelocationText {
    RelocationText {
        language: rust_i18n::locale().to_string(),
        heading_config: t!("dialog.relocation.heading_config").into_owned(),
        heading_data: t!("dialog.relocation.heading_data").into_owned(),
        heading_both: t!("dialog.relocation.heading_both").into_owned(),
        config: t!("dialog.relocation.config").into_owned(),
        data: t!("dialog.relocation.data").into_owned(),
        check_space: t!("dialog.relocation.check_space").into_owned(),
        copy_config: t!("dialog.relocation.copy_config").into_owned(),
        copy_data: t!("dialog.relocation.copy_data").into_owned(),
        verify: t!("dialog.relocation.verify").into_owned(),
        switch: t!("dialog.relocation.switch").into_owned(),
        cleanup: t!("dialog.relocation.cleanup").into_owned(),
        cancel: t!("dialog.relocation.cancel").into_owned(),
        cancelling: t!("dialog.relocation.cancelling").into_owned(),
        no_cancel: t!("dialog.relocation.no_cancel").into_owned(),
        failed_heading: t!("dialog.relocation.failed_heading").into_owned(),
        reason: t!("dialog.relocation.reason").into_owned(),
        cleanup_done: t!("dialog.relocation.cleanup_done").into_owned(),
        interrupted: t!("dialog.relocation.interrupted").into_owned(),
        view_log: t!("dialog.relocation.view_log").into_owned(),
        continue_startup: t!("dialog.relocation.continue_startup").into_owned(),
        open_failed: t!("dialog.relocation.open_failed").into_owned(),
    }
}

#[cfg(test)]
#[path = "relocate_tests.rs"]
mod tests;
