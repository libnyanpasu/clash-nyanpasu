//! Contained filesystem port for reading rule-provider payload files.
//!
//! Consumers in `nyanpasu-core` request rule-provider bytes relative to a logical
//! storage root without touching raw host filesystem APIs. Concrete adapters enforce
//! directory containment, manifest-registered secret/state exclusion, symlink/reparse
//! rejection, and bounded reads.

use snafu::Snafu;

use crate::BoxedCause;

/// Which native-store home directory an `http` rule provider resolves relative paths under.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NativeStoreCoreHome {
    /// `<app_data_dir>/native-store/v1/mihomo`.
    Mihomo,
    /// `<app_data_dir>/native-store/v1/clash-rs`.
    ClashRust,
    /// `<app_data_dir>/native-store/v1/meow`.
    Meow,
}

impl NativeStoreCoreHome {
    /// Directory name under `<app_data_dir>/native-store/v1/`.
    #[must_use]
    pub const fn dir_name(self) -> &'static str {
        match self {
            Self::Mihomo => "mihomo",
            Self::ClashRust => "clash-rs",
            Self::Meow => "meow",
        }
    }
}

/// Allowed base directory for resolving a rule-provider `path`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RuleProviderStorageRoot {
    /// The running core's `-d` home directory (`<app_data_dir>/native-store/v1/<kind>`),
    /// used by `type: http` rule providers.
    CoreWorkingDir(NativeStoreCoreHome),
    /// The application data root (`<app_data_dir>`), excluding manifest-registered
    /// internal directories and files, used by `type: file` rule providers.
    AppDataDir,
}

/// Bounded file bytes and modification timestamp returned by [`RuleProviderFilePort`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuleProviderFileBytes {
    /// Raw file payload bytes, guaranteed to be at most `max_bytes`.
    pub bytes: Vec<u8>,
    /// File modification timestamp in Unix epoch milliseconds, when reported by the OS.
    pub modified_unix_ms: Option<u64>,
}

/// Failures reported while resolving or reading a rule-provider file.
///
/// Variants carry no host path strings so callers cannot accidentally leak
/// filesystem paths across public RPC boundaries.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum RuleProviderFileError {
    /// Neither the file nor one of its parent directories exists yet.
    #[snafu(display("rule-provider file does not exist"))]
    NotFound,
    /// The path is empty, escapes the permitted root, hits a symlink/reparse point,
    /// names a non-regular file, or targets a protected application/core file.
    #[snafu(display("rule-provider path is outside the permitted directory boundary"))]
    UnsafePath,
    /// The file exceeds the caller's `max_bytes` read budget.
    #[snafu(display("rule-provider file exceeds the {max_bytes}-byte limit"))]
    TooLarge {
        /// Maximum byte budget supplied by the caller.
        max_bytes: u64,
    },
    /// An underlying filesystem read failed after containment checks passed.
    #[snafu(display("failed to read rule-provider file"))]
    ReadFailed {
        /// Original IO failure kept only for internal diagnostics.
        source: BoxedCause,
    },
}

/// Narrow port for reading rule-provider payload files within core working directories.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
pub trait RuleProviderFilePort: Send + Sync + 'static {
    /// Reads up to `max_bytes` from `configured_path` resolved inside `root`.
    ///
    /// # Errors
    /// Returns [`RuleProviderFileError`] when the path escapes `root`, traverses a
    /// symlink or reparse point, targets a protected application/core file, does not
    /// exist, exceeds `max_bytes`, or fails an OS read.
    fn read_rule_provider_file(
        &self,
        root: RuleProviderStorageRoot,
        configured_path: &str,
        max_bytes: usize,
    ) -> Result<RuleProviderFileBytes, RuleProviderFileError>;
}
