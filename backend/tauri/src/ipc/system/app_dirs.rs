//! The desktop-only `system.app_dirs` commands: where the application keeps its
//! files, how much space they take, and moving them elsewhere.

nyanpasu_rpc::namespace!(expose = []);

use nyanpasu_core::client::{
    NyanpasuClient,
    storage::{DirLocation, StorageLocations, StorageNotice, StorageRelocation},
};
use nyanpasu_migration::relocation::{
    CleanupOutcome, RelocationCheck, RelocationFailure, RelocationRequest,
};
use nyanpasu_paths::{DirSource, ShadowedSource, usage::StorageUsage};
use nyanpasu_rpc::error::Result;
use tauri::State;
use tokio::sync::watch;

#[derive(specta::Type, serde::Serialize)]
pub struct StorageLocationsInfo {
    pub config: String,
    pub data: String,
    pub logs: String,
    pub backups: String,
    /// The program directory; `None` when it is unknown.
    pub install: Option<String>,
}

impl From<StorageLocations> for StorageLocationsInfo {
    fn from(locations: StorageLocations) -> Self {
        let StorageLocations {
            config,
            data,
            logs,
            backups,
            install,
        } = locations;
        Self {
            config: config.into_string(),
            data: data.into_string(),
            logs: logs.into_string(),
            backups: backups.into_string(),
            install: install.map(|install| install.into_string()),
        }
    }
}

#[nyanpasu_rpc::rpc(query, sensitive)]
#[tauri::command]
#[specta::specta]
pub fn get_storage_locations(client: State<'_, NyanpasuClient>) -> Result<StorageLocationsInfo> {
    Ok(client.storage_locations().into())
}

/// Measures the space used. `on_progress` receives the running totals while the walk
/// goes on, at most every [`nyanpasu_paths::usage::PROGRESS_INTERVAL`], and every frame
/// is sent before the reply, which carries the final figures.
#[nyanpasu_rpc::rpc(query, sensitive, capabilities(caller_webview))]
#[tauri::command]
#[specta::specta]
pub async fn measure_storage_usage(
    client: State<'_, NyanpasuClient>,
    on_progress: tauri::ipc::Channel<StorageUsage>,
) -> Result<StorageUsage> {
    let (progress, mut receiver) = watch::channel(StorageUsage::default());
    receiver.mark_unchanged();
    // The sender is dropped when the measurement ends, which ends this loop.
    let forward = async {
        while receiver.changed().await.is_ok() {
            let usage = receiver.borrow_and_update().clone();
            if let Err(error) = on_progress.send(usage) {
                tracing::debug!(%error, "the storage usage progress channel closed");
                break;
            }
        }
    };
    let (usage, ()) = tokio::join!(client.measure_storage_usage(progress), forward);
    Ok(usage?)
}

#[derive(specta::Type, serde::Serialize)]
pub struct DirLocationInfo {
    pub path: String,
    pub source: DirSource,
    pub default: String,
    /// The portable layout and environment variables fix a directory.
    pub changeable: bool,
    /// Lower sources that name another directory and are ignored.
    pub shadowed: Vec<ShadowedSource>,
}

impl From<DirLocation> for DirLocationInfo {
    fn from(location: DirLocation) -> Self {
        let DirLocation {
            path,
            source,
            default,
            changeable,
            shadowed,
        } = location;
        Self {
            path: path.into_string(),
            source,
            default: default.into_string(),
            changeable,
            shadowed,
        }
    }
}

#[derive(specta::Type, serde::Serialize)]
pub struct StorageRelocationInfo {
    pub config: DirLocationInfo,
    pub data: DirLocationInfo,
    /// A relocation is scheduled for the next launch.
    pub scheduled: bool,
    /// The last relocation failed and the user has not dismissed it.
    pub last_failure: Option<RelocationFailure>,
    /// Originals a relocation could not delete.
    pub leftovers: Vec<String>,
}

impl From<StorageRelocation> for StorageRelocationInfo {
    fn from(relocation: StorageRelocation) -> Self {
        let StorageRelocation {
            config,
            data,
            scheduled,
            last_failure,
            leftovers,
        } = relocation;
        Self {
            config: config.into(),
            data: data.into(),
            scheduled,
            last_failure,
            leftovers: leftovers
                .into_iter()
                .map(|path| path.into_string())
                .collect(),
        }
    }
}

/// A storage page notice the user can dismiss.
#[derive(Debug, Clone, Copy, specta::Type, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageNoticeKind {
    /// The last relocation failed.
    RelocationFailed,
    /// Originals that could not be deleted; they stay on disk.
    CleanupLeftovers,
}

impl From<StorageNoticeKind> for StorageNotice {
    fn from(notice: StorageNoticeKind) -> Self {
        match notice {
            StorageNoticeKind::RelocationFailed => Self::RelocationFailed,
            StorageNoticeKind::CleanupLeftovers => Self::CleanupLeftovers,
        }
    }
}

/// Where both directories are, how they were chosen, and what past relocations left.
#[nyanpasu_rpc::rpc(query, sensitive)]
#[tauri::command]
#[specta::specta]
pub async fn get_storage_relocation(
    client: State<'_, NyanpasuClient>,
) -> Result<StorageRelocationInfo> {
    Ok(client.storage_relocation().await?.into())
}

/// Checks a request: each target, the space on each volume, and the system service.
#[nyanpasu_rpc::rpc(query, sensitive)]
#[tauri::command]
#[specta::specta]
pub async fn check_storage_relocation(
    client: State<'_, NyanpasuClient>,
    request: RelocationRequest,
) -> Result<RelocationCheck> {
    Ok(client.check_storage_relocation(request).await?)
}

/// Schedules the request for the next launch, then restarts the application to run it.
#[nyanpasu_rpc::rpc(capabilities(lifecycle))]
#[tauri::command]
#[specta::specta]
pub async fn schedule_storage_relocation(
    app_handle: tauri::AppHandle,
    client: State<'_, NyanpasuClient>,
    request: RelocationRequest,
) -> Result {
    client.schedule_storage_relocation(request).await?;
    crate::utils::help::restart_application(&app_handle);
    Ok(())
}

/// Tries again to delete the originals a relocation left.
#[nyanpasu_rpc::rpc]
#[tauri::command]
#[specta::specta]
pub async fn retry_storage_cleanup(client: State<'_, NyanpasuClient>) -> Result<CleanupOutcome> {
    Ok(client.retry_storage_cleanup().await?)
}

/// Hides a notice; dismissing leftovers keeps the files on disk.
#[nyanpasu_rpc::rpc]
#[tauri::command]
#[specta::specta]
pub async fn dismiss_storage_notice(
    client: State<'_, NyanpasuClient>,
    notice: StorageNoticeKind,
) -> Result {
    client.dismiss_storage_notice(notice.into()).await?;
    Ok(())
}
