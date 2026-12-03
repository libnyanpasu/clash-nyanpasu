//! The storage page's operations: where the application keeps its files, how much
//! space they take, and the configuration backups.
//!
//! Stateless filesystem reads (and deleting a backup) over the injected
//! [`PathResolver`](nyanpasu_paths::PathResolver); blocking work runs on
//! `spawn_blocking`, like [`NyanpasuClient::create_config_backup`].

use std::path::PathBuf;

use camino::Utf8PathBuf;
use enumflags2::BitFlags;
use nyanpasu_config::application::ClashCore;
use nyanpasu_migration::backup::{BackupError, BackupName, BackupStore, ListedBackup};
use nyanpasu_paths::usage::{self, MeasureError, StorageUsage};
use tokio::sync::watch;

use super::NyanpasuClient;

/// The directories the storage page lists.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageLocations {
    pub config: Utf8PathBuf,
    pub data: Utf8PathBuf,
    pub logs: Utf8PathBuf,
    pub backups: Utf8PathBuf,
    /// The directory of the executable and its bundled cores; `None` when it is unknown.
    pub install: Option<Utf8PathBuf>,
}

impl NyanpasuClient {
    /// The resolved directories; nothing is read from disk.
    pub fn storage_locations(&self) -> StorageLocations {
        let paths = &self.inner.paths;
        StorageLocations {
            config: paths.app_config_dir().to_owned(),
            data: paths.app_data_dir().to_owned(),
            logs: paths.app_logs_dir(),
            backups: paths.backups_dir(),
            install: paths.app_install_dir().ok().map(ToOwned::to_owned),
        }
    }

    /// Measures the config and data roots and waits for the whole walk, which reads
    /// metadata only; core executables in the data root count as binaries.
    ///
    /// `progress` receives the running totals while the walk goes on, as
    /// [`usage::measure`] describes, and the returned value last. It is dropped when the
    /// measurement ends, so a receiver's `changed()` then fails.
    pub async fn measure_storage_usage(
        &self,
        progress: watch::Sender<StorageUsage>,
    ) -> Result<StorageUsage, MeasureError> {
        let paths = self.inner.paths.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                let binary_names: Vec<&str> = BitFlags::<ClashCore>::all()
                    .iter()
                    .map(|core| core.binary_name())
                    .collect();
                usage::measure(&paths, &binary_names, &progress)
            })
            .await,
        )
    }

    /// The backups, newest first.
    pub async fn list_config_backups(&self) -> Result<Vec<ListedBackup>, BackupError> {
        let backups = self.backup_store();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || backups.list()).await,
        )
    }

    /// Deletes one backup directory.
    pub async fn delete_config_backup(&self, name: BackupName) -> Result<(), BackupError> {
        let backups = self.backup_store();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || backups.delete(&name)).await,
        )
    }

    /// The path of an existing backup directory, for a frontend to open.
    pub fn config_backup_path(&self, name: &BackupName) -> Result<PathBuf, BackupError> {
        Ok(self.backup_store().get(name)?.path)
    }

    pub(super) fn backup_store(&self) -> BackupStore {
        BackupStore::new(self.inner.paths.backups_dir().into_std_path_buf())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_migration::backup::{BackupOrigin, BackupParseError};
    use nyanpasu_paths::usage::UsageCategory;
    use tempfile::tempdir;

    use crate::client::test_support::facade::test_client;

    fn bytes_of(usage: &StorageUsage, category: UsageCategory) -> u64 {
        usage
            .categories
            .iter()
            .find(|entry| entry.category == category)
            .map(|entry| entry.bytes)
            .unwrap_or_default()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn locations_are_the_resolver_directories() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;

        let locations = client.storage_locations();

        assert_eq!(locations.config.as_std_path(), dir.path());
        assert_eq!(locations.data.as_std_path(), dir.path().join("data"));
        assert_eq!(
            locations.logs.as_std_path(),
            dir.path().join("data").join("logs")
        );
        assert_eq!(
            locations.backups.as_std_path(),
            dir.path().join("data").join("backups")
        );
        assert_eq!(locations.install, None);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_core_executable_in_the_data_root_counts_as_a_binary() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;
        let data = dir.path().join("data");
        let executable = if cfg!(windows) {
            "mihomo.exe"
        } else {
            "mihomo"
        };
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(data.join(executable), vec![0; 4096]).unwrap();

        let (progress, receiver) = watch::channel(StorageUsage::default());
        let usage = client.measure_storage_usage(progress).await.unwrap();

        assert!(usage.done);
        assert_eq!(*receiver.borrow(), usage, "the last progress is the result");
        assert_eq!(bytes_of(&usage, UsageCategory::Binary), 4096);
        let total: u64 = usage.categories.iter().map(|entry| entry.bytes).sum();
        assert_eq!(
            usage.roots[0].bytes, total,
            "the data root lies in the config root"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_created_backup_is_listed_opened_and_deleted() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;
        assert!(client.list_config_backups().await.unwrap().is_empty());

        let created = client.create_config_backup().await.unwrap();
        let listed = client.list_config_backups().await.unwrap();

        let [
            ListedBackup {
                backup: entry,
                pruned_next: false,
            },
        ] = listed.as_slice()
        else {
            panic!("expected one backup that is kept: {listed:?}");
        };
        assert_eq!(entry.name.as_str(), created.name);
        assert_eq!(entry.origin, BackupOrigin::Manual);
        assert!(entry.app_version.is_some());
        assert!(entry.bytes > 0);
        assert_eq!(
            client.config_backup_path(&entry.name).unwrap(),
            created.path
        );

        client
            .delete_config_backup(entry.name.clone())
            .await
            .unwrap();
        assert!(!created.path.exists());
        assert!(client.list_config_backups().await.unwrap().is_empty());
        assert!(matches!(
            client.config_backup_path(&entry.name),
            Err(BackupError::NotABackup(BackupParseError::Io { .. }))
        ));
    }
}
