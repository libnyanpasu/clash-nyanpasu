//! The durable sync state: what this device and the remote last agreed on.
//!
//! The baseline advances in one transaction at the end of a cycle, so it is
//! never half-updated. It also holds the merge base documents, because a
//! field merge needs the base value of every unit, not just its hash.

use std::{collections::BTreeMap, path::Path, sync::Arc};

use nyanpasu_config::sync::{ObjectId, PortableDocument};
use nyanpasu_paths::LogicalPath;
use nyanpasu_runtime_values::sync::SyncConflict;
use nyanpasu_utils::{
    io::IoFailure,
    redb_ext::{RedbFailure, find_failure},
};
use redb::{Database, ReadableDatabase, ReadableTable, TableDefinition};
use serde::{Deserialize, Serialize};
use snafu::{ResultExt as _, Snafu};

use super::{
    commit::{CommitId, DeviceId, VaultId},
    plan::PortableState,
};

const META: TableDefinition<&str, &[u8]> = TableDefinition::new("sync_meta");
const BASELINE: TableDefinition<&str, &[u8]> = TableDefinition::new("sync_baseline");
const BASELINE_DOCS: TableDefinition<&str, &[u8]> = TableDefinition::new("sync_baseline_docs");
const CONFLICTS: TableDefinition<&str, &[u8]> = TableDefinition::new("sync_conflicts");
const BLOCKED: TableDefinition<&str, &[u8]> = TableDefinition::new("sync_blocked");

const META_KEY: &str = "meta";
const CONFLICTS_KEY: &str = "open";
const BLOCKED_KEY: &str = "refused";

#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum StateError {
    #[snafu(display("failed to open the sync state at {path}"))]
    Open {
        path: String,
        source: redb::DatabaseError,
    },
    #[snafu(display("failed to create the sync state directory"))]
    CreateDirectory { source: std::io::Error },
    #[snafu(display("failed to read or write sync state"))]
    Storage { source: redb::StorageError },
    #[snafu(display("failed to open a sync state table"))]
    Table { source: redb::TableError },
    #[snafu(display("failed to begin a sync state transaction"))]
    Transaction { source: redb::TransactionError },
    #[snafu(display("failed to commit a sync state transaction"))]
    Commit { source: redb::CommitError },
    #[snafu(display("failed to encode sync state"))]
    Encode { source: serde_json::Error },
    #[snafu(display("failed to decode sync state"))]
    Decode { source: serde_json::Error },
    #[snafu(display("{value:?} is not a stored logical path"))]
    MalformedPath { value: String },
    #[snafu(display("failed to set the unusable sync state aside"))]
    Preserve { source: nyanpasu_persistence::Error },
    #[snafu(display("the sync state could not be opened when the application started: {reason}"))]
    Unavailable { reason: String },
}

impl StateError {
    fn unusable(&self) -> bool {
        matches!(self, Self::Decode { .. } | Self::MalformedPath { .. })
            || matches!(
                find_failure(self),
                Some(RedbFailure::Corrupt | RedbFailure::Incompatible | RedbFailure::MissingTable)
            )
    }
}

/// One item as the last cycle agreed on it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BaselineItem {
    pub sha256: ObjectId,
    pub codec: nyanpasu_paths::ItemCodec,
}

/// An item the core refused, kept so an unchanged candidate is not retried.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct BlockedRecord {
    pub logical: LogicalPath,
    /// The local content identity the refusal was about, if any.
    pub local: Option<ObjectId>,
    /// The remote content identity the refusal was about, if any.
    pub remote: Option<ObjectId>,
    pub reason: String,
    pub at: String,
}

/// The durable record of a vault and the last agreed state.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncMeta {
    pub device_id: Option<DeviceId>,
    #[serde(default)]
    pub machine_id: Option<nyanpasu_config::machine::MachineId>,
    pub vault_id: Option<VaultId>,
    pub baseline_generation: u64,
    pub baseline_commit: Option<CommitId>,
    pub baseline_ancestors: Vec<CommitId>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub unapplied: BTreeMap<LogicalPath, Vec<String>>,
    pub last_success_at: Option<i64>,
    #[serde(default)]
    pub primary_id: String,
    #[serde(default)]
    pub primary_fingerprint: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub target_fingerprints: BTreeMap<String, String>,
    #[serde(default)]
    pub last_head: Option<nyanpasu_runtime_values::sync::SyncHead>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub targets: BTreeMap<String, nyanpasu_runtime_values::sync::SyncTargetStatus>,
}

/// What the actor needs back from the store.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LoadedState {
    pub meta: SyncMeta,
    pub baseline: BTreeMap<LogicalPath, BaselineItem>,
    pub baseline_documents: BTreeMap<LogicalPath, PortableDocument>,
    pub conflicts: Vec<SyncConflict>,
    pub blocked: Vec<BlockedRecord>,
}

/// Reads and writes the device's sync baseline.
pub trait SyncStateStore: Send + Sync + 'static {
    fn load(&self) -> Result<LoadedState, StateError>;

    fn save_cycle(
        &self,
        state: &LoadedState,
        conflicts: &[SyncConflict],
        blocked: &[BlockedRecord],
    ) -> Result<(), StateError> {
        self.save_baseline(&state.meta, &state.baseline, &state.baseline_documents)?;
        if state.conflicts != conflicts {
            self.save_conflicts(conflicts)?;
        }
        if state.blocked != blocked {
            self.save_blocked(blocked)?;
        }
        Ok(())
    }

    /// Replaces the baseline and its merge documents in one transaction.
    fn save_baseline(
        &self,
        meta: &SyncMeta,
        baseline: &BTreeMap<LogicalPath, BaselineItem>,
        documents: &BTreeMap<LogicalPath, PortableDocument>,
    ) -> Result<(), StateError>;

    fn save_conflicts(&self, conflicts: &[SyncConflict]) -> Result<(), StateError>;

    /// Replaces the refused-item records; a later cycle consults them.
    fn save_blocked(&self, blocked: &[BlockedRecord]) -> Result<(), StateError>;
}

enum StateWrite<'a> {
    Baseline {
        meta: &'a SyncMeta,
        baseline: &'a BTreeMap<LogicalPath, BaselineItem>,
        documents: &'a BTreeMap<LogicalPath, PortableDocument>,
    },
    Conflicts(&'a [SyncConflict]),
    Blocked(&'a [BlockedRecord]),
}

/// A redb-backed [`SyncStateStore`], opened by the composition root.
pub struct RedbSyncStateStore {
    database: Result<Database, String>,
}

impl RedbSyncStateStore {
    pub fn open(path: &Path) -> Result<Self, StateError> {
        match Self::open_readable(path) {
            Err(error) if error.unusable() => {
                nyanpasu_persistence::preserve(path, &error).context(PreserveSnafu)?;
                tracing::warn!(path = %path.display(), action = "reset_sync_state",
                    "the device rejoins its vault without a baseline");
                Self::open_readable(path)
            }
            result => result,
        }
    }

    fn open_readable(path: &Path) -> Result<Self, StateError> {
        let store = nyanpasu_persistence::retry(
            || Self::create(path),
            |error| crate::corrupt::error_io(error) == Some(IoFailure::Transient),
        )?;
        store.load()?;
        Ok(store)
    }

    fn create(path: &Path) -> Result<Self, StateError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).context(CreateDirectorySnafu)?;
        }
        let database = Database::create(path).map_err(|source| StateError::Open {
            path: path.display().to_string(),
            source,
        })?;
        let store = Self {
            database: Ok(database),
        };
        // Create the tables up front so a read of a brand-new device is empty,
        // not an error, and so the first cycle can write without a special case.
        store.transact(|write| {
            for table in [META, BASELINE, BASELINE_DOCS, CONFLICTS, BLOCKED] {
                let _ = write.open_table(table).context(TableSnafu)?;
            }
            Ok(())
        })?;
        Ok(store)
    }

    fn begin_transaction<T>(
        &self,
        begin: impl FnOnce(&Database) -> Result<T, redb::TransactionError>,
    ) -> Result<T, StateError> {
        match &self.database {
            Ok(database) => begin(database).context(TransactionSnafu),
            Err(reason) => UnavailableSnafu { reason }.fail(),
        }
    }

    fn transact(
        &self,
        write: impl FnOnce(&redb::WriteTransaction) -> Result<(), StateError>,
    ) -> Result<(), StateError> {
        let transaction = self.begin_transaction(Database::begin_write)?;
        write(&transaction)?;
        transaction.commit().context(CommitSnafu)
    }

    fn save<'a>(
        &self,
        changes: impl IntoIterator<Item = StateWrite<'a>>,
    ) -> Result<(), StateError> {
        self.transact(|write| {
            for change in changes {
                match change {
                    StateWrite::Baseline {
                        meta,
                        baseline,
                        documents,
                    } => write_baseline(write, meta, baseline, documents)?,
                    StateWrite::Conflicts(records) => {
                        write_records(write, CONFLICTS, CONFLICTS_KEY, records)?
                    }
                    StateWrite::Blocked(records) => {
                        write_records(write, BLOCKED, BLOCKED_KEY, records)?
                    }
                }
            }
            Ok(())
        })
    }
}

impl SyncStateStore for RedbSyncStateStore {
    fn load(&self) -> Result<LoadedState, StateError> {
        let read = self.begin_transaction(Database::begin_read)?;
        let meta = read_record(&read, META, META_KEY)?;
        let mut baseline = BTreeMap::new();
        for entry in read
            .open_table(BASELINE)
            .context(TableSnafu)?
            .iter()
            .context(StorageSnafu)?
        {
            let (key, value) = entry.context(StorageSnafu)?;
            let logical =
                LogicalPath::parse(key.value()).map_err(|_| StateError::MalformedPath {
                    value: key.value().to_owned(),
                })?;
            baseline.insert(
                logical,
                serde_json::from_slice(value.value()).context(DecodeSnafu)?,
            );
        }
        let mut baseline_documents = BTreeMap::new();
        for entry in read
            .open_table(BASELINE_DOCS)
            .context(TableSnafu)?
            .iter()
            .context(StorageSnafu)?
        {
            let (key, value) = entry.context(StorageSnafu)?;
            let logical =
                LogicalPath::parse(key.value()).map_err(|_| StateError::MalformedPath {
                    value: key.value().to_owned(),
                })?;
            baseline_documents.insert(
                logical,
                PortableDocument::from_bytes(value.value()).map_err(|error| {
                    StateError::Decode {
                        source: serde_json::Error::io(std::io::Error::other(error.to_string())),
                    }
                })?,
            );
        }
        let conflicts = read_record(&read, CONFLICTS, CONFLICTS_KEY)?;
        let blocked = read_record(&read, BLOCKED, BLOCKED_KEY)?;
        Ok(LoadedState {
            meta,
            baseline,
            baseline_documents,
            conflicts,
            blocked,
        })
    }

    fn save_cycle(
        &self,
        state: &LoadedState,
        conflicts: &[SyncConflict],
        blocked: &[BlockedRecord],
    ) -> Result<(), StateError> {
        let changes = [
            StateWrite::Baseline {
                meta: &state.meta,
                baseline: &state.baseline,
                documents: &state.baseline_documents,
            },
            StateWrite::Conflicts(conflicts),
            StateWrite::Blocked(blocked),
        ];
        self.save(changes.into_iter().filter(|change| match change {
            StateWrite::Baseline { .. } => true,
            StateWrite::Conflicts(records) => state.conflicts != *records,
            StateWrite::Blocked(records) => state.blocked != *records,
        }))
    }

    fn save_baseline(
        &self,
        meta: &SyncMeta,
        baseline: &BTreeMap<LogicalPath, BaselineItem>,
        documents: &BTreeMap<LogicalPath, PortableDocument>,
    ) -> Result<(), StateError> {
        self.save([StateWrite::Baseline {
            meta,
            baseline,
            documents,
        }])
    }

    fn save_conflicts(&self, conflicts: &[SyncConflict]) -> Result<(), StateError> {
        self.save([StateWrite::Conflicts(conflicts)])
    }

    fn save_blocked(&self, blocked: &[BlockedRecord]) -> Result<(), StateError> {
        self.save([StateWrite::Blocked(blocked)])
    }
}

#[must_use]
pub fn open_or_unavailable(path: &Path) -> Arc<dyn SyncStateStore> {
    Arc::new(RedbSyncStateStore::open(path).unwrap_or_else(|error| {
        let reason = snafu::Report::from_error(error).to_string();
        tracing::warn!(path = %path.display(), "sync cannot run without its state: {reason}");
        RedbSyncStateStore {
            database: Err(reason),
        }
    }))
}

fn read_record<T: serde::de::DeserializeOwned + Default>(
    read: &redb::ReadTransaction,
    definition: TableDefinition<'_, &str, &[u8]>,
    key: &str,
) -> Result<T, StateError> {
    match read
        .open_table(definition)
        .context(TableSnafu)?
        .get(key)
        .context(StorageSnafu)?
    {
        Some(value) => serde_json::from_slice(value.value()).context(DecodeSnafu),
        None => Ok(T::default()),
    }
}

fn write_records<T: Serialize>(
    write: &redb::WriteTransaction,
    definition: TableDefinition<'_, &str, &[u8]>,
    key: &str,
    records: &[T],
) -> Result<(), StateError> {
    let encoded = serde_json::to_vec(records).context(EncodeSnafu)?;
    write
        .open_table(definition)
        .context(TableSnafu)?
        .insert(key, encoded.as_slice())
        .context(StorageSnafu)?;
    Ok(())
}

fn write_baseline(
    write: &redb::WriteTransaction,
    meta: &SyncMeta,
    baseline: &BTreeMap<LogicalPath, BaselineItem>,
    documents: &BTreeMap<LogicalPath, PortableDocument>,
) -> Result<(), StateError> {
    {
        let mut table = write.open_table(META).context(TableSnafu)?;
        let encoded = serde_json::to_vec(meta).context(EncodeSnafu)?;
        table
            .insert(META_KEY, encoded.as_slice())
            .context(StorageSnafu)?;
    }
    {
        let mut table = write.open_table(BASELINE).context(TableSnafu)?;
        table.retain(|_, _| false).context(StorageSnafu)?;
        for (logical, item) in baseline {
            let encoded = serde_json::to_vec(item).context(EncodeSnafu)?;
            table
                .insert(logical.as_str(), encoded.as_slice())
                .context(StorageSnafu)?;
        }
    }
    {
        let mut table = write.open_table(BASELINE_DOCS).context(TableSnafu)?;
        table.retain(|_, _| false).context(StorageSnafu)?;
        for (logical, document) in documents {
            table
                .insert(logical.as_str(), document.to_canonical_bytes().as_slice())
                .context(StorageSnafu)?;
        }
    }
    Ok(())
}

/// The baseline state in the shape the planner compares against.
#[must_use]
pub fn baseline_state(baseline: &BTreeMap<LogicalPath, BaselineItem>) -> PortableState {
    baseline
        .iter()
        .map(|(logical, item)| {
            (
                logical.clone(),
                super::plan::SideItem::present(item.sha256.as_str()),
            )
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unusable_state_is_kept_aside_and_the_device_starts_without_a_baseline() {
        for undecodable in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("state.redb");
            if undecodable {
                let store = RedbSyncStateStore::open(&path).unwrap();
                store
                    .transact(|write| {
                        let mut table = write.open_table(META).context(TableSnafu)?;
                        table
                            .insert(META_KEY, b"[]".as_slice())
                            .context(StorageSnafu)?;
                        Ok(())
                    })
                    .unwrap();
            } else {
                std::fs::write(&path, vec![7; 8192]).unwrap();
            }
            let store = RedbSyncStateStore::open(&path).unwrap();
            assert_eq!(store.load().unwrap(), LoadedState::default());
            let meta = SyncMeta {
                baseline_generation: 7,
                ..SyncMeta::default()
            };
            store
                .save_baseline(&meta, &BTreeMap::new(), &BTreeMap::new())
                .unwrap();
            drop(store);

            let kept: Vec<_> = std::fs::read_dir(dir.path())
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .filter(|entry| *entry != path)
                .collect();
            assert_eq!(kept.len(), 1, "{kept:?}");
            if undecodable {
                let evidence = Database::open(&kept[0]).unwrap();
                let table = evidence.begin_read().unwrap().open_table(META).unwrap();
                assert_eq!(table.get(META_KEY).unwrap().unwrap().value(), b"[]");
            } else {
                assert_eq!(std::fs::read(&kept[0]).unwrap(), vec![7; 8192]);
            }
            let reopened = RedbSyncStateStore::open(&path).unwrap();
            assert_eq!(reopened.load().unwrap().meta, meta);
        }
    }

    #[test]
    fn an_unavailable_store_rejects_reads_and_every_write_until_reopened() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().join("blocked");
        let path = parent.join("sync.redb");
        std::fs::write(&parent, b"not a directory").unwrap();
        let store = open_or_unavailable(&path);
        let before = store.load().unwrap_err();
        assert!(matches!(before, StateError::Unavailable { .. }));
        std::fs::remove_file(&parent).unwrap();
        let mut next = LoadedState::default();
        next.meta.baseline_generation = 42;
        for result in [
            store.save_cycle(&next, &[], &[]),
            store.save_baseline(&next.meta, &next.baseline, &next.baseline_documents),
            store.save_conflicts(&[]),
            store.save_blocked(&[]),
        ] {
            assert_eq!(result.unwrap_err().to_string(), before.to_string());
        }
        assert!(!path.try_exists().unwrap());
        let reopened = open_or_unavailable(&path);
        reopened.save_cycle(&next, &[], &[]).unwrap();
        assert_eq!(reopened.load().unwrap(), next);
    }

    #[test]
    fn a_failed_refusal_write_cannot_advance_the_cycle_baseline() {
        let dir = tempfile::tempdir().unwrap();
        let store = RedbSyncStateStore::open(&dir.path().join("sync.redb")).unwrap();
        let before = store.load().unwrap();
        let mut next = before.clone();
        next.meta.baseline_generation = 42;
        let blocked = BlockedRecord {
            logical: LogicalPath::parse("app/profiles").unwrap(),
            local: None,
            remote: None,
            reason: "refused".into(),
            at: super::super::clock::now_iso8601(),
        };
        // Force a real redb error at the last table, after the baseline write.
        let incompatible = TableDefinition::<&str, u64>::new("sync_blocked");
        let write = store.begin_transaction(Database::begin_write).unwrap();
        write.delete_table(BLOCKED).unwrap();
        write.open_table(incompatible).unwrap();
        write.commit().unwrap();
        assert!(matches!(
            store.save_cycle(&next, &[], &[blocked]),
            Err(StateError::Table { .. })
        ));
        let write = store.begin_transaction(Database::begin_write).unwrap();
        write.delete_table(incompatible).unwrap();
        write.open_table(BLOCKED).unwrap();
        write.commit().unwrap();
        assert_eq!(store.load().unwrap(), before);
    }
}
