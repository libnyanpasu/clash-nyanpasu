//! Resolved core identity for lifecycle, update and diagnostic consumers.

use std::path::PathBuf;

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;
use serde::Serialize;
use snafu::Snafu;

use crate::core_compat::{BlockReason, CoreIdentity, CoreProvenance};

/// A managed record or a probe of the exact installation path. Never serialized.
#[derive(Clone, Debug)]
pub struct ResolvedCore {
    pub path: PathBuf,
    pub identity: CoreIdentity,
    pub provenance: Option<CoreProvenance>,
}

/// Reads a core version at the time the consumer requests it.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
#[async_trait]
pub trait CoreVersionReader: Send + Sync + 'static {
    async fn resolve(&self, core: ClashCore) -> Result<ResolvedCore, BlockReason>;

    async fn read(&self, core: ClashCore) -> Result<String, CoreVersionError> {
        self.resolve(core)
            .await
            .map(|program| program.identity.version().to_owned())
            .map_err(|reason| CoreVersionError::RunCoreVersion {
                core,
                source: reason.into(),
            })
    }
}

// A failure to execute a core or obtain a version from its banner. Not a doc
// comment: specta would copy it into the generated bindings.
#[derive(Debug, Snafu, Serialize, specta::Type)]
#[snafu(visibility(pub))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CoreVersionError {
    #[snafu(display("could not run the {core} core to read its version: {source}"))]
    RunCoreVersion {
        #[specta(type = String)]
        core: ClashCore,
        #[serde(skip)]
        source: anyhow::Error,
    },
    #[snafu(display("the {core} core failed when asked for its version"))]
    CoreVersionExit {
        #[specta(type = String)]
        core: ClashCore,
    },
    #[snafu(display("the {core} core did not report a version"))]
    CoreVersionNotReported {
        #[specta(type = String)]
        core: ClashCore,
    },
}
