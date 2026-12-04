//! The scheduled relocation, kept in the current config dir until it is done.
//!
//! The intent lives in the config dir the next launch resolves before the commit, so that
//! launch finds it. Which stage it reached is not stored: comparing each move with the
//! directories the launch resolved tells whether the commit happened.

use std::io;

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_paths::{DirSource, PathResolver, Root};
use serde::{Deserialize, Serialize};
use snafu::{ResultExt as _, Snafu};

use super::VolumeSpace;

/// The intent file, relative to the config dir.
pub const INTENT_FILE: &str = "local/storage-relocation.json";

/// How a directory changes location.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum MoveMode {
    /// Copy, verify, switch, then delete the original files.
    Move,
    /// The target already holds this application's files: switch to them and leave the
    /// current files where they are.
    Adopt,
}

/// One directory of a relocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirMove {
    pub root: Root,
    /// The directory when the move was scheduled.
    pub from: Utf8PathBuf,
    pub from_source: DirSource,
    /// The new directory; a move back to the default names the default path.
    pub to: Utf8PathBuf,
    pub mode: MoveMode,
    /// The closest directory at or above `to` that existed when the move was scheduled.
    /// A rollback removes the empty directories below it that the copy created.
    pub existing_ancestor: Utf8PathBuf,
}

/// Why a relocation left both directories where they were.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RelocationFailure {
    /// A volume no longer has the space the copy needs.
    InsufficientSpace { volume: VolumeSpace },
    /// A target is no longer empty.
    TargetNotEmpty {
        #[cfg_attr(feature = "specta", specta(type = String))]
        path: Utf8PathBuf,
    },
    /// A file or directory could not be copied.
    Copy {
        #[cfg_attr(feature = "specta", specta(type = String))]
        path: Utf8PathBuf,
        message: String,
    },
    /// A copy differs from its original.
    Verify {
        #[cfg_attr(feature = "specta", specta(type = String))]
        path: Utf8PathBuf,
    },
    /// The cleanup ledger or the location file could not be written.
    Commit {
        #[cfg_attr(feature = "specta", specta(type = String))]
        path: Utf8PathBuf,
        message: String,
    },
    /// The relocation was interrupted twice, so it is not tried again.
    Interrupted,
    /// A directory changed location by other means after the relocation was scheduled.
    Stale,
}

/// Where a scheduled relocation stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum IntentState {
    /// Not yet tried.
    Pending,
    /// A run started `attempts` times without finishing; the next launch rolls back what it
    /// copied before trying again.
    Interrupted { attempts: u32 },
    /// The relocation ended without changing anything; kept to tell the user.
    Failed { failure: RelocationFailure },
}

/// A relocation scheduled for the next launch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelocationIntent {
    pub id: uuid::Uuid,
    pub requested_at: jiff::Timestamp,
    /// One or two moves, at most one per root, config first.
    pub moves: Vec<DirMove>,
    pub state: IntentState,
}

impl RelocationIntent {
    pub fn new(moves: Vec<DirMove>) -> Self {
        Self {
            id: uuid::Uuid::new_v4(),
            requested_at: jiff::Timestamp::now(),
            moves,
            state: IntentState::Pending,
        }
    }

    pub fn dir_move(&self, root: Root) -> Option<&DirMove> {
        self.moves.iter().find(|dir_move| dir_move.root == root)
    }

    /// The directory `root` resolves to once the relocation is committed.
    pub fn committed_dir<'a>(&'a self, root: Root, current: &'a Utf8Path) -> &'a Utf8Path {
        self.dir_move(root)
            .map_or(current, |dir_move| dir_move.to.as_path())
    }
}

#[derive(Debug, Snafu)]
#[snafu(module, visibility(pub(crate)))]
pub enum IntentError {
    #[snafu(display("failed to read the relocation intent {path}"))]
    Read {
        path: Utf8PathBuf,
        source: io::Error,
    },
    #[snafu(display("the relocation intent {path} is malformed"))]
    Decode {
        path: Utf8PathBuf,
        source: serde_json::Error,
    },
    #[snafu(display("failed to encode the relocation intent"))]
    Encode { source: serde_json::Error },
    #[snafu(display("failed to write the relocation intent {path}"))]
    Write {
        path: Utf8PathBuf,
        source: nyanpasu_persistence::write::Error,
    },
    #[snafu(display("failed to remove the relocation intent {path}"))]
    Remove {
        path: Utf8PathBuf,
        source: io::Error,
    },
}

pub(crate) fn intent_path(config_dir: &Utf8Path) -> Utf8PathBuf {
    config_dir.join(INTENT_FILE)
}

/// The relocation scheduled in `config_dir`, if any.
pub fn read_intent(config_dir: &Utf8Path) -> Result<Option<RelocationIntent>, IntentError> {
    let path = intent_path(config_dir);
    let raw = match fs_err::read(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(source) => return Err(IntentError::Read { path, source }),
    };
    serde_json::from_slice(&raw)
        .map(Some)
        .context(intent_error::DecodeSnafu { path })
}

pub(crate) fn write_intent(
    config_dir: &Utf8Path,
    intent: &RelocationIntent,
) -> Result<(), IntentError> {
    let path = intent_path(config_dir);
    let body = serde_json::to_vec_pretty(intent).context(intent_error::EncodeSnafu)?;
    nyanpasu_persistence::write::atomic_write(path.as_std_path(), &body)
        .context(intent_error::WriteSnafu { path })
}

pub(crate) fn remove_intent(config_dir: &Utf8Path) -> Result<(), IntentError> {
    let path = intent_path(config_dir);
    match fs_err::remove_file(&path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(IntentError::Remove {
            path,
            source: error,
        }),
        _ => Ok(()),
    }
}

/// Schedules `moves` for the next launch, replacing any earlier intent, including a
/// failed one.
pub fn schedule(paths: &PathResolver, moves: Vec<DirMove>) -> Result<(), IntentError> {
    write_intent(paths.app_config_dir(), &RelocationIntent::new(moves))
}

/// Forgets a failed relocation after the user saw it. A pending one stays.
pub fn dismiss(paths: &PathResolver) -> Result<(), IntentError> {
    let config_dir = paths.app_config_dir();
    match read_intent(config_dir)? {
        Some(RelocationIntent {
            state: IntentState::Failed { .. },
            ..
        }) => remove_intent(config_dir),
        _ => Ok(()),
    }
}
