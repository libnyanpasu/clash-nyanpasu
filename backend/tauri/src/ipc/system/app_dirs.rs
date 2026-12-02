//! The desktop-only `system.app_dirs` commands: where the application keeps its
//! files and how much space they take.

nyanpasu_rpc::namespace!(expose = []);

use nyanpasu_core::client::{NyanpasuClient, storage::StorageLocations};
use nyanpasu_paths::{
    Root,
    usage::{CategoryUsage, RootStatus, RootUsage, StorageUsage, UsageCategory},
};
use nyanpasu_rpc::error::Result;
use tauri::State;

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

#[derive(specta::Type, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageRoot {
    Config,
    Data,
}

#[derive(specta::Type, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageRootStatus {
    Measured,
    Unavailable,
}

#[derive(specta::Type, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageUsageCategory {
    Config,
    Binary,
    State,
    Backups,
    Logs,
    Other,
}

/// The size of one root; a root nested inside the other is part of it.
#[derive(specta::Type, serde::Serialize)]
pub struct StorageRootUsage {
    pub root: StorageRoot,
    pub status: StorageRootStatus,
    pub bytes: u64,
    pub files: u64,
    /// Entries whose size could not be read.
    pub unreadable: u64,
    pub first_unreadable: Option<String>,
}

#[derive(specta::Type, serde::Serialize)]
pub struct StorageCategoryUsage {
    pub category: StorageUsageCategory,
    pub bytes: u64,
}

/// Both roots and every category; the categories add up to the total.
#[derive(specta::Type, serde::Serialize)]
pub struct StorageUsageInfo {
    pub roots: Vec<StorageRootUsage>,
    pub categories: Vec<StorageCategoryUsage>,
}

impl From<StorageUsage> for StorageUsageInfo {
    fn from(usage: StorageUsage) -> Self {
        let StorageUsage { roots, categories } = usage;
        Self {
            roots: roots.into_iter().map(StorageRootUsage::from).collect(),
            categories: categories
                .into_iter()
                .map(StorageCategoryUsage::from)
                .collect(),
        }
    }
}

impl From<RootUsage> for StorageRootUsage {
    fn from(usage: RootUsage) -> Self {
        let RootUsage {
            root,
            status,
            bytes,
            files,
            unreadable,
            first_unreadable,
        } = usage;
        Self {
            root: match root {
                Root::Config => StorageRoot::Config,
                Root::Data => StorageRoot::Data,
            },
            status: match status {
                RootStatus::Measured => StorageRootStatus::Measured,
                RootStatus::Unavailable(_) => StorageRootStatus::Unavailable,
            },
            bytes,
            files,
            unreadable,
            first_unreadable: first_unreadable.map(|path| path.into_string()),
        }
    }
}

impl From<CategoryUsage> for StorageCategoryUsage {
    fn from(usage: CategoryUsage) -> Self {
        let CategoryUsage { category, bytes } = usage;
        Self {
            category: match category {
                UsageCategory::Config => StorageUsageCategory::Config,
                UsageCategory::Binary => StorageUsageCategory::Binary,
                UsageCategory::State => StorageUsageCategory::State,
                UsageCategory::Backups => StorageUsageCategory::Backups,
                UsageCategory::Logs => StorageUsageCategory::Logs,
                UsageCategory::Other => StorageUsageCategory::Other,
            },
            bytes,
        }
    }
}

#[nyanpasu_rpc::rpc(query, sensitive)]
#[tauri::command]
#[specta::specta]
pub fn get_storage_locations(client: State<'_, NyanpasuClient>) -> Result<StorageLocationsInfo> {
    Ok(client.storage_locations().into())
}

#[nyanpasu_rpc::rpc(query, sensitive)]
#[tauri::command]
#[specta::specta]
pub async fn measure_storage_usage(client: State<'_, NyanpasuClient>) -> Result<StorageUsageInfo> {
    Ok(client.measure_storage_usage().await.into())
}
