//! The native tray menu and the toasts, in a process of their own: Slint and the application's
//! webview runtime each want the main thread's event loop, and a menu that is
//! rarely open should not cost the application memory while it is closed.
//!
//! The application decides everything: what the menu lists, where it opens and
//! when the process ends. The process shows it and reports what the user chose.

mod app;
pub mod protocol;

use nyanpasu_local_channel::BootstrapError;
use nyanpasu_material::platform::select_overlay_backend;
use snafu::{ResultExt as _, Snafu};

use self::protocol::{Bootstrap, ShellIpcError};

/// Why the process could not start or stopped abnormally.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub(crate)))]
pub enum ShellUiError {
    #[snafu(display("could not read the channel bootstrap from {}", Bootstrap::ENV))]
    ReadBootstrap { source: BootstrapError },
    #[snafu(display("could not connect to the application"))]
    ConnectApplication { source: ShellIpcError },
    #[snafu(display("could not select the Slint backend"))]
    SelectBackend { source: slint::PlatformError },
    #[snafu(display("could not start the thread for the {name}"))]
    SpawnThread {
        name: &'static str,
        source: std::io::Error,
    },
    #[snafu(display("could not hand the messages to the event loop"))]
    ScheduleMessages { source: slint::EventLoopError },
    #[snafu(display("the event loop failed"))]
    RunEventLoop { source: slint::PlatformError },
}

/// Shows what the application named by the environment asks for, and returns
/// once it stops the process or goes away. Call it once per process, on the
/// main thread.
pub fn start_shell_ui() -> Result<(), ShellUiError> {
    let bootstrap = Bootstrap::from_env().context(ReadBootstrapSnafu)?;
    // Before the connection, which tells the application that windows can show.
    select_overlay_backend().context(SelectBackendSnafu)?;
    let (events, messages) = protocol::connect(&bootstrap).context(ConnectApplicationSnafu)?;
    app::run(messages, events)
}
