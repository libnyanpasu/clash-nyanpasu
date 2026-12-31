//! Installation and lookup of managed cores without updater or shell types.

use std::{path::PathBuf, sync::Arc};

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;
use serde::Serialize;
use snafu::Snafu;
use tempfile::TempDir;

use crate::core_compat::InstalledCoreRecord;

/// The worker owns staging even when the caller drops its reply.
#[derive(Clone, Debug)]
pub struct CoreBinaryInstallRequest {
    pub target: ClashCore,
    pub source: PathBuf,
    pub record: InstalledCoreRecord,
    pub staging: Arc<TempDir>,
    pub companion: Option<CoreBinaryCompanionPaths>,
}

/// Companion files are published only after committing the executable.
#[derive(Clone, Debug)]
pub struct CoreBinaryCompanionPaths {
    pub staged: PathBuf,
    pub staging: Arc<TempDir>,
}

/// Failures before the record commit. No local path is sent over RPC.
#[derive(Debug, Snafu, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum InstallCoreBinaryError {
    #[snafu(display(
        "installing the {core} core needs {required} bytes, but only {available} are free"
    ))]
    InsufficientSpace {
        #[specta(type = String)]
        core: ClashCore,
        required: u64,
        available: u64,
    },
    #[snafu(display("service enrollment failed for {core} (local commit: {committed}): {source}"))]
    Service {
        #[specta(type=String)]
        core: ClashCore,
        committed: bool,
        #[serde(skip)]
        source: anyhow::Error,
    },
    #[snafu(display("invalid installed record or executable for {core}"))]
    InvalidRecord {
        #[specta(type = String)]
        core: ClashCore,
    },
    #[snafu(display("could not access the managed store for {core}: {source}"))]
    Storage {
        #[specta(type = String)]
        core: ClashCore,
        #[serde(skip)]
        source: std::io::Error,
    },
}

/// An absent slot may use a bundled program. A damaged slot must be repaired.
#[async_trait]
pub trait ManagedCoreStore: Send + Sync + 'static {
    async fn current(
        &self,
        slot: ClashCore,
    ) -> Result<Option<InstalledCoreRecord>, InstallCoreBinaryError>;
}

/// Commit the verified executable and atomically publish its record.
#[async_trait]
pub trait BinaryInstaller: Send + Sync + 'static {
    /// Refuse an install that cannot fit before stopping the running core.
    async fn check_space(
        &self,
        _request: &CoreBinaryInstallRequest,
    ) -> Result<(), InstallCoreBinaryError> {
        Ok(())
    }

    async fn install(
        &self,
        request: &CoreBinaryInstallRequest,
    ) -> Result<(), InstallCoreBinaryError>;
}
