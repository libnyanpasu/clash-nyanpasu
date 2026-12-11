//! The desktop-only `system.logo` commands: the look the app's logo wears.

use nyanpasu_rpc::error::Result;
use tauri::{AppHandle, State};

use crate::desktop::logo_easter_egg::{self, LogoEasterEgg, LogoEasterEggs};

/// The look the logo wears now: the day's, or the one previewed.
#[nyanpasu_rpc::rpc(query, expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn get_logo_easter_egg(eggs: State<'_, LogoEasterEggs>) -> Result<Option<LogoEasterEgg>> {
    Ok(eggs.current())
}

/// Shows `egg` on the logo and the window icons until the app quits, or the
/// day's look again when it is `None`.
#[nyanpasu_rpc::rpc(capabilities(presentation), expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn set_logo_easter_egg_preview(
    app_handle: AppHandle,
    eggs: State<'_, LogoEasterEggs>,
    egg: Option<LogoEasterEgg>,
) -> Result {
    eggs.set_preview(egg);
    logo_easter_egg::apply(&app_handle);
    Ok(())
}
