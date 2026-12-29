//! Crash-safe writes for stamped documents and arbitrary file contents.

use std::{
    fs::OpenOptions,
    io::{self, Write},
    path::{Path, PathBuf},
};

use atomicwrites::{AllowOverwrite, AtomicFile};
use snafu::{ResultExt as _, ensure};
use yaml_serde::Mapping;

use crate::format::{DocumentStamp, StampError};

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to stamp {}", path.display()))]
    StampDocument { path: PathBuf, source: StampError },
    #[snafu(display("failed to serialize {}", path.display()))]
    SerializeDocument {
        path: PathBuf,
        source: yaml_serde::Error,
    },
    #[snafu(display("destination path has no file name: {}", path.display()))]
    ValidateDestination { path: PathBuf },
    #[snafu(display("failed to create {}", path.display()))]
    CreateDirectory {
        path: PathBuf,
        source: std::io::Error,
    },
    #[snafu(display("failed to atomically write {}", path.display()))]
    WriteFile {
        path: PathBuf,
        source: atomicwrites::Error<std::io::Error>,
    },
}

/// Atomically write `payload` to `path`, stamped as `document` at
/// `schema_revision`, so the content and its revision always change together.
pub fn write_document(
    path: &Path,
    document: &str,
    schema_revision: u64,
    payload: Mapping,
    prefix: Option<&str>,
) -> Result<(), Error> {
    let stamp = DocumentStamp {
        document: document.to_owned(),
        schema_revision,
    };
    let stamped = crate::format::stamp(payload, &stamp).context(StampDocumentSnafu { path })?;
    let body = yaml_serde::to_string(&stamped).context(SerializeDocumentSnafu { path })?;
    let content = match prefix {
        Some(prefix) => format!("{prefix}\n\n{body}"),
        None => body,
    };
    atomic_write(path, content.as_bytes())
}

/// Atomically write `contents` to `path`.
///
/// The destination is never left half-written: `atomicwrites` writes the bytes
/// into a temp file under a randomized `.atomicwrite` subdirectory of the
/// target's parent, fsyncs it, then atomically replaces `path`. On Unix it also
/// fsyncs the parent directories so the rename survives a crash; on Windows it
/// replaces via `MoveFileExW` with write-through semantics. Missing parent
/// directories are created first. Transient IO failures are retried
/// synchronously, blocking the calling thread between attempts.
pub fn atomic_write(path: &Path, contents: &[u8]) -> Result<(), Error> {
    ensure!(
        path.file_name().is_some(),
        ValidateDestinationSnafu { path }
    );
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        crate::retry_io(|| std::fs::create_dir_all(parent))
            .context(CreateDirectorySnafu { path: parent })?;
    }
    crate::retry(
        || AtomicFile::new(path, AllowOverwrite).write(|file| file.write_all(contents)),
        |error| {
            let (atomicwrites::Error::Internal(error) | atomicwrites::Error::User(error)) = error;
            nyanpasu_utils::io::classify(error) == nyanpasu_utils::io::IoFailure::Transient
        },
    )
    .context(WriteFileSnafu { path })?;
    Ok(())
}

/// Whether a failed write can safely be followed by resource compensation.
#[derive(Debug, snafu::Snafu)]
pub enum TransactionWriteError {
    #[snafu(display("failed to prepare replacement"))]
    BeforePublication { source: io::Error },
    #[snafu(display("failed to settle replacement"))]
    PublicationUncertain { source: io::Error },
}

/// Settle a visible transaction's directory entry before replaying its journal.
/// On Windows the replacement primitive uses write-through and has no separate
/// directory sync step.
pub fn sync_transaction_parent(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        let parent = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        crate::retry_io(|| {
            let directory = rustix::fs::open(
                parent,
                rustix::fs::OFlags::RDONLY
                    | rustix::fs::OFlags::DIRECTORY
                    | rustix::fs::OFlags::CLOEXEC,
                rustix::fs::Mode::empty(),
            )?;
            std::fs::File::from(directory).sync_all()
        })
    }
    #[cfg(windows)]
    {
        let _ = path;
        Ok(())
    }
}

/// Replace a transaction's document and sync the replacement before reporting success.
/// An uncertain result requires the caller to retain its resource recovery records.
/// The destination's parent must already exist.
pub fn atomic_write_for_transaction(
    path: &Path,
    contents: &[u8],
) -> Result<(), TransactionWriteError> {
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "destination needs a file name"))
        .context(BeforePublicationSnafu)?;
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    match std::fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => {
            return Err(io::ErrorKind::IsADirectory.into()).context(BeforePublicationSnafu);
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(source) => return Err(TransactionWriteError::BeforePublication { source }),
    }
    // Match AtomicFile's staging layout and File::create permissions.
    let staging = tempfile::Builder::new()
        .prefix(".atomicwrite")
        .tempdir_in(parent)
        .context(BeforePublicationSnafu)?;
    let staged = staging.path().join("tmpfile.tmp");
    {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staged)
            .context(BeforePublicationSnafu)?;
        file.write_all(contents).context(BeforePublicationSnafu)?;
        file.sync_all().context(BeforePublicationSnafu)?;
    }
    replace_for_transaction(&staged, parent, name)
}

#[cfg(unix)]
fn replace_for_transaction(
    staged: &Path,
    parent: &Path,
    name: &std::ffi::OsStr,
) -> Result<(), TransactionWriteError> {
    let from = std::fs::File::open(staged.parent().expect("staged file has a parent"))
        .context(BeforePublicationSnafu)?;
    let to = std::fs::File::open(parent).context(BeforePublicationSnafu)?;
    let staged_name = staged.file_name().expect("staged file has a name");
    // A filesystem can report an error after applying a rename, for example on NFS.
    rustix::fs::renameat(&from, staged_name, &to, name)
        .map_err(io::Error::from)
        .context(PublicationUncertainSnafu)?;
    from.sync_all().context(PublicationUncertainSnafu)?;
    to.sync_all().context(PublicationUncertainSnafu)
}

#[cfg(windows)]
fn replace_for_transaction(
    staged: &Path,
    parent: &Path,
    name: &std::ffi::OsStr,
) -> Result<(), TransactionWriteError> {
    // MoveFileExW combines replacement and write-through in a single call.
    atomicwrites::replace_atomic(staged, &parent.join(name)).context(PublicationUncertainSnafu)
}
