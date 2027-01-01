//! The application-owned boundaries a sync cycle needs.
//!
//! Reading and writing configuration goes through the domain owners, never
//! through the files the owners hold in memory. A read returns the committed
//! state with the version it was read at; a write is refused when that version
//! is stale, so a local edit during a cycle defers the item instead of being
//! overwritten.

use std::{collections::BTreeMap, sync::Arc};

#[cfg(test)]
use nyanpasu_config::profile::{LocalBinding, ProfileSource};
use nyanpasu_config::{
    application::NyanpasuAppConfig,
    clash::config::ClashConfig,
    profile::Profiles,
    sync::{PortableDocument, canonical_text},
};
use nyanpasu_paths::LogicalPath;
use nyanpasu_state_engine::Version;
use snafu::Snafu;

/// A document as an owner last committed it.
#[derive(Debug, Clone)]
pub struct CommittedDocument<T> {
    pub state: T,
    pub version: Version,
}

/// The Profiles catalog together with the managed files it names.
///
/// One guarded read produces all three: the committed catalog, the version it
/// was published at, and the bytes of every portable file it names. A profile
/// write promotes its file before publishing the catalog, so reading the two
/// separately can pair a promoted file with the document that preceded it.
#[derive(Debug)]
pub struct CommittedProfiles {
    pub state: Profiles,
    pub version: Version,
    /// Bytes or read failures for selected files. Missing files have no entry.
    pub files: BTreeMap<String, Result<Vec<u8>, ApplyError>>,
    /// The on-disk catalog pre-image, captured for sync.
    pub document: Vec<u8>,
}

pub enum ProfileCapture {
    Sync,
    RestoreCatalog,
    RestoreFiles(std::collections::BTreeSet<String>),
}

impl ProfileCapture {
    pub(crate) fn includes(&self, name: &str) -> bool {
        match self {
            Self::Sync | Self::RestoreCatalog => true,
            Self::RestoreFiles(names) => names.contains(name),
        }
    }
}

#[derive(Debug, Default)]
pub struct ProfileFiles {
    pub scanned: BTreeMap<String, nyanpasu_config::sync::ObjectId>,
    pub arriving: BTreeMap<String, String>,
}

/// What an apply did, as the owner reported it.
///
/// A committed source advances the baseline even when the runtime has not
/// taken it yet. A refusal is a verdict about a specific candidate, so it is
/// recorded and not retried until one side's content changes; an unavailable
/// check is transient and is retried on a later cycle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ApplyOutcome {
    /// Validation passed without committing any state.
    Validated,
    /// The source was saved. `deferred` marks a commit the runtime has not
    /// applied yet, which is still a durable source change.
    Committed { deferred: bool },
    /// The catalog and these managed file replacements were committed together.
    ProfilesCommitted {
        deferred: bool,
        files: std::collections::BTreeSet<String>,
    },
    /// The core refused this candidate; nothing was saved.
    Refused { reason: String },
    /// The change could not be checked; nothing was saved.
    Unavailable { reason: String },
    /// The owner moved since the plan; the item must be replanned.
    VersionConflict,
}

#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum ApplyError {
    #[snafu(display("the {item} owner changed after the cycle planned against it"))]
    VersionConflict { item: String },
    #[snafu(display("the owner refused the merged {item}: {reason}"))]
    Rejected { item: String, reason: String },
    #[snafu(display("file error for {path}: {reason}"))]
    File { path: String, reason: String },
}

/// Reads and writes the three configuration documents through their owners.
#[async_trait::async_trait]
pub trait PortableStatePort: Send + Sync + 'static {
    async fn application(&self) -> Result<CommittedDocument<NyanpasuAppConfig>, ApplyError>;
    async fn clash(&self) -> Result<CommittedDocument<ClashConfig>, ApplyError>;
    /// Reads the committed catalog, its version and the bytes of the files it
    /// names under one guard, so the two halves always agree.
    async fn profiles(&self, capture: ProfileCapture) -> Result<CommittedProfiles, ApplyError>;

    /// The latest owner versions, ordered as application, Clash and profiles.
    fn versions(&self) -> [Version; 3];

    /// Checks the local projection through its owner without committing it.
    async fn validate_merge(
        &self,
        expected: Version,
        merged: &PortableDocument,
        files: ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError>;

    /// Replaces the portable fields if the document is still at `expected`.
    async fn apply_application(
        &self,
        expected: Version,
        merged: &PortableDocument,
    ) -> Result<ApplyOutcome, ApplyError>;

    async fn apply_clash(
        &self,
        expected: Version,
        merged: &PortableDocument,
    ) -> Result<ApplyOutcome, ApplyError>;

    async fn apply_profiles(
        &self,
        expected: Version,
        merged: &PortableDocument,
        files: ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError>;

    /// A verified snapshot candidate bypasses the untrusted vault decoder.
    async fn restore_profiles(
        &self,
        expected: Version,
        candidate: Profiles,
        files: ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError>;

    async fn apply_profile_file(
        &self,
        files: &dyn SyncFilePort,
        change: FileChange<'_>,
        active: Option<&str>,
    ) -> Result<ApplyOutcome, ApplyError>;
}

/// Reads and writes profile files and the tray icons.
pub trait SyncFilePort: Send + Sync + 'static {
    fn read_text(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError>;
    fn write_text(&self, logical: &LogicalPath, bytes: &[u8]) -> Result<(), ApplyError>;
    fn remove_text(&self, logical: &LogicalPath) -> Result<(), ApplyError>;

    fn read_binary(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        self.read_text(logical)
    }

    fn write_binary(&self, logical: &LogicalPath, bytes: &[u8]) -> Result<(), ApplyError> {
        self.write_text(logical, bytes)
    }

    fn remove_binary(&self, logical: &LogicalPath) -> Result<(), ApplyError> {
        self.remove_text(logical)
    }
    /// The full on-disk bytes of a configuration document, for a pre-image that
    /// still holds the device-bound fields.
    fn read_document(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError>;
}

#[derive(Debug, Clone, Copy)]
pub enum ScannedFile<'a> {
    Absent,
    Content(&'a [u8]),
    Unmanaged,
}

#[derive(Debug, Clone, Copy)]
pub struct FileChange<'a> {
    pub logical: &'a LogicalPath,
    pub scanned: ScannedFile<'a>,
    pub replacement: Option<&'a [u8]>,
}

pub(crate) fn apply_file(
    files: &dyn SyncFilePort,
    change: FileChange<'_>,
) -> Result<ApplyOutcome, ApplyError> {
    let FileChange {
        logical,
        scanned,
        replacement,
    } = change;
    let text = logical.as_str().starts_with("profiles/");
    let expected = match scanned {
        ScannedFile::Absent => Some(None),
        ScannedFile::Content(bytes) => Some(Some(bytes)),
        ScannedFile::Unmanaged => None,
    };
    if let Some(expected) = expected {
        let current = if text {
            let Ok(current) = files
                .read_text(logical)?
                .as_deref()
                .map(canonical_text)
                .transpose()
            else {
                return Ok(ApplyOutcome::VersionConflict);
            };
            current
        } else {
            files.read_binary(logical)?
        };
        if text && replacement.is_some() && current.as_deref() == replacement {
            return Ok(ApplyOutcome::Committed { deferred: false });
        }
        if current.as_deref() != expected && current.as_deref() != replacement {
            return Ok(ApplyOutcome::VersionConflict);
        }
    }
    match (text, replacement) {
        (true, Some(bytes)) => files.write_text(logical, bytes)?,
        (false, Some(bytes)) => files.write_binary(logical, bytes)?,
        (true, None) => files.remove_text(logical)?,
        (false, None) => files.remove_binary(logical)?,
    }
    Ok(ApplyOutcome::Committed { deferred: false })
}

#[cfg(test)]
pub(crate) fn apply_profile_file(
    profiles: &Profiles,
    active: Option<&str>,
    files: &dyn SyncFilePort,
    change: FileChange<'_>,
) -> Result<ApplyOutcome, ApplyError> {
    if profiles.current.as_ref().map(|id| id.0.as_str()) != active {
        return Ok(ApplyOutcome::VersionConflict);
    }
    let name = change.logical.as_str().strip_prefix("profiles/");
    let slot = name
        .and_then(|path| nyanpasu_config::profile::ManagedProfilePath::new(path).ok())
        .map(|path| path.slot_key());
    let holder = profiles
        .items
        .values()
        .filter_map(|item| item.definition.source())
        .find(|source| Some(source.reserved_file().slot_key()) == slot);
    if holder.is_some_and(|source| Some(source.reserved_file().as_str()) != name) {
        return Ok(if change.replacement.is_none() {
            ApplyOutcome::Committed { deferred: false }
        } else {
            ApplyOutcome::VersionConflict
        });
    }
    if change.replacement.is_none() && holder.is_some_and(ProfileSource::inactive) {
        return Ok(ApplyOutcome::Committed { deferred: false });
    }
    if let Some(ProfileSource::Local {
        binding: LocalBinding::External { .. },
    }) = holder
    {
        return Ok(ApplyOutcome::Refused {
            reason:
                "Sync cannot change an externally bound profile. This device keeps its content."
                    .to_owned(),
        });
    }
    match (change.replacement, holder.map(ProfileSource::is_remote)) {
        (Some(_), None | Some(true)) | (None, Some(false)) => Ok(ApplyOutcome::VersionConflict),
        (None, Some(true)) => Ok(ApplyOutcome::Committed { deferred: false }),
        _ => apply_file(files, change),
    }
}

pub trait SyncSnapshotPort: Send + Sync + 'static {
    /// Writes the captured pre-images into a new snapshot and returns its id.
    ///
    /// The bytes come from the cycle's guarded capture, not from a second read
    /// of the live files, so a pre-image is a pair that actually existed.
    ///
    /// Retention never drops `keep`, the snapshot a restore is reading.
    fn capture(
        &self,
        pre_images: &std::collections::BTreeMap<LogicalPath, Vec<u8>>,
        keep: Option<&str>,
    ) -> Result<String, ApplyError>;
    /// Associate a snapshot with the selected vault when one has been initialized.
    fn capture_for(
        &self,
        images: &BTreeMap<LogicalPath, Vec<u8>>,
        keep: Option<&str>,
        _vault: Option<&str>,
    ) -> Result<String, ApplyError> {
        self.capture(images, keep)
    }
    fn load(&self, snapshot_id: &str) -> Result<BTreeMap<LogicalPath, Vec<u8>>, ApplyError>;

    fn load_for_restore(&self, snapshot_id: &str) -> Result<SnapshotContents, ApplyError> {
        Ok(SnapshotContents {
            pre_images: self.load(snapshot_id)?,
            ..Default::default()
        })
    }
}

#[derive(Debug, Default)]
pub struct SnapshotContents {
    pub origin: SnapshotOrigin,
    pub pre_images: BTreeMap<LogicalPath, Vec<u8>>,
    pub failures: Vec<ApplyError>,
}

/// Trust is conferred only by the local snapshot adapter.
#[derive(Debug, Default)]
pub enum SnapshotOrigin {
    #[default]
    Foreign,
    Verified(nyanpasu_config::sync::restore::LocalProfiles),
}

/// The manifest of one snapshot, for the UI.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct SnapshotSummary {
    pub id: String,
    pub created_at: String,
    pub items: Vec<LogicalPath>,
}

/// Publishes full-value sync status.
pub trait SyncStatusSink: Send + Sync + 'static {
    /// One run includes any replanning initiated by the owner.
    fn started(&self, _origin: nyanpasu_runtime_values::activity::Origin) {}
    /// A transient phase, independent of committed status revisions.
    fn progress(&self, _status: &nyanpasu_runtime_values::sync::SyncStatus) {}
    /// Only the outermost cycle can determine the result.
    fn finished(&self, _failed: bool, _conflicts: u32) {}
    fn publish(&self, status: &nyanpasu_runtime_values::sync::SyncStatus);
}

/// Everything a sync actor is constructed with.
pub struct SyncPorts {
    pub machine: Arc<nyanpasu_contracts::sync::MachineIdentity>,
    pub dirty: super::SyncDirty,
    /// Creates a restorable local configuration backup on a blocking worker.
    pub backup: Arc<dyn Fn() -> Result<(), ApplyError> + Send + Sync>,
    pub state: Arc<dyn super::state::SyncStateStore>,
    pub settings: Arc<dyn super::settings::SyncSettingsStore>,
    pub secrets: Arc<dyn nyanpasu_contracts::sync::SecretStore>,
    pub remote: Arc<dyn nyanpasu_contracts::sync::RemoteStoreFactory>,
    pub portable: Arc<dyn PortableStatePort>,
    pub files: Arc<dyn SyncFilePort>,
    pub snapshots: Arc<dyn SyncSnapshotPort>,
    pub status: Arc<dyn SyncStatusSink>,
    pub paths: nyanpasu_paths::PathResolver,
    /// The cycle never starts once this is cancelled.
    pub shutdown: tokio_util::sync::CancellationToken,
}

/// The logical key of an application document.
pub const APPLICATION_ITEM: &str = "app/application";
/// The logical key of the Clash document.
pub const CLASH_ITEM: &str = "app/clash";
/// The logical key of the profiles catalog.
pub const PROFILES_ITEM: &str = "app/profiles";

/// How many fixed document items the protocol has.
pub const PORTABLE_ITEMS: usize = 3;
