//! Widget runtime capabilities consumed by the UI-side controller.

use std::time::Duration;

use nyanpasu_widget_protocol::{Logo, Message, WidgetEvent};
use rust_i18n::t;
use tokio::time::Instant;

use super::widget_content::WidgetContent;
use crate::desktop::effects::ports::WidgetError;

/// How long a widget stop waits for the widget to leave before it reports the
/// widget still owned (T10 §5.5).
pub const WIDGET_STOP_BOUND: Duration = Duration::from_secs(3);

/// The widget process itself, as the controller uses it.
///
/// Separate from [`WidgetController`](crate::desktop::effects::ports::WidgetController): the controller owns the lifecycle rules
/// (when a start is redundant, when a stop is a no-op) and this is the thing
/// those rules drive, so the rules are testable without spawning a process.
#[async_trait::async_trait]
#[cfg_attr(test, mockall::automock)]
pub trait WidgetRuntime: Send + Sync + 'static {
    /// Starts a widget that shows `content`, replacing the running one.
    async fn start(&self, content: WidgetContent) -> Result<(), WidgetError>;
    async fn stop(&self, deadline: Instant) -> Result<(), WidgetError>;
    async fn is_running(&self) -> bool;
    /// Sends `message` to the running widget. After an error the widget may
    /// have missed it.
    async fn send(&self, message: Message) -> Result<(), WidgetError>;
    /// Remembers `logo` for every later start and sends it to the running
    /// widget. A send that fails is only logged, as a traffic sample is.
    async fn set_logo(&self, logo: Logo);
}

/// What a widget's user asked for that did not work. The widget shows
/// [`Self::text`]; the cause is logged where it is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WidgetActionFailure {
    SystemProxy,
    TunMode,
    Mode,
    Widget,
    Window,
}

impl WidgetActionFailure {
    /// The sentence the widget shows, in the application's language.
    pub fn text(self) -> String {
        match self {
            Self::SystemProxy => t!("widget.failed.system_proxy"),
            Self::TunMode => t!("widget.failed.tun_mode"),
            Self::Mode => t!("widget.failed.mode"),
            Self::Widget => t!("widget.failed.widget"),
            Self::Window => t!("widget.failed.window"),
        }
        .into_owned()
    }
}

/// Carries out what the user asks for in the widget and its menu.
#[async_trait::async_trait]
#[cfg_attr(test, mockall::automock)]
pub trait WidgetCommands: Send + Sync + 'static {
    /// Resolves once the outcome is known, side effects included.
    async fn run(&self, event: WidgetEvent) -> Result<(), WidgetActionFailure>;
}
