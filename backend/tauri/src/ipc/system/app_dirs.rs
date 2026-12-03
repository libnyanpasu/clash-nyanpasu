//! The desktop-only `system.app_dirs` commands: where the application keeps its
//! files and how much space they take.

nyanpasu_rpc::namespace!(expose = []);

use nyanpasu_core::client::{NyanpasuClient, storage::StorageLocations};
use nyanpasu_paths::usage::StorageUsage;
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
