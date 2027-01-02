//! Desktop implementations of the shared RPC layer's host facilities.

use nyanpasu_color::Argb;
use nyanpasu_paths::PathResolver;
use nyanpasu_rpc_protocol::values::TrayIcon;

use nyanpasu_rpc::{
    error::{IpcError, Result},
    ports::{AccentColorQuery, CoreDirectoryResolver, HostIconFiles, ServiceInstallPrompt},
};

use crate::core::{tray::icon, widget_logo};

pub struct DesktopCoreDirectory;
impl CoreDirectoryResolver for DesktopCoreDirectory {
    fn core_directory(&self) -> Result<String> {
        let core_dir = tauri::utils::platform::current_exe().map_err(IpcError::unknown)?;
        let core_dir = core_dir
            .parent()
            .ok_or("failed to get core dir".to_string())?;
        let core_dir = dunce::canonicalize(core_dir)?;
        Ok(core_dir.to_string_lossy().to_string())
    }
}

pub struct DesktopIconFiles;
#[async_trait::async_trait]
impl HostIconFiles for DesktopIconFiles {
    fn tray_icon(&self, paths: &PathResolver, mode: TrayIcon) -> Vec<u8> {
        icon::get_raw_icon(paths, mode).into_owned()
    }
    fn widget_icon(&self, paths: &PathResolver, mode: TrayIcon) -> Vec<u8> {
        widget_logo::get_raw_icon(paths, mode).into_owned()
    }
    async fn is_tray_icon_set(&self, paths: &PathResolver, mode: TrayIcon) -> bool {
        let icon_path = icon::tray_icons_path(paths, mode.as_str());
        tokio::fs::metadata(icon_path).await.is_ok()
    }
    fn is_widget_icon_set(&self, paths: &PathResolver, mode: TrayIcon) -> bool {
        widget_logo::is_icon_set(paths, mode)
    }
    fn set_tray_icon_from_bytes(
        &self,
        paths: &PathResolver,
        mode: TrayIcon,
        bytes: &[u8],
    ) -> Result {
        icon::set_icon_from_bytes(paths, mode, bytes)?;
        icon::check_icon(&icon::get_icon(paths, &mode))?;
        Ok(())
    }
    fn set_widget_icon_from_bytes(
        &self,
        paths: &PathResolver,
        mode: TrayIcon,
        bytes: &[u8],
    ) -> Result {
        widget_logo::set_icon_from_bytes(paths, mode, bytes)?;
        Ok(())
    }
}

pub struct OsServiceInstallPrompt;
#[async_trait::async_trait]
impl ServiceInstallPrompt for OsServiceInstallPrompt {
    async fn service_install_prompt(
        &self,
        paths: &PathResolver,
        operation: nyanpasu_contracts::service::ServiceCommand,
    ) -> Result<String> {
        use nyanpasu_contracts::service::{ResolveServiceDirsSnafu, ServiceCommand};
        use nyanpasu_os::service::{get_service_install_args, service_binary, service_update_args};
        use snafu::ResultExt;

        async {
            let app_dir = paths
                .app_install_dir()
                .context(ResolveServiceDirsSnafu)?
                .as_std_path();
            let args = match operation {
                ServiceCommand::Install => {
                    get_service_install_args(
                        paths.app_data_dir().as_std_path(),
                        paths.app_config_dir().as_std_path(),
                        app_dir,
                    )
                    .await?
                }
                ServiceCommand::Update => service_update_args(paths).await?,
                _ => vec![operation.to_string().into()],
            };
            Ok(format_service_command(&service_binary(app_dir), args))
        }
        .await
        .context(nyanpasu_runtime_values::runtime_error::PrepareServiceInstallPromptSnafu)
        .map_err(Into::into)
    }
}

fn format_service_command(binary: &std::path::Path, args: Vec<std::ffi::OsString>) -> String {
    let prefix = if cfg!(windows) { "&" } else { "sudo" };
    let command = std::iter::once(binary.as_os_str().to_owned())
        .chain(args)
        .map(|arg| {
            let text = arg.to_string_lossy();
            #[cfg(windows)]
            let escaped = text.replace('\'', "''");
            #[cfg(unix)]
            let escaped = text.replace('\'', "'\\''");
            format!("'{escaped}'")
        })
        .collect::<Vec<_>>()
        .join(" ");
    format!("{prefix} {command}")
}

#[cfg(windows)]
#[test]
fn powershell_quotes_the_executable_and_each_argument() {
    assert_eq!(
        format_service_command(
            std::path::Path::new(r"D:\App Folder\service.exe"),
            vec!["update".into(), r"C:\User's Data".into()]
        ),
        r"& 'D:\App Folder\service.exe' 'update' 'C:\User''s Data'"
    );
}

/// The color of `#RRGGBB`, as [`AccentColorQuery`] reports it.
pub(crate) fn accent_argb(hex: &str) -> Option<Argb> {
    let digits = hex.strip_prefix('#').filter(|digits| digits.len() == 6)?;
    let [_, red, green, blue] = u32::from_str_radix(digits, 16).ok()?.to_be_bytes();
    Some(Argb::from_rgb(red, green, blue))
}

#[derive(Default)]
pub struct DesktopAccentColor {
    #[cfg(target_os = "linux")]
    portal: nyanpasu_os::accent_color::PortalAccentColor,
    /// What the last answered read found: asking the portal is a bus round trip.
    #[cfg(target_os = "linux")]
    last_read: parking_lot::Mutex<Option<Option<String>>>,
}

impl DesktopAccentColor {
    /// The accent color without waiting for it: `None` while it has not been
    /// read yet.
    pub(crate) fn known(&self) -> Option<Option<String>> {
        #[cfg(target_os = "linux")]
        return self.last_read.lock().clone();

        #[cfg(not(target_os = "linux"))]
        Some(crate::utils::color::get_system_accent_color())
    }
}

#[async_trait::async_trait]
impl AccentColorQuery for DesktopAccentColor {
    async fn accent_color(&self) -> Option<String> {
        #[cfg(target_os = "linux")]
        {
            match self.portal.read().await {
                Ok(color) => {
                    *self.last_read.lock() = Some(color.clone());
                    color
                }
                // Not recorded: a portal that failed says nothing about the
                // desktop's preference, and the last answer stays the best one.
                Err(error) => {
                    tracing::debug!(
                        error = %snafu::Report::from_error(error),
                        "failed to read the desktop accent color"
                    );
                    None
                }
            }
        }

        #[cfg(not(target_os = "linux"))]
        crate::utils::color::get_system_accent_color()
    }
}
