//! Isolated `redb`-backed persistent key-value store for transform scripts
//! (`app_data_dir/script-storage.redb`).
//!
//! Physically separated from the application's primary `storage.db`
//! (`NYANPASU_TABLE`) so script mutations never contend with or pollute web UI
//! state or hotkey settings. Corruption recovery mirrors [`crate::storage`],
//! preserving unreadable files via [`nyanpasu_persistence::preserve`] and
//! reinitializing an empty table.

use std::{fs, path::Path, result::Result as StdResult, sync::Arc};

use nyanpasu_config::{
    profile::ProfileId,
    script_storage::{
        MAX_BYTES_PER_SCRIPT, MAX_GLOBAL_BYTES, MAX_KEYS_PER_SCRIPT, ScriptStorageEntry,
        ScriptStorageError, ScriptStorageList, ScriptStoragePort, ScriptStorageScope,
        ScriptStorageUsage, StorageAccessMode, decode_physical_key, encode_physical_key,
        encode_scope_prefix, encode_transform_prefixes, serialize_storage_value,
        validate_key_prefix, validate_storage_profile_id, validate_storage_scope,
    },
};
use nyanpasu_utils::{
    io::IoFailure,
    redb_ext::{RedbFailure, find_failure},
};
use parking_lot::Mutex;
use redb::{ReadableDatabase, ReadableTable, TableDefinition};
use serde::Serialize;
use snafu::{ResultExt as _, Snafu};
use specta::Type;

pub const SCRIPT_STORAGE_TABLE: TableDefinition<&str, &[u8]> =
    TableDefinition::new("script-storage");

/// Startup and open failures for `script-storage.redb`.
#[derive(Debug, Snafu, Serialize, Type)]
#[snafu(visibility(pub(crate)))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScriptStorageOpenError {
    #[snafu(display("failed to open script storage database at {path}"))]
    OpenDatabase {
        path: String,
        #[serde(skip)]
        source: redb::DatabaseError,
    },
    #[snafu(display("failed to inspect script storage database at {path}"))]
    InspectDatabase {
        path: String,
        #[serde(skip)]
        source: std::io::Error,
    },
    #[snafu(display("failed to preserve unusable script storage database"))]
    PreserveDatabase {
        #[serde(skip)]
        source: nyanpasu_persistence::Error,
    },
    #[snafu(display("failed to start script storage transaction"))]
    BeginTransaction {
        #[serde(skip)]
        source: redb::TransactionError,
    },
    #[snafu(display("failed to open script storage table"))]
    OpenTable {
        #[serde(skip)]
        source: redb::TableError,
    },
    #[snafu(display("failed to commit script storage initialization"))]
    CommitTransaction {
        #[serde(skip)]
        source: redb::CommitError,
    },
}

fn transient_database_error(error: &(dyn std::error::Error + 'static)) -> bool {
    matches!(
        find_failure(error),
        Some(RedbFailure::AlreadyOpen | RedbFailure::Io(IoFailure::Transient))
    )
}

fn confirmed_database_problem(error: &ScriptStorageOpenError) -> bool {
    matches!(
        find_failure(error),
        Some(RedbFailure::Corrupt | RedbFailure::Incompatible | RedbFailure::MissingTable)
    )
}

fn preserve_database(
    path: &Path,
    error: &(dyn std::error::Error + 'static),
) -> StdResult<(), ScriptStorageOpenError> {
    let evidence = nyanpasu_persistence::preserve(path, error).context(PreserveDatabaseSnafu)?;
    tracing::warn!(
        original_path = %path.display(),
        evidence_path = %evidence.display(),
        error = %snafu::Report::from_error(error),
        action = "reset_script_storage",
        "resetting unusable script storage database discards persisted transform script state"
    );
    Ok(())
}

fn backend_err(error: impl std::fmt::Display) -> ScriptStorageError {
    ScriptStorageError::Backend {
        message: error.to_string(),
    }
}

/// Handle to the isolated `script-storage.redb` store. Cloning shares the
/// underlying `redb::Database` and monotonic revision counter.
#[derive(Clone)]
pub struct ScriptStorage {
    inner: Arc<ScriptStorageInner>,
}

struct ScriptStorageInner {
    instance: redb::Database,
    /// Serializes quota check + write commit and tracks a monotonic revision
    /// starting at `1` so runtime input caching invalidates whenever stored
    /// script data changes. Uses `parking_lot::Mutex` (never poisons).
    revision: Mutex<u64>,
}

impl ScriptStorage {
    pub fn try_new(path: &Path) -> StdResult<Self, ScriptStorageOpenError> {
        let inner = ScriptStorageInner::try_new(path)?;
        Ok(Self {
            inner: Arc::new(inner),
        })
    }

    /// Monotonic revision of the store (starts at `1`, incremented after every
    /// committed write that changes stored keys or values).
    pub fn current_revision(&self) -> u64 {
        *self.inner.revision.lock()
    }

    /// Lists stored items for `transform_id` (optionally filtered to a single
    /// `scope`) together with current per-script and global quota usage.
    pub fn list_items(
        &self,
        transform_id: &ProfileId,
        scope: Option<&ScriptStorageScope>,
    ) -> StdResult<ScriptStorageList, ScriptStorageError> {
        validate_storage_profile_id(transform_id)?;
        if let Some(scope) = scope {
            validate_storage_scope(scope)?;
        }
        let (script_prefix, profile_prefix) = encode_transform_prefixes(transform_id)?;
        let filter_prefix = match scope {
            Some(scope) => Some(encode_scope_prefix(transform_id, scope)?),
            None => None,
        };

        let read_txn = self.inner.instance.begin_read().map_err(backend_err)?;
        let table = read_txn
            .open_table(SCRIPT_STORAGE_TABLE)
            .map_err(backend_err)?;

        let mut key_count = 0u32;
        let mut used_bytes = 0u64;
        let mut global_used_bytes = 0u64;
        let mut items = Vec::new();

        for row in table.iter().map_err(backend_err)? {
            let (raw_key, raw_val) = row.map_err(backend_err)?;
            let k = raw_key.value();
            let v = raw_val.value();
            let size_bytes = v.len() as u64;
            global_used_bytes += size_bytes;

            if k.starts_with(&script_prefix) || k.starts_with(&profile_prefix) {
                key_count += 1;
                used_bytes += size_bytes;

                let include = match &filter_prefix {
                    Some(prefix) => k.starts_with(prefix),
                    None => true,
                };
                if include && let Some((_, entry_scope, logical_key)) = decode_physical_key(k) {
                    let value: serde_json::Value =
                        serde_json::from_slice(v).map_err(backend_err)?;
                    items.push(ScriptStorageEntry {
                        scope: entry_scope,
                        key: logical_key.to_owned(),
                        value,
                        size_bytes,
                    });
                }
            }
        }

        Ok(ScriptStorageList {
            items,
            usage: ScriptStorageUsage {
                key_count,
                max_keys: MAX_KEYS_PER_SCRIPT,
                used_bytes,
                max_bytes: MAX_BYTES_PER_SCRIPT,
                global_used_bytes,
                max_global_bytes: MAX_GLOBAL_BYTES,
            },
        })
    }

    /// Computes quota usage for `transform_id` and global script storage.
    pub fn usage(
        &self,
        transform_id: &ProfileId,
    ) -> StdResult<ScriptStorageUsage, ScriptStorageError> {
        let (script_prefix, profile_prefix) = encode_transform_prefixes(transform_id)?;
        let read_txn = self.inner.instance.begin_read().map_err(backend_err)?;
        let table = read_txn
            .open_table(SCRIPT_STORAGE_TABLE)
            .map_err(backend_err)?;

        let mut key_count = 0u32;
        let mut used_bytes = 0u64;
        let mut global_used_bytes = 0u64;

        for row in table.iter().map_err(backend_err)? {
            let (raw_key, raw_val) = row.map_err(backend_err)?;
            let k = raw_key.value();
            let size_bytes = raw_val.value().len() as u64;
            global_used_bytes += size_bytes;
            if k.starts_with(&script_prefix) || k.starts_with(&profile_prefix) {
                key_count += 1;
                used_bytes += size_bytes;
            }
        }

        Ok(ScriptStorageUsage {
            key_count,
            max_keys: MAX_KEYS_PER_SCRIPT,
            used_bytes,
            max_bytes: MAX_BYTES_PER_SCRIPT,
            global_used_bytes,
            max_global_bytes: MAX_GLOBAL_BYTES,
        })
    }

    /// Cascade cleanup when a Transform profile is deleted (or cleared across
    /// all scopes): removes every `s:<transform_id>:*` and
    /// `p:<transform_id>:*:*` key atomically.
    pub fn clear_transform(&self, transform_id: &ProfileId) -> StdResult<u32, ScriptStorageError> {
        let (script_prefix, profile_prefix) = encode_transform_prefixes(transform_id)?;
        let mut revision = self.inner.revision.lock();
        let write_txn = self.inner.instance.begin_write().map_err(backend_err)?;
        let mut to_remove = Vec::new();
        {
            let mut table = write_txn
                .open_table(SCRIPT_STORAGE_TABLE)
                .map_err(backend_err)?;
            for prefix in [&script_prefix, &profile_prefix] {
                for row in table.range(prefix.as_str()..).map_err(backend_err)? {
                    let (raw_key, _) = row.map_err(backend_err)?;
                    let k = raw_key.value();
                    if !k.starts_with(prefix) {
                        break;
                    }
                    to_remove.push(k.to_owned());
                }
            }
            for k in &to_remove {
                table.remove(k.as_str()).map_err(backend_err)?;
            }
        }
        let removed = to_remove.len() as u32;
        if removed > 0 {
            write_txn.commit().map_err(backend_err)?;
            *revision = revision
                .checked_add(1)
                .expect("script storage revision overflow");
        }
        Ok(removed)
    }

    /// Cascade cleanup when a Config profile is deleted: removes every
    /// `p:*:<target_profile_id>:*` key across all transforms atomically.
    pub fn clear_target_profile(
        &self,
        target_profile_id: &ProfileId,
    ) -> StdResult<u32, ScriptStorageError> {
        validate_storage_profile_id(target_profile_id)?;
        let mut revision = self.inner.revision.lock();
        let write_txn = self.inner.instance.begin_write().map_err(backend_err)?;
        let mut to_remove = Vec::new();
        {
            let mut table = write_txn
                .open_table(SCRIPT_STORAGE_TABLE)
                .map_err(backend_err)?;
            for row in table.range("p:"..).map_err(backend_err)? {
                let (raw_key, _) = row.map_err(backend_err)?;
                let k = raw_key.value();
                if !k.starts_with("p:") {
                    break;
                }
                if let Some((
                    _,
                    ScriptStorageScope::Profile {
                        target_profile_id: ref stored_target,
                    },
                    _,
                )) = decode_physical_key(k)
                    && stored_target == target_profile_id
                {
                    to_remove.push(k.to_owned());
                }
            }
            for k in &to_remove {
                table.remove(k.as_str()).map_err(backend_err)?;
            }
        }
        let removed = to_remove.len() as u32;
        if removed > 0 {
            write_txn.commit().map_err(backend_err)?;
            *revision = revision
                .checked_add(1)
                .expect("script storage revision overflow");
        }
        Ok(removed)
    }
}

impl ScriptStorageInner {
    fn create_and_init_database(path: &Path) -> StdResult<redb::Database, ScriptStorageOpenError> {
        if let Some(parent) = path.parent()
            && !parent.as_os_str().is_empty()
        {
            nyanpasu_persistence::retry_io(|| fs::create_dir_all(parent)).context(
                InspectDatabaseSnafu {
                    path: path.display().to_string(),
                },
            )?;
        }
        let db = nyanpasu_persistence::retry(
            || redb::Database::create(path),
            |error| transient_database_error(error),
        )
        .context(OpenDatabaseSnafu {
            path: path.display().to_string(),
        })?;
        let write_txn = db.begin_write().context(BeginTransactionSnafu)?;
        write_txn
            .open_table(SCRIPT_STORAGE_TABLE)
            .context(OpenTableSnafu)?;
        write_txn.commit().context(CommitTransactionSnafu)?;
        Ok(db)
    }

    fn try_new(path: &Path) -> StdResult<Self, ScriptStorageOpenError> {
        Self::try_new_with_open(path, || Self::open_database(path), std::thread::sleep)
    }

    fn try_new_with_open(
        path: &Path,
        open: impl FnMut() -> StdResult<redb::Database, ScriptStorageOpenError>,
        wait: impl Fn(std::time::Duration) + 'static,
    ) -> StdResult<Self, ScriptStorageOpenError> {
        let metadata = match nyanpasu_persistence::retry_io(|| fs::symlink_metadata(path)) {
            Ok(metadata) => Some(metadata),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => {
                return Err(error).context(InspectDatabaseSnafu {
                    path: path.display().to_string(),
                });
            }
        };
        let instance = if let Some(metadata) = metadata {
            if metadata.is_file() && !nyanpasu_persistence::is_link(&metadata) {
                match nyanpasu_persistence::retry_with_delay(
                    open,
                    |error| transient_database_error(error),
                    wait,
                ) {
                    Ok(db) => db,
                    Err(error) if confirmed_database_problem(&error) => {
                        preserve_database(path, &error)?;
                        Self::create_and_init_database(path)?
                    }
                    Err(error) => return Err(error),
                }
            } else {
                let error = std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "script storage database path is not a regular file",
                );
                preserve_database(path, &error)?;
                Self::create_and_init_database(path)?
            }
        } else {
            Self::create_and_init_database(path)?
        };
        Ok(Self {
            instance,
            revision: Mutex::new(1),
        })
    }

    fn open_database(path: &Path) -> StdResult<redb::Database, ScriptStorageOpenError> {
        let db = redb::Database::open(path).context(OpenDatabaseSnafu {
            path: path.display().to_string(),
        })?;
        {
            let read = db.begin_read().context(BeginTransactionSnafu)?;
            read.open_table(SCRIPT_STORAGE_TABLE)
                .context(OpenTableSnafu)?;
        }
        Ok(db)
    }
}

impl ScriptStoragePort for ScriptStorage {
    fn get(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
    ) -> StdResult<Option<serde_json::Value>, ScriptStorageError> {
        let physical = encode_physical_key(transform_id, scope, key)?;
        let read_txn = self.inner.instance.begin_read().map_err(backend_err)?;
        let table = read_txn
            .open_table(SCRIPT_STORAGE_TABLE)
            .map_err(backend_err)?;
        match table.get(physical.as_str()).map_err(backend_err)? {
            Some(guard) => {
                let value = serde_json::from_slice(guard.value()).map_err(backend_err)?;
                Ok(Some(value))
            }
            None => Ok(None),
        }
    }

    fn has(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
    ) -> StdResult<bool, ScriptStorageError> {
        let physical = encode_physical_key(transform_id, scope, key)?;
        let read_txn = self.inner.instance.begin_read().map_err(backend_err)?;
        let table = read_txn
            .open_table(SCRIPT_STORAGE_TABLE)
            .map_err(backend_err)?;
        Ok(table.get(physical.as_str()).map_err(backend_err)?.is_some())
    }

    fn keys(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        prefix: Option<&str>,
    ) -> StdResult<Vec<String>, ScriptStorageError> {
        let scope_prefix = encode_scope_prefix(transform_id, scope)?;
        if let Some(prefix) = prefix {
            validate_key_prefix(prefix)?;
        }
        let full_prefix = match prefix {
            Some(p) => format!("{scope_prefix}{p}"),
            None => scope_prefix.clone(),
        };
        let read_txn = self.inner.instance.begin_read().map_err(backend_err)?;
        let table = read_txn
            .open_table(SCRIPT_STORAGE_TABLE)
            .map_err(backend_err)?;

        let mut keys = Vec::new();
        for row in table.range(full_prefix.as_str()..).map_err(backend_err)? {
            let (raw_key, _) = row.map_err(backend_err)?;
            let k = raw_key.value();
            if !k.starts_with(&full_prefix) {
                break;
            }
            if let Some(logical) = k.strip_prefix(&scope_prefix) {
                keys.push(logical.to_owned());
            }
        }
        Ok(keys)
    }

    fn set(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
        value: &serde_json::Value,
        mode: StorageAccessMode,
    ) -> StdResult<(), ScriptStorageError> {
        if mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        let physical = encode_physical_key(transform_id, scope, key)?;
        let bytes = serialize_storage_value(value)?;
        let (script_prefix, profile_prefix) = encode_transform_prefixes(transform_id)?;

        let mut revision = self.inner.revision.lock();
        let write_txn = self.inner.instance.begin_write().map_err(backend_err)?;
        {
            let mut table = write_txn
                .open_table(SCRIPT_STORAGE_TABLE)
                .map_err(backend_err)?;

            let (is_new_key, old_len) = match table.get(physical.as_str()).map_err(backend_err)? {
                Some(existing) => (false, existing.value().len() as u64),
                None => (true, 0u64),
            };

            let mut script_keys = 0u32;
            let mut script_bytes = 0u64;
            let mut global_bytes = 0u64;
            for row in table.iter().map_err(backend_err)? {
                let (raw_key, raw_val) = row.map_err(backend_err)?;
                let k = raw_key.value();
                let len = raw_val.value().len() as u64;
                global_bytes += len;
                if k.starts_with(&script_prefix) || k.starts_with(&profile_prefix) {
                    script_keys += 1;
                    script_bytes += len;
                }
            }

            if is_new_key && script_keys >= MAX_KEYS_PER_SCRIPT {
                return Err(ScriptStorageError::ScriptKeyLimitExceeded {
                    transform_id: transform_id.clone(),
                    max_keys: MAX_KEYS_PER_SCRIPT,
                });
            }
            let next_script_bytes = script_bytes - old_len + bytes.len() as u64;
            if next_script_bytes > MAX_BYTES_PER_SCRIPT {
                return Err(ScriptStorageError::ScriptByteQuotaExceeded {
                    transform_id: transform_id.clone(),
                    attempted_bytes: next_script_bytes,
                    max_bytes: MAX_BYTES_PER_SCRIPT,
                });
            }
            let next_global_bytes = global_bytes - old_len + bytes.len() as u64;
            if next_global_bytes > MAX_GLOBAL_BYTES {
                return Err(ScriptStorageError::GlobalByteQuotaExceeded {
                    attempted_bytes: next_global_bytes,
                    max_bytes: MAX_GLOBAL_BYTES,
                });
            }

            table
                .insert(physical.as_str(), bytes.as_slice())
                .map_err(backend_err)?;
        }
        write_txn.commit().map_err(backend_err)?;
        *revision = revision
            .checked_add(1)
            .expect("script storage revision overflow");
        Ok(())
    }

    fn delete(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
        mode: StorageAccessMode,
    ) -> StdResult<bool, ScriptStorageError> {
        if mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        let physical = encode_physical_key(transform_id, scope, key)?;
        let mut revision = self.inner.revision.lock();
        let write_txn = self.inner.instance.begin_write().map_err(backend_err)?;
        let existed = {
            let mut table = write_txn
                .open_table(SCRIPT_STORAGE_TABLE)
                .map_err(backend_err)?;
            let removed = table.remove(physical.as_str()).map_err(backend_err)?;
            removed.is_some()
        };
        if existed {
            write_txn.commit().map_err(backend_err)?;
            *revision = revision
                .checked_add(1)
                .expect("script storage revision overflow");
        }
        Ok(existed)
    }

    fn clear(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        mode: StorageAccessMode,
    ) -> StdResult<u32, ScriptStorageError> {
        if mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        let prefix = encode_scope_prefix(transform_id, scope)?;
        let mut revision = self.inner.revision.lock();
        let write_txn = self.inner.instance.begin_write().map_err(backend_err)?;
        let mut to_remove = Vec::new();
        {
            let mut table = write_txn
                .open_table(SCRIPT_STORAGE_TABLE)
                .map_err(backend_err)?;
            for row in table.range(prefix.as_str()..).map_err(backend_err)? {
                let (raw_key, _) = row.map_err(backend_err)?;
                let k = raw_key.value();
                if !k.starts_with(&prefix) {
                    break;
                }
                to_remove.push(k.to_owned());
            }
            for k in &to_remove {
                table.remove(k.as_str()).map_err(backend_err)?;
            }
        }
        let removed = to_remove.len() as u32;
        if removed > 0 {
            write_txn.commit().map_err(backend_err)?;
            *revision = revision
                .checked_add(1)
                .expect("script storage revision overflow");
        }
        Ok(removed)
    }

    fn revision(&self) -> u64 {
        self.current_revision()
    }
}

#[cfg(test)]
mod tests {
    use std::thread;

    use nyanpasu_config::script_storage::MAX_VALUE_BYTES;
    use serde_json::json;

    use super::*;

    fn pid(raw: &str) -> ProfileId {
        ProfileId(raw.to_owned())
    }

    #[test]
    fn persists_across_reopen_and_tracks_monotonic_revision() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("script-storage.redb");

        {
            let store = ScriptStorage::try_new(&path).unwrap();
            assert_eq!(store.revision(), 1);
            store
                .set(
                    &pid("tx1"),
                    &ScriptStorageScope::Script,
                    "greeting",
                    &json!({"msg": "hello", "count": 3}),
                    StorageAccessMode::ReadWrite,
                )
                .unwrap();
            assert_eq!(store.revision(), 2);
            store
                .set(
                    &pid("tx1"),
                    &ScriptStorageScope::Profile {
                        target_profile_id: pid("cfg1"),
                    },
                    "node:selected",
                    &json!("hk-01"),
                    StorageAccessMode::ReadWrite,
                )
                .unwrap();
            assert_eq!(store.revision(), 3);
        }

        let reopened = ScriptStorage::try_new(&path).unwrap();
        assert_eq!(
            reopened
                .get(&pid("tx1"), &ScriptStorageScope::Script, "greeting")
                .unwrap(),
            Some(json!({"msg": "hello", "count": 3}))
        );
        assert_eq!(
            reopened
                .get(
                    &pid("tx1"),
                    &ScriptStorageScope::Profile {
                        target_profile_id: pid("cfg1"),
                    },
                    "node:selected",
                )
                .unwrap(),
            Some(json!("hk-01"))
        );

        let listing = reopened.list_items(&pid("tx1"), None).unwrap();
        assert_eq!(listing.items.len(), 2);
        assert_eq!(listing.usage.key_count, 2);
        assert!(listing.usage.used_bytes > 0);
        assert_eq!(listing.usage.used_bytes, listing.usage.global_used_bytes);
    }

    #[test]
    fn corrupt_or_incompatible_database_is_preserved_and_reinitialized() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("script-storage.redb");

        // Case 1: garbage bytes on disk -> preserved + clean database created.
        fs::write(&path, b"not a valid redb file").unwrap();
        let store = ScriptStorage::try_new(&path).unwrap();
        assert_eq!(
            store
                .keys(&pid("tx1"), &ScriptStorageScope::Script, None)
                .unwrap(),
            Vec::<String>::new()
        );
        drop(store);

        let entries: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(
            entries.len() >= 2,
            "corrupt file must be preserved alongside the fresh db: {entries:?}"
        );

        // Case 2: incompatible table definition -> preserved + clean database created.
        let incompatible_path = dir.path().join("incompatible.redb");
        {
            let db = redb::Database::create(&incompatible_path).unwrap();
            let txn = db.begin_write().unwrap();
            txn.open_table(TableDefinition::<u64, u64>::new("script-storage"))
                .unwrap();
            txn.commit().unwrap();
        }
        let recovered = ScriptStorage::try_new(&incompatible_path).unwrap();
        recovered
            .set(
                &pid("tx1"),
                &ScriptStorageScope::Script,
                "after-recovery",
                &json!(true),
                StorageAccessMode::ReadWrite,
            )
            .unwrap();
        assert!(
            recovered
                .has(&pid("tx1"), &ScriptStorageScope::Script, "after-recovery")
                .unwrap()
        );
    }

    #[test]
    fn enforces_readonly_and_quotas_atomically_under_concurrency() {
        let dir = tempfile::tempdir().unwrap();
        let store = ScriptStorage::try_new(&dir.path().join("script-storage.redb")).unwrap();

        assert_eq!(
            store.set(
                &pid("tx1"),
                &ScriptStorageScope::Script,
                "k",
                &json!(1),
                StorageAccessMode::ReadOnly,
            ),
            Err(ScriptStorageError::ReadOnlyInTransform)
        );
        assert_eq!(store.revision(), 1);

        // Concurrent writers racing against the 256-key per-script cap:
        // 8 threads * 40 unique keys = 320 attempts -> exactly 256 must commit.
        let mut handles = Vec::new();
        for t in 0..8 {
            let store = store.clone();
            handles.push(thread::spawn(move || {
                let mut ok = 0usize;
                for i in 0..40 {
                    if store
                        .set(
                            &pid("tx-race"),
                            &ScriptStorageScope::Script,
                            &format!("t{t}.k{i}"),
                            &json!(i),
                            StorageAccessMode::ReadWrite,
                        )
                        .is_ok()
                    {
                        ok += 1;
                    }
                }
                ok
            }));
        }
        let committed: usize = handles.into_iter().map(|h| h.join().unwrap()).sum();
        assert_eq!(committed, MAX_KEYS_PER_SCRIPT as usize);
        assert_eq!(
            store.usage(&pid("tx-race")).unwrap().key_count,
            MAX_KEYS_PER_SCRIPT
        );

        // 1 MiB byte quota check on another transform.
        let chunk = json!("z".repeat(MAX_VALUE_BYTES - 2));
        for i in 0..16 {
            store
                .set(
                    &pid("tx-1mib"),
                    &ScriptStorageScope::Script,
                    &format!("c{i}"),
                    &chunk,
                    StorageAccessMode::ReadWrite,
                )
                .unwrap();
        }
        assert!(matches!(
            store.set(
                &pid("tx-1mib"),
                &ScriptStorageScope::Script,
                "overflow",
                &json!(1),
                StorageAccessMode::ReadWrite,
            ),
            Err(ScriptStorageError::ScriptByteQuotaExceeded { .. })
        ));
    }

    #[test]
    fn cascade_cleanup_removes_only_matching_transform_or_target_profile() {
        let dir = tempfile::tempdir().unwrap();
        let store = ScriptStorage::try_new(&dir.path().join("script-storage.redb")).unwrap();

        for (tx, scope, key) in [
            ("tx1", ScriptStorageScope::Script, "s_key"),
            (
                "tx1",
                ScriptStorageScope::Profile {
                    target_profile_id: pid("cfg1"),
                },
                "p_key:cfg1",
            ),
            (
                "tx1",
                ScriptStorageScope::Profile {
                    target_profile_id: pid("cfg10"),
                },
                "p_key:cfg10",
            ),
            ("tx10", ScriptStorageScope::Script, "sibling_tx"),
            (
                "tx2",
                ScriptStorageScope::Profile {
                    target_profile_id: pid("cfg1"),
                },
                "tx2_cfg1",
            ),
            (
                "tx2",
                ScriptStorageScope::Profile {
                    target_profile_id: pid("cfg2"),
                },
                "tx2_cfg2",
            ),
        ] {
            store
                .set(
                    &pid(tx),
                    &scope,
                    key,
                    &json!(key),
                    StorageAccessMode::ReadWrite,
                )
                .unwrap();
        }

        // Deleting Config Profile `cfg1` removes `p:tx1:cfg1:*` and `p:tx2:cfg1:*`,
        // without touching `cfg10`, `cfg2`, or `s:tx1:*`.
        let removed_cfg1 = store.clear_target_profile(&pid("cfg1")).unwrap();
        assert_eq!(removed_cfg1, 2);
        assert!(
            !store
                .has(
                    &pid("tx1"),
                    &ScriptStorageScope::Profile {
                        target_profile_id: pid("cfg1"),
                    },
                    "p_key:cfg1",
                )
                .unwrap()
        );
        assert!(
            store
                .has(
                    &pid("tx1"),
                    &ScriptStorageScope::Profile {
                        target_profile_id: pid("cfg10"),
                    },
                    "p_key:cfg10",
                )
                .unwrap()
        );
        assert!(
            store
                .has(&pid("tx1"), &ScriptStorageScope::Script, "s_key")
                .unwrap()
        );
        assert!(
            !store
                .has(
                    &pid("tx2"),
                    &ScriptStorageScope::Profile {
                        target_profile_id: pid("cfg1"),
                    },
                    "tx2_cfg1",
                )
                .unwrap()
        );
        assert!(
            store
                .has(
                    &pid("tx2"),
                    &ScriptStorageScope::Profile {
                        target_profile_id: pid("cfg2"),
                    },
                    "tx2_cfg2",
                )
                .unwrap()
        );

        // Deleting Transform Profile `tx1` removes `s:tx1:*` and `p:tx1:*:*`,
        // without touching `tx10` or `tx2`.
        let removed_tx1 = store.clear_transform(&pid("tx1")).unwrap();
        assert_eq!(removed_tx1, 2);
        assert_eq!(store.list_items(&pid("tx1"), None).unwrap().items.len(), 0);
        assert!(
            store
                .has(&pid("tx10"), &ScriptStorageScope::Script, "sibling_tx")
                .unwrap()
        );
    }
}
