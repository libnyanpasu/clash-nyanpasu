//! Pure domain contract, scope model, validation rules, quota limits, and narrow
//! port trait for transform script persistent storage.
//!
//! All namespace concatenation (`s:<transform_id>:<key>` for script scope and
//! `p:<transform_id>:<target_profile_id>:<key>` for profile scope), access-mode
//! checks, and quota rules live here so neither scripts nor transport adapters
//! can forge namespaces or bypass host limits.

use std::{
    collections::BTreeMap,
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
};

use serde::{Deserialize, Serialize};
use snafu::Snafu;
use specta::Type;

use crate::profile::ProfileId;

/// Maximum UTF-8 byte length of a script storage key.
pub const MAX_KEY_BYTES: usize = 128;

/// Maximum serialized JSON byte length of a single script storage value (64 KiB).
pub const MAX_VALUE_BYTES: usize = 64 * 1024;

/// Maximum number of keys a single `transform_id` may own across `script` and
/// all of its `profile` scopes combined.
pub const MAX_KEYS_PER_SCRIPT: u32 = 256;

/// Maximum total serialized JSON value bytes a single `transform_id` may own
/// across `script` and all of its `profile` scopes combined (1 MiB).
pub const MAX_BYTES_PER_SCRIPT: u64 = 1024 * 1024;

/// Maximum total serialized JSON value bytes across all scripts in the
/// application (16 MiB).
pub const MAX_GLOBAL_BYTES: u64 = 16 * 1024 * 1024;

/// Maximum number of mutating storage operations (`set`, `delete`, `clear`)
/// permitted within a single script execution.
pub const MAX_WRITES_PER_RUN: u32 = 64;

/// Host-enforced storage access mode for a script execution.
///
/// During `RuntimePipeline` (`CandidateCheck` and `RuntimeReconciler` transform
/// builds), execution is strictly [`StorageAccessMode::ReadOnly`] so pre-commit
/// validation and config rendering never leave disk side effects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum StorageAccessMode {
    #[default]
    ReadOnly,
    ReadWrite,
}

/// Scope selector passed by script code (`{ scope?: 'script' | 'profile' }`).
///
/// Scripts never name a `transform_id` or `target_profile_id` directly; the
/// host binds both from [`ScriptExecutionContext`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ScriptScopeSelector {
    #[default]
    Script,
    Profile,
}

impl ScriptScopeSelector {
    pub fn parse(raw: &str) -> Result<Self, ScriptStorageError> {
        match raw {
            "script" => Ok(Self::Script),
            "profile" => Ok(Self::Profile),
            other => Err(ScriptStorageError::InvalidScope {
                scope: other.to_owned(),
            }),
        }
    }
}

/// Resolved logical scope under a specific `transform_id`.
///
/// v1 intentionally omits any `global` or `shared` cross-script scope so remote
/// or third-party transforms cannot leak or poison data across script boundaries.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScriptStorageScope {
    /// Bound to `transform_id` (`s:<transform_id>:<key>`).
    Script,
    /// Bound to `(transform_id, target_profile_id)`
    /// (`p:<transform_id>:<target_profile_id>:<key>`).
    Profile { target_profile_id: ProfileId },
}

/// Explicit host context passed into [`crate::runtime::executor::ScriptRunner::run`].
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ScriptExecutionContext {
    /// `Some(id)` for user transform profiles; `None` for builtin transforms.
    pub transform_id: Option<ProfileId>,
    /// Target config profile being transformed (`None` under `ExecutionTarget::Bare`).
    pub target_profile_id: Option<ProfileId>,
    /// Host-enforced storage access mode (`ReadOnly` during `RuntimePipeline`).
    pub storage_mode: StorageAccessMode,
    /// Persisted user option overrides from [`crate::profile::ScriptTransform::options`].
    pub options: BTreeMap<String, serde_json::Value>,
}

impl ScriptExecutionContext {
    /// Read-only context used for user transforms inside `RuntimePipeline`.
    pub fn transform_readonly(
        transform_id: ProfileId,
        target_profile_id: Option<ProfileId>,
    ) -> Self {
        Self {
            transform_id: Some(transform_id),
            target_profile_id,
            storage_mode: StorageAccessMode::ReadOnly,
            options: BTreeMap::new(),
        }
    }

    /// Read-write context reserved for interactive script action sessions.
    pub fn transform_readwrite(
        transform_id: ProfileId,
        target_profile_id: Option<ProfileId>,
    ) -> Self {
        Self {
            transform_id: Some(transform_id),
            target_profile_id,
            storage_mode: StorageAccessMode::ReadWrite,
            options: BTreeMap::new(),
        }
    }

    /// Context for builtin transforms (`transform_id` is `None`; no storage access).
    pub fn builtin(target_profile_id: Option<ProfileId>) -> Self {
        Self {
            transform_id: None,
            target_profile_id,
            storage_mode: StorageAccessMode::ReadOnly,
            options: BTreeMap::new(),
        }
    }

    /// Attaches persisted option values to this execution context.
    #[must_use]
    pub fn with_options(mut self, options: BTreeMap<String, serde_json::Value>) -> Self {
        self.options = options;
        self
    }

    /// Resolves the caller's scope selector against this execution context for
    /// read operations (`get`, `has`, `keys`).
    pub fn resolve_scope(
        &self,
        selector: ScriptScopeSelector,
    ) -> Result<(&ProfileId, ScriptStorageScope), ScriptStorageError> {
        let transform_id = self
            .transform_id
            .as_ref()
            .ok_or(ScriptStorageError::BuiltinTransformForbidden)?;
        validate_storage_profile_id(transform_id)?;
        let scope = match selector {
            ScriptScopeSelector::Script => ScriptStorageScope::Script,
            ScriptScopeSelector::Profile => {
                let target = self
                    .target_profile_id
                    .as_ref()
                    .ok_or(ScriptStorageError::ProfileScopeUnavailable)?;
                validate_storage_profile_id(target)?;
                ScriptStorageScope::Profile {
                    target_profile_id: target.clone(),
                }
            }
        };
        Ok((transform_id, scope))
    }

    /// Resolves the caller's scope selector and enforces write permission for
    /// mutating operations (`set`, `delete`, `clear`).
    pub fn resolve_writable_scope(
        &self,
        selector: ScriptScopeSelector,
    ) -> Result<(&ProfileId, ScriptStorageScope), ScriptStorageError> {
        if self.transform_id.is_none() {
            return Err(ScriptStorageError::BuiltinTransformForbidden);
        }
        if self.storage_mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        self.resolve_scope(selector)
    }
}

/// One stored JSON entry belonging to a transform script.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ScriptStorageEntry {
    pub scope: ScriptStorageScope,
    pub key: String,
    pub value: serde_json::Value,
    pub size_bytes: u64,
}

/// Quota usage snapshot for a single `transform_id` plus global script storage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ScriptStorageUsage {
    pub key_count: u32,
    pub max_keys: u32,
    pub used_bytes: u64,
    pub max_bytes: u64,
    pub global_used_bytes: u64,
    pub max_global_bytes: u64,
}

impl Default for ScriptStorageUsage {
    fn default() -> Self {
        Self {
            key_count: 0,
            max_keys: MAX_KEYS_PER_SCRIPT,
            used_bytes: 0,
            max_bytes: MAX_BYTES_PER_SCRIPT,
            global_used_bytes: 0,
            max_global_bytes: MAX_GLOBAL_BYTES,
        }
    }
}

/// Listing payload returned by script storage inspection queries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ScriptStorageList {
    pub items: Vec<ScriptStorageEntry>,
    pub usage: ScriptStorageUsage,
}

/// Structured errors produced by script storage validation, access control,
/// quotas, or the underlying persistence adapter.
#[derive(Debug, Clone, PartialEq, Eq, Snafu, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScriptStorageError {
    #[snafu(display("script storage is not available for builtin transforms"))]
    BuiltinTransformForbidden,

    #[snafu(display(
        "profile-scoped script storage is unavailable without a selected target profile"
    ))]
    ProfileScopeUnavailable,

    #[snafu(display("script storage is read-only during profile transform execution"))]
    ReadOnlyInTransform,

    #[snafu(display("unknown script storage scope '{scope}'; expected 'script' or 'profile'"))]
    InvalidScope { scope: String },

    #[snafu(display("invalid profile id '{profile_id}' for script storage: {reason}"))]
    InvalidProfileId { profile_id: String, reason: String },

    #[snafu(display("invalid script storage key: {reason}"))]
    InvalidKey { reason: String },

    #[snafu(display("script storage key length {len} bytes exceeds limit of {max} bytes"))]
    KeyTooLong { len: u32, max: u32 },

    #[snafu(display("invalid script storage JSON value: {reason}"))]
    InvalidValue { reason: String },

    #[snafu(display(
        "serialized script storage value of {size_bytes} bytes exceeds limit of {max_bytes} bytes"
    ))]
    ValueTooLarge { size_bytes: u64, max_bytes: u64 },

    #[snafu(display("script '{transform_id}' reached the maximum of {max_keys} storage keys"))]
    ScriptKeyLimitExceeded {
        transform_id: ProfileId,
        max_keys: u32,
    },

    #[snafu(display(
        "script '{transform_id}' storage size {attempted_bytes} bytes exceeds quota of {max_bytes} bytes"
    ))]
    ScriptByteQuotaExceeded {
        transform_id: ProfileId,
        attempted_bytes: u64,
        max_bytes: u64,
    },

    #[snafu(display(
        "total script storage size {attempted_bytes} bytes exceeds global quota of {max_bytes} bytes"
    ))]
    GlobalByteQuotaExceeded {
        attempted_bytes: u64,
        max_bytes: u64,
    },

    #[snafu(display(
        "script execution exceeded the per-run limit of {max_writes} storage write operations"
    ))]
    WriteBudgetExceeded { max_writes: u32 },

    #[snafu(display("script storage backend failed: {message}"))]
    Backend { message: String },
}

/// Validates that a `ProfileId` used in physical storage namespace construction
/// is non-empty and contains only `[a-zA-Z0-9._-]` (never `:`, whitespace,
/// control characters, or path separators), guaranteeing bijective key splitting.
pub fn validate_storage_profile_id(id: &ProfileId) -> Result<(), ScriptStorageError> {
    let raw = id.0.as_str();
    if raw.is_empty() {
        return Err(ScriptStorageError::InvalidProfileId {
            profile_id: String::new(),
            reason: "profile id must not be empty".to_owned(),
        });
    }
    if raw == "." || raw == ".." {
        return Err(ScriptStorageError::InvalidProfileId {
            profile_id: raw.to_owned(),
            reason: "profile id must not be a relative path segment".to_owned(),
        });
    }
    if !raw
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(ScriptStorageError::InvalidProfileId {
            profile_id: raw.to_owned(),
            reason: "profile id may only contain [a-zA-Z0-9._-]".to_owned(),
        });
    }
    Ok(())
}

fn is_allowed_key_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-')
}

/// Validates a user/script-supplied storage key:
/// - non-empty UTF-8, `1..=128` bytes
/// - `[a-zA-Z0-9._:-]` only (rejects control chars, whitespace, slashes, non-ASCII)
/// - rejects relative path traversal tokens `.` and `..`
pub fn validate_storage_key(key: &str) -> Result<(), ScriptStorageError> {
    if key.is_empty() {
        return Err(ScriptStorageError::InvalidKey {
            reason: "key must not be empty".to_owned(),
        });
    }
    if key.len() > MAX_KEY_BYTES {
        return Err(ScriptStorageError::KeyTooLong {
            len: key.len().min(u32::MAX as usize) as u32,
            max: MAX_KEY_BYTES as u32,
        });
    }
    if key == "." || key == ".." {
        return Err(ScriptStorageError::InvalidKey {
            reason: "key must not be a path traversal segment".to_owned(),
        });
    }
    if !key.bytes().all(is_allowed_key_byte) {
        return Err(ScriptStorageError::InvalidKey {
            reason: "key may only contain [a-zA-Z0-9._:-]".to_owned(),
        });
    }
    Ok(())
}

/// Validates an optional prefix filter passed to `keys({ prefix })`.
/// An empty prefix matches every key in the resolved scope.
pub fn validate_key_prefix(prefix: &str) -> Result<(), ScriptStorageError> {
    if prefix.is_empty() {
        return Ok(());
    }
    if prefix.len() > MAX_KEY_BYTES {
        return Err(ScriptStorageError::KeyTooLong {
            len: prefix.len().min(u32::MAX as usize) as u32,
            max: MAX_KEY_BYTES as u32,
        });
    }
    if !prefix.bytes().all(is_allowed_key_byte) {
        return Err(ScriptStorageError::InvalidKey {
            reason: "key prefix may only contain [a-zA-Z0-9._:-]".to_owned(),
        });
    }
    Ok(())
}

/// Serializes a JSON value and enforces the 64 KiB per-entry size cap.
pub fn serialize_storage_value(value: &serde_json::Value) -> Result<Vec<u8>, ScriptStorageError> {
    let bytes = serde_json::to_vec(value).map_err(|error| ScriptStorageError::InvalidValue {
        reason: error.to_string(),
    })?;
    if bytes.len() > MAX_VALUE_BYTES {
        return Err(ScriptStorageError::ValueTooLarge {
            size_bytes: bytes.len() as u64,
            max_bytes: MAX_VALUE_BYTES as u64,
        });
    }
    Ok(bytes)
}

/// Validates a scope's embedded `target_profile_id` when present.
pub fn validate_storage_scope(scope: &ScriptStorageScope) -> Result<(), ScriptStorageError> {
    match scope {
        ScriptStorageScope::Script => Ok(()),
        ScriptStorageScope::Profile { target_profile_id } => {
            validate_storage_profile_id(target_profile_id)
        }
    }
}

/// Encodes `(transform_id, scope, key)` into its host-isolated physical key:
/// - `Script`: `s:<transform_id>:<key>`
/// - `Profile`: `p:<transform_id>:<target_profile_id>:<key>`
pub fn encode_physical_key(
    transform_id: &ProfileId,
    scope: &ScriptStorageScope,
    key: &str,
) -> Result<String, ScriptStorageError> {
    validate_storage_profile_id(transform_id)?;
    validate_storage_scope(scope)?;
    validate_storage_key(key)?;
    Ok(match scope {
        ScriptStorageScope::Script => format!("s:{transform_id}:{key}"),
        ScriptStorageScope::Profile { target_profile_id } => {
            format!("p:{transform_id}:{target_profile_id}:{key}")
        }
    })
}

/// Encodes the trailing-colon physical prefix for a single `(transform_id, scope)`.
pub fn encode_scope_prefix(
    transform_id: &ProfileId,
    scope: &ScriptStorageScope,
) -> Result<String, ScriptStorageError> {
    validate_storage_profile_id(transform_id)?;
    validate_storage_scope(scope)?;
    Ok(match scope {
        ScriptStorageScope::Script => format!("s:{transform_id}:"),
        ScriptStorageScope::Profile { target_profile_id } => {
            format!("p:{transform_id}:{target_profile_id}:")
        }
    })
}

/// Encodes both physical prefixes (`s:<transform_id>:` and `p:<transform_id>:`)
/// covering every entry owned by `transform_id`.
pub fn encode_transform_prefixes(
    transform_id: &ProfileId,
) -> Result<(String, String), ScriptStorageError> {
    validate_storage_profile_id(transform_id)?;
    Ok((format!("s:{transform_id}:"), format!("p:{transform_id}:")))
}

/// Decodes a physical storage key back into `(transform_id, scope, user_key)`.
///
/// Because `ProfileId` never contains `:`, splitting on the first 2 (`s:`) or
/// 3 (`p:`) colons recovers the user key unambiguously even when `user_key`
/// itself contains `:`.
pub fn decode_physical_key(raw: &str) -> Option<(ProfileId, ScriptStorageScope, &str)> {
    if let Some(rest) = raw.strip_prefix("s:") {
        let (transform_id, key) = rest.split_once(':')?;
        if transform_id.is_empty() || key.is_empty() {
            return None;
        }
        return Some((
            ProfileId(transform_id.to_owned()),
            ScriptStorageScope::Script,
            key,
        ));
    }
    if let Some(rest) = raw.strip_prefix("p:") {
        let (transform_id, after_tx) = rest.split_once(':')?;
        let (target_profile_id, key) = after_tx.split_once(':')?;
        if transform_id.is_empty() || target_profile_id.is_empty() || key.is_empty() {
            return None;
        }
        return Some((
            ProfileId(transform_id.to_owned()),
            ScriptStorageScope::Profile {
                target_profile_id: ProfileId(target_profile_id.to_owned()),
            },
            key,
        ));
    }
    None
}

/// Per-execution write operation budget enforcing [`MAX_WRITES_PER_RUN`].
#[derive(Debug)]
pub struct ScriptWriteBudget {
    used: AtomicU32,
    max_writes: u32,
}

impl Default for ScriptWriteBudget {
    fn default() -> Self {
        Self::new(MAX_WRITES_PER_RUN)
    }
}

impl ScriptWriteBudget {
    pub fn new(max_writes: u32) -> Self {
        Self {
            used: AtomicU32::new(0),
            max_writes,
        }
    }

    pub fn used(&self) -> u32 {
        self.used.load(Ordering::Relaxed)
    }

    pub fn max_writes(&self) -> u32 {
        self.max_writes
    }

    pub fn try_consume(&self) -> Result<(), ScriptStorageError> {
        let mut current = self.used.load(Ordering::Relaxed);
        loop {
            if current >= self.max_writes {
                return Err(ScriptStorageError::WriteBudgetExceeded {
                    max_writes: self.max_writes,
                });
            }
            match self.used.compare_exchange_weak(
                current,
                current + 1,
                Ordering::Relaxed,
                Ordering::Relaxed,
            ) {
                Ok(_) => return Ok(()),
                Err(actual) => current = actual,
            }
        }
    }
}

/// Narrow persistence port injected into script runners and domain services.
///
/// Foundation and script-engine crates depend only on this trait, keeping
/// `redb` and core actor state out of `nyanpasu-config` and `nyanpasu-scripts`.
pub trait ScriptStoragePort: Send + Sync {
    fn get(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
    ) -> Result<Option<serde_json::Value>, ScriptStorageError>;

    fn has(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
    ) -> Result<bool, ScriptStorageError>;

    fn keys(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        prefix: Option<&str>,
    ) -> Result<Vec<String>, ScriptStorageError>;

    fn set(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
        value: &serde_json::Value,
        mode: StorageAccessMode,
    ) -> Result<(), ScriptStorageError>;

    fn delete(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
        mode: StorageAccessMode,
    ) -> Result<bool, ScriptStorageError>;

    fn clear(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        mode: StorageAccessMode,
    ) -> Result<u32, ScriptStorageError>;

    /// Monotonic revision bumped whenever persistent script storage mutates.
    fn revision(&self) -> u64;
}

/// Per-execution scoped facade shared by JavaScript and Lua bindings.
///
/// Binds [`ScriptStoragePort`] to a single [`ScriptExecutionContext`] and
/// [`ScriptWriteBudget`] so scripts cannot spoof `transform_id` or
/// `target_profile_id`, write during [`StorageAccessMode::ReadOnly`] transforms,
/// or exceed [`MAX_WRITES_PER_RUN`].
pub struct ScopedScriptStorage {
    port: Arc<dyn ScriptStoragePort>,
    context: ScriptExecutionContext,
    budget: ScriptWriteBudget,
}

impl ScopedScriptStorage {
    pub fn new(port: Arc<dyn ScriptStoragePort>, context: ScriptExecutionContext) -> Self {
        Self::with_write_limit(port, context, MAX_WRITES_PER_RUN)
    }

    pub fn with_write_limit(
        port: Arc<dyn ScriptStoragePort>,
        context: ScriptExecutionContext,
        max_writes: u32,
    ) -> Self {
        Self {
            port,
            context,
            budget: ScriptWriteBudget::new(max_writes),
        }
    }

    pub fn context(&self) -> &ScriptExecutionContext {
        &self.context
    }

    pub fn writes_used(&self) -> u32 {
        self.budget.used()
    }

    pub fn get(
        &self,
        key: &str,
        selector: ScriptScopeSelector,
    ) -> Result<Option<serde_json::Value>, ScriptStorageError> {
        let (transform_id, scope) = self.context.resolve_scope(selector)?;
        validate_storage_key(key)?;
        self.port.get(transform_id, &scope, key)
    }

    pub fn has(
        &self,
        key: &str,
        selector: ScriptScopeSelector,
    ) -> Result<bool, ScriptStorageError> {
        let (transform_id, scope) = self.context.resolve_scope(selector)?;
        validate_storage_key(key)?;
        self.port.has(transform_id, &scope, key)
    }

    pub fn keys(
        &self,
        selector: ScriptScopeSelector,
        prefix: Option<&str>,
    ) -> Result<Vec<String>, ScriptStorageError> {
        let (transform_id, scope) = self.context.resolve_scope(selector)?;
        if let Some(prefix) = prefix {
            validate_key_prefix(prefix)?;
        }
        self.port.keys(transform_id, &scope, prefix)
    }

    pub fn set(
        &self,
        key: &str,
        value: &serde_json::Value,
        selector: ScriptScopeSelector,
    ) -> Result<(), ScriptStorageError> {
        let (transform_id, scope) = self.context.resolve_writable_scope(selector)?;
        validate_storage_key(key)?;
        let _ = serialize_storage_value(value)?;
        self.budget.try_consume()?;
        self.port
            .set(transform_id, &scope, key, value, self.context.storage_mode)
    }

    pub fn delete(
        &self,
        key: &str,
        selector: ScriptScopeSelector,
    ) -> Result<bool, ScriptStorageError> {
        let (transform_id, scope) = self.context.resolve_writable_scope(selector)?;
        validate_storage_key(key)?;
        self.budget.try_consume()?;
        self.port
            .delete(transform_id, &scope, key, self.context.storage_mode)
    }

    pub fn clear(&self, selector: ScriptScopeSelector) -> Result<u32, ScriptStorageError> {
        let (transform_id, scope) = self.context.resolve_writable_scope(selector)?;
        self.budget.try_consume()?;
        self.port
            .clear(transform_id, &scope, self.context.storage_mode)
    }
}

/// Pure in-memory reference implementation of [`ScriptStoragePort`] enforcing
/// identical key, value, access-mode, per-script, and global quotas.
///
/// Available across unit tests in foundation and script crates without pulling
/// in `redb`.
#[derive(Debug, Default)]
pub struct MemoryScriptStorage {
    inner: std::sync::Mutex<MemoryState>,
}

#[derive(Debug, Default)]
struct MemoryState {
    entries: std::collections::BTreeMap<String, Vec<u8>>,
    revision: u64,
}

impl MemoryScriptStorage {
    pub fn new() -> Self {
        Self::default()
    }
}

impl ScriptStoragePort for MemoryScriptStorage {
    fn get(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
    ) -> Result<Option<serde_json::Value>, ScriptStorageError> {
        let physical = encode_physical_key(transform_id, scope, key)?;
        let guard = self.inner.lock().expect("memory script storage lock");
        match guard.entries.get(&physical) {
            Some(bytes) => {
                let value =
                    serde_json::from_slice(bytes).map_err(|error| ScriptStorageError::Backend {
                        message: error.to_string(),
                    })?;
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
    ) -> Result<bool, ScriptStorageError> {
        let physical = encode_physical_key(transform_id, scope, key)?;
        let guard = self.inner.lock().expect("memory script storage lock");
        Ok(guard.entries.contains_key(&physical))
    }

    fn keys(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        prefix: Option<&str>,
    ) -> Result<Vec<String>, ScriptStorageError> {
        let scope_prefix = encode_scope_prefix(transform_id, scope)?;
        if let Some(prefix) = prefix {
            validate_key_prefix(prefix)?;
        }
        let full_prefix = match prefix {
            Some(p) => format!("{scope_prefix}{p}"),
            None => scope_prefix.clone(),
        };
        let guard = self.inner.lock().expect("memory script storage lock");
        let keys = guard
            .entries
            .range(full_prefix.clone()..)
            .take_while(|(k, _)| k.starts_with(&full_prefix))
            .filter_map(|(k, _)| k.strip_prefix(&scope_prefix).map(str::to_owned))
            .collect();
        Ok(keys)
    }

    fn set(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
        value: &serde_json::Value,
        mode: StorageAccessMode,
    ) -> Result<(), ScriptStorageError> {
        if mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        let physical = encode_physical_key(transform_id, scope, key)?;
        let bytes = serialize_storage_value(value)?;
        let (script_prefix, profile_prefix) = encode_transform_prefixes(transform_id)?;

        let mut guard = self.inner.lock().expect("memory script storage lock");
        let old_len = guard
            .entries
            .get(&physical)
            .map_or(0u64, |v| v.len() as u64);
        let is_new_key = !guard.entries.contains_key(&physical);

        let mut script_keys = 0u32;
        let mut script_bytes = 0u64;
        let mut global_bytes = 0u64;
        for (k, v) in &guard.entries {
            let len = v.len() as u64;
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

        guard.entries.insert(physical, bytes);
        guard.revision += 1;
        Ok(())
    }

    fn delete(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        key: &str,
        mode: StorageAccessMode,
    ) -> Result<bool, ScriptStorageError> {
        if mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        let physical = encode_physical_key(transform_id, scope, key)?;
        let mut guard = self.inner.lock().expect("memory script storage lock");
        let existed = guard.entries.remove(&physical).is_some();
        if existed {
            guard.revision += 1;
        }
        Ok(existed)
    }

    fn clear(
        &self,
        transform_id: &ProfileId,
        scope: &ScriptStorageScope,
        mode: StorageAccessMode,
    ) -> Result<u32, ScriptStorageError> {
        if mode == StorageAccessMode::ReadOnly {
            return Err(ScriptStorageError::ReadOnlyInTransform);
        }
        let prefix = encode_scope_prefix(transform_id, scope)?;
        let mut guard = self.inner.lock().expect("memory script storage lock");
        let to_remove: Vec<String> = guard
            .entries
            .range(prefix.clone()..)
            .take_while(|(k, _)| k.starts_with(&prefix))
            .map(|(k, _)| k.clone())
            .collect();
        let removed = to_remove.len() as u32;
        for k in to_remove {
            guard.entries.remove(&k);
        }
        if removed > 0 {
            guard.revision += 1;
        }
        Ok(removed)
    }

    fn revision(&self) -> u64 {
        self.inner
            .lock()
            .expect("memory script storage lock")
            .revision
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn pid(raw: &str) -> ProfileId {
        ProfileId(raw.to_owned())
    }

    #[test]
    fn key_validation_accepts_allowed_charset_and_exact_length_bounds() {
        assert!(validate_storage_key("a").is_ok());
        assert!(validate_storage_key("azAZ09._:-").is_ok());
        assert!(validate_storage_key("cache:dns.v1_main-0").is_ok());
        let max_key = "k".repeat(MAX_KEY_BYTES);
        assert!(validate_storage_key(&max_key).is_ok());
    }

    #[test]
    fn key_validation_rejects_empty_oversized_whitespace_control_and_traversal() {
        assert!(matches!(
            validate_storage_key(""),
            Err(ScriptStorageError::InvalidKey { .. })
        ));
        let too_long = "k".repeat(MAX_KEY_BYTES + 1);
        assert_eq!(
            validate_storage_key(&too_long),
            Err(ScriptStorageError::KeyTooLong { len: 129, max: 128 })
        );

        for invalid in [
            " ",
            "has space",
            "tab\tkey",
            "line\nbreak",
            "null\0byte",
            "\x7f",
            "../escape",
            "..\\escape",
            "a/b",
            "a\\b",
            ".",
            "..",
            "键名",
            "key$1",
        ] {
            assert!(
                matches!(
                    validate_storage_key(invalid),
                    Err(ScriptStorageError::InvalidKey { .. })
                ),
                "expected key {invalid:?} to be rejected"
            );
        }
    }

    #[test]
    fn physical_keys_round_trip_without_namespace_collision_even_with_colons_in_key() {
        let tx = pid("tx-alpha_1");
        let target = pid("cfg.prod-2");

        let script_key =
            encode_physical_key(&tx, &ScriptStorageScope::Script, "ns:sub:key").unwrap();
        assert_eq!(script_key, "s:tx-alpha_1:ns:sub:key");
        assert_eq!(
            decode_physical_key(&script_key),
            Some((tx.clone(), ScriptStorageScope::Script, "ns:sub:key"))
        );

        let profile_scope = ScriptStorageScope::Profile {
            target_profile_id: target.clone(),
        };
        let profile_key = encode_physical_key(&tx, &profile_scope, "ns:sub:key").unwrap();
        assert_eq!(profile_key, "p:tx-alpha_1:cfg.prod-2:ns:sub:key");
        assert_eq!(
            decode_physical_key(&profile_key),
            Some((tx, profile_scope, "ns:sub:key"))
        );

        assert!(encode_physical_key(&pid("forged:tx"), &ScriptStorageScope::Script, "k").is_err());
    }

    #[test]
    fn value_size_limit_enforces_64_kib_cap() {
        // `"..."` adds 2 bytes for the surrounding JSON quotes.
        let exact = json!("x".repeat(MAX_VALUE_BYTES - 2));
        let encoded = serialize_storage_value(&exact).unwrap();
        assert_eq!(encoded.len(), MAX_VALUE_BYTES);

        let oversized = json!("x".repeat(MAX_VALUE_BYTES - 1));
        assert_eq!(
            serialize_storage_value(&oversized),
            Err(ScriptStorageError::ValueTooLarge {
                size_bytes: (MAX_VALUE_BYTES + 1) as u64,
                max_bytes: MAX_VALUE_BYTES as u64,
            })
        );
    }

    #[test]
    fn execution_context_enforces_builtin_bare_and_readonly_invariants() {
        let store: Arc<dyn ScriptStoragePort> = Arc::new(MemoryScriptStorage::new());

        // BuiltinTransform has no transform_id -> all reads and writes forbidden.
        let builtin = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::builtin(Some(pid("p1"))),
        );
        assert_eq!(
            builtin.get("k", ScriptScopeSelector::Script),
            Err(ScriptStorageError::BuiltinTransformForbidden)
        );
        assert_eq!(
            builtin.set("k", &json!(1), ScriptScopeSelector::Script),
            Err(ScriptStorageError::BuiltinTransformForbidden)
        );

        // Bare target (target_profile_id = None) -> Script scope works, Profile scope fails.
        let bare_rw = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::transform_readwrite(pid("tx1"), None),
        );
        bare_rw
            .set("k", &json!("ok"), ScriptScopeSelector::Script)
            .unwrap();
        assert_eq!(
            bare_rw.get("k", ScriptScopeSelector::Profile),
            Err(ScriptStorageError::ProfileScopeUnavailable)
        );
        assert_eq!(
            bare_rw.set("k", &json!("no"), ScriptScopeSelector::Profile),
            Err(ScriptStorageError::ProfileScopeUnavailable)
        );

        // ReadOnly mode -> reads allowed, mutating methods rejected with zero side effects.
        let rev_before = store.revision();
        let ro = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::transform_readonly(pid("tx1"), Some(pid("cfg1"))),
        );
        assert_eq!(
            ro.get("k", ScriptScopeSelector::Script).unwrap(),
            Some(json!("ok"))
        );
        assert!(ro.has("k", ScriptScopeSelector::Script).unwrap());
        assert_eq!(
            ro.keys(ScriptScopeSelector::Script, None).unwrap(),
            vec!["k".to_owned()]
        );
        assert_eq!(
            ro.set("k", &json!("dirty"), ScriptScopeSelector::Script),
            Err(ScriptStorageError::ReadOnlyInTransform)
        );
        assert_eq!(
            ro.delete("k", ScriptScopeSelector::Script),
            Err(ScriptStorageError::ReadOnlyInTransform)
        );
        assert_eq!(
            ro.clear(ScriptScopeSelector::Script),
            Err(ScriptStorageError::ReadOnlyInTransform)
        );
        assert_eq!(store.revision(), rev_before);
        assert_eq!(
            ro.get("k", ScriptScopeSelector::Script).unwrap(),
            Some(json!("ok"))
        );
    }

    #[test]
    fn scopes_isolate_scripts_and_target_profiles_strictly() {
        let store: Arc<dyn ScriptStoragePort> = Arc::new(MemoryScriptStorage::new());

        let tx1_p1 = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::transform_readwrite(pid("tx1"), Some(pid("p1"))),
        );
        let tx1_p2 = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::transform_readwrite(pid("tx1"), Some(pid("p2"))),
        );
        let tx2_p1 = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::transform_readwrite(pid("tx2"), Some(pid("p1"))),
        );

        tx1_p1
            .set(
                "shared_name",
                &json!("tx1-script"),
                ScriptScopeSelector::Script,
            )
            .unwrap();
        tx1_p1
            .set(
                "shared_name",
                &json!("tx1-p1"),
                ScriptScopeSelector::Profile,
            )
            .unwrap();
        tx1_p2
            .set(
                "shared_name",
                &json!("tx1-p2"),
                ScriptScopeSelector::Profile,
            )
            .unwrap();
        tx2_p1
            .set(
                "shared_name",
                &json!("tx2-p1"),
                ScriptScopeSelector::Profile,
            )
            .unwrap();

        // tx1 sees the same script-scoped value on both p1 and p2, but distinct profile values.
        assert_eq!(
            tx1_p2
                .get("shared_name", ScriptScopeSelector::Script)
                .unwrap(),
            Some(json!("tx1-script"))
        );
        assert_eq!(
            tx1_p1
                .get("shared_name", ScriptScopeSelector::Profile)
                .unwrap(),
            Some(json!("tx1-p1"))
        );
        assert_eq!(
            tx1_p2
                .get("shared_name", ScriptScopeSelector::Profile)
                .unwrap(),
            Some(json!("tx1-p2"))
        );

        // tx2 cannot see tx1's script-scoped value or tx1's p1 profile-scoped value.
        assert_eq!(
            tx2_p1
                .get("shared_name", ScriptScopeSelector::Script)
                .unwrap(),
            None
        );
        assert_eq!(
            tx2_p1
                .get("shared_name", ScriptScopeSelector::Profile)
                .unwrap(),
            Some(json!("tx2-p1"))
        );
    }

    #[test]
    fn per_script_key_count_and_byte_quotas_span_script_and_profile_scopes() {
        let store: Arc<dyn ScriptStoragePort> = Arc::new(MemoryScriptStorage::new());
        let tx = ScopedScriptStorage::with_write_limit(
            store.clone(),
            ScriptExecutionContext::transform_readwrite(pid("tx-quota"), Some(pid("p1"))),
            1000,
        );

        // 200 keys in script scope + 56 keys in profile scope = 256 max keys.
        for i in 0..200 {
            tx.set(&format!("s.{i}"), &json!(i), ScriptScopeSelector::Script)
                .unwrap();
        }
        for i in 0..56 {
            tx.set(&format!("p.{i}"), &json!(i), ScriptScopeSelector::Profile)
                .unwrap();
        }
        assert_eq!(
            tx.set("overflow", &json!(1), ScriptScopeSelector::Script),
            Err(ScriptStorageError::ScriptKeyLimitExceeded {
                transform_id: pid("tx-quota"),
                max_keys: MAX_KEYS_PER_SCRIPT,
            })
        );
        // Updating an existing key still succeeds because key count stays 256.
        tx.set("s.0", &json!("updated"), ScriptScopeSelector::Script)
            .unwrap();

        // 1 MiB per-script byte quota: 16 entries * 64 KiB = 1 MiB exact.
        let store_bytes: Arc<dyn ScriptStoragePort> = Arc::new(MemoryScriptStorage::new());
        let tx_bytes = ScopedScriptStorage::with_write_limit(
            store_bytes,
            ScriptExecutionContext::transform_readwrite(pid("tx-bytes"), Some(pid("p1"))),
            100,
        );
        let chunk = json!("a".repeat(MAX_VALUE_BYTES - 2));
        for i in 0..16 {
            let scope = if i % 2 == 0 {
                ScriptScopeSelector::Script
            } else {
                ScriptScopeSelector::Profile
            };
            tx_bytes.set(&format!("chunk-{i}"), &chunk, scope).unwrap();
        }
        assert!(matches!(
            tx_bytes.set("extra", &json!(1), ScriptScopeSelector::Script),
            Err(ScriptStorageError::ScriptByteQuotaExceeded { .. })
        ));
    }

    #[test]
    fn global_16_mib_quota_caps_total_across_distinct_scripts() {
        let store: Arc<dyn ScriptStoragePort> = Arc::new(MemoryScriptStorage::new());
        let chunk = json!("b".repeat(MAX_VALUE_BYTES - 2)); // 64 KiB serialized

        // 16 scripts * 16 chunks * 64 KiB = 16 MiB exact.
        for s in 0..16 {
            let session = ScopedScriptStorage::with_write_limit(
                store.clone(),
                ScriptExecutionContext::transform_readwrite(pid(&format!("tx-{s}")), None),
                100,
            );
            for k in 0..16 {
                session
                    .set(&format!("k-{k}"), &chunk, ScriptScopeSelector::Script)
                    .unwrap();
            }
        }

        let seventeenth = ScopedScriptStorage::new(
            store,
            ScriptExecutionContext::transform_readwrite(pid("tx-17"), None),
        );
        assert!(matches!(
            seventeenth.set("tiny", &json!(1), ScriptScopeSelector::Script),
            Err(ScriptStorageError::GlobalByteQuotaExceeded { .. })
        ));
    }

    #[test]
    fn per_run_write_budget_caps_mutations_at_64_per_execution() {
        let store: Arc<dyn ScriptStoragePort> = Arc::new(MemoryScriptStorage::new());
        let session = ScopedScriptStorage::new(
            store.clone(),
            ScriptExecutionContext::transform_readwrite(pid("tx-loop"), None),
        );

        for i in 0..MAX_WRITES_PER_RUN {
            session
                .set("counter", &json!(i), ScriptScopeSelector::Script)
                .unwrap();
        }
        assert_eq!(session.writes_used(), MAX_WRITES_PER_RUN);
        assert_eq!(
            session.set("counter", &json!(999), ScriptScopeSelector::Script),
            Err(ScriptStorageError::WriteBudgetExceeded {
                max_writes: MAX_WRITES_PER_RUN,
            })
        );
        // Reads remain unaffected after write budget exhaustion.
        assert_eq!(
            session.get("counter", ScriptScopeSelector::Script).unwrap(),
            Some(json!(MAX_WRITES_PER_RUN - 1))
        );

        // A fresh execution gets a fresh 64-write budget.
        let next_run = ScopedScriptStorage::new(
            store,
            ScriptExecutionContext::transform_readwrite(pid("tx-loop"), None),
        );
        next_run
            .set("counter", &json!("next"), ScriptScopeSelector::Script)
            .unwrap();
    }
}
