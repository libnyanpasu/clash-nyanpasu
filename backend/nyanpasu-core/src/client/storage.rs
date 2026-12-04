//! The storage page's operations: where the application keeps its files, how much
//! space they take, the configuration backups, and moving the directories elsewhere.
//!
//! Stateless filesystem reads (and deleting a backup) over the injected
//! [`PathResolver`](nyanpasu_paths::PathResolver); blocking work runs on
//! `spawn_blocking`, like [`NyanpasuClient::create_config_backup`]. A relocation is only
//! checked and scheduled here; the next launch carries it out before opening any store.

use std::path::PathBuf;

use camino::Utf8PathBuf;
use enumflags2::BitFlags;
use nyanpasu_config::application::ClashCore;
use nyanpasu_ipc::types::ServiceStatus;
use nyanpasu_migration::{
    backup::{BackupError, BackupName, BackupStore, ListedBackup},
    relocation::{
        self, CleanupOutcome, IntentError, IntentState, LedgerError, Probes, RelocationBlocker,
        RelocationCheck, RelocationFailure, RelocationRequest, RootBytes, Target,
    },
};
use nyanpasu_paths::{
    DirSource, PathResolver, Root, ShadowedSource,
    usage::{self, MeasureError, StorageUsage},
};
use snafu::Snafu;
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

/// Where one directory is and whether the user can move it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirLocation {
    pub path: Utf8PathBuf,
    pub source: DirSource,
    pub default: Utf8PathBuf,
    /// The portable layout and environment variables fix a directory.
    pub changeable: bool,
    /// Lower sources that name another directory and are ignored.
    pub shadowed: Vec<ShadowedSource>,
}

/// The storage page's view of the directory locations and of past relocations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageRelocation {
    pub config: DirLocation,
    pub data: DirLocation,
    /// A relocation is scheduled for the next launch.
    pub scheduled: bool,
    /// The last relocation failed and the user has not dismissed it.
    pub last_failure: Option<RelocationFailure>,
    /// Originals a relocation could not delete.
    pub leftovers: Vec<Utf8PathBuf>,
}

/// A notice on the storage page the user can dismiss.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StorageNotice {
    /// The last relocation failed.
    RelocationFailed,
    /// Originals that could not be deleted; they stay on disk.
    CleanupLeftovers,
}

#[derive(Debug, Snafu)]
pub enum RelocationError {
    #[snafu(context(false), display("failed to access the relocation intent"))]
    Intent { source: IntentError },
    #[snafu(
        context(false),
        display("failed to access the relocation cleanup ledger")
    )]
    Ledger { source: LedgerError },
    #[snafu(context(false), display("failed to measure the directories"))]
    Measure { source: MeasureError },
    /// The request is not allowed; the check says why.
    #[snafu(display("the storage relocation is not allowed"))]
    Blocked { check: Box<RelocationCheck> },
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

    /// Where both directories are, how they were chosen, and what past relocations left.
    pub async fn storage_relocation(&self) -> Result<StorageRelocation, RelocationError> {
        let paths = self.inner.paths.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                let intent = relocation::read_intent(paths.app_config_dir())?;
                let ledger = relocation::read_ledger(paths.app_config_dir())?;
                Ok(StorageRelocation {
                    config: dir_location(&paths, Root::Config),
                    data: dir_location(&paths, Root::Data),
                    scheduled: intent
                        .as_ref()
                        .is_some_and(|intent| !matches!(intent.state, IntentState::Failed { .. })),
                    last_failure: intent.and_then(|intent| match intent.state {
                        IntentState::Failed { failure } => Some(failure),
                        _ => None,
                    }),
                    leftovers: ledger.map(|ledger| ledger.leftovers()).unwrap_or_default(),
                })
            })
            .await,
        )
    }

    /// Checks a request: each target, the space on each volume, and that no system
    /// service runs the core with the current directories.
    pub async fn check_storage_relocation(
        &self,
        request: RelocationRequest,
    ) -> Result<RelocationCheck, RelocationError> {
        let paths = self.inner.paths.clone();
        let service = self.service_status().status;
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                let mut check = check_relocation(&paths, &request)?;
                block_for_service(&mut check, &service);
                Ok(check)
            })
            .await,
        )
    }

    /// Checks the request again and schedules it for the next launch. The caller restarts
    /// the application afterwards.
    ///
    /// # Errors
    /// [`RelocationError::Blocked`] with the check when anything blocks the request.
    pub async fn schedule_storage_relocation(
        &self,
        request: RelocationRequest,
    ) -> Result<(), RelocationError> {
        let check = self.check_storage_relocation(request).await?;
        let Some(moves) = check.moves() else {
            return Err(RelocationError::Blocked {
                check: Box::new(check),
            });
        };
        let paths = self.inner.paths.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || relocation::schedule(&paths, moves)).await,
        )?;
        Ok(())
    }

    /// Tries again to delete the originals a relocation left.
    pub async fn retry_storage_cleanup(&self) -> Result<CleanupOutcome, RelocationError> {
        let paths = self.inner.paths.clone();
        Ok(nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || relocation::retry_cleanup(&paths)).await,
        )?)
    }

    /// Hides a notice. Dismissing leftovers forgets them; the files stay on disk.
    pub async fn dismiss_storage_notice(
        &self,
        notice: StorageNotice,
    ) -> Result<(), RelocationError> {
        let paths = self.inner.paths.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || -> Result<(), RelocationError> {
                match notice {
                    StorageNotice::RelocationFailed => relocation::dismiss(&paths)?,
                    StorageNotice::CleanupLeftovers => relocation::dismiss_cleanup(&paths)?,
                }
                Ok(())
            })
            .await,
        )
    }

    pub(super) fn backup_store(&self) -> BackupStore {
        BackupStore::new(self.inner.paths.backups_dir().into_std_path_buf())
    }
}

fn dir_location(paths: &PathResolver, root: Root) -> DirLocation {
    let location = paths.location(root);
    DirLocation {
        path: location.path.clone(),
        source: location.source.clone(),
        default: location.default.clone(),
        changeable: !matches!(
            location.source,
            DirSource::Portable | DirSource::Environment { .. }
        ),
        shadowed: location.shadowed.clone(),
    }
}

/// An installed service keeps running the core with the directories it was installed with,
/// and tells whose it is by the config dir only; every form waits until it is uninstalled.
fn block_for_service(check: &mut RelocationCheck, service: &ServiceStatus) {
    if *service != ServiceStatus::NotInstalled {
        check.blockers.push(RelocationBlocker::ServiceInstalled);
    }
}

/// Probes the targets and weighs them against what each root holds now.
fn check_relocation(
    paths: &PathResolver,
    request: &RelocationRequest,
) -> Result<RelocationCheck, MeasureError> {
    let probe = |root: Root| {
        request.target(root).map(|target| {
            let path = match target {
                Target::Folder(path) => path.clone(),
                Target::Default => paths.location(root).default.clone(),
            };
            relocation::probe_target(&path)
        })
    };
    let probes = Probes {
        config: probe(Root::Config),
        data: probe(Root::Data),
    };
    // The roots are measured as the storage page measures them; a root nested in the
    // other counts in both, which can only make the space check stricter.
    let (progress, _) = watch::channel(StorageUsage::default());
    let usage = usage::measure(paths, &[], &progress)?;
    let bytes_of = |root: Root| {
        usage
            .roots
            .iter()
            .find(|usage| usage.root == root)
            .map_or(0, |usage| usage.bytes)
    };
    Ok(relocation::evaluate(
        paths,
        request,
        &probes,
        RootBytes {
            config: bytes_of(Root::Config),
            data: bytes_of(Root::Data),
        },
    ))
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
    async fn default_directories_can_be_moved_and_nothing_is_pending() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;

        let relocation = client.storage_relocation().await.unwrap();

        assert!(relocation.config.changeable && relocation.data.changeable);
        assert_eq!(relocation.data.source, DirSource::Default);
        assert_eq!(relocation.data.path.as_std_path(), dir.path().join("data"));
        assert!(!relocation.scheduled);
        assert_eq!(relocation.last_failure, None);
        assert!(relocation.leftovers.is_empty());
    }

    #[test]
    fn a_portable_or_environment_directory_is_not_changeable() {
        let base = tempdir().unwrap();
        let base = Utf8PathBuf::from_path_buf(base.path().to_owned()).unwrap();
        let paths = nyanpasu_paths::test_support::resolve(&nyanpasu_paths::test_support::Sources {
            app_name: "clash-nyanpasu".into(),
            default_config: base.join("config"),
            default_data: base.join("data"),
            environment: nyanpasu_paths::StorageEnvironment {
                config: Some(base.join("env-config").into_string().into()),
                data: None,
            },
            ..Default::default()
        })
        .unwrap();

        assert!(!dir_location(&paths, Root::Config).changeable);
        assert!(dir_location(&paths, Root::Data).changeable);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn each_form_schedules_its_moves_for_the_next_launch() {
        let target = tempdir().unwrap();
        let target = Utf8PathBuf::from_path_buf(target.path().to_owned()).unwrap();
        let forms = [
            (Some(target.join("config")), None),
            (None, Some(target.join("data"))),
            (Some(target.join("config")), Some(target.join("data"))),
        ];
        for (config, data) in forms {
            let dir = tempdir().unwrap();
            let client = test_client(&dir).await;
            let request = RelocationRequest {
                config: config.clone().map(Target::Folder),
                data: data.clone().map(Target::Folder),
            };

            client.schedule_storage_relocation(request).await.unwrap();

            let paths = &client.inner.paths;
            let intent = relocation::read_intent(paths.app_config_dir())
                .unwrap()
                .unwrap();
            let targets: Vec<(Root, Utf8PathBuf)> = intent
                .moves
                .iter()
                .map(|dir_move| (dir_move.root, dir_move.to.clone()))
                .collect();
            let expected: Vec<(Root, Utf8PathBuf)> = [(Root::Config, config), (Root::Data, data)]
                .into_iter()
                .filter_map(|(root, to)| Some((root, to?)))
                .collect();
            assert_eq!(targets, expected);
            assert!(client.storage_relocation().await.unwrap().scheduled);
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_blocked_request_is_not_scheduled() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;
        let request = RelocationRequest {
            config: None,
            data: Some(Target::Folder(
                Utf8PathBuf::from_path_buf(dir.path().join("data")).unwrap(),
            )),
        };

        let error = client
            .schedule_storage_relocation(request)
            .await
            .unwrap_err();

        assert!(matches!(error, RelocationError::Blocked { .. }));
        assert!(
            relocation::read_intent(client.inner.paths.app_config_dir())
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn an_installed_service_blocks_every_form() {
        for status in [ServiceStatus::Stopped, ServiceStatus::Running] {
            let mut check = RelocationCheck {
                dirs: Vec::new(),
                volumes: Vec::new(),
                blockers: Vec::new(),
            };
            block_for_service(&mut check, &status);
            assert_eq!(check.blockers, vec![RelocationBlocker::ServiceInstalled]);
        }
        let mut check = RelocationCheck {
            dirs: Vec::new(),
            volumes: Vec::new(),
            blockers: Vec::new(),
        };
        block_for_service(&mut check, &ServiceStatus::NotInstalled);
        assert!(check.blockers.is_empty());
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
