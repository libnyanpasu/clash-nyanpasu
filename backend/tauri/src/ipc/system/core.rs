//! The desktop-only `system.core` commands. The shared ones are in
//! `nyanpasu_rpc::commands::system::core`.

use nyanpasu_config::application::ClashCore;
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_rpc::error::Result;
use tauri::State;

#[nyanpasu_rpc::rpc(capabilities(opener), expose = [])]
#[tauri::command]
#[specta::specta]
pub fn open_core_dir(paths: State<'_, nyanpasu_paths::PathResolver>) -> Result<()> {
    let dir = paths.core_bin_dir();
    std::fs::create_dir_all(&dir)?;
    crate::utils::open::that(dir.as_std_path())?;
    Ok(())
}

#[nyanpasu_rpc::rpc(expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn set_core_variant(
    client: State<'_, NyanpasuClient>,
    core_type: ClashCore,
    tags: std::collections::BTreeSet<String>,
) -> Result<()> {
    client.set_core_variant(core_type, tags).await?;
    Ok(())
}
