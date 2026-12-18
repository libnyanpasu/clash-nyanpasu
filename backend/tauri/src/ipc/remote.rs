//! The desktop-only `remote` commands. The shared ones are in `nyanpasu_rpc::commands::remote`.

use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_paths::PathResolver;
use nyanpasu_rpc::error::Result;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt as _;

use crate::adapters::certificate_viewer;

/// Shows the local root clients trust in the platform's read-only certificate viewer. It opens a
/// window on this computer, so only the desktop offers it.
#[nyanpasu_rpc::rpc(capabilities(opener), expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn open_remote_access_certificate(
    client: State<'_, NyanpasuClient>,
    paths: State<'_, PathResolver>,
) -> Result<()> {
    let certificate = client
        .remote_access_authority_der()
        .await?
        .ok_or_else(|| "no certificate authority has been made yet".to_owned())?;
    certificate_viewer::show(certificate, paths.cache_dir().as_std_path())
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Saves the local root clients trust as a PEM `.crt` file the user chooses, to import on other
/// devices. Returns whether a file was written; `false` when the user cancelled.
#[nyanpasu_rpc::rpc(capabilities(dialog), expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn export_remote_access_authority(
    app_handle: AppHandle,
    client: State<'_, NyanpasuClient>,
) -> Result<bool> {
    let certificate_pem = client
        .remote_access_authority_pem()
        .await?
        .ok_or_else(|| "no certificate authority has been made yet".to_owned())?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app_handle
        .dialog()
        .file()
        .add_filter("Certificate", &["crt", "pem", "cer"])
        .set_file_name("clash-nyanpasu-local-ca.crt")
        .save_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|error| error.to_string())? else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    std::fs::write(path, certificate_pem)?;
    Ok(true)
}
