//! The only commit point is the atomic replacement of current.json.

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::{
    core_compat::{
        BinarySha256, BlockReason, CorePolicy, CoreProvenance, InstalledCoreRecord, POLICY_BYTES,
    },
    core_install::{
        BinaryInstaller, CoreBinaryInstallRequest, InstallCoreBinaryError, ManagedCoreStore,
    },
};
use nyanpasu_paths::PathResolver;
use snafu::{ResultExt as _, Snafu, ensure};
use std::{
    fs::{self, File},
    io::{self, Read as _, Write as _},
    path::{Path, PathBuf},
};

const RECORD_LIMIT: u64 = 64 * 1024;

/// Device-local, content-addressed core storage. The lifecycle owner serializes installs.
#[derive(Clone)]
pub struct FsBinaryInstaller {
    paths: PathResolver,
}

impl FsBinaryInstaller {
    /// Derive all publication paths from host roots and validated slot identities.
    pub fn new(paths: PathResolver) -> Self {
        Self { paths }
    }

    /// Migrate a Release N sidecar into an empty slot without conferring a service grant.
    ///
    /// # Errors
    /// Fails closed on damaged state, incompatible versions or a mismatch with build evidence.
    pub async fn migrate_bundle(
        &self,
        slot: ClashCore,
        expected: BinarySha256,
        version: &str,
    ) -> Result<(), BlockReason> {
        if slot == ClashCore::Mihomo
            || self
                .current(slot)
                .await
                .map_err(|_| BlockReason::InvalidRecord)?
                .is_some()
        {
            return Ok(());
        }
        let policy: CorePolicy =
            serde_json::from_slice(POLICY_BYTES).map_err(|_| BlockReason::InvalidPolicy)?;
        policy.check_tag(slot, version)?;

        // Never consult development overrides, the data directory or a runtime stamp.
        let kind: nyanpasu_utils::core::CoreType = (&slot).into();
        let name = kind.get_executable_name();
        let source = self
            .paths
            .app_install_dir()
            .map_err(|_| BlockReason::Missing)?
            .join(name);
        if !tokio::fs::symlink_metadata(source.as_std_path())
            .await
            .map_err(|_| BlockReason::Missing)?
            .is_file()
        {
            return Err(BlockReason::InvalidRecord);
        }
        let staging =
            std::sync::Arc::new(tempfile::tempdir().map_err(|_| BlockReason::InvalidRecord)?);
        let path = staging.path().join(name);
        tokio::fs::copy(source.as_std_path(), &path)
            .await
            .map_err(|_| BlockReason::InvalidRecord)?;
        let program =
            crate::core_version::CorePrograms::probe(slot, path, Some((expected, version))).await?;
        policy.check(&program.identity)?;
        self.install(&CoreBinaryInstallRequest {
            target: slot,
            source: program.path,
            record: InstalledCoreRecord {
                identity: program.identity,
                provenance: CoreProvenance::Migrated,
            },
            staging,
            companion: None,
        })
        .await
        .map_err(|_| BlockReason::InvalidRecord)
    }

    fn binary(&self, record: &InstalledCoreRecord) -> PathBuf {
        self.paths
            .managed_core_path(
                record.identity.slot().binary_name(),
                &record.identity.binary_sha256().to_string(),
            )
            .into_std_path_buf()
    }

    fn inspect(
        &self,
        core: ClashCore,
    ) -> Result<Option<InstalledCoreRecord>, InstallCoreBinaryError> {
        let path = self
            .paths
            .core_record_path(core.binary_name())
            .into_std_path_buf();
        let invalid = || InstallCoreBinaryError::InvalidRecord { core };
        let storage = |source| InstallCoreBinaryError::Storage { core, source };
        let slot = path.parent().ok_or_else(invalid)?;
        if !ordinary_directory(slot).map_err(storage)? {
            return Ok(None);
        }
        match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_file() && meta.len() <= RECORD_LIMIT => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                if fs::read_dir(slot).map_err(storage)?.next().is_none() {
                    return Ok(None);
                }
                return Err(invalid());
            }
            _ => return Err(invalid()),
        }
        let mut bytes = Vec::new();
        File::open(path)
            .map_err(storage)?
            .take(RECORD_LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(storage)?;
        let record: InstalledCoreRecord = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        let binary = self.binary(&record);
        if bytes.len() as u64 > RECORD_LIMIT
            || record.identity.slot() != core
            || !ordinary_directory(binary.parent().ok_or_else(invalid)?).map_err(storage)?
        {
            return Err(invalid());
        }
        let digest = hash_file(&binary).map_err(|_| invalid())?;
        record.verify(core, digest).map_err(|_| invalid())?;
        Ok(Some(record))
    }

    fn commit(&self, request: &CoreBinaryInstallRequest) -> Result<(), InstallCoreBinaryError> {
        let core = request.target;
        let record = &request.record;
        let invalid = || InstallCoreBinaryError::InvalidRecord { core };
        let storage = |source| InstallCoreBinaryError::Storage { core, source };
        let digest = hash_file(&request.source).map_err(storage)?;
        record.verify(core, digest).map_err(|_| invalid())?;
        let bytes = serde_json::to_vec(record).map_err(|_| invalid())?;
        if bytes.len() as u64 > RECORD_LIMIT {
            return Err(invalid());
        }
        let root = self.paths.core_bin_dir().into_std_path_buf();
        fs::create_dir_all(&root).map_err(storage)?;
        ordinary_directory(&root).map_err(storage)?;
        let lock = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join(format!("{}.lock", core.binary_name())))
            .map_err(storage)?;
        lock.lock().map_err(storage)?;
        // Only a verified predecessor can be collected after replacement.
        // Leave damaged records untouched until a repair commits.
        let current = self.inspect(core);
        let previous = if matches!(record.provenance, CoreProvenance::Migrated) {
            // Another process may have installed a version since the probe.
            if current?.is_some() {
                return Ok(());
            }
            None
        } else {
            current.ok().flatten()
        };
        let path = self
            .paths
            .core_record_path(core.binary_name())
            .into_std_path_buf();
        let slot = path.parent().ok_or_else(invalid)?;
        let binary = self.binary(record);
        let folder = binary.parent().ok_or_else(invalid)?;
        if !ordinary_directory(slot).map_err(storage)? {
            fs::create_dir(slot).map_err(storage)?;
        }
        let has_folder = ordinary_directory(folder).map_err(storage)?;
        let mut pending = tempfile::NamedTempFile::new_in(&root).map_err(storage)?;
        pending.write_all(&bytes).map_err(storage)?;
        pending.as_file().sync_all().map_err(storage)?;
        let new_file = !binary.try_exists().map_err(storage)?;
        let staged = if hash_file(&binary).ok() != Some(digest) {
            let staged = tempfile::NamedTempFile::new_in(&root).map_err(storage)?;
            fs::copy(&request.source, staged.path()).map_err(storage)?;
            staged.as_file().sync_all().map_err(storage)?;
            if hash_file(staged.path()).map_err(storage)? != digest {
                return Err(invalid());
            }
            Some(staged)
        } else {
            None
        };
        let publish = || {
            if !has_folder {
                fs::create_dir(folder).map_err(storage)?;
            }
            if let Some(staged) = staged {
                staged.persist(&binary).map_err(|err| storage(err.error))?;
            }
            let actual = hash_file(&binary).map_err(storage)?;
            record.verify(core, actual).map_err(|_| invalid())?;
            for dir in [folder, slot, &root] {
                sync_directory(dir).map_err(storage)?;
            }
            pending.persist(&path).map_err(|err| storage(err.error))?;
            Ok(())
        };
        if let Err(error) = publish()
            && self.inspect(core).ok().flatten().as_ref() != Some(record)
        {
            if new_file {
                let _ = fs::remove_file(&binary);
            }
            if !has_folder {
                let _ = fs::remove_dir(folder);
            }
            return Err(error);
        }
        if let Err(error) = sync_directory(slot) {
            tracing::warn!(%core,%error,"managed core committed but directory sync failed");
        } else if let Some(old) = previous
            && old.identity.binary_sha256() != digest
        {
            let old_binary = self.binary(&old);
            if let Err(error) = fs::remove_file(&old_binary) {
                tracing::warn!(%core, %error, "could not remove the previous managed binary");
            } else if let Some(dir) = old_binary.parent() {
                let _ = fs::remove_dir(dir);
            }
        }
        if let Some(companion) = &request.companion {
            let destination = self.paths.core_data_dir(core.binary_name());
            if let Err(error) = publish_companion(&companion.staged, destination.as_std_path()) {
                tracing::warn!(%core, error=%snafu::Report::from_error(error),"managed core committed but companion publication failed");
            }
        }
        Ok(())
    }
}

fn ordinary_directory(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => Ok(true),
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid managed directory",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn hash_file(path: &Path) -> io::Result<BinarySha256> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "not an ordinary program",
        ));
    }
    BinarySha256::read(File::open(path)?)
}

// Windows does not expose a portable directory fsync. Both files are synced
// before replacement there as well.
fn sync_directory(_path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(_path)?.sync_all()?;
    Ok(())
}

#[async_trait]
impl ManagedCoreStore for FsBinaryInstaller {
    async fn current(
        &self,
        core: ClashCore,
    ) -> Result<Option<InstalledCoreRecord>, InstallCoreBinaryError> {
        let store = self.clone();
        crate::blocking::join(tokio::task::spawn_blocking(move || store.inspect(core)).await)
    }
}

#[async_trait]
impl BinaryInstaller for FsBinaryInstaller {
    async fn install(
        &self,
        request: &CoreBinaryInstallRequest,
    ) -> Result<(), InstallCoreBinaryError> {
        let store = self.clone();
        let request = request.clone();
        crate::blocking::join(tokio::task::spawn_blocking(move || store.commit(&request)).await)
    }
}

/// A failure of replacing a companion with the files of a newer core archive.
#[derive(Debug, Snafu)]
enum PublishCompanionError {
    #[snafu(display("{} is a symbolic link", destination.display()))]
    SymbolicLink { destination: PathBuf },
    #[snafu(display("could not remove the leftover {}", previous.display()))]
    RemoveLeftover {
        previous: PathBuf,
        source: std::io::Error,
    },
    #[snafu(display("could not restore the leftover {}", previous.display()))]
    RestoreLeftover {
        previous: PathBuf,
        source: std::io::Error,
    },
    #[snafu(display("could not move {} aside", destination.display()))]
    MoveAside {
        destination: PathBuf,
        source: std::io::Error,
    },
    #[snafu(display("could not move the new files to {}", destination.display()))]
    MoveNew {
        destination: PathBuf,
        source: std::io::Error,
    },
    #[snafu(display(
        "could not restore {}; the previous files are kept at {}",
        destination.display(),
        previous.display()
    ))]
    Restore {
        destination: PathBuf,
        previous: PathBuf,
        source: std::io::Error,
    },
}

/// Replaces `destination` with the `staged` files. Agents link into the destination,
/// so it is swapped as a whole and never emptied in place.
fn publish_companion(staged: &Path, destination: &Path) -> Result<(), PublishCompanionError> {
    let mut previous = destination.as_os_str().to_os_string();
    previous.push(".previous");
    let previous = PathBuf::from(previous);
    // A swap renames the directory, which would abandon what a link points to.
    ensure!(
        !std::fs::symlink_metadata(destination).is_ok_and(|meta| meta.file_type().is_symlink()),
        SymbolicLinkSnafu { destination }
    );
    // Left by an interrupted swap. Without a destination it is the only copy.
    if previous.exists() {
        if destination.exists() {
            std::fs::remove_dir_all(&previous).context(RemoveLeftoverSnafu {
                previous: &previous,
            })?;
        } else {
            std::fs::rename(&previous, destination).context(RestoreLeftoverSnafu {
                previous: &previous,
            })?;
        }
    }
    let replaces = destination.exists();
    if replaces {
        std::fs::rename(destination, &previous).context(MoveAsideSnafu { destination })?;
    }
    if let Err(error) = std::fs::rename(staged, destination) {
        if replaces {
            std::fs::rename(&previous, destination).context(RestoreSnafu {
                destination,
                previous: &previous,
            })?;
        }
        return Err(error).context(MoveNewSnafu { destination });
    }
    // A running executable keeps its directory on Windows; the next swap removes it.
    if replaces && let Err(error) = std::fs::remove_dir_all(&previous) {
        tracing::warn!(%error, path = %previous.display(), "could not remove the previous files");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_contracts::core_install::CoreBinaryCompanionPaths;
    use std::sync::Arc;
    use tempfile::TempDir;

    use nyanpasu_contracts::core_compat::CoreIdentity;

    fn store(dir: &TempDir) -> FsBinaryInstaller {
        let root = camino::Utf8PathBuf::from_path_buf(dir.path().to_path_buf()).unwrap();
        FsBinaryInstaller::new(PathResolver::with_base_dirs(
            root.join("config"),
            root.join("data"),
        ))
    }

    fn request(bytes: &[u8]) -> CoreBinaryInstallRequest {
        let staging = Arc::new(TempDir::new().unwrap());
        let source = staging.path().join("binary");
        fs::write(&source, bytes).unwrap();
        let target = ClashCore::Mihomo;
        let identity = CoreIdentity::from_banner(
            target,
            hash_file(&source).unwrap(),
            "Mihomo Meta v1.19.33 windows amd64",
            Some("v1.19.33"),
        )
        .unwrap();
        CoreBinaryInstallRequest {
            target,
            source,
            staging,
            companion: None,
            record: InstalledCoreRecord {
                identity,
                provenance: CoreProvenance::Manifest {
                    tags: [target.channel_tag().to_owned()].into(),
                    anchored: true,
                },
            },
        }
    }

    #[tokio::test]
    async fn migration_never_overwrites_an_install_or_a_damaged_record() {
        let root = TempDir::new().unwrap();
        let store = store(&root);
        let mut migration = request(b"bundled");
        let slot = ClashCore::ClashRs;
        migration.target = slot;
        migration.record = InstalledCoreRecord {
            identity: CoreIdentity::from_banner(
                slot,
                hash_file(&migration.source).unwrap(),
                "clash-rs 0.13.0",
                Some("v0.13.0"),
            )
            .unwrap(),
            provenance: CoreProvenance::Migrated,
        };
        store.install(&migration).await.unwrap();
        store.install(&migration).await.unwrap();
        assert_eq!(
            store.current(slot).await.unwrap(),
            Some(migration.record.clone())
        );

        let mut newer = migration.clone();
        newer.record.provenance = CoreProvenance::Manifest {
            tags: [slot.channel_tag().to_owned()].into(),
            anchored: true,
        };
        store.install(&newer).await.unwrap();
        store.install(&migration).await.unwrap();
        assert_eq!(store.current(slot).await.unwrap(), Some(newer.record));

        let record = store.paths.core_record_path(slot.binary_name());
        fs::write(&record, b"broken").unwrap();
        assert!(store.install(&migration).await.is_err());
        assert_eq!(fs::read(&record).unwrap(), b"broken");
    }

    #[tokio::test]
    async fn migration_ignores_loose_copies_overrides_and_disabled_builds() {
        use nyanpasu_paths::test_support::{Sources, resolve};
        let root = TempDir::new().unwrap();
        let base = camino::Utf8PathBuf::from_path_buf(root.path().to_owned()).unwrap();
        let data = base.join("data");
        let install = base.join("install");
        fs::create_dir_all(&install).unwrap();
        fs::create_dir_all(&data).unwrap();
        let slot = ClashCore::ClashRs;
        let kind: nyanpasu_utils::core::CoreType = (&slot).into();
        let name = kind.get_executable_name();
        let loose = data.join(name);
        fs::write(&loose, b"old download").unwrap();
        let paths = resolve(&Sources {
            default_config: base.join("config"),
            default_data: data,
            install_dir: Some(install.clone()),
            ..Sources::default()
        })
        .unwrap()
        .with_overrides(nyanpasu_paths::PathOverrides {
            default_core_binary: Some(loose.clone()),
            ..Default::default()
        });
        let store = FsBinaryInstaller::new(paths);
        let digest = hash_file(loose.as_std_path()).unwrap();
        assert_eq!(
            store
                .migrate_bundle(ClashCore::Mihomo, digest, "v1.19.35")
                .await,
            Ok(())
        );
        assert_eq!(
            store.migrate_bundle(slot, digest, "v0.13.0").await,
            Err(BlockReason::Missing)
        );
        assert_eq!(
            store
                .migrate_bundle(ClashCore::ClashRsAlpha, digest, "0.14.0-alpha+sha.155d236")
                .await,
            Err(BlockReason::UnknownBuild)
        );
        fs::write(install.join(name), b"unexpected replacement").unwrap();
        assert_eq!(
            store.migrate_bundle(slot, digest, "v0.13.0").await,
            Err(BlockReason::InvalidRecord)
        );
        assert!(store.current(slot).await.unwrap().is_none());
        assert!(store.current(ClashCore::Mihomo).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn resolves_the_managed_record_offline_and_refuses_a_corrupt_slot() {
        use nyanpasu_contracts::core_version::CoreVersionReader as _;
        let dir = TempDir::new().unwrap();
        let store = store(&dir);
        let reader = crate::core_version::CorePrograms::filesystem(store.paths.clone());
        let request = request(b"managed program");
        store.install(&request).await.unwrap();
        let program = reader.resolve(request.target).await.unwrap();
        assert_eq!(program.identity, request.record.identity);
        assert_eq!(program.path, store.binary(&request.record));
        fs::write(&program.path, b"changed").unwrap();
        assert_eq!(
            reader.resolve(request.target).await.unwrap_err(),
            nyanpasu_contracts::core_compat::BlockReason::InvalidRecord
        );
    }

    #[tokio::test]
    async fn commits_verified_files_and_reuses_the_same_program() {
        let dir = TempDir::new().unwrap();
        let store = store(&dir);
        let first = request(b"first");
        let core = first.target;
        assert_eq!(store.current(core).await.unwrap(), None);
        store.install(&first).await.unwrap();
        let program = store.binary(&first.record);
        let opened = File::open(&program).unwrap();
        store.install(&first).await.unwrap();
        let next = request(b"second");
        fs::write(&next.source, b"changed").unwrap();
        assert!(matches!(
            store.install(&next).await,
            Err(InstallCoreBinaryError::InvalidRecord { .. })
        ));
        assert_eq!(
            store.current(core).await.unwrap(),
            Some(first.record.clone())
        );
        let next = request(b"second");
        store.install(&next).await.unwrap();
        assert_eq!(store.current(core).await.unwrap(), Some(next.record));
        assert_eq!(
            BinarySha256::read(opened).unwrap(),
            first.record.identity.binary_sha256()
        );
    }

    #[tokio::test]
    async fn missing_or_broken_records_never_identify_a_bundled_slot() {
        let dir = TempDir::new().unwrap();
        let store = store(&dir);
        let first = request(b"first");
        let core = first.target;
        store.install(&first).await.unwrap();
        let path = store.paths.core_record_path(core.binary_name());
        fs::write(store.binary(&first.record), b"bad").unwrap();
        assert!(store.current(core).await.is_err());
        store.install(&first).await.unwrap();
        assert_eq!(store.current(core).await.unwrap(), Some(first.record));
        fs::write(&path, b"{}").unwrap();
        assert!(store.current(core).await.is_err());
        fs::remove_file(&path).unwrap();
        assert!(store.current(core).await.is_err());
    }

    #[tokio::test]
    async fn companion_follows_only_a_successful_commit() {
        let dir = TempDir::new().unwrap();
        let store = store(&dir);
        let mut first = request(b"first");
        let destination = store
            .paths
            .core_data_dir(first.target.binary_name())
            .into_std_path_buf();
        fs::create_dir_all(destination.parent().unwrap()).unwrap();
        let (staging, staged) = staged(&destination, "new");
        first.companion = Some(CoreBinaryCompanionPaths {
            staging: Arc::new(staging),
            staged,
        });
        fs::write(&first.source, b"wrong").unwrap();
        assert!(store.install(&first).await.is_err());
        assert!(!destination.exists());
        fs::write(&first.source, b"first").unwrap();
        store.install(&first).await.unwrap();
        assert_eq!(skill(&destination), "new");
    }

    fn staged(destination: &Path, skill: &str) -> (TempDir, PathBuf) {
        let staging = tempfile::Builder::new()
            .prefix("meow-alpha.staging-")
            .tempdir_in(destination.parent().unwrap())
            .unwrap();
        let staged = staging.path().join("new");
        std::fs::create_dir_all(staged.join("skills/meow-cli")).unwrap();
        std::fs::write(staged.join("skills/meow-cli/SKILL.md"), skill).unwrap();
        (staging, staged)
    }

    fn skill(destination: &Path) -> String {
        std::fs::read_to_string(destination.join("skills/meow-cli/SKILL.md")).unwrap()
    }

    #[test]
    fn a_first_companion_is_published_where_none_was() {
        let dir = TempDir::new().unwrap();
        let destination = dir.path().join("meow-alpha");
        let (_companion, staged) = staged(&destination, "skill");

        publish_companion(&staged, &destination).unwrap();

        assert_eq!(skill(&destination), "skill");
    }

    #[test]
    fn the_previous_files_left_by_an_interrupted_swap_are_restored_or_removed() {
        let dir = TempDir::new().unwrap();
        let destination = dir.path().join("meow-alpha");
        let previous = dir.path().join("meow-alpha.previous");
        // Interrupted between moving the old files aside and moving the new ones in.
        std::fs::create_dir_all(previous.join("skills/meow-cli")).unwrap();
        std::fs::write(previous.join("skills/meow-cli/SKILL.md"), "old skill").unwrap();
        let (_failed, failed) = staged(&destination, "unused");
        std::fs::remove_dir_all(&failed).unwrap();

        // The new files are gone, so the swap fails after restoring the only copy.
        publish_companion(&failed, &destination).unwrap_err();
        assert_eq!(skill(&destination), "old skill");
        assert!(!previous.exists());

        // With a destination in place, a leftover is only in the way.
        std::fs::create_dir_all(previous.join("skills")).unwrap();
        let (_companion, staged) = staged(&destination, "new skill");
        publish_companion(&staged, &destination).unwrap();
        assert_eq!(skill(&destination), "new skill");
        assert!(!previous.exists());
    }

    #[test]
    fn a_failed_swap_restores_the_previous_files() {
        let dir = TempDir::new().unwrap();
        let destination = dir.path().join("meow-alpha");
        std::fs::create_dir_all(destination.join("skills/meow-cli")).unwrap();
        std::fs::write(destination.join("skills/meow-cli/SKILL.md"), "old skill").unwrap();

        let error = publish_companion(&dir.path().join("missing"), &destination).unwrap_err();

        assert!(
            matches!(error, PublishCompanionError::MoveNew { .. }),
            "{error}"
        );
        assert_eq!(skill(&destination), "old skill");
        assert!(!dir.path().join("meow-alpha.previous").exists());
    }

    #[cfg(target_family = "unix")]
    #[test]
    fn a_linked_destination_is_left_alone() {
        let dir = TempDir::new().unwrap();
        let target = dir.path().join("elsewhere");
        std::fs::create_dir_all(target.join("skills/meow-cli")).unwrap();
        std::fs::write(target.join("skills/meow-cli/SKILL.md"), "linked skill").unwrap();
        let destination = dir.path().join("meow-alpha");
        std::os::unix::fs::symlink(&target, &destination).unwrap();
        let (_companion, staged) = staged(&destination, "new skill");

        let error = publish_companion(&staged, &destination).unwrap_err();

        assert!(
            matches!(error, PublishCompanionError::SymbolicLink { .. }),
            "{error}"
        );
        assert_eq!(skill(&destination), "linked skill");
    }
}
