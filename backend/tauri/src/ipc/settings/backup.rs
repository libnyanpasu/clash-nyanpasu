//! The desktop-only `settings.backup` commands: configuration backups.

nyanpasu_rpc::namespace!(expose = []);

use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_migration::backup::{Backup, BackupName, BackupOrigin, BackupTime, ListedBackup};
use nyanpasu_rpc::error::Result;
use tauri::State;

#[derive(specta::Type, serde::Serialize)]
pub struct ConfigBackupInfo {
    pub name: String,
    pub path: String,
}

/// One backup directory, newest first in a list.
#[derive(specta::Type, serde::Serialize)]
pub struct ConfigBackupEntry {
    pub name: String,
    pub origin: BackupOrigin,
    /// Milliseconds since the Unix epoch; `None` when nothing records the time.
    pub created_at_ms: Option<i64>,
    pub app_version: Option<String>,
    pub bytes: u64,
    /// The next manual backup deletes this one.
    pub pruned_next: bool,
}

impl From<ListedBackup> for ConfigBackupEntry {
    fn from(listed: ListedBackup) -> Self {
        let ListedBackup {
            backup:
                Backup {
                    name,
                    path: _,
                    origin,
                    created_at,
                    app_version,
                    bytes,
                    ..
                },
            pruned_next,
        } = listed;
        Self {
            name: name.as_str().to_owned(),
            origin,
            created_at_ms: created_at.map(|BackupTime { at, source: _ }| at.as_millisecond()),
            app_version,
            bytes,
            pruned_next,
        }
    }
}

#[nyanpasu_rpc::rpc]
#[tauri::command]
#[specta::specta]
pub async fn create_config_backup(client: State<'_, NyanpasuClient>) -> Result<ConfigBackupInfo> {
    let backup = client.create_config_backup().await?;
    Ok(ConfigBackupInfo {
        name: backup.name,
        path: backup.path.to_string_lossy().into_owned(),
    })
}

#[nyanpasu_rpc::rpc(query, sensitive)]
#[tauri::command]
#[specta::specta]
pub async fn list_config_backups(
    client: State<'_, NyanpasuClient>,
) -> Result<Vec<ConfigBackupEntry>> {
    let backups = client.list_config_backups().await?;
    Ok(backups.into_iter().map(ConfigBackupEntry::from).collect())
}

#[nyanpasu_rpc::rpc]
#[tauri::command]
#[specta::specta]
pub async fn delete_config_backup(client: State<'_, NyanpasuClient>, name: String) -> Result {
    let name = BackupName::parse(&name)?;
    client.delete_config_backup(name).await?;
    Ok(())
}
