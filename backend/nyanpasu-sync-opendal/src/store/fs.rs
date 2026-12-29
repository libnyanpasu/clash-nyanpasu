//! Publish complete local objects without ever opening the destination for writing.

use std::{
    fs,
    io::{self, Write as _},
    path::{Path, PathBuf},
};

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt as _;

use bytes::Bytes;
use nyanpasu_contracts::sync::{PutCondition, RemoteError};
use tempfile::NamedTempFile;
use tokio::task::JoinError;

const STAGING_PREFIX: &str = ".nyanpasu-put-";
const RANDOM_LEN: usize = 16;

pub(super) fn is_staging_key(key: &str) -> bool {
    key.rsplit('/').next().is_some_and(|name| {
        name.starts_with(STAGING_PREFIX) && name.len() == STAGING_PREFIX.len() + RANDOM_LEN
    })
}

pub(super) async fn put(
    root: PathBuf,
    key: &str,
    body: Bytes,
    condition: PutCondition,
) -> Result<(), RemoteError> {
    if key.trim() != key
        || key.contains('\0')
        || is_staging_key(key)
        || cfg!(windows)
            && key
                .split('/')
                .any(|part| part.contains(':') || part.ends_with([' ', '.']))
    {
        return Err(RemoteError::InvalidKey {
            key: key.to_owned(),
        });
    }

    let map_io = |error| super::map_error(opendal::raw::new_std_io_error(error), key);
    let relative = key.to_owned();
    tokio::task::spawn_blocking(move || {
        let (file, path) = stage(root, &relative, &body, condition)?;
        match condition {
            PutCondition::Any => file.persist(path),
            PutCondition::IfAbsent => file.persist_noclobber(path),
        }
        .map(drop)
        .map_err(|error| error.error)
    })
    .await
    .map_err(join_error)?
    .map_err(map_io)
}

pub(super) async fn check_directory_async(root: PathBuf) -> Result<(), RemoteError> {
    tokio::task::spawn_blocking(move || check_directory(&root))
        .await
        .map_err(join_error)?
        .map_err(|error| super::map_error(opendal::raw::new_std_io_error(error), ""))
}

fn stage(
    mut parent: PathBuf,
    key: &str,
    body: &[u8],
    condition: PutCondition,
) -> io::Result<(NamedTempFile, PathBuf)> {
    check_directory(&parent)?;
    let mut parts = key.split('/');
    let leaf = parts.next_back().expect("a validated key has a file name");
    for part in parts {
        parent.push(part);
        match fs::create_dir(&parent) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => check_directory(&parent)?,
            Err(error) => return Err(error),
        }
    }
    let path = parent.join(leaf);
    let _replacement_permissions = if condition == PutCondition::Any {
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_file() => {
                let permissions = meta.permissions();
                if permissions.readonly() {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                Some(permissions)
            }
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => None,
        }
    } else {
        None
    };
    let mut builder = tempfile::Builder::new();
    builder.prefix(STAGING_PREFIX).rand_bytes(RANDOM_LEN);
    #[cfg(unix)]
    let permissions = match _replacement_permissions {
        // Carry access permissions to the new inode without copying special mode bits.
        Some(permissions) => fs::Permissions::from_mode(permissions.mode() & 0o777),
        None => default_creation_permissions(&builder, &parent)?,
    };
    let mut file = builder.tempfile_in(parent)?;
    file.write_all(body)?;
    #[cfg(unix)]
    file.as_file().set_permissions(permissions)?;
    file.as_file().sync_all()?;
    Ok((file, path))
}

#[cfg(unix)]
fn default_creation_permissions(
    builder: &tempfile::Builder<'_, '_>,
    parent: &Path,
) -> io::Result<fs::Permissions> {
    // Let the filesystem apply its creation policy to an empty file. The
    // staging file that receives the object keeps tempfile's private mode.
    let probe = builder
        .clone()
        .permissions(fs::Permissions::from_mode(0o666))
        .tempfile_in(parent)?;
    let permissions = probe.as_file().metadata()?.permissions();
    probe.close()?;
    Ok(permissions)
}

pub(crate) fn check_existing_directory(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
        Ok(metadata) => check_directory_metadata(&metadata),
    }
}

pub(crate) fn check_directory(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    check_directory_metadata(&metadata)
}

fn check_directory_metadata(metadata: &fs::Metadata) -> io::Result<()> {
    if !metadata.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt as _;

        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    Ok(())
}

fn join_error(error: JoinError) -> RemoteError {
    match error.try_into_panic() {
        Ok(payload) => std::panic::resume_unwind(payload),
        Err(source) => RemoteError::Other {
            source: source.into(),
        },
    }
}
