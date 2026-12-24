//! The concrete boundary implementations. This is the only file in the module
//! allowed to name Tauri.

use nyanpasu_rpc_protocol::values::TrayIcon;
use std::{sync::Arc, time::Duration};

use nyanpasu_color::Argb;
use nyanpasu_config::application::{I18nLanguage, LoggingLevel, NetworkStatisticWidgetLogoSource};
use nyanpasu_paths::PathResolver;
use nyanpasu_rpc::ports::AccentColorQuery;
use nyanpasu_theme::Appearance;
use nyanpasu_widget_protocol::{Logo, Message};
use snafu::{OptionExt as _, ResultExt as _};

use super::{
    ports::{WIDGET_STOP_BOUND, WidgetRuntime},
    widget_content::{self, WidgetContent},
};
use crate::{
    adapters::rpc_host::accent_argb,
    core::tray::{Tray, TrayWork},
    desktop::effects::ports::{
        LocaleSink, ScheduleTrayWorkSnafu, TrayError, TrayRefresher, WidgetController, WidgetError,
    },
    utils::init::logging::ReloadSignal,
};
use nyanpasu_core::client::effects::{
    plan::{ThemeDesired, TrayView, WidgetDesired, WidgetLogoState, WidgetView},
    ports::{LogRotation, LoggerError, LoggerRefresher, ReloadThreadStoppedSnafu},
    status::failure_text,
};

#[derive(Debug, snafu::Snafu)]
pub(crate) enum InstallError {
    #[snafu(display("the widget runtime was installed twice"))]
    AlreadyInstalled,
}

/// The `rust_i18n` locale.
///
/// It is a crate-level process global with no injection point of its own, so
/// the honest thing is to name it once, here, and let every caller depend on
/// the port instead.
#[derive(Debug, Default)]
pub struct RustI18nLocaleSink;

impl LocaleSink for RustI18nLocaleSink {
    fn set_locale(&self, language: I18nLanguage) {
        rust_i18n::set_locale(language.as_str());
    }
}

/// The system tray, through the handle that owns it.
///
/// Each refresh first stores its view in the tray's managed state: every build
/// and repaint renders from that cached view, including the rebuilds the tray
/// starts on its own when the proxy list changes. It then requests the work,
/// which the tray runs on the main thread (GTK) on its own; the effect
/// executor only asked for a refresh.
pub struct TauriTrayRefresher<R: tauri::Runtime = tauri::Wry> {
    app_handle: tauri::AppHandle<R>,
}

impl<R: tauri::Runtime> TauriTrayRefresher<R> {
    pub fn new(app_handle: tauri::AppHandle<R>) -> Self {
        Self { app_handle }
    }
}

// Wry only: the tray publishes Wry menus. A refresh only queues its work, so
// the effect degrades only when queueing fails. A failure while the tray
// applies the work is logged there, and a menu it left unknown heals itself:
// the next request of any kind rebuilds it.
#[async_trait::async_trait]
impl TrayRefresher for TauriTrayRefresher<tauri::Wry> {
    async fn refresh_full(&self, view: TrayView) -> Result<(), TrayError> {
        Tray::store_view(&self.app_handle, view);
        Tray::request(&self.app_handle, TrayWork::REBUILD)
            .boxed()
            .context(ScheduleTrayWorkSnafu)
    }

    async fn refresh_part(&self, view: TrayView) -> Result<(), TrayError> {
        Tray::store_view(&self.app_handle, view);
        Tray::request(&self.app_handle, TrayWork::PART)
            .boxed()
            .context(ScheduleTrayWorkSnafu)
    }
}

/// The running `tracing` subscriber, through the reload channel that
/// initializing it returned.
#[derive(Debug)]
pub struct TracingLoggerRefresher {
    reload: std::sync::mpsc::Sender<ReloadSignal>,
}

impl TracingLoggerRefresher {
    pub fn new(reload: std::sync::mpsc::Sender<ReloadSignal>) -> Self {
        Self { reload }
    }
}

impl LoggerRefresher for TracingLoggerRefresher {
    fn refresh(
        &self,
        level: Option<LoggingLevel>,
        rotation: Option<LogRotation>,
    ) -> Result<(), LoggerError> {
        self.reload
            .send(ReloadSignal::Reload(level, rotation))
            .ok()
            .context(ReloadThreadStoppedSnafu)
    }
}

/// How often a followed system accent color is read again, as often as the web
/// UI asks for it.
const ACCENT_POLL: Duration = Duration::from_secs(5);

/// The network statistic widget, bound after the client exists.
///
/// The widget needs a subscription to the client's connection stream, and the
/// client needs this controller — the two cannot both be built first. The
/// composition root therefore builds this empty, hands it to the executor, and
/// fills it in once the widget is up. It is a one-shot cell owned by the
/// composition root, not a global: nothing can look it up.
pub struct TauriWidgetController {
    /// Where the icons the logo shows are stored.
    paths: PathResolver,
    /// The system's accent color, for a theme without a color of its own.
    accent: Arc<dyn AccentColorQuery>,
    runtime: tokio::sync::OnceCell<Arc<dyn WidgetRuntime>>,
    /// What the running widget was last told, so that a widget the user is
    /// looking at is sent nothing but what changed.
    shown: tokio::sync::Mutex<Option<ShownWidget>>,
}

struct ShownWidget {
    /// The settings `content.appearance` was made from.
    theme: ThemeDesired,
    content: WidgetContent,
}

impl TauriWidgetController {
    pub fn new(paths: PathResolver, accent: Arc<dyn AccentColorQuery>) -> Self {
        Self {
            paths,
            accent,
            runtime: tokio::sync::OnceCell::new(),
            shown: tokio::sync::Mutex::new(None),
        }
    }

    /// Called once by the composition root, after the widget is running.
    pub fn install(&self, runtime: Arc<dyn WidgetRuntime>) -> Result<(), InstallError> {
        self.runtime
            .set(runtime)
            .map_err(|_| InstallError::AlreadyInstalled)
    }

    fn runtime(&self) -> Result<&Arc<dyn WidgetRuntime>, WidgetError> {
        self.runtime.get().ok_or(WidgetError::Unavailable)
    }

    /// Repaints the widget whenever the system's accent color changes, while its
    /// theme follows it.
    pub async fn follow_accent(&self) {
        let mut ticks = tokio::time::interval(ACCENT_POLL);
        loop {
            ticks.tick().await;
            self.repaint_with_accent().await;
        }
    }

    async fn repaint_with_accent(&self) {
        let Ok(runtime) = self.runtime() else {
            return;
        };
        let theme = match self.shown.lock().await.as_ref() {
            Some(shown) if shown.theme.options.source.is_none() => shown.theme,
            _ => return,
        };
        if !runtime.is_running().await {
            return;
        }
        // Read without the lock, so a slow answer holds back no stop.
        let appearance = current_appearance(&theme, self.accent.as_ref()).await;
        let mut shown = self.shown.lock().await;
        let Some(current) = shown
            .as_mut()
            .filter(|shown| shown.theme == theme && shown.content.appearance != appearance)
        else {
            return;
        };
        match runtime.send(Message::UpdateAppearance(appearance)).await {
            Ok(()) => current.content.appearance = appearance,
            Err(error) => tracing::warn!(
                "failed to send the widget the new accent color: {}",
                failure_text(&error)
            ),
        }
    }

    async fn show(
        &self,
        runtime: &dyn WidgetRuntime,
        shown: &mut Option<ShownWidget>,
        view: WidgetView,
    ) -> Result<(), WidgetError> {
        // Whatever fails below, the widget no longer shows a known content.
        let current = shown.take();
        let current = match current {
            Some(current) if runtime.is_running().await => Some(current),
            _ => None,
        };
        let appearance = match &current {
            Some(current) if current.theme == view.theme => current.content.appearance,
            _ => current_appearance(&view.theme, self.accent.as_ref()).await,
        };
        let content = WidgetContent::new(&view, appearance);
        let updated = match &current {
            Some(current) => update(runtime, &current.content, &content).await,
            None => false,
        };
        if !updated {
            runtime.start(content.clone()).await?;
        }
        *shown = Some(ShownWidget {
            theme: view.theme,
            content,
        });
        Ok(())
    }
}

/// Tells the running widget what differs between `current` and `next`, and
/// says whether it now shows `next`.
async fn update(
    runtime: &dyn WidgetRuntime,
    current: &WidgetContent,
    next: &WidgetContent,
) -> bool {
    for message in current.changes(next) {
        if let Err(error) = runtime.send(message).await {
            tracing::warn!(
                "the widget missed a change and is started again: {}",
                failure_text(&error)
            );
            return false;
        }
    }
    true
}

/// The appearance `theme` asks for now, with the system's accent color read
/// for a theme without a color of its own.
pub(in crate::adapters) async fn current_appearance(
    theme: &ThemeDesired,
    accent: &dyn AccentColorQuery,
) -> Appearance {
    let accent = match theme.options.source {
        Some(_) => None,
        None => accent_color(accent).await,
    };
    widget_content::appearance(theme, accent)
}

async fn accent_color(accent: &dyn AccentColorQuery) -> Option<Argb> {
    let color = accent.accent_color().await?;
    let parsed = accent_argb(&color);
    if parsed.is_none() {
        tracing::warn!(%color, "the system's accent color is not #RRGGBB");
    }
    parsed
}

#[async_trait::async_trait]
impl WidgetController for TauriWidgetController {
    async fn apply(&self, desired: WidgetDesired) -> Result<(), WidgetError> {
        let runtime = self.runtime()?;
        let mut shown = self.shown.lock().await;
        match desired {
            WidgetDesired::Disabled => {
                // First: a widget whose stop ran out of time may still leave,
                // so the next start must not take it for the one shown.
                *shown = None;
                // Unconditional: a start that failed and could not clean up
                // keeps its widget owned without running. With nothing owned
                // the stop is a no-op.
                runtime
                    .stop(tokio::time::Instant::now() + WIDGET_STOP_BOUND)
                    .await
            }
            WidgetDesired::Enabled(view) => self.show(runtime.as_ref(), &mut shown, view).await,
        }
    }

    async fn show_logo(
        &self,
        source: NetworkStatisticWidgetLogoSource,
        state: WidgetLogoState,
    ) -> Result<(), WidgetError> {
        let runtime = self.runtime()?;
        let state = match state {
            WidgetLogoState::Normal => TrayIcon::Normal,
            WidgetLogoState::Tun => TrayIcon::Tun,
            WidgetLogoState::SystemProxy => TrayIcon::SystemProxy,
        };
        let logo = crate::core::widget_logo::resolve(&self.paths, source, state);
        runtime.set_logo(logo).await;
        Ok(())
    }
}

#[async_trait::async_trait]
impl WidgetRuntime for crate::widget::WidgetManager {
    async fn start(&self, content: WidgetContent) -> Result<(), WidgetError> {
        crate::widget::WidgetManager::start(self, content).await
    }

    async fn stop(&self, deadline: tokio::time::Instant) -> Result<(), WidgetError> {
        crate::widget::WidgetManager::stop(self, deadline).await
    }

    async fn is_running(&self) -> bool {
        crate::widget::WidgetManager::is_running(self).await
    }

    async fn send(&self, message: Message) -> Result<(), WidgetError> {
        crate::widget::WidgetManager::send(self, message).await
    }

    async fn set_logo(&self, logo: Logo) {
        crate::widget::WidgetManager::set_logo(self, logo).await
    }
}
