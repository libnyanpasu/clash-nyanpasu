//! The network statistic widget: a small always-on-top window that shows the
//! traffic the application sends it over the widget IPC channel.

mod app;
mod curve;
mod format;
mod logo;
mod menu;
#[cfg(test)]
mod render_tests;

mod ui {
    slint::include_modules!();
}

use nyanpasu_material::{configure_fonts, platform::select_overlay_backend};
use nyanpasu_widget_protocol::{
    Message,
    ipc::{self, WidgetIpcError},
};
use snafu::{ResultExt as _, Snafu};

/// Why the widget could not start or stopped abnormally.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub(crate)))]
pub enum WidgetError {
    #[snafu(display("could not select the Slint backend"))]
    SelectBackend { source: slint::PlatformError },
    #[snafu(display("could not create the widget window"))]
    CreateWindow { source: slint::PlatformError },
    #[snafu(display("could not connect to the application"))]
    ConnectApplication { source: WidgetIpcError },
    #[snafu(display("the application's first message does not describe the widget"))]
    ReceiveInit,
    #[snafu(display("could not start the thread that sends events"))]
    SpawnEventThread { source: std::io::Error },
    #[snafu(display("the event loop failed"))]
    RunEventLoop { source: slint::PlatformError },
}

/// Shows the widget the application named by the widget IPC environment
/// describes, and returns once the application stops it. Call it once per
/// process, on the main thread.
pub fn start_statistic_widget() -> Result<(), WidgetError> {
    // Connect first: an application that is not there gets no window at all.
    let (events, mut messages) = ipc::connect_with_env().context(ConnectApplicationSnafu)?;
    let init = match messages.recv() {
        Ok(Message::Init(init)) => *init,
        Ok(Message::Stop) => return Ok(()),
        _ => return ReceiveInitSnafu.fail(),
    };
    select_overlay_backend().context(SelectBackendSnafu)?;
    configure_fonts(&init.text.language);
    app::run(init, messages, events)
}
