//! Owner-only credential file behind the [`SecretStore`] port.
//!
//! The record is a small JSON object written atomically with owner-only
//! permissions. An OS keychain adapter can replace it later; the file must
//! exist as a fallback for headless hosts where no secret service runs.

use std::{
    fs,
    io::{self, Write as _},
    path::PathBuf,
};

use nyanpasu_contracts::sync::{ProviderSecrets, SecretStore, SecretStoreError};

/// Stores the provider credentials in one file the current user alone can read.
#[derive(Debug, Clone)]
pub struct FileSecretStore {
    path: PathBuf,
}

impl FileSecretStore {
    /// `path` is the credential record, such as `<data>/sync/credentials.json`.
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    fn directory(&self) -> Result<&std::path::Path, SecretStoreError> {
        self.path
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .ok_or_else(|| io_error(io::Error::other("credential path has no parent")))
    }

    pub fn path(&self) -> &std::path::Path {
        &self.path
    }
}

impl SecretStore for FileSecretStore {
    fn for_target(&self, id: &str) -> Result<std::sync::Arc<dyn SecretStore>, SecretStoreError> {
        if id.is_empty()
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return Err(io_error(io::Error::other("invalid sync target ID")));
        }
        Ok(std::sync::Arc::new(Self::new(
            self.directory()?
                .join("credentials")
                .join(format!("target-{id}.json")),
        )))
    }

    fn retain_targets(&self, active: &[String]) -> Result<(), SecretStoreError> {
        let mut result = Ok(());
        if !active.iter().any(String::is_empty) {
            result = self.clear();
        }
        let directory = self.directory()?.join("credentials");
        match fs::symlink_metadata(&directory) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return result,
            Err(error) => return Err(io_error(error)),
            Ok(meta) if !meta.is_dir() || meta.is_symlink() => {
                return Err(SecretStoreError::NotRegularFile);
            }
            Ok(_) => {}
        }
        for entry in fs::read_dir(directory).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let name = entry.file_name();
            let Some(id) = name
                .to_str()
                .and_then(|n| n.strip_prefix("target-"))
                .and_then(|n| n.strip_suffix(".json"))
            else {
                continue;
            };
            if !active.iter().any(|current| current == id)
                && let Ok(slot) = self.for_target(id)
                && let Err(error) = slot.clear()
            {
                result = Err(error);
            }
        }
        result
    }

    fn load(&self) -> Result<Option<ProviderSecrets>, SecretStoreError> {
        let metadata = match fs::symlink_metadata(&self.path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(io_error(error)),
        };
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(SecretStoreError::NotRegularFile);
        }
        #[cfg(windows)]
        for path in [self.directory()?, self.path()] {
            if let Err(error) = secure(path) {
                if matches!(&error, nyanpasu_utils::io::atomic_fs::AtomicFsError::Io(source)
                    if source.kind() == io::ErrorKind::PermissionDenied)
                {
                    tracing::warn!(%error, "could not tighten existing sync credential permissions");
                } else {
                    return Err(io_error(io::Error::other(error)));
                }
            }
        }
        let bytes = fs::read(&self.path).map_err(io_error)?;
        ProviderSecrets::decode(&bytes)
            .map(Some)
            .map_err(|error| io_error(io::Error::other(error)))
    }

    fn save(&self, secrets: &ProviderSecrets) -> Result<(), SecretStoreError> {
        let bytes = secrets
            .encode()
            .map_err(|error| io_error(io::Error::other(error)))?;
        let parent = self.directory()?;
        fs::create_dir_all(parent).map_err(io_error)?;
        #[cfg(windows)]
        secure(parent).map_err(|error| io_error(io::Error::other(error)))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).map_err(io_error)?;
        }
        // An interrupted legacy write may have left an independently readable
        // file behind. Never reuse its inode or its inherited permissions.
        remove_if_present(&self.path.with_extension("json.partial"))?;
        let mut file = tempfile::NamedTempFile::new_in(parent).map_err(io_error)?;
        #[cfg(windows)]
        secure(file.path()).map_err(|error| io_error(io::Error::other(error)))?;
        file.write_all(&bytes).map_err(io_error)?;
        file.as_file().sync_all().map_err(io_error)?;
        file.persist(&self.path)
            .map_err(|error| io_error(error.error))?;
        Ok(())
    }

    fn clear(&self) -> Result<(), SecretStoreError> {
        remove_if_present(&self.path)
    }
}

fn remove_if_present(path: &std::path::Path) -> Result<(), SecretStoreError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_error(error)),
    }
}

// The helper sets a protected DACL on the given filesystem object using
// TokenUser, so the same user retains access after dropping elevation.
#[cfg(windows)]
fn secure(path: &std::path::Path) -> Result<(), nyanpasu_utils::io::atomic_fs::AtomicFsError> {
    use nyanpasu_utils::io::atomic_fs::{
        harden_windows_directory_acl, verify_windows_directory_acl,
    };
    harden_windows_directory_acl(path)?;
    verify_windows_directory_acl(path)
}

fn io_error(error: io::Error) -> SecretStoreError {
    SecretStoreError::Io {
        reason: error.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use nyanpasu_contracts::auth::SecretString;

    use super::*;

    fn store() -> (tempfile::TempDir, FileSecretStore) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sync/credentials.json");
        (dir, FileSecretStore::new(path))
    }

    #[test]
    fn a_missing_record_loads_as_none_and_clears_cleanly() {
        let (_dir, store) = store();
        assert!(store.load().unwrap().is_none());
        store.clear().unwrap();
    }

    #[test]
    fn saved_secrets_load_back_and_are_not_in_the_file_as_debug_text() {
        let (dir, store) = store();
        let secrets = ProviderSecrets::default().with("password", SecretString::new("hunter2"));
        store.save(&secrets).unwrap();
        let loaded = store.load().unwrap().unwrap();
        assert_eq!(
            loaded.get("password").map(SecretString::expose_secret),
            Some("hunter2")
        );
        let written = fs::read_to_string(dir.path().join("sync/credentials.json")).unwrap();
        assert!(written.contains("password"));
        assert!(!written.contains("SecretString"));
        store.clear().unwrap();
        assert!(store.load().unwrap().is_none());
    }

    #[cfg(windows)]
    #[test]
    fn a_save_replaces_a_stale_partial_with_a_private_file() {
        let (_dir, store) = store();
        use nyanpasu_utils::io::atomic_fs::verify_windows_directory_acl;
        use std::io::Read as _;
        let parent = store.path().parent().unwrap();
        fs::create_dir_all(parent).unwrap();
        let partial = store.path().with_extension("json.partial");
        fs::write(&partial, b"stale").unwrap();
        let mut old = fs::File::open(&partial).unwrap();
        store.save(&ProviderSecrets::default()).unwrap();
        let mut original = String::new();
        old.read_to_string(&mut original).unwrap();
        assert_eq!(original, "stale");
        assert!(!partial.exists());
        verify_windows_directory_acl(parent).unwrap();
        verify_windows_directory_acl(store.path()).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn reading_an_existing_record_hardens_the_file_and_directory() {
        let (_dir, store) = store();
        let parent = store.path().parent().unwrap();
        fs::create_dir_all(parent).unwrap();
        fs::write(store.path(), ProviderSecrets::default().encode().unwrap()).unwrap();
        assert!(store.load().unwrap().is_some());
        nyanpasu_utils::io::atomic_fs::verify_windows_directory_acl(parent).unwrap();
        nyanpasu_utils::io::atomic_fs::verify_windows_directory_acl(store.path()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_record_is_readable_by_its_owner_only() {
        use std::os::unix::fs::PermissionsExt as _;
        let (dir, store) = store();
        store.save(&ProviderSecrets::default()).unwrap();
        let mode = fs::metadata(dir.path().join("sync/credentials.json"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(
            fs::metadata(store.path().parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
    }
}
