//! Resolved core identity for lifecycle, update and diagnostic consumers.

use std::path::PathBuf;

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;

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
}
