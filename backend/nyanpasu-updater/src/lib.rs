//! Core update ownership, artifact preparation and downloads over injected installation ports.

mod backend_factory;
pub mod catalog;
mod download;
mod space;
mod updater;

pub use backend_factory::{BackendFactory, BackendFactoryError};
pub use download::{
    DownloadProgressState, DownloadProgressSummary, DownloadStatus, DownloaderState,
};
#[cfg(any(test, feature = "test-support"))]
pub use updater::test_support;
pub use updater::{
    CoreSelection, Error, HttpUpdaterBackend, ManifestVersion, ManifestVersionLatest,
    UpdaterClient, UpdaterObserver, UpdaterProgressState, UpdaterProgressSummary, UpdaterState,
    UpdaterSummary,
    artifact::{BinaryInstallProgress, PreparedCoreBinary, PreparedCoreCompanion},
    ports::{CoreUpdateInstaller, UpdaterBackend, UpdaterProgress},
};
