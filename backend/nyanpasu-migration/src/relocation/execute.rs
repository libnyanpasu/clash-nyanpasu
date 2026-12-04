//! Carrying out a scheduled relocation on the next launch.

use std::sync::atomic::AtomicBool;

use camino::Utf8PathBuf;
use nyanpasu_paths::{PathResolver, Root};
use snafu::Snafu;

use super::{
    LegacyConfigDirStore, MoveMode, RelocationFailure, RelocationIntent, Volumes, check,
    cleanup::{self, CleanupLedger, CleanupOutcome, CleanupSection, LedgerError},
    commit,
    copy::{self, CopyStop},
    intent::{self, IntentError, IntentState},
    plan::{self, CopyPlan, Exclusions},
    space::{self, Demand},
};

/// A step of a relocation, in the order they run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    CheckSpace,
    CopyConfig,
    CopyData,
    Verify,
    Switch,
    Cleanup,
}

/// Progress of a relocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// A step started.
    Step(Step),
    /// Bytes copied so far, of all moved directories together.
    Bytes { copied: u64, total: u64 },
    /// The file being copied, verified or deleted.
    File(Utf8PathBuf),
}

/// What a launch has to do before opening any store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pending {
    /// A relocation to run, possibly after an interrupted attempt.
    Relocation(RelocationIntent),
    /// A committed relocation whose originals have not been deleted yet.
    Cleanup(CleanupLedger),
}

impl Pending {
    /// The steps the run goes through, for the progress window.
    pub fn steps(&self) -> Vec<Step> {
        match self {
            Self::Cleanup(_) => vec![Step::Cleanup],
            Self::Relocation(intent) => {
                let moved = |root: Root| {
                    intent
                        .dir_move(root)
                        .is_some_and(|dir_move| dir_move.mode == MoveMode::Move)
                };
                let copies = moved(Root::Config) || moved(Root::Data);
                let mut steps = Vec::new();
                if copies {
                    steps.push(Step::CheckSpace);
                }
                if moved(Root::Config) {
                    steps.push(Step::CopyConfig);
                }
                if moved(Root::Data) {
                    steps.push(Step::CopyData);
                }
                if copies {
                    steps.push(Step::Verify);
                }
                steps.push(Step::Switch);
                if copies {
                    steps.push(Step::Cleanup);
                }
                steps
            }
        }
    }
}

/// What a run reaches outside the directories.
#[derive(Clone, Copy)]
pub struct Ports<'a> {
    pub legacy: &'a dyn LegacyConfigDirStore,
    pub volumes: &'a dyn Volumes,
}

/// How a run ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// There was nothing to do.
    Nothing,
    /// The directories are at their new locations. The cleanup may have left originals,
    /// listed for a retry.
    Relocated { cleanup: CleanupOutcome },
    /// The user cancelled before the switch; nothing changed.
    Cancelled,
    /// Nothing changed; the failure is kept in the intent for the storage page.
    Failed(RelocationFailure),
}

#[derive(Debug, Snafu)]
pub enum ExecuteError {
    #[snafu(context(false), display("failed to access the relocation intent"))]
    Intent { source: IntentError },
    #[snafu(context(false), display("failed to access the cleanup ledger"))]
    Ledger { source: LedgerError },
}

/// Where a scheduled relocation stands, from the directories this launch resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Stage {
    /// Every directory is still at its old location.
    Uncommitted,
    /// Every directory is at its new location.
    Committed,
    /// Something else moved a directory meanwhile.
    Stale,
}

pub(crate) fn stage(intent: &RelocationIntent, paths: &PathResolver) -> Stage {
    let current = |root: Root| paths.location(root).path.as_path();
    if intent
        .moves
        .iter()
        .all(|dir_move| current(dir_move.root) == dir_move.from)
    {
        Stage::Uncommitted
    } else if intent
        .moves
        .iter()
        .all(|dir_move| current(dir_move.root) == dir_move.to)
    {
        Stage::Committed
    } else {
        Stage::Stale
    }
}

/// What this launch has to run before opening any store, if anything. A failed
/// relocation is not run again, and a cleanup that already ran once waits for a retry
/// from the storage page.
pub fn pending(paths: &PathResolver) -> Result<Option<Pending>, ExecuteError> {
    let config_dir = paths.app_config_dir();
    if let Some(intent) = intent::read_intent(config_dir)?
        && !matches!(intent.state, IntentState::Failed { .. })
    {
        return Ok(Some(Pending::Relocation(intent)));
    }
    Ok(cleanup::read_ledger(config_dir)?
        .filter(|ledger| !ledger.attempted)
        .map(Pending::Cleanup))
}

/// Runs what [`pending`] reports. `paths` are this launch's directories, resolved before
/// anything opened a store in them. Blocks until done; `cancel` is honoured until the
/// switch.
pub fn execute(
    paths: &PathResolver,
    ports: Ports<'_>,
    progress: &mut dyn FnMut(Event),
    cancel: &AtomicBool,
) -> Result<Outcome, ExecuteError> {
    let legacy = ports.legacy;
    let config_dir = paths.app_config_dir();
    let Some(mut intent) = intent::read_intent(config_dir)? else {
        if cleanup::read_ledger(config_dir)?.is_none() {
            return Ok(Outcome::Nothing);
        }
        // Committed by an earlier launch that stopped before deleting the originals.
        commit::finalize(paths, legacy);
        return Ok(Outcome::Relocated {
            cleanup: run_cleanup(paths, progress)?,
        });
    };
    let attempts = match &intent.state {
        IntentState::Failed { .. } => return Ok(Outcome::Nothing),
        IntentState::Pending => 0,
        IntentState::Interrupted { attempts } => *attempts,
    };
    match stage(&intent, paths) {
        Stage::Committed => {
            finish_commit(paths, legacy)?;
            Ok(Outcome::Relocated {
                cleanup: run_cleanup(paths, progress)?,
            })
        }
        Stage::Stale => fail(paths, intent, RelocationFailure::Stale),
        Stage::Uncommitted => {
            if attempts > 0 {
                roll_back(paths, &intent);
            }
            if attempts >= 2 {
                return fail(paths, intent, RelocationFailure::Interrupted);
            }
            // Recorded first: if this run dies, the next launch knows to roll back.
            intent.state = IntentState::Interrupted {
                attempts: attempts + 1,
            };
            intent::write_intent(config_dir, &intent)?;
            match run(paths, &intent, ports, progress, cancel) {
                Ok(()) => {
                    finish_commit(paths, legacy)?;
                    let cleanup =
                        if cleanup::read_ledger(&committed_config_dir(paths, &intent))?.is_some() {
                            run_cleanup_after(paths, &intent, progress)?
                        } else {
                            CleanupOutcome::default()
                        };
                    Ok(Outcome::Relocated { cleanup })
                }
                Err(CopyStop::Cancelled) => {
                    roll_back(paths, &intent);
                    intent::remove_intent(config_dir)?;
                    Ok(Outcome::Cancelled)
                }
                Err(CopyStop::Failed(failure)) => {
                    roll_back(paths, &intent);
                    fail(paths, intent, failure)
                }
            }
        }
    }
}

fn fail(
    paths: &PathResolver,
    mut intent: RelocationIntent,
    failure: RelocationFailure,
) -> Result<Outcome, ExecuteError> {
    intent.state = IntentState::Failed {
        failure: failure.clone(),
    };
    intent::write_intent(paths.app_config_dir(), &intent)?;
    Ok(Outcome::Failed(failure))
}

/// After the commit: tidy the registry and the location file, then drop the intent from
/// the old config dir, which this process still resolves.
fn finish_commit(
    paths: &PathResolver,
    legacy: &dyn LegacyConfigDirStore,
) -> Result<(), ExecuteError> {
    commit::finalize(paths, legacy);
    intent::remove_intent(paths.app_config_dir())?;
    Ok(())
}

fn committed_config_dir(paths: &PathResolver, intent: &RelocationIntent) -> Utf8PathBuf {
    intent
        .committed_dir(Root::Config, paths.app_config_dir())
        .to_owned()
}

/// The cleanup of a launch that resolved the new directories.
fn run_cleanup(
    paths: &PathResolver,
    progress: &mut dyn FnMut(Event),
) -> Result<CleanupOutcome, LedgerError> {
    cleanup::run_cleanup(
        paths.app_config_dir(),
        [paths.app_config_dir(), paths.app_data_dir()],
        progress,
    )
}

/// The cleanup right after this process committed: it still resolves the old directories.
fn run_cleanup_after(
    paths: &PathResolver,
    intent: &RelocationIntent,
    progress: &mut dyn FnMut(Event),
) -> Result<CleanupOutcome, LedgerError> {
    let config = committed_config_dir(paths, intent);
    let data = intent
        .committed_dir(Root::Data, paths.app_data_dir())
        .to_owned();
    cleanup::run_cleanup(&config, [&config, &data], progress)
}

/// The plans of the copied directories, config first.
fn plans(
    paths: &PathResolver,
    intent: &RelocationIntent,
) -> Result<Vec<CopyPlan>, RelocationFailure> {
    intent
        .moves
        .iter()
        // A directory already at its target is never copied onto itself, nor cleaned up.
        .filter(|dir_move| {
            dir_move.mode == MoveMode::Move && !check::same_dir(&dir_move.from, &dir_move.to)
        })
        .map(|dir_move| {
            let other = match dir_move.root {
                Root::Config => Root::Data,
                Root::Data => Root::Config,
            };
            let exclusions = Exclusions::new(
                dir_move.root,
                &paths.location(other).path,
                paths.location_file(),
            );
            plan::plan(dir_move, &exclusions).map_err(|error| RelocationFailure::Copy {
                path: dir_move.from.clone(),
                message: error.to_string(),
            })
        })
        .collect()
}

/// Removes whatever an earlier attempt wrote: the ledger first, which would otherwise let
/// a later launch delete the originals, then the copies.
fn roll_back(paths: &PathResolver, intent: &RelocationIntent) {
    if let Err(error) = cleanup::remove_ledger(&committed_config_dir(paths, intent)) {
        tracing::warn!(%error, "failed to remove the ledger of an uncommitted relocation");
    }
    let Ok(plans) = plans(paths, intent) else {
        tracing::warn!("cannot plan the rollback of an interrupted relocation");
        return;
    };
    for plan in &plans {
        let dir_move = intent
            .dir_move(plan.root)
            .expect("a plan exists only for a move of its root");
        copy::rollback(plan, dir_move);
    }
}

/// Copies, verifies, writes the ledger and commits. Nothing before the commit changes
/// what the next launch resolves.
pub(super) fn run(
    paths: &PathResolver,
    intent: &RelocationIntent,
    ports: Ports<'_>,
    progress: &mut dyn FnMut(Event),
    cancel: &AtomicBool,
) -> Result<(), CopyStop> {
    let plans = plans(paths, intent).map_err(CopyStop::Failed)?;
    if !plans.is_empty() {
        progress(Event::Step(Step::CheckSpace));
        check_targets(paths, intent, &plans, ports.volumes).map_err(CopyStop::Failed)?;
        copy::copy(&plans, progress, cancel)?;
        copy::verify(&plans, progress).map_err(CopyStop::Failed)?;
        write_ledger(paths, intent, &plans).map_err(CopyStop::Failed)?;
    }
    progress(Event::Step(Step::Switch));
    commit::commit(paths, intent, ports.legacy).map_err(CopyStop::Failed)
}

/// The second check, with the files as they are now: targets still empty, and space on
/// every volume for the planned bytes.
fn check_targets(
    paths: &PathResolver,
    intent: &RelocationIntent,
    plans: &[CopyPlan],
    volumes: &dyn Volumes,
) -> Result<(), RelocationFailure> {
    let mut demands = Vec::new();
    for plan in plans {
        let is_content = |name: &str| {
            !(plan.root == Root::Config && plan.to.join(name) == paths.location_file())
        };
        let occupied = fs_err::read_dir(&plan.to).is_ok_and(|mut entries| {
            entries.any(|entry| {
                entry.is_ok_and(|entry| is_content(&entry.file_name().to_string_lossy()))
            })
        });
        if occupied {
            return Err(RelocationFailure::TargetNotEmpty {
                path: plan.to.clone(),
            });
        }
        let dir_move = intent
            .dir_move(plan.root)
            .expect("a plan exists only for a move of its root");
        let existing = space::existing_ancestor(&plan.to).unwrap_or(&dir_move.existing_ancestor);
        demands.push(Demand {
            path: &plan.to,
            volume: volumes.volume(existing),
            available: volumes.available(existing).unwrap_or(0),
            bytes: plan.bytes(),
        });
    }
    match space::by_volume(&demands)
        .into_iter()
        .find(|volume| !volume.is_sufficient())
    {
        Some(volume) => Err(RelocationFailure::InsufficientSpace { volume }),
        None => Ok(()),
    }
}

/// Lists the originals to delete, in the config dir the commit switches to.
fn write_ledger(
    paths: &PathResolver,
    intent: &RelocationIntent,
    plans: &[CopyPlan],
) -> Result<(), RelocationFailure> {
    let config_dir = committed_config_dir(paths, intent);
    let failed = |error: &dyn std::fmt::Display| RelocationFailure::Commit {
        path: cleanup::ledger_path(&config_dir),
        message: error.to_string(),
    };
    let mut sections = Vec::new();
    for plan in plans {
        let other = match plan.root {
            Root::Config => Root::Data,
            Root::Data => Root::Config,
        };
        let exclusions = Exclusions::new(
            plan.root,
            &paths.location(other).path,
            paths.location_file(),
        );
        let entries =
            plan::cleanup_entries(&plan.from, &exclusions).map_err(|error| failed(&error))?;
        sections.push(CleanupSection {
            root: plan.root,
            source: plan.from.clone(),
            entries,
            bytes: plan.bytes(),
        });
    }
    let ledger = CleanupLedger {
        id: intent.id,
        sections,
        attempted: false,
    };
    cleanup::write_ledger(&config_dir, &ledger).map_err(|error| failed(&error))
}
