//! Deleting the originals after a commit, from a ledger.
//!
//! The ledger is written into the config dir the commit switches to, before the commit, so
//! a launch that resolves the new directories finds it. Entries are removed from it as
//! they are deleted; an entry that cannot be deleted stays listed for a later retry.

use std::io;

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_paths::{PathResolver, Root};
use serde::{Deserialize, Serialize};
use snafu::{ResultExt as _, Snafu};

use super::execute::{Event, Step};

/// The ledger file, relative to the config dir.
pub const LEDGER_FILE: &str = "local/storage-relocation-cleanup.json";

/// The originals of one moved directory.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CleanupSection {
    pub root: Root,
    /// The directory the files were moved from.
    pub source: Utf8PathBuf,
    /// Entries still to delete, relative to `source`.
    pub entries: Vec<Utf8PathBuf>,
    pub bytes: u64,
}

/// What is left to delete after a relocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CleanupLedger {
    pub id: uuid::Uuid,
    pub sections: Vec<CleanupSection>,
    /// A cleanup pass already ran. Launches run the first pass only; later ones wait for
    /// the user to retry, so a locked file does not hold up every start.
    #[serde(default)]
    pub attempted: bool,
}

impl CleanupLedger {
    /// The entries still listed, as absolute paths.
    pub fn leftovers(&self) -> Vec<Utf8PathBuf> {
        self.sections
            .iter()
            .flat_map(|section| {
                section
                    .entries
                    .iter()
                    .map(|entry| section.source.join(entry))
            })
            .collect()
    }
}

/// The result of a cleanup pass.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct CleanupOutcome {
    pub removed: u64,
    /// Entries that could not be deleted, as absolute paths.
    #[cfg_attr(feature = "specta", specta(type = Vec<String>))]
    pub leftovers: Vec<Utf8PathBuf>,
}

#[derive(Debug, Snafu)]
#[snafu(module, visibility(pub(crate)))]
pub enum LedgerError {
    #[snafu(display("failed to read the cleanup ledger {path}"))]
    Read {
        path: Utf8PathBuf,
        source: io::Error,
    },
    #[snafu(display("the cleanup ledger {path} is malformed"))]
    Decode {
        path: Utf8PathBuf,
        source: serde_json::Error,
    },
    #[snafu(display("failed to encode the cleanup ledger"))]
    Encode { source: serde_json::Error },
    #[snafu(display("failed to write the cleanup ledger {path}"))]
    Write {
        path: Utf8PathBuf,
        source: nyanpasu_persistence::write::Error,
    },
    #[snafu(display("failed to remove the cleanup ledger {path}"))]
    Remove {
        path: Utf8PathBuf,
        source: io::Error,
    },
}

pub(crate) fn ledger_path(config_dir: &Utf8Path) -> Utf8PathBuf {
    config_dir.join(LEDGER_FILE)
}

/// The ledger in `config_dir`, if any.
pub fn read_ledger(config_dir: &Utf8Path) -> Result<Option<CleanupLedger>, LedgerError> {
    let path = ledger_path(config_dir);
    let raw = match fs_err::read(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(source) => return Err(LedgerError::Read { path, source }),
    };
    serde_json::from_slice(&raw)
        .map(Some)
        .context(ledger_error::DecodeSnafu { path })
}

pub(crate) fn write_ledger(
    config_dir: &Utf8Path,
    ledger: &CleanupLedger,
) -> Result<(), LedgerError> {
    let path = ledger_path(config_dir);
    let body = serde_json::to_vec_pretty(ledger).context(ledger_error::EncodeSnafu)?;
    nyanpasu_persistence::write::atomic_write(path.as_std_path(), &body)
        .context(ledger_error::WriteSnafu { path })
}

pub(crate) fn remove_ledger(config_dir: &Utf8Path) -> Result<(), LedgerError> {
    let path = ledger_path(config_dir);
    match fs_err::remove_file(&path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(LedgerError::Remove {
            path,
            source: error,
        }),
        _ => Ok(()),
    }
}

/// Deletes what the ledger in `config_dir` lists. An entry is deleted only while it is
/// still inside its source, is not a link, and is not and does not hold a directory now
/// in use. The ledger is removed once nothing is left.
pub(crate) fn run_cleanup(
    config_dir: &Utf8Path,
    in_use: [&Utf8Path; 2],
    progress: &mut dyn FnMut(Event),
) -> Result<CleanupOutcome, LedgerError> {
    let Some(mut ledger) = read_ledger(config_dir)? else {
        return Ok(CleanupOutcome::default());
    };
    progress(Event::Step(Step::Cleanup));
    let mut outcome = CleanupOutcome::default();
    for section in &mut ledger.sections {
        let mut remaining = Vec::new();
        for entry in std::mem::take(&mut section.entries) {
            let path = section.source.join(&entry);
            progress(Event::File(path.clone()));
            match delete_entry(&section.source, &entry, in_use) {
                Ok(()) => outcome.removed += 1,
                Err(error) => {
                    tracing::warn!(%path, %error, "failed to delete a relocated original");
                    outcome.leftovers.push(path);
                    remaining.push(entry);
                }
            }
        }
        section.entries = remaining;
        if section.entries.is_empty() {
            // Only an empty directory goes; the default config dir keeps the location file.
            let _ = fs_err::remove_dir(&section.source);
        }
    }
    ledger
        .sections
        .retain(|section| !section.entries.is_empty());
    ledger.attempted = true;
    if ledger.sections.is_empty() {
        remove_ledger(config_dir)?;
    } else {
        write_ledger(config_dir, &ledger)?;
    }
    Ok(outcome)
}

fn delete_entry(source: &Utf8Path, entry: &Utf8Path, in_use: [&Utf8Path; 2]) -> io::Result<()> {
    let escapes = entry.is_absolute()
        || entry
            .components()
            .any(|component| !matches!(component, camino::Utf8Component::Normal(_)));
    if escapes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the entry is not inside its source",
        ));
    }
    let path = source.join(entry);
    // The old data dir may sit inside the config dir still in use, so only an entry that
    // is or holds a directory in use is refused.
    if in_use.iter().any(|dir| dir.starts_with(&path)) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the entry is part of a directory in use",
        ));
    }
    let metadata = match fs_err::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if nyanpasu_persistence::is_link(&metadata) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "the entry became a link",
        ));
    }
    if metadata.is_dir() {
        fs_err::remove_dir_all(&path)
    } else {
        fs_err::remove_file(&path)
    }
}

/// Runs the cleanup again for the directories `paths` resolved, from the storage page.
pub fn retry_cleanup(paths: &PathResolver) -> Result<CleanupOutcome, LedgerError> {
    run_cleanup(
        paths.app_config_dir(),
        [paths.app_config_dir(), paths.app_data_dir()],
        &mut |_| {},
    )
}

/// Forgets the originals that could not be deleted; they stay on disk.
pub fn dismiss_cleanup(paths: &PathResolver) -> Result<(), LedgerError> {
    remove_ledger(paths.app_config_dir())
}
