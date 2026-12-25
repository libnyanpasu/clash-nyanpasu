//! The process, the content and the commands of the native tray menu.

use std::sync::Arc;

use futures::{StreamExt as _, stream::BoxStream};
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_material::menu::MenuPage;
use nyanpasu_rpc::ports::AccentColorQuery;
use nyanpasu_runtime_values::hotkey::HotkeyAction;
use nyanpasu_shell_ui::protocol::{
    Bootstrap, HostMessage, HostSender, RecvError, ShellEvent, ShellEventReceiver, ShellIpcError,
    accept, create_server, send_message,
};
use nyanpasu_theme::Appearance;
use snafu::ResultExt as _;
use tauri::{AppHandle, Manager as _, utils::platform::current_exe};
use tauri_plugin_clipboard_manager::ClipboardExt as _;
use tauri_plugin_notification::NotificationExt as _;

use super::{switches, ui_effects::adapters::current_appearance};
use crate::{
    desktop::{
        first_run::{EntryTrigger, open_app_entry},
        shell_ui::{
            ports::{
                ConnectShellSnafu, ConnectedShell, CreateShellChannelSnafu,
                LocateShellExecutableSnafu, ShareStreamsSnafu, ShellLink, ShellUiError,
                ShellUiHost, SpawnShellSnafu, SpawnedShell, TrayMenuCommands, TrayMenuSource,
            },
            tray_menu::{
                AppDirectory, MenuProgress, TrayMenuCommand, TrayMenuFailure, TrayMenuState,
            },
        },
    },
    ipc,
    utils::{
        help,
        proxy_env::{CopyEnvOption, proxy_env_text},
    },
};

/// This executable, relaunched with `shell-ui`.
pub struct ProcessShellUiHost;

impl ShellUiHost for ProcessShellUiHost {
    fn spawn(&self) -> Result<SpawnedShell, ShellUiError> {
        let executable = current_exe().context(LocateShellExecutableSnafu)?;
        let (server, bootstrap) = create_server().context(CreateShellChannelSnafu)?;
        let child = tokio::process::Command::new(executable)
            .arg("shell-ui")
            .env(Bootstrap::ENV, bootstrap.to_string())
            .stdin(std::process::Stdio::null())
            .stdout(os_pipe::dup_stdout().context(ShareStreamsSnafu)?)
            .stderr(os_pipe::dup_stderr().context(ShareStreamsSnafu)?)
            // The last backstop: a process that is dropped does not outlive
            // its owner.
            .kill_on_drop(true)
            .spawn()
            .context(SpawnShellSnafu)?;
        let pid = child.id();
        // The right the click gave may be gone once the process has started.
        if let Some(pid) = pid {
            allow_foreground(pid);
        }
        Ok(SpawnedShell {
            process: Box::new(child),
            handshake: Box::pin(async move {
                let (sender, events) = accept(server).await.context(ConnectShellSnafu)?;
                Ok(ConnectedShell {
                    link: Arc::new(ProcessLink { sender, pid }),
                    events: event_stream(events),
                })
            }),
        })
    }
}

struct ProcessLink {
    sender: HostSender,
    /// `None` for a process that exited before it was asked.
    pid: Option<u32>,
}

#[async_trait::async_trait]
impl ShellLink for ProcessLink {
    async fn send(&self, message: &HostMessage) -> Result<(), ShellIpcError> {
        if let (HostMessage::ShowMenu(_), Some(pid)) = (message, self.pid) {
            allow_foreground(pid);
        }
        send_message(&self.sender, message).await
    }
}

/// Lets the process take the focus for its menu. The click on the tray icon
/// gave this application the right to, and Windows refuses it to the others.
#[cfg(windows)]
fn allow_foreground(pid: u32) {
    use windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;
    // SAFETY: the call takes a plain process id and reports a refusal.
    if unsafe { AllowSetForegroundWindow(pid) } == 0 {
        tracing::debug!(
            "the shell UI may not take the focus: {}",
            std::io::Error::last_os_error()
        );
    }
}

#[cfg(not(windows))]
fn allow_foreground(_pid: u32) {}

/// The process's events until its end of the channel closes. One that does not
/// decode is skipped.
fn event_stream(events: ShellEventReceiver) -> BoxStream<'static, ShellEvent> {
    futures::stream::unfold(events, async |mut events| {
        loop {
            match events.recv().await {
                Ok(event) => return Some((event, events)),
                Err(error @ RecvError::Decode { .. }) => {
                    tracing::warn!("skipped an event of the shell UI: {error}");
                }
                Err(RecvError::Disconnected) => return None,
                Err(error) => {
                    tracing::warn!("stopped listening to the shell UI: {error}");
                    return None;
                }
            }
        }
    })
    .boxed()
}

/// The tray menu's content from the client's committed state.
pub struct ClientTrayMenuSource {
    client: NyanpasuClient,
    accent: Arc<dyn AccentColorQuery>,
}

impl ClientTrayMenuSource {
    pub fn new(client: NyanpasuClient, accent: Arc<dyn AccentColorQuery>) -> Self {
        Self { client, accent }
    }
}

#[async_trait::async_trait]
impl TrayMenuSource for ClientTrayMenuSource {
    fn page(&self, progress: &MenuProgress) -> MenuPage {
        TrayMenuState {
            view: &self.client.tray_view(),
            proxies: &self.client.keyed_proxies_snapshot(),
            layout: self.client.current_proxy_group_layout().as_ref(),
            language: &self.language(),
        }
        .page(progress)
    }

    async fn appearance(&self) -> Appearance {
        current_appearance(&self.client.theme_view(), self.accent.as_ref()).await
    }

    fn language(&self) -> String {
        self.client
            .app_config_snapshot()
            .language
            .as_str()
            .to_owned()
    }

    fn keeps_process(&self) -> bool {
        self.client.tray_view().menu.keeps_process
    }

    fn refresh_proxies(&self) {
        self.client.request_proxy_refresh();
    }
}

/// Runs the tray menu's commands on the client and the application.
pub struct ClientTrayMenuCommands {
    client: NyanpasuClient,
    app_handle: AppHandle,
}

impl ClientTrayMenuCommands {
    pub fn new(client: NyanpasuClient, app_handle: AppHandle) -> Self {
        Self { client, app_handle }
    }

    async fn switch(
        &self,
        action: HotkeyAction,
        failure: TrayMenuFailure,
    ) -> Result<(), TrayMenuFailure> {
        switches::took_effect(&self.client, action)
            .await
            .then_some(())
            .ok_or(failure)
    }

    fn copy_env(&self, option: CopyEnvOption) -> Result<(), TrayMenuFailure> {
        self.app_handle
            .clipboard()
            .write_text(proxy_env_text(self.client.clash_info().port, &option))
            .map_err(logged(TrayMenuFailure::CopyEnv))
    }

    async fn open_directory(&self, directory: AppDirectory) -> Result<(), TrayMenuFailure> {
        let app = self.app_handle.clone();
        // The opener may wait for the program that shows the directory.
        let opened = tokio::task::spawn_blocking(move || match directory {
            AppDirectory::Config => ipc::system::os::open_app_config_dir(app.state()),
            AppDirectory::Data => ipc::system::os::open_app_data_dir(app.state()),
            AppDirectory::Core => ipc::system::core::open_core_dir(app.state()),
            AppDirectory::Logs => ipc::system::os::open_logs_dir(app.state()),
        });
        nyanpasu_owner_support::blocking::join(opened.await)
            .map_err(logged(TrayMenuFailure::OpenDirectory))
    }
}

#[async_trait::async_trait]
impl TrayMenuCommands for ClientTrayMenuCommands {
    async fn run(&self, command: TrayMenuCommand) -> Result<(), TrayMenuFailure> {
        use nyanpasu_config::clash::config::overrides::Mode;

        match command {
            TrayMenuCommand::ToggleSystemProxy => {
                self.switch(
                    HotkeyAction::ToggleSystemProxy,
                    TrayMenuFailure::SystemProxy,
                )
                .await
            }
            TrayMenuCommand::ToggleTunMode => {
                self.switch(HotkeyAction::ToggleTunMode, TrayMenuFailure::TunMode)
                    .await
            }
            TrayMenuCommand::ToggleTransparentProxy => {
                self.switch(
                    HotkeyAction::ToggleTransparentProxy,
                    TrayMenuFailure::TransparentProxy,
                )
                .await
            }
            TrayMenuCommand::SetMode(mode) => {
                let action = match mode {
                    Mode::Rule => HotkeyAction::ClashModeRule,
                    Mode::Global => HotkeyAction::ClashModeGlobal,
                    Mode::Direct => HotkeyAction::ClashModeDirect,
                };
                self.switch(action, TrayMenuFailure::Mode).await
            }
            TrayMenuCommand::SelectNode { group, node } => self
                .client
                .select_proxy(group, node)
                .await
                .map(drop)
                .map_err(logged(TrayMenuFailure::SelectNode)),
            TrayMenuCommand::ClearFixed { group } => self
                .client
                .clear_proxy_fixed(group)
                .await
                .map(drop)
                .map_err(logged(TrayMenuFailure::ClearFixed)),
            TrayMenuCommand::TestDelay { group } => {
                let tested = self.client.test_group(&group).await;
                // The samples of a test are only in newer proxies.
                self.client.request_proxy_refresh();
                tested.map_err(logged(TrayMenuFailure::TestDelay))
            }
            TrayMenuCommand::CopyEnv(option) => self.copy_env(option),
            TrayMenuCommand::OpenDirectory(directory) => self.open_directory(directory).await,
            TrayMenuCommand::RestartCore => self
                .client
                .reconcile_core()
                .await
                .map(drop)
                .map_err(logged(TrayMenuFailure::RestartCore)),
            TrayMenuCommand::RestartApp => {
                help::restart_application(&self.app_handle);
                Ok(())
            }
            TrayMenuCommand::OpenMainWindow => open_app_entry(&self.app_handle, EntryTrigger::User)
                .map_err(logged(TrayMenuFailure::Window)),
            TrayMenuCommand::Quit => {
                help::quit_application(&self.app_handle);
                Ok(())
            }
        }
    }

    fn notify(&self, failure: TrayMenuFailure) {
        let language = self.client.app_config_snapshot().language;
        let shown = self
            .app_handle
            .notification()
            .builder()
            .title("Clash Nyanpasu")
            .body(failure.text(language.as_str()))
            .show();
        if let Err(error) = shown {
            tracing::warn!("could not notify the user of {failure:?}: {error}");
        }
    }
}

/// Logs the cause of `failure`, which the user reads without it.
fn logged<E: std::fmt::Debug>(failure: TrayMenuFailure) -> impl FnOnce(E) -> TrayMenuFailure {
    move |error| {
        tracing::warn!(?failure, "a tray menu command failed: {error:?}");
        failure
    }
}
