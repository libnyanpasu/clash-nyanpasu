//! Copying planned files into the targets, verifying them, and undoing the copy.

use std::{
    io::{self, Read as _},
    sync::atomic::{AtomicBool, Ordering},
};

use camino::Utf8Path;
use nyanpasu_paths::Root;

use super::{
    DirMove, RelocationFailure,
    execute::{Event, Step},
    plan::CopyPlan,
};

/// Files that are compared byte by byte, not only by size: the stores whose loss the user
/// would notice first.
const COMPARED_FILES: &[(Root, &str)] = &[
    (Root::Data, nyanpasu_paths::STORAGE_DB),
    (Root::Data, nyanpasu_paths::SCRIPT_STORAGE_DB),
    (Root::Data, "jobs.redb"),
    (Root::Data, "sync/state.redb"),
];

/// The smallest change of the copied bytes worth an event.
const PROGRESS_STEP: u64 = 1024 * 1024;

/// Why a copy stopped before it finished.
#[derive(Debug)]
pub(crate) enum CopyStop {
    Cancelled,
    Failed(RelocationFailure),
}

/// Copies every plan, config first. Cancellation is checked between files.
pub(crate) fn copy(
    plans: &[CopyPlan],
    progress: &mut dyn FnMut(Event),
    cancel: &AtomicBool,
) -> Result<(), CopyStop> {
    let total: u64 = plans.iter().map(CopyPlan::bytes).sum();
    let mut copied = 0u64;
    let mut reported = 0u64;
    progress(Event::Bytes { copied, total });
    for plan in plans {
        progress(Event::Step(match plan.root {
            Root::Config => Step::CopyConfig,
            Root::Data => Step::CopyData,
        }));
        let failed = |path: &Utf8Path, error: &dyn std::fmt::Display| {
            CopyStop::Failed(RelocationFailure::Copy {
                path: path.to_owned(),
                message: error.to_string(),
            })
        };
        fs_err::create_dir_all(&plan.to).map_err(|error| failed(&plan.to, &error))?;
        for dir in &plan.dirs {
            let target = plan.to.join(dir);
            fs_err::create_dir(&target).map_err(|error| failed(&target, &error))?;
        }
        let options = fs_extra::file::CopyOptions::new();
        for file in &plan.files {
            if cancel.load(Ordering::Relaxed) {
                return Err(CopyStop::Cancelled);
            }
            progress(Event::File(plan.from.join(&file.relative)));
            let source = plan.from.join(&file.relative);
            let target = plan.to.join(&file.relative);
            let base = copied;
            fs_extra::file::copy_with_progress(&source, &target, &options, |transit| {
                let now = base + transit.copied_bytes;
                if now - reported >= PROGRESS_STEP {
                    reported = now;
                    progress(Event::Bytes { copied: now, total });
                }
            })
            .map_err(|error| failed(&source, &error))?;
            copied += file.len;
        }
    }
    progress(Event::Bytes { copied, total });
    Ok(())
}

/// Compares every copy with its original: sizes for all, bytes for the stores.
pub(crate) fn verify(
    plans: &[CopyPlan],
    progress: &mut dyn FnMut(Event),
) -> Result<(), RelocationFailure> {
    progress(Event::Step(Step::Verify));
    for plan in plans {
        for file in &plan.files {
            let target = plan.to.join(&file.relative);
            let mismatch = || RelocationFailure::Verify {
                path: target.clone(),
            };
            let len = fs_err::metadata(&target).map_err(|_| mismatch())?.len();
            if len != file.len {
                return Err(mismatch());
            }
            let compared = COMPARED_FILES.iter().any(|(root, relative)| {
                *root == plan.root && file.relative.as_str().replace('\\', "/") == *relative
            });
            if compared {
                progress(Event::File(target.clone()));
                let source = plan.from.join(&file.relative);
                if !same_bytes(&source, &target).unwrap_or(false) {
                    return Err(mismatch());
                }
            }
        }
    }
    Ok(())
}

fn same_bytes(left: &Utf8Path, right: &Utf8Path) -> io::Result<bool> {
    let mut left = io::BufReader::new(fs_err::File::open(left)?);
    let mut right = io::BufReader::new(fs_err::File::open(right)?);
    let mut left_buffer = vec![0u8; 64 * 1024];
    let mut right_buffer = vec![0u8; 64 * 1024];
    loop {
        let read = left.read(&mut left_buffer)?;
        if read == 0 {
            return Ok(right.read(&mut right_buffer[..1])? == 0);
        }
        right.read_exact(&mut right_buffer[..read])?;
        if left_buffer[..read] != right_buffer[..read] {
            return Ok(false);
        }
    }
}

/// Removes what `plan` put into its target and the directories the copy created above
/// it. Entries the plan does not name stay. Errors are logged: a rollback must get as far
/// as it can.
pub(crate) fn rollback(plan: &CopyPlan, dir_move: &DirMove) {
    for file in plan.files.iter().rev() {
        remove(&plan.to.join(&file.relative), |path| {
            fs_err::remove_file(path)
        });
    }
    for dir in plan.dirs.iter().rev() {
        remove(&plan.to.join(dir), |path| fs_err::remove_dir(path));
    }
    remove_created_dirs(&plan.to, &dir_move.existing_ancestor);
}

/// Removes `dir` and its empty parents below `existing_ancestor`, which existed before.
pub(crate) fn remove_created_dirs(dir: &Utf8Path, existing_ancestor: &Utf8Path) {
    if !dir.starts_with(existing_ancestor) {
        return;
    }
    for created in dir.ancestors() {
        if created == existing_ancestor {
            break;
        }
        match fs_err::remove_dir(created) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => break,
            Ok(()) => {}
        }
    }
}

fn remove(path: &Utf8Path, operation: fn(&Utf8Path) -> io::Result<()>) {
    match operation(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            tracing::warn!(%path, %error, "failed to roll back a relocated entry");
        }
        _ => {}
    }
}
