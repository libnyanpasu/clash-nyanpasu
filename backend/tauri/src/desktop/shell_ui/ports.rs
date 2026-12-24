//! What the shell UI needs from the operating system and the application.

use std::sync::Arc;

use futures::{future::BoxFuture, stream::BoxStream};
use nyanpasu_material::menu::MenuPage;
use nyanpasu_shell_ui::protocol::{HostMessage, ShellEvent, ShellIpcError};
use nyanpasu_theme::Appearance;
use snafu::Snafu;

use super::tray_menu::{MenuProgress, TrayMenuCommand, TrayMenuFailure};
use crate::desktop::window_process::WindowProcess;

/// Starts the process that shows the native tray menu.
pub trait ShellUiHost: Send + Sync + 'static {
    /// Spawns the process and opens the one-shot server it connects back to.
    /// Called inside the Tokio runtime.
    fn spawn(&self) -> Result<SpawnedShell, ShellUiError>;
}

pub struct SpawnedShell {
    pub(crate) process: Box<dyn WindowProcess>,
    /// Resolves once the process connects. Dropping it stops listening.
    pub handshake: BoxFuture<'static, Result<ConnectedShell, ShellUiError>>,
}

pub struct ConnectedShell {
    pub link: Arc<dyn ShellLink>,
    /// What the user does in the process. Ends once the process is gone.
    pub events: BoxStream<'static, ShellEvent>,
}

/// The application's end of the channel. A send waits until the message is
/// handed to the OS, which takes as long as a stuck process leaves the pipe
/// full.
#[async_trait::async_trait]
pub trait ShellLink: Send + Sync + 'static {
    async fn send(&self, message: &HostMessage) -> Result<(), ShellIpcError>;
}

/// The content of the tray menu, from the committed state.
#[async_trait::async_trait]
pub trait TrayMenuSource: Send + Sync + 'static {
    fn page(&self, progress: &MenuProgress) -> MenuPage;
    async fn appearance(&self) -> Appearance;
    /// The application's language tag.
    fn language(&self) -> String;
    /// Whether the process outlives the closed menu.
    fn keeps_process(&self) -> bool;
    /// Asks for newer proxies. They arrive as a refresh.
    fn refresh_proxies(&self);
}

/// Carries out what the user chooses in the tray menu.
#[async_trait::async_trait]
pub trait TrayMenuCommands: Send + Sync + 'static {
    /// Resolves once the outcome is known, side effects included.
    async fn run(&self, command: TrayMenuCommand) -> Result<(), TrayMenuFailure>;
    /// Tells the user about a failure no open menu can show.
    fn notify(&self, failure: TrayMenuFailure);
}

/// Why the tray menu could not be shown.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub(crate)))]
pub enum ShellUiError {
    #[snafu(display("failed to locate this executable"))]
    LocateShellExecutable { source: std::io::Error },
    #[snafu(display("failed to create the channel to the shell UI"))]
    CreateShellChannel { source: ShellIpcError },
    #[snafu(display("failed to share the standard streams with the shell UI"))]
    ShareStreams { source: std::io::Error },
    #[snafu(display("failed to spawn the shell UI"))]
    SpawnShell { source: std::io::Error },
    #[snafu(display("the shell UI did not connect"))]
    ConnectShell { source: ShellIpcError },
    #[snafu(display("the shell UI exited before it connected: {status}"))]
    ShellExited { status: String },
    #[snafu(display("failed to wait for the shell UI"))]
    WaitShell { source: std::io::Error },
    #[snafu(display("the shell UI took too long to start"))]
    StartTimedOut,
    #[snafu(display("the application is shutting down"))]
    ShellShutdown,
    #[snafu(display("failed to send to the shell UI"))]
    SendToShell { source: ShellIpcError },
    #[snafu(display("the shell UI took too long to take a message"))]
    ShellSendTimedOut,
}
