//! Resolved core identity for lifecycle, update and diagnostic consumers.

use std::path::PathBuf;

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;

use crate::core_compat::{BlockReason, CoreIdentity, CoreProvenance};

/// How the resolver located the program. Only bundled programs can be
/// enrolled by the service from the application installation directory.
#[derive(Clone, Debug)]
pub enum CoreOrigin {
    Bundled,
    External,
    Managed(CoreProvenance),
}

/// A managed record or a probe of the exact executable path. Never serialized.
#[derive(Clone, Debug)]
pub struct ResolvedCore {
    pub path: PathBuf,
    pub identity: CoreIdentity,
    pub origin: CoreOrigin,
}

/// Reads a core version at the time the consumer requests it.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
#[async_trait]
pub trait CoreVersionReader: Send + Sync + 'static {
    async fn resolve(&self, core: ClashCore) -> Result<ResolvedCore, BlockReason>;
}
