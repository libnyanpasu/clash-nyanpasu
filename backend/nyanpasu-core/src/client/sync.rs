//! Configuration sync as the facade exposes it.
//!
//! The owner lives in [`crate::sync`]; this module supplies the production
//! adapters that read and write through the existing configuration owners and
//! the files the resolver names, and the facade methods RPC calls.

use nyanpasu_contracts::sync::{ProviderConfig, ProviderSecrets, ReplicaRole, SyncNetwork};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Arc,
};

use nyanpasu_config::{
    application::NyanpasuAppConfig, clash::config::ClashConfig, sync::PortableDocument,
};
use nyanpasu_paths::{LogicalPath, PathResolver};
use nyanpasu_runtime_values::{
    configuration::BackgroundChangeOrigin,
    sync::{SyncConflict, SyncConnectionReport, SyncDevice, SyncResolution, SyncStatus},
};
use nyanpasu_state_engine::Version;
use snafu::{ResultExt as _, Snafu};

use crate::{
    client::{
        application::ApplicationClient, clash_config::ClashConfigClient, profiles::ProfilesClient,
    },
    state::{
        application::ApplicationSnapshot, mutation::ports::Attribution,
        profiles::actor::ApplySyncedFileRequest,
    },
    sync::{
        self, SyncFailure,
        client::SyncClient,
        engine::CycleReport,
        ports::{
            ApplyError, ApplyOutcome, CommittedDocument, CommittedProfiles, FileChange,
            PortableStatePort, ProfileCapture, SnapshotContents, SnapshotSummary, SyncFilePort,
            SyncPorts, SyncSnapshotPort, SyncStatusSink,
        },
        settings::{FileSyncSettingsStore, SyncSettingsStore},
        state::open_or_unavailable,
    },
};

#[derive(Debug, Snafu)]
pub enum Error {
    #[snafu(display("failed to start the sync owner"))]
    Start { source: sync::client::Error },
    #[snafu(display("failed to read the sync status"))]
    Status { source: sync::client::Error },
    #[snafu(display("failed to read the sync settings"))]
    Settings { source: sync::client::Error },
    #[snafu(display("failed to read the open conflicts"))]
    Conflicts { source: sync::client::Error },
}

/// Supplies the active session port to the shell's sync transports.
pub type SyncAdapterFactory =
    Box<dyn FnOnce(Arc<dyn nyanpasu_contracts::net::SelfProxyPortSource>) -> SyncAdapters + Send>;

/// The adapters a shell injects to enable sync.
pub struct SyncAdapters {
    pub remote: Arc<dyn nyanpasu_contracts::sync::RemoteStoreFactory>,
    pub secrets: Arc<dyn nyanpasu_contracts::sync::SecretStore>,
}

/// Publishes status to whoever subscribes, such as the RPC event bridge.
#[derive(Clone)]
pub struct SyncStatusHub {
    activity: Option<super::activity::ActivityReporter>,
    sender: tokio::sync::watch::Sender<SyncStatus>,
}

impl Default for SyncStatusHub {
    fn default() -> Self {
        let (sender, _) = tokio::sync::watch::channel(SyncStatus::default());
        Self {
            sender,
            activity: None,
        }
    }
}

impl SyncStatusHub {
    pub(super) fn observed(activity: super::activity::ActivityReporter) -> Self {
        Self {
            activity: Some(activity),
            ..Self::default()
        }
    }
    #[must_use]
    pub fn subscribe(&self) -> tokio::sync::watch::Receiver<SyncStatus> {
        self.sender.subscribe()
    }

    #[must_use]
    pub fn current(&self) -> SyncStatus {
        self.sender.borrow().clone()
    }
}

impl SyncStatusSink for SyncStatusHub {
    fn started(&self, origin: nyanpasu_runtime_values::activity::Origin) {
        if let Some(activity) = &self.activity {
            activity.cycle(super::activity::Cycle::Started(origin))
        }
    }
    fn progress(&self, status: &SyncStatus) {
        if let Some(activity) = &self.activity {
            activity.sync_progress(status)
        }
    }
    fn finished(&self, failed: bool, conflicts: u32) {
        if let Some(activity) = &self.activity {
            activity.cycle(super::activity::Cycle::Finished { failed, conflicts })
        }
    }
    fn publish(&self, status: &SyncStatus) {
        self.sender.send_replace(status.clone());
    }
}

/// Reads and writes the three documents through their owners.
pub struct OwnerStatePort {
    pub(crate) application: ApplicationClient,
    pub(crate) clash: ClashConfigClient,
    pub(crate) profiles: ProfilesClient,
    pub(crate) paths: PathResolver,
}

#[async_trait::async_trait]
impl PortableStatePort for OwnerStatePort {
    async fn application(&self) -> Result<CommittedDocument<NyanpasuAppConfig>, ApplyError> {
        let snapshot: ApplicationSnapshot = self.application.snapshot();
        Ok(CommittedDocument {
            state: snapshot.state,
            version: snapshot.version,
        })
    }

    async fn clash(&self) -> Result<CommittedDocument<ClashConfig>, ApplyError> {
        let snapshot = self.clash.snapshot();
        Ok(CommittedDocument {
            state: snapshot.state,
            version: snapshot.version,
        })
    }

    /// Reads the catalog, its version and its portable files under the content
    /// read guard, so a file promoted by an in-flight write cannot be paired
    /// with the catalog that preceded it.
    async fn profiles(&self, capture: ProfileCapture) -> Result<CommittedProfiles, ApplyError> {
        let reader = self.profiles.content_reader();
        let paths = self.paths.clone();
        nyanpasu_owner_support::blocking::join(
            reader
                .committed(move |versioned| {
                    tokio::task::spawn_blocking(move || {
                        let state = versioned.state.clone();
                        state.validate().map_err(|errors| ApplyError::File {
                            path: sync::ports::PROFILES_ITEM.to_owned(),
                            reason: format!("{errors:?}"),
                        })?;
                        let version = versioned.version;
                        let document = match capture {
                            ProfileCapture::Sync | ProfileCapture::RestoreCatalog => {
                                read_bytes(paths.profiles_path().as_std_path())?.unwrap_or_default()
                            }
                            _ => Vec::new(),
                        };
                        let files = nyanpasu_config::sync::portable_profile_files(&state)
                            .into_iter()
                            .filter(|file| capture.includes(file))
                            .filter_map(|file| {
                                let path = paths.app_profiles_dir().join(&file);
                                let path = path.as_std_path();
                                let result = check_mutation_path(&paths, path)
                                    .and_then(|()| read_bytes(path));
                                Some((file, result.transpose()?))
                            })
                            .collect();
                        Ok(CommittedProfiles {
                            state,
                            version,
                            files,
                            document,
                        })
                    })
                })
                .await
                .map_err(|error| ApplyError::File {
                    path: sync::ports::PROFILES_ITEM.to_owned(),
                    reason: error.to_string(),
                })?,
        )
    }

    fn versions(&self) -> [Version; 3] {
        [
            self.application.snapshot().version,
            self.clash.snapshot().version,
            self.profiles.version(),
        ]
    }

    async fn validate_merge(
        &self,
        expected: Version,
        merged: &PortableDocument,
        files: sync::ports::ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError> {
        use nyanpasu_config::sync::DocumentKind;
        let validated = |result: Result<(), crate::state::config_error::ConfigError>| {
            result.map_or_else(
                |error| outcome_from_config(&error),
                |()| ApplyOutcome::Validated,
            )
        };
        let rejected = |item: &str, reason: String| ApplyError::Rejected {
            item: item.to_owned(),
            reason,
        };
        match merged.document {
            DocumentKind::Application => {
                let next = nyanpasu_config::sync::apply_application(
                    &self.application.snapshot().state,
                    merged,
                )
                .map_err(|error| rejected(sync::ports::APPLICATION_ITEM, error.to_string()))?;
                Ok(validated(
                    self.application.validate_sync(next, expected).await,
                ))
            }
            DocumentKind::Clash => {
                let next = nyanpasu_config::sync::apply_clash(&self.clash.snapshot().state, merged)
                    .map_err(|error| rejected(sync::ports::CLASH_ITEM, error.to_string()))?;
                Ok(validated(self.clash.validate_sync(next, expected).await))
            }
            DocumentKind::Profiles => {
                let next = nyanpasu_config::sync::apply_profiles(&self.profiles.snapshot(), merged)
                    .map_err(|error| rejected(sync::ports::PROFILES_ITEM, error.to_string()))?;
                Ok(
                    match self.profiles.validate_sync(next, expected, files).await {
                        Ok(()) => ApplyOutcome::Validated,
                        Err(error) => outcome_from_profiles(error),
                    },
                )
            }
        }
    }

    async fn apply_application(
        &self,
        expected: Version,
        merged: &PortableDocument,
    ) -> Result<ApplyOutcome, ApplyError> {
        let current = self.application.snapshot();
        if current.version != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        let next =
            nyanpasu_config::sync::apply_application(&current.state, merged).map_err(|error| {
                ApplyError::Rejected {
                    item: "app/application".to_owned(),
                    reason: error.to_string(),
                }
            })?;
        // The owner reports how the change ended, in its own order.
        let by = Attribution::from(BackgroundChangeOrigin::SyncApplication);
        Ok(
            match self.application.replace_for(next, Some(expected), by).await {
                Ok(_) => ApplyOutcome::Committed { deferred: false },
                Err(error) => outcome_from_config(&error),
            },
        )
    }

    async fn apply_clash(
        &self,
        expected: Version,
        merged: &PortableDocument,
    ) -> Result<ApplyOutcome, ApplyError> {
        let current = self.clash.snapshot();
        if current.version != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        let next = nyanpasu_config::sync::apply_clash(&current.state, merged).map_err(|error| {
            ApplyError::Rejected {
                item: "app/clash".to_owned(),
                reason: error.to_string(),
            }
        })?;
        // The owner reports how the change ended, in its own order.
        let by = Attribution::from(BackgroundChangeOrigin::SyncClash);
        Ok(
            match self.clash.replace_for(next, Some(expected), by).await {
                Ok(_) => ApplyOutcome::Committed { deferred: false },
                Err(error) => outcome_from_config(&error),
            },
        )
    }

    async fn apply_profiles(
        &self,
        expected: Version,
        merged: &PortableDocument,
        files: sync::ports::ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError> {
        if self.profiles.version() != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        let current = self.profiles.snapshot();
        let next = nyanpasu_config::sync::apply_profiles(&current, merged).map_err(|error| {
            ApplyError::Rejected {
                item: "app/profiles".to_owned(),
                reason: error.to_string(),
            }
        })?;
        // The owner reports how the change ended, in its own order.
        let by = Attribution::from(BackgroundChangeOrigin::SyncProfiles);
        let replaced = self.profiles.replace_for(next, Some(expected), files, by);
        Ok(match replaced.await {
            Ok(report) => {
                // A committed catalog whose runtime application is deferred still
                // saved the source, so the baseline may advance; the deferral is
                // reported as a degradation, not as a failed commit.
                let deferred = !report.degradations.is_empty()
                    || report.runtime_degradations.iter().any(|degradation| {
                        matches!(
                            degradation.reason,
                            nyanpasu_runtime_values::runtime::DegradationReason::RuntimeDeferred { .. }
                        )
                    });
                ApplyOutcome::ProfilesCommitted {
                    deferred,
                    files: report.synced_files,
                }
            }
            Err(error) => outcome_from_profiles(error),
        })
    }

    async fn restore_profiles(
        &self,
        expected: Version,
        candidate: nyanpasu_config::profile::Profiles,
        files: sync::ports::ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError> {
        Ok(
            match self
                .profiles
                .restore_profiles(candidate, expected, files)
                .await
            {
                Ok(report) => ApplyOutcome::ProfilesCommitted {
                    deferred: !report.degradations.is_empty()
                        || !report.runtime_degradations.is_empty(),
                    files: report.synced_files,
                },
                Err(error) => outcome_from_profiles(error),
            },
        )
    }

    async fn apply_profile_file(
        &self,
        _files: &dyn SyncFilePort,
        mut change: FileChange<'_>,
        active: Option<&str>,
    ) -> Result<ApplyOutcome, ApplyError> {
        use nyanpasu_config::profile::ManagedProfilePath;
        use sync::ports::ScannedFile;

        if change.replacement.is_some() && matches!(change.scanned, ScannedFile::Unmanaged) {
            change.scanned = ScannedFile::Absent;
        }
        let Some(name) = change.logical.as_str().strip_prefix("profiles/") else {
            return Err(ApplyError::File {
                path: change.logical.to_string(),
                reason: "not a profile file".to_owned(),
            });
        };
        let path = ManagedProfilePath::new(name).map_err(|error| ApplyError::File {
            path: change.logical.to_string(),
            reason: error.to_string(),
        })?;
        let replacement = match change.replacement {
            Some(bytes) => match std::str::from_utf8(bytes) {
                Ok(text) => Some(text.to_owned()),
                Err(error) => {
                    return Ok(ApplyOutcome::Refused {
                        reason: format!("profile text is not valid UTF-8: {error}"),
                    });
                }
            },
            None => None,
        };
        let expected = match change.scanned {
            ScannedFile::Absent => Some(None),
            ScannedFile::Content(bytes) => Some(Some(bytes.to_vec())),
            ScannedFile::Unmanaged => None,
        };
        Ok(self
            .profiles
            .apply_synced_file(ApplySyncedFileRequest {
                path,
                expected_active: active.map(str::to_owned),
                expected,
                replacement,
                attribution: Attribution::from(BackgroundChangeOrigin::SyncProfiles),
            })
            .await
            .unwrap_or_else(|error| ApplyOutcome::Unavailable {
                reason: error.to_string(),
            }))
    }
}

/// Reads and writes profile files and tray icons at the resolver's paths.
pub struct ResolverFilePort {
    paths: PathResolver,
}

impl ResolverFilePort {
    #[must_use]
    pub fn new(paths: PathResolver) -> Self {
        Self { paths }
    }

    fn physical(&self, logical: &LogicalPath) -> Result<PathBuf, ApplyError> {
        let mut segments = logical.segments();
        let root = match segments.next() {
            Some("profiles") => self.paths.app_profiles_dir(),
            Some("icons") => self.paths.app_config_dir().join("icons"),
            _ => {
                return Err(ApplyError::File {
                    path: logical.to_string(),
                    reason: "not a file item".to_owned(),
                });
            }
        };
        let mut path = root.into_std_path_buf();
        for segment in segments {
            path.push(segment);
        }
        Ok(path)
    }

    fn mutation_path(&self, logical: &LogicalPath) -> Result<PathBuf, ApplyError> {
        let path = self.physical(logical)?;
        check_mutation_path(&self.paths, &path)?;
        Ok(path)
    }
}

impl SyncFilePort for ResolverFilePort {
    fn read_text(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        read_bytes(&self.physical(logical)?)
    }

    fn write_text(&self, logical: &LogicalPath, bytes: &[u8]) -> Result<(), ApplyError> {
        use std::io::Write as _;

        let path = self.mutation_path(logical)?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).at_path(&path)?;
        }
        atomicwrites::AtomicFile::new(&path, atomicwrites::OverwriteBehavior::AllowOverwrite)
            .write(|file| file.write_all(bytes))
            .at_path(&path)
    }

    fn remove_text(&self, logical: &LogicalPath) -> Result<(), ApplyError> {
        let path = self.mutation_path(logical)?;
        optional_file(&path, std::fs::remove_file(&path))?;
        Ok(())
    }

    fn read_document(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        let path = match logical.as_str() {
            "app/application" => self.paths.application_config_path(),
            "app/clash" => self.paths.clash_config_path(),
            "app/profiles" => self.paths.profiles_path(),
            other => {
                return Err(ApplyError::File {
                    path: other.to_owned(),
                    reason: "not a configuration document".to_owned(),
                });
            }
        };
        read_bytes(path.as_std_path())
    }
}

fn outcome_from_profiles(error: nyanpasu_runtime_values::profiles::ProfilesError) -> ApplyOutcome {
    use nyanpasu_runtime_values::profiles::ProfilesError;
    match error {
        ProfilesError::VersionConflict { .. } => ApplyOutcome::VersionConflict,
        ProfilesError::Commit { source, .. } => outcome_from_aborted(&source),
        ProfilesError::ValidationFailed { .. } => ApplyOutcome::Refused {
            reason: error.to_string(),
        },
        _ => ApplyOutcome::Unavailable {
            reason: error.to_string(),
        },
    }
}

/// The owner result is interpreted the same way before and during apply.
fn outcome_from_config(error: &crate::state::config_error::ConfigError) -> ApplyOutcome {
    use crate::state::config_error::ConfigError;
    match error {
        ConfigError::VersionConflict { .. } => ApplyOutcome::VersionConflict,
        ConfigError::Commit { source, .. } => outcome_from_aborted(source),
        other => ApplyOutcome::Unavailable {
            reason: other.to_string(),
        },
    }
}

/// A source that refused a candidate is not retried unchanged; one that could
/// not be checked is transient.
fn outcome_from_aborted(
    aborted: &nyanpasu_runtime_values::mutation::CommitAborted,
) -> ApplyOutcome {
    use nyanpasu_runtime_values::mutation::CommitAborted;
    match aborted {
        CommitAborted::RuntimeRefused { .. } => ApplyOutcome::Refused {
            reason: aborted.to_string(),
        },
        CommitAborted::RuntimeFailed { .. }
        | CommitAborted::WriteConfig { .. }
        | CommitAborted::RecoverAfterWriteFailure { .. } => ApplyOutcome::Unavailable {
            reason: aborted.to_string(),
        },
    }
}

fn optional_file<T>(path: &Path, result: std::io::Result<T>) -> Result<Option<T>, ApplyError> {
    match result {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        other => other.at_path(path).map(Some),
    }
}

fn read_bytes(path: &Path) -> Result<Option<Vec<u8>>, ApplyError> {
    optional_file(path, std::fs::read(path))
}

fn check_mutation_path(paths: &PathResolver, path: &Path) -> Result<(), ApplyError> {
    let root = paths.app_config_dir().as_std_path();
    let relative = path.strip_prefix(root).at_path(path)?;
    let mut entry = root.to_owned();
    for component in relative {
        entry.push(component);
        let Some(metadata) = optional_file(relative, std::fs::symlink_metadata(&entry))? else {
            break;
        };
        if super::runtime::is_symlink_or_reparse(&metadata) {
            return Err(ApplyError::File {
                path: relative.display().to_string(),
                reason: "Sync cannot modify this path because it contains a symbolic link or reparse point."
                    .to_owned(),
            });
        }
    }
    Ok(())
}

mod snapshot;

const KEPT_SNAPSHOTS: usize = 20;
const KEPT_FOR: jiff::SignedDuration = jiff::SignedDuration::from_hours(30 * 24);
const PARTIAL_SUFFIX: &str = ".partial";
const MANIFEST_FILE: &str = "manifest.json";

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum SnapshotVersion {
    V3,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct SnapshotManifest {
    version: SnapshotVersion,
    #[serde(flatten)]
    integrity: snapshot::Integrity,
    #[serde(flatten)]
    summary: SnapshotSummary,
}

/// Pre-image snapshots under `<data>/sync/snapshots/<id>/`.
pub struct FsSnapshotPort {
    machine: Arc<nyanpasu_contracts::sync::MachineIdentity>,
    root: PathBuf,
}

impl FsSnapshotPort {
    #[must_use]
    pub fn new(
        paths: &PathResolver,
        machine: Arc<nyanpasu_contracts::sync::MachineIdentity>,
    ) -> Self {
        Self {
            machine,
            root: paths
                .app_data_dir()
                .join("sync/snapshots")
                .into_std_path_buf(),
        }
    }

    pub fn list(&self) -> Vec<SnapshotSummary> {
        let Ok(entries) = std::fs::read_dir(&self.root) else {
            return Vec::new();
        };
        let mut summaries: Vec<SnapshotSummary> = entries
            .filter_map(Result::ok)
            .filter_map(|entry| Some(read_manifest(&entry.path()).ok()?.0.summary))
            .collect();
        summaries.sort_by_cached_key(|summary| {
            std::cmp::Reverse(summary.created_at.parse::<jiff::Timestamp>().ok())
        });
        summaries
    }

    fn prune(&self, keep: Option<&str>) {
        let oldest = jiff::Timestamp::now() - KEPT_FOR;
        let expired = self
            .list()
            .into_iter()
            .skip(KEPT_SNAPSHOTS)
            .filter(|snapshot| {
                snapshot
                    .created_at
                    .parse::<jiff::Timestamp>()
                    .is_ok_and(|created| created < oldest)
            })
            .filter(|snapshot| Some(snapshot.id.as_str()) != keep)
            .map(|snapshot| self.root.join(snapshot.id));
        let interrupted = std::fs::read_dir(&self.root)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter(|entry| {
                let name = entry.file_name();
                name.to_str()
                    .is_some_and(|name| name.ends_with(PARTIAL_SUFFIX))
            })
            .map(|entry| entry.path());
        for directory in expired.chain(interrupted) {
            if let Err(error) = std::fs::remove_dir_all(&directory) {
                tracing::warn!(path = %directory.display(), "failed to remove an old sync snapshot: {error}");
            }
        }
    }
}

impl SyncSnapshotPort for FsSnapshotPort {
    fn capture(
        &self,
        pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
        keep: Option<&str>,
    ) -> Result<String, ApplyError> {
        self.capture_for(pre_images, keep, None)
    }

    fn capture_for(
        &self,
        pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
        keep: Option<&str>,
        vault: Option<&str>,
    ) -> Result<String, ApplyError> {
        let id = format!(
            "cycle-{}",
            &nyanpasu_config::sync::ObjectId::of(&nanoid::nanoid!().into_bytes()).as_str()[..12]
        );
        let partial = self.root.join(format!("{id}{PARTIAL_SUFFIX}"));
        std::fs::create_dir_all(&partial).at_path(&partial)?;
        let manifest = snapshot::capture(&partial, id, pre_images, &self.machine, vault)?;
        let complete = self.root.join(&manifest.summary.id);
        std::fs::rename(&partial, &complete).at_path(&complete)?;
        self.prune(keep);
        Ok(manifest.summary.id)
    }

    fn load(&self, snapshot_id: &str) -> Result<BTreeMap<LogicalPath, Vec<u8>>, ApplyError> {
        let contents = self.load_for_restore(snapshot_id)?;
        match contents.failures.into_iter().next() {
            Some(error) => Err(error),
            None => Ok(contents.pre_images),
        }
    }

    fn load_for_restore(&self, snapshot_id: &str) -> Result<SnapshotContents, ApplyError> {
        let mut components = Path::new(snapshot_id).components();
        let single = matches!(
            (components.next(), components.next()),
            (Some(std::path::Component::Normal(name)), None) if name == snapshot_id
        );
        if !single {
            return Err(ApplyError::File {
                path: snapshot_id.to_owned(),
                reason: "not a snapshot id".to_owned(),
            });
        }
        let directory = self.root.join(snapshot_id);
        let (manifest, bytes) = read_manifest(&directory)?;
        let mut contents = SnapshotContents {
            origin: snapshot::verify(&directory, &manifest, &bytes, &self.machine)?,
            ..Default::default()
        };
        for (index, (logical, hash)) in manifest
            .summary
            .items
            .into_iter()
            .zip(manifest.integrity.hashes)
            .enumerate()
        {
            match std::fs::read(directory.join(snapshot_file(index))) {
                Ok(bytes) => {
                    if nyanpasu_config::sync::ObjectId::of(&bytes) != hash {
                        return Err(ApplyError::File {
                            path: logical.to_string(),
                            reason: "snapshot hash mismatch".to_owned(),
                        });
                    }
                    contents.pre_images.insert(logical, bytes);
                }
                Err(error) => contents.failures.push(ApplyError::File {
                    path: logical.to_string(),
                    reason: format!("failed to read the snapshot pre-image: {error}"),
                }),
            }
        }
        Ok(contents)
    }
}

fn snapshot_file(index: usize) -> String {
    format!("item-{index}")
}

fn read_manifest(directory: &Path) -> Result<(SnapshotManifest, Vec<u8>), ApplyError> {
    let path = directory.join(MANIFEST_FILE);
    let bytes = std::fs::read(&path).at_path(&path)?;
    let manifest: SnapshotManifest =
        serde_json::from_slice(&bytes).map_err(|error| ApplyError::File {
            path: path.display().to_string(),
            reason: format!("unsupported or invalid sync snapshot (expected v3): {error}"),
        })?;
    let id = &manifest.summary.id;
    if id.ends_with(PARTIAL_SUFFIX)
        || directory.file_name().and_then(|name| name.to_str()) != Some(id)
    {
        return Err(ApplyError::File {
            path: directory.display().to_string(),
            reason: "not a completed snapshot with this id".to_owned(),
        });
    }
    Ok((manifest, bytes))
}

trait FileResult<T> {
    fn at_path(self, path: &Path) -> Result<T, ApplyError>;
}

impl<T, E: std::fmt::Display> FileResult<T> for Result<T, E> {
    fn at_path(self, path: &Path) -> Result<T, ApplyError> {
        self.map_err(|error| ApplyError::File {
            path: path.display().to_string(),
            reason: error.to_string(),
        })
    }
}

/// How long the portable documents must be quiet before a change triggers a
/// cycle, so dragging a slider produces one sync rather than dozens.
const QUIET_PERIOD: std::time::Duration = std::time::Duration::from_secs(5);

pub(crate) struct SyncSetup<'a> {
    pub machine: Arc<nyanpasu_contracts::sync::MachineIdentity>,
    pub storage: Arc<dyn nyanpasu_migration::backup::StorageSnapshot>,
    pub bundle_metadata: nyanpasu_contracts::bundle_metadata::BundleMetadata,
    pub paths: &'a PathResolver,
    pub jobs: nyanpasu_jobs::JobsClient,
    pub dirty: crate::sync::SyncDirty,
    pub application: ApplicationClient,
    pub clash: ClashConfigClient,
    pub profiles: ProfilesClient,
    pub adapters: Option<SyncAdapters>,
    pub hub: Arc<SyncStatusHub>,
    pub shutdown: tokio_util::sync::CancellationToken,
}

impl SyncSetup<'_> {
    pub(crate) async fn spawn(
        self,
        tasks: &tokio_util::task::TaskTracker,
    ) -> Result<SyncClient, Error> {
        let SyncSetup {
            machine,
            storage,
            bundle_metadata,
            paths,
            jobs,
            dirty,
            application,
            clash,
            profiles,
            adapters,
            hub,
            shutdown,
        } = self;
        let settings_path = paths.app_config_dir().join("local/sync.yaml");
        let settings_store: Arc<dyn SyncSettingsStore> = Arc::new(FileSyncSettingsStore::new(
            settings_path.into_std_path_buf(),
        ));
        let initial = settings_store
            .load()
            .unwrap_or_else(|error| {
                tracing::warn!("sync settings are unreadable; sync stays disabled: {error}");
                None
            })
            .unwrap_or_default();
        let state_path = paths.app_data_dir().join("sync/state.redb");
        let state_store = nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || open_or_unavailable(state_path.as_std_path()))
                .await,
        );
        let (settings_tx, settings_rx) = tokio::sync::watch::channel(initial.clone());
        let settings_watch = settings_rx.clone();
        let (remote, secrets): (
            Option<Arc<dyn nyanpasu_contracts::sync::RemoteStoreFactory>>,
            Arc<dyn nyanpasu_contracts::sync::SecretStore>,
        ) = match adapters {
            Some(adapters) => (Some(adapters.remote), adapters.secrets),
            None => (
                None,
                Arc::new(MissingSecrets) as Arc<dyn nyanpasu_contracts::sync::SecretStore>,
            ),
        };
        let backup_paths = paths.clone();
        let ports = SyncPorts {
            machine: machine.clone(),
            dirty: dirty.clone(),
            backup: Arc::new(move || {
                use nyanpasu_migration::backup::{
                    self, BackupKind, BackupRequest, BackupStore, KEEP_SYNC_BACKUPS, SYNC_PREFIX,
                    StorageSource,
                };
                let backups = BackupStore::new(backup_paths.backups_dir().into_std_path_buf());
                backup::create_backup(&BackupRequest {
                    paths: &backup_paths,
                    bundle_metadata,
                    storage: StorageSource::Live(storage.as_ref()),
                    kind: BackupKind::Sync,
                    now: jiff::Timestamp::now(),
                })
                .map_err(|error| ApplyError::File {
                    path: backup_paths.backups_dir().to_string(),
                    reason: error.to_string(),
                })?;
                if let Err(error) = backups.prune(SYNC_PREFIX, KEEP_SYNC_BACKUPS) {
                    tracing::warn!(%error, "failed to prune old sync backups");
                }
                Ok(())
            }),
            state: state_store,
            settings: settings_store,
            secrets,
            remote: remote.clone().unwrap_or_else(|| {
                Arc::new(NoRemoteFactory) as Arc<dyn nyanpasu_contracts::sync::RemoteStoreFactory>
            }),
            portable: Arc::new(OwnerStatePort {
                application,
                clash,
                profiles,
                paths: paths.clone(),
            }),
            files: Arc::new(ResolverFilePort::new(paths.clone())),
            snapshots: Arc::new(FsSnapshotPort::new(paths, machine)),
            status: hub,
            paths: paths.clone(),
            shutdown: shutdown.clone(),
        };
        let client = SyncClient::spawn(
            ports,
            initial.clone(),
            remote,
            settings_tx,
            shutdown.clone(),
            tasks,
        )
        .await
        .context(StartSnafu)?;
        tasks.spawn(sync::dirty::sync_on_change(
            dirty,
            settings_watch,
            client.clone(),
            shutdown.clone(),
            QUIET_PERIOD,
        ));
        // The interval cycle is a job, so its run history and logs appear in
        // the existing jobs UI and a scheduled cycle never overlaps a manual
        // one. The facade owns registration; the actor only publishes the
        // committed settings it must follow.
        tasks.spawn(sync::SyncJobs::new(jobs).follow(settings_rx, client.clone(), shutdown));
        Ok(client)
    }
}

struct MissingSecrets;

impl nyanpasu_contracts::sync::SecretStore for MissingSecrets {
    fn load(
        &self,
    ) -> Result<
        Option<nyanpasu_contracts::sync::ProviderSecrets>,
        nyanpasu_contracts::sync::SecretStoreError,
    > {
        Ok(None)
    }

    fn save(
        &self,
        _secrets: &nyanpasu_contracts::sync::ProviderSecrets,
    ) -> Result<(), nyanpasu_contracts::sync::SecretStoreError> {
        Err(nyanpasu_contracts::sync::SecretStoreError::Io {
            reason: "this shell has no sync credential store".to_owned(),
        })
    }

    fn clear(&self) -> Result<(), nyanpasu_contracts::sync::SecretStoreError> {
        Ok(())
    }
}

struct NoRemoteFactory;

impl nyanpasu_contracts::sync::RemoteStoreFactory for NoRemoteFactory {
    fn kinds(&self) -> Vec<nyanpasu_contracts::sync::ProviderKind> {
        Vec::new()
    }

    fn open(
        &self,
        _config: &nyanpasu_contracts::sync::ProviderConfig,
        _secrets: &nyanpasu_contracts::sync::ProviderSecrets,
        _network: nyanpasu_contracts::sync::SyncNetwork,
    ) -> Result<Arc<dyn nyanpasu_contracts::sync::RemoteStore>, nyanpasu_contracts::sync::RemoteError>
    {
        Err(nyanpasu_contracts::sync::RemoteError::Unsupported {
            operation: "configuration sync in this shell",
        })
    }
}

#[cfg(test)]
pub(crate) async fn test_owners(dir: &tempfile::TempDir) -> OwnerStatePort {
    let client = super::test_support::facade::test_client(dir).await;
    OwnerStatePort {
        application: client.inner.application.clone(),
        clash: client.inner.clash_config.clone(),
        profiles: client.inner.profiles.clone(),
        paths: client.inner.paths.clone(),
    }
}

/// Facade operations; each is a thin call to the typed client.
impl super::NyanpasuClient {
    fn sync(&self) -> &SyncClient {
        &self.inner.sync
    }

    /// The current full sync status.
    ///
    /// # Errors
    ///
    /// [`Error::Status`] when the owner stopped.
    pub async fn sync_status(&self) -> Result<SyncStatus, Error> {
        self.sync().status().await.context(StatusSnafu)
    }

    /// A receiver that publishes every new status, for the RPC event bridge.
    #[must_use]
    pub fn subscribe_sync_status(&self) -> tokio::sync::watch::Receiver<SyncStatus> {
        self.inner.sync_status.subscribe()
    }

    /// Settings, whether credentials exist, and the compiled provider kinds.
    ///
    /// # Errors
    ///
    /// [`Error::Settings`] when settings cannot be read.
    pub async fn sync_settings(&self) -> Result<sync::SettingsReply, Error> {
        self.sync().settings().await.context(SettingsSnafu)
    }

    pub async fn sync_provider_kinds(
        &self,
    ) -> Result<Vec<nyanpasu_contracts::sync::ProviderKind>, Error> {
        self.sync().provider_kinds().await.context(SettingsSnafu)
    }

    /// Open conflicts with both values.
    ///
    /// # Errors
    ///
    /// [`Error::Conflicts`] when the owner stopped.
    pub async fn list_sync_conflicts(&self) -> Result<Vec<SyncConflict>, Error> {
        self.sync().conflicts().await.context(ConflictsSnafu)
    }

    pub fn list_sync_snapshots(&self) -> Vec<SnapshotSummary> {
        FsSnapshotPort::new(&self.inner.paths, self.inner.machine.clone()).list()
    }

    pub async fn list_sync_devices(&self) -> Result<Vec<SyncDevice>, SyncFailure> {
        self.sync().devices().await
    }

    pub async fn test_sync_connection(
        &self,
        settings: nyanpasu_contracts::sync::SyncSettings,
        secrets: Option<nyanpasu_contracts::sync::ProviderSecrets>,
    ) -> Result<SyncConnectionReport, SyncFailure> {
        self.sync().test_connection(settings, secrets).await
    }

    /// Add a replica or update its role, endpoint and write-only credential.
    pub async fn save_sync_replica(
        &self,
        id: Option<String>,
        provider: ProviderConfig,
        role: ReplicaRole,
        network: SyncNetwork,
        secrets: Option<ProviderSecrets>,
    ) -> Result<(), SyncFailure> {
        self.sync()
            .save_sync_replica(id, provider, role, network, secrets)
            .await
    }

    /// Forget a replica on this device, leaving its remote files intact.
    pub async fn remove_sync_replica(&self, id: String) -> Result<(), SyncFailure> {
        self.sync().remove_sync_replica(id).await
    }

    /// Check a saved replica with its own credentials.
    pub async fn test_sync_replica(&self, id: String) -> Result<(), SyncFailure> {
        self.sync().test_sync_replica(id).await
    }

    /// Copy the confirmed primary head to a mirror or standby.
    pub async fn mirror_sync_replica(&self, id: String) -> Result<(), SyncFailure> {
        self.sync().mirror_sync_replica(id).await
    }

    /// Promote a verified target and retain the previous primary as a standby.
    pub async fn promote_sync_replica(&self, id: String) -> Result<(), SyncFailure> {
        self.sync().promote_sync_replica(id).await
    }

    pub async fn configure_sync(
        &self,
        settings: nyanpasu_contracts::sync::SyncSettings,
        secrets: Option<nyanpasu_contracts::sync::ProviderSecrets>,
    ) -> Result<(), SyncFailure> {
        self.sync().configure(settings, secrets).await
    }

    pub async fn enable_sync(
        &self,
        strategy: nyanpasu_contracts::sync::JoinStrategy,
    ) -> Result<CycleReport, SyncFailure> {
        self.sync().enable(strategy).await
    }

    pub async fn disable_sync(&self) -> Result<(), SyncFailure> {
        self.sync().disable().await
    }

    pub async fn sync_now(
        &self,
        confirm_revision: Option<u64>,
        strategy: Option<nyanpasu_contracts::sync::JoinStrategy>,
    ) -> Result<CycleReport, SyncFailure> {
        self.sync().sync_now(confirm_revision, strategy).await
    }

    pub async fn resolve_sync_conflicts(
        &self,
        resolutions: Vec<SyncResolution>,
    ) -> Result<CycleReport, SyncFailure> {
        self.sync().resolve_conflicts(resolutions).await
    }

    /// Restore a V3 snapshot with the local installation’s origin checks.
    pub async fn restore_sync_snapshot(
        &self,
        snapshot_id: String,
    ) -> Result<sync::engine::RestoreReport, SyncFailure> {
        self.sync().restore_snapshot(snapshot_id).await
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use nyanpasu_config::profile::{
        ExternalMode, ExternalProfilePath, LocalBinding, ProfileSource, Profiles,
    };
    use nyanpasu_profile_transform::test_support;

    use super::*;
    use crate::{
        sync::ports::{self, ScannedFile},
        utils::test_support::test_paths,
    };

    fn paths(dir: &tempfile::TempDir) -> PathResolver {
        let paths = test_paths(dir.path().join("config"), dir.path().join("data"));
        fs::create_dir_all(paths.app_profiles_dir()).unwrap();
        paths
    }

    fn external_update(mode: ExternalMode, original: Option<&[u8]>) {
        let dir = tempfile::tempdir().unwrap();
        let paths = paths(&dir);
        let target = dir.path().join("original.yaml");
        let local = paths.app_profiles_dir().join("bound.yaml");
        if let Some(bytes) = original {
            fs::write(&target, bytes).unwrap();
        }
        match mode {
            #[cfg(unix)]
            ExternalMode::Symlink => std::os::unix::fs::symlink(&target, &local).unwrap(),
            #[cfg(not(unix))]
            ExternalMode::Symlink => unreachable!(),
            ExternalMode::Mirror => {
                fs::copy(&target, &local).unwrap();
            }
        }
        let mut profiles = Profiles::default();
        let mut item = test_support::file_config("bound", "bound.yaml", &[]);
        *item.definition.source_mut().unwrap() = ProfileSource::Local {
            binding: LocalBinding::External {
                materialized: test_support::managed("bound.yaml"),
                bound: nyanpasu_config::profile::ExternalBinding::new(
                    ExternalProfilePath::new(target.to_str().unwrap()).unwrap(),
                    mode,
                ),
            },
        };
        profiles.items.insert(item.uid.clone(), item);
        let files = ResolverFilePort::new(paths);
        let logical = LogicalPath::parse("profiles/bound.yaml").unwrap();
        assert_eq!(files.read_text(&logical).unwrap().as_deref(), original);
        let change = FileChange {
            logical: &logical,
            scanned: original.map_or(ScannedFile::Absent, ScannedFile::Content),
            replacement: Some(b"remote"),
        };
        let result = ports::apply_profile_file(&profiles, None, &files, change);
        assert_eq!(
            files.read_text(&logical).unwrap().as_deref(),
            original,
            "{result:?}"
        );
        if let Some(bytes) = original {
            assert_eq!(fs::read(&target).unwrap(), bytes);
        } else {
            assert!(!target.try_exists().unwrap());
        }
        if mode == ExternalMode::Symlink {
            assert_eq!(fs::read_link(&local).unwrap(), target);
        }
        assert!(
            matches!(result, Ok(ApplyOutcome::Refused { ref reason }) if reason.contains("external")),
            "{result:?}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn remote_update_preserves_the_external_file_and_link() {
        external_update(ExternalMode::Symlink, Some(b"original"));
    }

    #[cfg(unix)]
    #[test]
    fn remote_update_does_not_recreate_a_dangling_target() {
        external_update(ExternalMode::Symlink, None);
    }

    #[test]
    fn remote_update_preserves_an_external_mirror() {
        external_update(ExternalMode::Mirror, Some(b"original"));
    }

    #[cfg(unix)]
    #[test]
    fn file_port_does_not_follow_a_linked_profile_directory() {
        let dir = tempfile::tempdir().unwrap();
        let paths = paths(&dir);
        let folder = paths.app_profiles_dir().join("nested");
        let logical = LogicalPath::parse("profiles/nested/profile.yaml").unwrap();
        let files = ResolverFilePort::new(paths);
        std::os::unix::fs::symlink(dir.path(), &folder).unwrap();
        assert!(matches!(
            files.write_text(&logical, b"restored"),
            Err(ApplyError::File { .. })
        ));
        assert!(!dir.path().join("profile.yaml").try_exists().unwrap());
        fs::remove_file(&folder).unwrap();
        files.write_text(&logical, b"restored").unwrap();
        assert_eq!(fs::read(folder.join("profile.yaml")).unwrap(), b"restored");
    }

    #[test]
    fn a_snapshot_keeps_nested_paths_distinct_from_double_underscores() {
        let dir = tempfile::tempdir().unwrap();
        let paths = paths(&dir);
        let items = BTreeMap::from([
            (
                LogicalPath::parse("profiles/a/b.yaml").unwrap(),
                b"nested".to_vec(),
            ),
            (
                LogicalPath::parse("profiles/a__b.yaml").unwrap(),
                b"flat".to_vec(),
            ),
        ]);
        let id = FsSnapshotPort::new(&paths, crate::client::test_support::test_machine())
            .capture(&items, None)
            .unwrap();
        assert_eq!(
            FsSnapshotPort::new(&paths, crate::client::test_support::test_machine())
                .load(&id)
                .unwrap(),
            items
        );
    }

    #[test]
    fn only_v3_snapshots_can_be_listed_and_loaded() {
        let dir = tempfile::tempdir().unwrap();
        let snapshots =
            FsSnapshotPort::new(&paths(&dir), crate::client::test_support::test_machine());
        let id = snapshots.capture(&BTreeMap::new(), None).unwrap();
        let path = snapshots.root.join(&id).join(MANIFEST_FILE);
        let original = fs::read(&path).unwrap();
        for version in [None, Some("v1"), Some("v2"), Some("v4")] {
            // Even an otherwise complete manifest cannot bypass the version check.
            let mut manifest: serde_json::Value = serde_json::from_slice(&original).unwrap();
            if let Some(version) = version {
                manifest["version"] = version.into();
            } else {
                manifest.as_object_mut().unwrap().remove("version");
            }
            fs::write(&path, manifest.to_string()).unwrap();
            assert!(snapshots.list().is_empty());
            assert!(matches!(
                snapshots.load(&id),
                Err(ApplyError::File { reason, .. }) if reason.contains("expected v3")
            ));
        }
    }

    #[test]
    fn snapshot_origin_requires_a_local_proof_and_intact_observations() {
        let dir = tempfile::tempdir().unwrap();
        let machine = crate::client::test_support::test_machine();
        let snapshots = FsSnapshotPort::new(&paths(&dir), machine);
        let item = LogicalPath::parse("app/profiles").unwrap();
        let id = snapshots
            .capture(&BTreeMap::from([(item.clone(), Vec::new())]), None)
            .unwrap();
        let directory = snapshots.root.join(&id);
        let contents = snapshots.load_for_restore(&id).unwrap();
        assert!(matches!(
            contents.origin,
            crate::sync::ports::SnapshotOrigin::Verified(_)
        ));
        assert!(
            nyanpasu_config::sync::PortableDocument::from_bytes(&contents.pre_images[&item])
                .is_ok()
        );
        let path = directory.join(MANIFEST_FILE);
        let bytes = fs::read(&path).unwrap();
        let mut modified = bytes.clone();
        modified.push(b' ');
        fs::write(&path, modified).unwrap();
        assert!(snapshots.load_for_restore(&id).is_err());
        fs::write(&path, bytes).unwrap();
        let other = FsSnapshotPort::new(
            &paths(&dir),
            Arc::new(nyanpasu_contracts::sync::MachineIdentity::new(
                nyanpasu_config::machine::MachineId::try_from("m_anotherinstallation".to_owned())
                    .unwrap(),
                None,
                [1; 32].into(),
            )),
        );
        fs::write(directory.join("profiles-local.json"), b"{}").unwrap();
        assert!(matches!(
            other.load_for_restore(&id).unwrap().origin,
            crate::sync::ports::SnapshotOrigin::Foreign
        ));
        assert!(snapshots.load(&id).is_err());
        let id = snapshots.capture(&BTreeMap::new(), None).unwrap();
        fs::write(snapshots.root.join(&id).join("origin-proof"), [0; 32]).unwrap();
        assert!(snapshots.load(&id).is_err());
    }

    fn set_manifest_field(directory: &Path, key: &str, value: &str) {
        let path = directory.join(MANIFEST_FILE);
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        manifest[key] = value.into();
        let manifest: SnapshotManifest = serde_json::from_value(manifest).unwrap();
        let data = serde_json::to_vec_pretty(&manifest).unwrap();
        fs::write(
            directory.join("origin-proof"),
            crate::client::test_support::test_machine().sign_snapshot(&data),
        )
        .unwrap();
        fs::write(path, data).unwrap();
    }

    #[test]
    fn snapshot_retention_compares_fractional_seconds_at_the_count_limit() {
        let dir = tempfile::tempdir().unwrap();
        let snapshots =
            FsSnapshotPort::new(&paths(&dir), crate::client::test_support::test_machine());
        let capture = || snapshots.capture(&BTreeMap::new(), None).unwrap();
        let earlier = capture();
        let later = capture();
        set_manifest_field(
            &snapshots.root.join(&earlier),
            "created_at",
            "2000-01-01T00:00:00.1Z",
        );
        set_manifest_field(
            &snapshots.root.join(&later),
            "created_at",
            "2000-01-01T00:00:00.11Z",
        );
        for _ in 2..KEPT_SNAPSHOTS {
            capture();
        }
        let listed = snapshots.list();
        assert_eq!(listed[KEPT_SNAPSHOTS - 2].id, later);
        assert_eq!(listed[KEPT_SNAPSHOTS - 1].id, earlier);
        capture();
        assert!(!snapshots.root.join(earlier).exists());
        assert!(snapshots.load(&later).unwrap().is_empty());
    }

    #[test]
    fn a_complete_manifest_does_not_publish_a_partial_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let snapshots =
            FsSnapshotPort::new(&paths(&dir), crate::client::test_support::test_machine());
        let items = BTreeMap::from([(LogicalPath::parse("icons/tray.png").unwrap(), vec![42])]);
        let id = snapshots.capture(&items, None).unwrap();
        assert_eq!(snapshots.load(&id).unwrap(), items);
        let partial = format!("{id}.partial");
        let directory = snapshots.root.join(&partial);
        fs::rename(snapshots.root.join(&id), &directory).unwrap();
        assert!(snapshots.list().is_empty());
        assert!(matches!(
            snapshots.load(&partial),
            Err(ApplyError::File { .. })
        ));
        assert!(directory.join(MANIFEST_FILE).is_file());

        // Even a matching id cannot make a staging directory a restore target.
        set_manifest_field(&directory, "id", &partial);
        assert!(snapshots.list().is_empty());
        assert!(matches!(
            snapshots.load(&partial),
            Err(ApplyError::File { .. })
        ));
        let complete = snapshots.capture(&items, None).unwrap();
        assert!(!directory.exists());
        assert_eq!(snapshots.list()[0].id, complete);
        assert_eq!(snapshots.load(&complete).unwrap(), items);
    }

    #[test]
    fn snapshots_expire_only_past_both_limits_and_an_interrupted_capture_is_removed() {
        let dir = tempfile::tempdir().unwrap();
        let snapshots =
            FsSnapshotPort::new(&paths(&dir), crate::client::test_support::test_machine());
        let logical = LogicalPath::parse("icons/tray.png").unwrap();
        let items = BTreeMap::from([(logical, b"icon".to_vec())]);
        let backdate = |id: &str, days: i64| {
            let age = jiff::SignedDuration::from_hours(days * 24);
            let created_at = (jiff::Timestamp::now() - age).to_string();
            set_manifest_field(&snapshots.root.join(id), "created_at", &created_at);
        };
        let old: Vec<String> = (0..KEPT_SNAPSHOTS as i64)
            .map(|index| {
                let id = snapshots.capture(&items, None).unwrap();
                backdate(&id, 40 + index);
                id
            })
            .collect();
        assert_eq!(snapshots.list().len(), KEPT_SNAPSHOTS);
        let interrupted = snapshots.root.join("cycle-dead.partial");
        fs::create_dir_all(&interrupted).unwrap();

        // One more than the count limit: only the oldest expired one leaves.
        let recent = snapshots.capture(&items, None).unwrap();
        let kept: Vec<String> = snapshots.list().into_iter().map(|s| s.id).collect();
        assert_eq!(kept.len(), KEPT_SNAPSHOTS);
        assert_eq!(kept[0], recent);
        assert!(!kept.contains(old.last().unwrap()));
        assert!(!interrupted.exists());

        // Recent snapshots stay even beyond the count limit.
        for id in &kept[1..] {
            backdate(id, 1);
        }
        snapshots.capture(&items, None).unwrap();
        assert_eq!(snapshots.list().len(), KEPT_SNAPSHOTS + 1);
        assert_eq!(snapshots.load(&recent).unwrap(), items);
    }

    #[test]
    fn retention_never_drops_the_snapshot_being_restored() {
        let dir = tempfile::tempdir().unwrap();
        let snapshots =
            FsSnapshotPort::new(&paths(&dir), crate::client::test_support::test_machine());
        let ids: Vec<String> = (0..KEPT_SNAPSHOTS as i64)
            .map(|index| {
                let id = snapshots.capture(&BTreeMap::new(), None).unwrap();
                let age = jiff::SignedDuration::from_hours((40 + index) * 24);
                let created_at = (jiff::Timestamp::now() - age).to_string();
                set_manifest_field(&snapshots.root.join(&id), "created_at", &created_at);
                id
            })
            .collect();
        let oldest = ids.last().unwrap();

        snapshots.capture(&BTreeMap::new(), Some(oldest)).unwrap();

        assert!(snapshots.load(oldest).is_ok());
    }

    #[test]
    fn a_snapshot_id_addresses_only_a_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let paths = paths(&dir);
        let snapshots = FsSnapshotPort::new(&paths, crate::client::test_support::test_machine());
        let id = snapshots.capture(&BTreeMap::new(), None).unwrap();
        let outside = paths.app_data_dir().join("sync/planted");
        fs::create_dir_all(&outside).unwrap();
        fs::copy(
            snapshots.root.join(&id).join(MANIFEST_FILE),
            outside.join(MANIFEST_FILE),
        )
        .unwrap();
        for foreign in ["../planted", outside.as_str(), "", ".", &format!("{id}/")] {
            let result = snapshots.load(foreign);
            assert!(
                matches!(&result, Err(ApplyError::File { reason, .. }) if reason == "not a snapshot id"),
                "{foreign:?}: {result:?}"
            );
        }
        assert_eq!(snapshots.load(&id).unwrap(), BTreeMap::new());
        fs::rename(snapshots.root.join(&id), snapshots.root.join("renamed")).unwrap();
        assert!(snapshots.list().is_empty());
        assert!(matches!(
            snapshots.load("renamed"),
            Err(ApplyError::File { .. })
        ));
    }

    #[cfg(unix)]
    #[test]
    fn file_port_preserves_links_even_without_a_catalog_entry() {
        let dir = tempfile::tempdir().unwrap();
        let paths = paths(&dir);
        let local = paths.app_profiles_dir().join("bound.yaml");
        let target = dir.path().join("original.yaml");
        let logical = LogicalPath::parse("profiles/bound.yaml").unwrap();
        let files = ResolverFilePort::new(paths);
        std::os::unix::fs::symlink(&target, &local).unwrap();
        let result = files.write_text(&logical, b"remote");
        assert!(!target.try_exists().unwrap(), "{result:?}");
        assert!(matches!(result, Err(ApplyError::File { .. })));
        fs::write(&target, b"original").unwrap();
        assert!(matches!(
            files.write_text(&logical, b"remote"),
            Err(ApplyError::File { .. })
        ));
        assert!(matches!(
            files.remove_text(&logical),
            Err(ApplyError::File { .. })
        ));
        assert_eq!(fs::read_link(&local).unwrap(), target);
        assert_eq!(fs::read(&target).unwrap(), b"original");
    }
}
