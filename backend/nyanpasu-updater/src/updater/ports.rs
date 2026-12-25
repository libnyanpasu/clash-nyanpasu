use std::{sync::Arc, time::Instant};

use async_trait::async_trait;
use tokio_util::sync::CancellationToken;

use super::{
    ManifestVersion,
    artifact::{BinaryInstallProgress, PreparedCoreBinary},
    instance::UpdaterState,
};
use crate::download::DownloadStatus;
use nyanpasu_config::application::ClashCore;

/// Snapshot of per-device tags and the verified destination app policy at admission.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CoreSelection {
    /// Verified at admission, then re-read before replacement.
    pub installed: Option<nyanpasu_contracts::core_compat::CoreIdentity>,
    pub tags: Option<std::collections::BTreeSet<String>>,
    pub target: Option<nyanpasu_contracts::core_compat::CorePolicy>,
}

#[derive(Clone)]
pub struct UpdaterProgress(Arc<dyn Fn(UpdaterState, Option<DownloadStatus>) + Send + Sync>);

impl UpdaterProgress {
    pub fn new(
        callback: impl Fn(UpdaterState, Option<DownloadStatus>) + Send + Sync + 'static,
    ) -> Self {
        Self(Arc::new(callback))
    }

    pub fn report(&self, state: UpdaterState, downloader: Option<DownloadStatus>) {
        (self.0)(state, downloader);
    }
}

impl BinaryInstallProgress for UpdaterProgress {
    fn restarting(&self) {
        self.report(UpdaterState::Restarting, None);
    }

    fn finished(&self, error: Option<&str>) {
        self.report(
            match error {
                Some(error) => UpdaterState::Failed(error.to_owned()),
                None => UpdaterState::Done,
            },
            None,
        );
    }
}

#[async_trait]
/// Fetches release metadata and prepares staged artifacts for the update owner.
pub trait UpdaterBackend: Send + Sync + 'static {
    async fn fetch_manifest(
        &self,
        mirror: Option<(String, Instant)>,
    ) -> anyhow::Result<(ManifestVersion, (String, Instant))>;

    /// Downloads and extracts the core. The download ends with `shutdown`;
    /// an extraction that started runs to its end.
    async fn prepare(
        &self,
        core_type: ClashCore,
        selection: CoreSelection,
        progress: UpdaterProgress,
        shutdown: &CancellationToken,
    ) -> anyhow::Result<PreparedCoreBinary>;
}

#[async_trait]
/// Installs a prepared artifact through the runtime reconciler.
pub trait CoreUpdateInstaller: Send + Sync + 'static {
    async fn install(&self, artifact: PreparedCoreBinary) -> anyhow::Result<()>;
}
