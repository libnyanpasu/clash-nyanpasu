//! Runs a scheduled storage relocation before any store opens, in the `relocate-storage`
//! child, and lets the launch continue with the directories it resolves afterwards.

use std::{
    fs::File,
    io,
    path::{Path, PathBuf},
    process::{Command, ExitStatus, Stdio},
};

use camino::Utf8Path;
use nyanpasu_paths::PathResolver;
use snafu::{ResultExt as _, Snafu};
use tauri::utils::platform::current_exe;

use crate::cmds::relocate::ChildResult;

#[derive(Debug, Snafu)]
pub(crate) enum RelocationError {
    #[snafu(display("failed to read the pending storage relocation"))]
    ReadPending {
        source: nyanpasu_migration::relocation::ExecuteError,
    },
    #[snafu(display("failed to locate the executable"))]
    LocateExecutable { source: io::Error },
    #[snafu(display("failed to open the relocation log {}", path.display()))]
    OpenLog { path: PathBuf, source: io::Error },
    #[snafu(display("failed to create the relocation result directory"))]
    CreateResultDirectory { source: io::Error },
    #[snafu(display("failed to run the relocation child"))]
    RunChild { source: io::Error },
}

/// How the relocation child ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Relocation {
    /// Nothing was scheduled and no cleanup was left; no child ran.
    NotPending,
    Finished(ChildResult),
    /// The child ended without writing a result. Whatever it did is in the files: the next
    /// discovery sees a committed switch, and the next launch rolls back an unfinished one.
    NoResult(ExitStatus),
}

/// Where the child's output goes: next to the temp files, since either root may move.
pub(crate) fn log_path(app_name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("{app_name}-storage-relocation.log"))
}

/// Runs the child when a relocation or its cleanup is pending, and waits for it.
pub(crate) fn run_pending_relocation(paths: &PathResolver) -> Result<Relocation, RelocationError> {
    if nyanpasu_migration::relocation::pending(paths)
        .context(ReadPendingSnafu)?
        .is_none()
    {
        return Ok(Relocation::NotPending);
    }
    let log = log_path(crate::host_paths::APP_NAME);
    let log_file = File::create(&log).context(OpenLogSnafu { path: log.clone() })?;
    let result_dir = tempfile::tempdir().context(CreateResultDirectorySnafu)?;
    let result_path = result_dir.path().join("result.json");
    let mut command = Command::new(current_exe().context(LocateExecutableSnafu)?);
    command
        .arg("relocate-storage")
        .arg("--result-file")
        .arg(&result_path)
        .arg("--log")
        .arg(&log);
    run_relocation_command(command, log_file, &result_path)
}

fn run_relocation_command(
    mut command: Command,
    log: File,
    result_path: &Path,
) -> Result<Relocation, RelocationError> {
    let stderr = log.try_clone().context(RunChildSnafu)?;
    let status = command
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(stderr)
        .status()
        .context(RunChildSnafu)?;
    Ok(match ChildResult::read(result_path) {
        Some(result) => Relocation::Finished(result),
        None => Relocation::NoResult(status),
    })
}

/// How the launch continues after a relocation, given the instance it holds now.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Resume<L> {
    /// Go on, holding this instance of the config dir, if any.
    Continue(Option<L>),
    /// Another process owns the new config dir and took this launch.
    HandedOff,
    /// Another process owns the new config dir but did not take this launch.
    Failed,
}

/// What claiming the new config dir gave.
#[derive(Debug)]
pub(crate) enum Claimed<L> {
    Primary(L),
    HandedOff,
    /// The claim failed; the launch goes on unprotected, as when the first claim fails.
    Unchecked,
    /// The owner of the new config dir did not take this launch.
    Failed,
}

/// The instance is identified by the config dir. When a relocation moved it, the new one is
/// claimed while the old one is still held, so no other launch can start in between, and
/// the old one is let go only afterwards. The new one first takes over the launches the old
/// one queued while the relocation ran.
pub(crate) fn hand_over<L>(
    held: Option<L>,
    before: &Utf8Path,
    after: &Utf8Path,
    claim: impl FnOnce() -> Claimed<L>,
    take_over: impl FnOnce(&mut L, L),
) -> Resume<L> {
    if before == after {
        return Resume::Continue(held);
    }
    match claim() {
        Claimed::Primary(mut instance) => {
            if let Some(held) = held {
                take_over(&mut instance, held);
            }
            Resume::Continue(Some(instance))
        }
        // Otherwise `held` is released on return, after the claim.
        Claimed::HandedOff => Resume::HandedOff,
        Claimed::Unchecked => Resume::Continue(None),
        Claimed::Failed => Resume::Failed,
    }
}

#[cfg(test)]
#[path = "relocation_tests.rs"]
mod tests;
