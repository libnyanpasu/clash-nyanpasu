//! The desktop-only `system.window` commands. The shared ones are in
//! `nyanpasu_rpc::commands::system::window`.

use nyanpasu_config::application::NavigationSection;
use nyanpasu_rpc::error::{IpcError, Result};
use nyanpasu_runtime_values::candidate::CandidateSnapshotId;
use tauri::{AppHandle, State, Webview};

use crate::{
    desktop::section_windows::{self, SectionWindows},
    window::{
        WindowManager, kinds,
        kinds::{CandidateConfigWindow, EditorWindow, EditorWindowType},
    },
};

#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn create_debug_tray_menu_window(app_handle: AppHandle) -> Result<()> {
    kinds::create_debug_tray_menu_window(&app_handle)?;
    Ok(())
}

#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn create_editor_window(
    windows: State<'_, WindowManager>,
    window_type: EditorWindowType,
    uid: Option<String>,
) -> Result<()> {
    let (window, params) = EditorWindow::for_type(window_type, uid.as_deref())?;
    windows.open(&window, params)?;
    Ok(())
}

#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn create_main_window(app_handle: AppHandle) -> Result<()> {
    crate::desktop::first_run::open_app_entry_and_wait(
        &app_handle,
        crate::desktop::first_run::EntryTrigger::User,
    )
    .await?;
    Ok(())
}

/// The pages that are in a window of their own, which the main window's
/// navigation bar leaves out.
#[nyanpasu_rpc::rpc(capabilities(window), query)]
#[tauri::command]
#[specta::specta]
pub async fn get_detached_sections(
    sections: State<'_, SectionWindows>,
) -> Result<Vec<NavigationSection>> {
    Ok(sections.detached().into_iter().collect())
}

/// Opens a page in a window of its own, or focuses the one it has. With a
/// path, the window goes there.
#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn open_section_window(
    app_handle: AppHandle,
    section: NavigationSection,
    path: Option<String>,
) -> Result<()> {
    section_windows::open_section(&app_handle, section, path.as_deref())?;
    Ok(())
}

/// Shows the main window at a page, for a link in another window.
#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn open_section_in_main_window(app_handle: AppHandle, path: String) -> Result<()> {
    section_windows::open_in_main(&app_handle, &path)?;
    Ok(())
}

/// Opens the candidate a failed change kept, one window per candidate.
#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn open_candidate_config_window(
    windows: State<'_, WindowManager>,
    snapshot_id: CandidateSnapshotId,
) -> Result<()> {
    let (window, params) = CandidateConfigWindow::for_snapshot(&snapshot_id);
    windows.open(&window, params)?;
    Ok(())
}

#[nyanpasu_rpc::rpc(capabilities(lifecycle))]
#[tauri::command]
#[specta::specta]
pub fn quit_application(app_handle: AppHandle) {
    crate::utils::help::quit_application(&app_handle);
}

/// The calling window has rendered. Its label comes from the invoking webview,
/// so a window can only report itself.
#[nyanpasu_rpc::rpc(capabilities(caller_webview))]
#[tauri::command]
#[specta::specta]
pub async fn report_window_ready(
    windows: State<'_, WindowManager>,
    webview: Webview,
) -> Result<()> {
    windows.report_ready(webview.label());
    Ok(())
}

/// While guarded, a close the user asks of the calling window is left to its
/// page, which Tauri tells with `tauri://close-requested`.
#[nyanpasu_rpc::rpc(capabilities(caller_webview))]
#[tauri::command]
#[specta::specta]
pub async fn set_window_close_guard(
    windows: State<'_, WindowManager>,
    webview: Webview,
    guarded: bool,
) -> Result<()> {
    windows.set_close_guard(webview.label(), guarded);
    Ok(())
}

/// Closes the calling window although it is guarded: its page has asked.
#[nyanpasu_rpc::rpc(capabilities(caller_webview))]
#[tauri::command]
#[specta::specta]
pub async fn close_guarded_window(
    windows: State<'_, WindowManager>,
    webview: Webview,
) -> Result<()> {
    windows.close(webview.label());
    Ok(())
}

#[nyanpasu_rpc::rpc(capabilities(lifecycle))]
#[tauri::command]
#[specta::specta]
pub fn restart_application(app_handle: tauri::AppHandle) -> Result {
    crate::utils::help::restart_application(&app_handle);
    Ok(())
}

#[nyanpasu_rpc::rpc(capabilities(window))]
#[tauri::command]
#[specta::specta]
pub async fn save_window_size_state(
    windows: State<'_, WindowManager>,
    label: String,
) -> Result<()> {
    windows.save_window_geometry(&label).await?;
    Ok(())
}

/// Panics on purpose, so the crash reporter can be tested. The panic hook
/// exits differently when the main thread panics, hence the choice.
#[nyanpasu_rpc::rpc(capabilities(lifecycle))]
#[tauri::command]
#[specta::specta]
pub async fn simulate_crash(app_handle: AppHandle, main_thread: bool) -> Result<()> {
    if main_thread {
        app_handle
            .run_on_main_thread(|| panic!("simulated crash on the main thread"))
            .map_err(IpcError::unknown)?;
    } else {
        std::thread::spawn(|| panic!("simulated crash on a background thread"));
    }
    Ok(())
}
