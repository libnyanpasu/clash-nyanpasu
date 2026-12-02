//! The desktop-only `settings.backup` commands: configuration backups.

nyanpasu_rpc::namespace!(expose = []);

use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_migration::backup::{BackupEntry, BackupEntryKind, BackupName, BackupTime};
use nyanpasu_rpc::error::Result;
use tauri::State;

#[derive(specta::Type, serde::Serialize)]
pub struct ConfigBackupInfo {
    pub name: String,
    pub path: String,
}

#[derive(specta::Type, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConfigBackupKind {
    Manual,
    Migration,
    /// A directory the application did not name.
    Other,
}

/// One backup directory, newest first in a list.
#[derive(specta::Type, serde::Serialize)]
pub struct ConfigBackupEntry {
    pub name: String,
    pub kind: ConfigBackupKind,
    /// The version a migration backup was taken before upgrading from.
    pub from_version: Option<String>,
    /// The version a migration backup was taken before upgrading to.
    pub target_version: Option<String>,
    /// Milliseconds since the Unix epoch; `None` when nothing records the time.
    pub created_at_ms: Option<i64>,
    pub app_version: Option<String>,
    pub bytes: u64,
    /// The next manual backup deletes this one.
    pub pruned_next: bool,
}

impl From<BackupEntry> for ConfigBackupEntry {
    fn from(entry: BackupEntry) -> Self {
        let BackupEntry {
            name,
            kind,
            created_at,
            app_version,
            bytes,
            pruned_next,
        } = entry;
        let (kind, from_version, target_version) = match kind {
            BackupEntryKind::Manual => (ConfigBackupKind::Manual, None, None),
            BackupEntryKind::Migration { from, target } => {
                (ConfigBackupKind::Migration, from, target)
            }
            BackupEntryKind::Other => (ConfigBackupKind::Other, None, None),
        };
        Self {
            name: name.as_str().to_owned(),
            kind,
            from_version,
            target_version,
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
