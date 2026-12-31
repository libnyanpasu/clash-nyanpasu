//! Owns the lifecycle of every window: builds it hidden, shows it once its
//! frontend reports ready, and forgets it when it is destroyed. Tauri window
//! operations are issued only from here.

use super::{
    AppWindow, WindowHooks, WindowParams,
    boot::{WindowBoot, page_origin},
    engine,
    table::{Opened, WindowPresentation, WindowTable},
};
use crate::{
    adapters::rpc_host::{DesktopAccentColor, accent_argb},
    log_err, trace_err,
    unified_rpc::native::DesktopRpc,
};
use anyhow::Result;
use nyanpasu_config::application::WindowCloseBehavior;
use nyanpasu_core::client::NyanpasuClient;
use parking_lot::Mutex;
use std::{sync::Arc, time::Duration};
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

/// How long a window may stay hidden waiting for its frontend before it is
/// shown anyway, so a crashed or hung webview cannot leave it invisible.
const READY_FALLBACK: Duration = Duration::from_secs(10);

type Table = WindowTable<Arc<dyn WindowHooks>>;

/// A GUI-crate adapter, managed as Tauri state by the composition root. The
/// lock guards the table only: hold it just to read or write facts, never
/// while calling Tauri or queueing an apply.
pub struct WindowManager {
    app_handle: AppHandle,
    client: NyanpasuClient,
    rpc: DesktopRpc,
    accent: Arc<DesktopAccentColor>,
    table: Mutex<Table>,
}

impl WindowManager {
    pub fn new(
        app_handle: AppHandle,
        client: NyanpasuClient,
        rpc: DesktopRpc,
        accent: Arc<DesktopAccentColor>,
    ) -> Self {
        Self {
            app_handle,
            client,
            rpc,
            accent,
            table: Mutex::new(Table::default()),
        }
    }

    /// Opens a window of this kind: builds it hidden, or asks the existing one
    /// to be shown.
    pub fn open<K: AppWindow>(&self, kind: &K, params: Option<WindowParams>) -> Result<String> {
        self.request_open(kind, params, false)
            .map(|(label, _)| label)
    }

    /// Waits for a requested window's native presentation, including any in-flight build.
    pub(crate) fn open_presented<K: AppWindow>(&self, kind: &K) -> Result<WindowPresentation> {
        let (_, confirmation) = self.request_open(kind, None, true)?;
        Ok(confirmation.expect("confirmation was requested"))
    }

    fn request_open<K: AppWindow>(
        &self,
        kind: &K,
        params: Option<WindowParams>,
        confirm: bool,
    ) -> Result<(String, Option<WindowPresentation>)> {
        let hooks: Arc<dyn WindowHooks> = Arc::new(kind.clone());
        let (opened, confirmation, joined) = {
            let mut table = self.table.lock();
            let opened = table.open(kind.label(), kind.config().singleton, hooks);
            let (Opened::Existing(label) | Opened::Build(label)) = &opened;
            let joined = confirm && table.presentation(label).is_some();
            let confirmation = confirm.then(|| table.subscribe_presentation(label));
            (opened, confirmation, joined)
        };
        let label = match opened {
            Opened::Existing(label) => {
                tracing::debug!("{} window is already opened, try to focus it", label);
                if !joined {
                    self.queue_apply(&label);
                }
                label
            }
            Opened::Build(label) => {
                let created = self.create(kind, &label, params);
                // Creation publishes any failure to all presentation subscribers.
                if !confirm {
                    created?;
                }
                label
            }
        };
        Ok((label, confirmation))
    }

    /// The frontend of `label` has rendered.
    pub fn report_ready(&self, label: &str) {
        self.ready(label);
    }

    /// Closes the window: it is no longer wanted. Applying that destroys or
    /// hides it. The native close is never called from here: it would come
    /// back as a close request that cannot be told from the user's, and
    /// could undo a later open.
    pub fn close(&self, label: &str) {
        let changed = self.table.lock().unwant(label);
        if changed {
            self.queue_apply(label);
        }
    }

    /// Sets whether the page of `label` asks before the user closes it. The
    /// app's own closes, [`Self::close`] and the exit, do not ask.
    pub fn set_close_guard(&self, label: &str, guarded: bool) {
        self.table.lock().set_close_guard(label, guarded);
    }

    /// Whether the window is wanted: opened and not closed since.
    pub fn is_wanted(&self, label: &str) -> bool {
        self.table.lock().wanted(label)
    }

    /// Hides the Dock icon once no window that belongs in the Dock is wanted.
    /// Called as such a window is dismissed.
    #[cfg(target_os = "macos")]
    pub(crate) fn release_dock_icon(&self) {
        if !self.table.lock().any_wanted(uses_dock_icon) {
            crate::utils::dock::macos::hide_dock_icon();
        }
    }

    /// The labels of the windows opened under `base_label`.
    pub fn instances(&self, base_label: &str) -> Vec<String> {
        self.table.lock().instances(base_label)
    }

    /// Saves a managed window's geometry before returning.
    pub async fn save_window_geometry(&self, label: &str) -> Result<()> {
        let hooks = self
            .table
            .lock()
            .window_hooks()
            .into_iter()
            .find(|(entry_label, _)| entry_label == label)
            .map(|(_, hooks)| hooks);
        if let (Some(hooks), Some(window)) = (hooks, self.app_handle.get_webview_window(label)) {
            if let Some((key, geometry)) = hooks.geometry(&window)? {
                self.app_handle
                    .state::<nyanpasu_core::client::NyanpasuClient>()
                    .save_window_geometry(&key, geometry)
                    .await?;
            }
        }
        Ok(())
    }

    /// Queues geometry for all currently managed windows before shutdown.
    pub fn save_window_geometries(&self) {
        let entries = self.table.lock().window_hooks();
        let mut windows: Vec<_> = entries
            .into_iter()
            .filter_map(|(label, hooks)| {
                let window = self.app_handle.get_webview_window(&label)?;
                window
                    .is_visible()
                    .unwrap_or(false)
                    .then_some((window, hooks))
            })
            .collect();
        // Windows of one kind share a key. Save the focused one last.
        windows.sort_by_key(|(window, _)| window.is_focused().unwrap_or(false));
        for (window, hooks) in windows {
            log_err!(
                hooks.queue_geometry_save(&window),
                "failed to save window geometry"
            );
        }
    }

    fn ready(&self, label: &str) {
        let first = self.table.lock().ready(label);
        match first {
            Some(true) => {
                tracing::debug!("Window '{}' is ready", label);
                self.queue_apply(label);
            }
            Some(false) => {}
            None => tracing::warn!("Window '{}' reported ready but is not known", label),
        }
    }

    /// Queues an apply of the window's facts. Always queued, never run inline:
    /// the caller may be a window listener, which wry calls with the window's
    /// listener list locked, or hold a lock of its own.
    fn queue_apply(&self, label: &str) {
        let handle = self.app_handle.clone();
        let label = label.to_string();
        let attempt = self.table.lock().presentation(&label);
        tauri::async_runtime::spawn(async move {
            let on_main = handle.clone();
            let apply_label = label.clone();
            if let Err(error) = handle.run_on_main_thread(move || apply(&on_main, &apply_label)) {
                tracing::error!(%error, %label, "failed to apply window state");
                if let Some(attempt) = attempt
                    && let Some(windows) = handle.try_state::<WindowManager>()
                {
                    windows.table.lock().complete_presentation(
                        &label,
                        &attempt,
                        Err(error.to_string()),
                    );
                }
            }
        });
    }

    fn create<K: AppWindow>(
        &self,
        kind: &K,
        label: &str,
        params: Option<WindowParams>,
    ) -> Result<()> {
        let app_handle = &self.app_handle;
        let config = kind.config();
        let base_label = kind.label();

        let app_config = self.client.app_config_snapshot();
        let always_on_top = config.always_on_top.unwrap_or(app_config.always_on_top);

        // Build URL with params
        let url = kind.url_with_params(params.as_ref());

        tracing::debug!("create {} window (label: {})...", base_label, label);

        let mut builder =
            tauri::WebviewWindowBuilder::new(app_handle, label, tauri::WebviewUrl::App(url.into()))
                .title(kind.title())
                .fullscreen(false)
                .always_on_top(always_on_top)
                .resizable(config.resizable)
                .skip_taskbar(config.skip_taskbar)
                .focused(config.focused_on_create)
                .disable_drag_drop_handler()
                // Shown by `reveal`, once the frontend has rendered.
                .visible(false);

        // Apply min/max size
        if let Some((w, h)) = config.min_size {
            builder = builder.min_inner_size(w, h);
        }
        if let Some((w, h)) = config.max_size {
            builder = builder.max_inner_size(w, h);
        }

        let win_state = &kind.get_window_state(app_handle);
        match win_state {
            Some(_) => {
                builder = builder.inner_size(800., 800.).position(0., 0.);
            }
            _ => {
                let (default_width, default_height) = config.default_size;

                #[cfg(target_os = "windows")]
                {
                    builder = builder.inner_size(default_width, default_height);
                }

                #[cfg(target_os = "macos")]
                {
                    // macOS has slightly different height due to title bar
                    builder = builder.inner_size(default_width, default_height + 6.0);
                }

                #[cfg(target_os = "linux")]
                {
                    builder = builder.inner_size(default_width, default_height + 6.0);
                }

                if config.center {
                    builder = builder.center();
                }
            }
        };

        let accent = self
            .accent
            .known()
            .map(|color| color.as_deref().and_then(accent_argb));
        let boot = WindowBoot::new(&self.client, self.rpc.describe(label), &app_config, accent);
        match boot.script(&page_origin(app_handle)) {
            Ok(script) => builder = builder.initialization_script(script),
            Err(error) => tracing::warn!(%error, %label, "failed to write the boot data"),
        }

        if let Some(icon) = crate::desktop::logo_easter_egg::window_icon(app_handle) {
            builder = builder.icon(icon)?;
        }

        let builder = engine::configure_builder(builder);

        #[cfg(windows)]
        let win_res = builder.decorations(false).build();

        #[cfg(target_os = "macos")]
        let win_res = {
            let decorations = config.decorations.unwrap_or(true);
            if decorations {
                // Tao keeps the buttons there across resizes, fullscreen and
                // title changes.
                builder
                    .decorations(true)
                    .hidden_title(true)
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .traffic_light_position(tauri::LogicalPosition::new(18.0, 22.0))
                    .build()
            } else {
                builder.decorations(false).build()
            }
        };

        #[cfg(target_os = "linux")]
        let win_res = {
            let decorations = config.decorations.unwrap_or(false);
            builder.decorations(decorations).build()
        };

        let win = match win_res {
            Ok(win) => win,
            Err(err) => {
                log::error!(target: "app", "failed to create window, {err:?}");
                self.table.lock().remove_failed(label, err.to_string());
                if let Some(win) = app_handle.get_webview_window(label) {
                    // Cleanup window if failed to create, it's a workaround for tauri bug
                    log_err!(
                        win.destroy(),
                        "occur error when close window while failed to create"
                    );
                }
                return Err(err.into());
            }
        };

        // Before anything else is set up, so a window destroyed meanwhile is
        // forgotten.
        self.watch(kind, label, &win);

        use tauri::{PhysicalPosition, PhysicalSize};

        if win_state.is_some() {
            let state = win_state.as_ref().unwrap();
            let _ = win.set_position(PhysicalPosition {
                x: state.x,
                y: state.y,
            });
            // Clamp restored size to min_size to prevent 0x0 windows
            let mut width = state.width;
            let mut height = state.height;
            if let Some((min_w, min_h)) = config.min_size {
                let scale_factor = win.scale_factor().unwrap_or(1.0);
                let min_w_physical = (min_w * scale_factor) as u32;
                let min_h_physical = (min_h * scale_factor) as u32;
                if width < min_w_physical {
                    width = min_w_physical;
                }
                if height < min_h_physical {
                    height = min_h_physical;
                }
            }
            let _ = win.set_size(PhysicalSize { width, height });
        }

        if let Some(state) = win_state {
            if state.maximized {
                trace_err!(win.maximize(), "set win maximize");
            }
            if state.fullscreen {
                trace_err!(win.set_fullscreen(true), "set win fullscreen");
            }
        }
        #[cfg(windows)]
        trace_err!(win.set_shadow(true), "set win shadow");
        log::trace!("try to calculate the monitor size");
        let center = (|| -> Result<bool> {
            let center;
            if let Some(state) = win_state {
                let monitor = win.current_monitor()?.ok_or(anyhow::anyhow!(""))?;
                let PhysicalPosition { x, y } = *monitor.position();
                let PhysicalSize { width, height } = *monitor.size();
                let left = x;
                let right = x + width as i32;
                let top = y;
                let bottom = y + height as i32;

                let x = state.x;
                let y = state.y;
                let width = state.width as i32;
                let height = state.height as i32;
                center = ![
                    (x, y),
                    (x + width, y),
                    (x, y + height),
                    (x + width, y + height),
                ]
                .into_iter()
                .any(|(x, y)| x >= left && x < right && y >= top && y < bottom);
            } else {
                center = true;
            }
            Ok(center)
        })();

        if center.unwrap_or(true) {
            trace_err!(win.center(), "set win center");
        }

        #[cfg(debug_assertions)]
        {
            if let Some(webview_window) = win.get_webview_window(label) {
                webview_window.open_devtools();
            }
        }

        kind.on_created(&win);

        // The window is built and set up, so it can be acted on from now on.
        let awaiting_ready = self.table.lock().built(label);
        match awaiting_ready {
            Some(true) => {
                self.start_fallback(label);
                self.queue_apply(label);
            }
            Some(false) => self.queue_apply(label),
            None => {}
        }
        Ok(())
    }

    /// Follows the window's events: the kind reacts first, a close request
    /// from the user is a close like any other unless the page guards it, and
    /// destruction removes the window from the table.
    fn watch<K: AppWindow>(&self, kind: &K, label: &str, win: &WebviewWindow) {
        let kind = kind.clone();
        let window = win.clone();
        let handle = self.app_handle.clone();
        let event_label = label.to_string();
        win.on_window_event(move |event| {
            kind.on_window_event(&window, event);
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    // The window closes through the table, and what that means
                    // for it is decided when the table is applied.
                    if let Some(windows) = handle.try_state::<WindowManager>() {
                        api.prevent_close();
                        let held = windows.table.lock().take_close_guard(&event_label);
                        if held {
                            // Tauri tells the page, which asks: bring the
                            // window where the question can be seen.
                            windows.queue_apply(&event_label);
                        } else {
                            windows.close(&event_label);
                        }
                    }
                }
                // Minimizing and restoring resize the window, whoever does it:
                // the taskbar and the title bar never go through the manager.
                WindowEvent::Resized(_) => follow_minimized(&window),
                WindowEvent::Destroyed => {
                    tracing::debug!("window {} destroyed, removing from the table", event_label);
                    if let Some(windows) = handle.try_state::<WindowManager>() {
                        windows.table.lock().remove(&event_label);
                    }
                }
                _ => {}
            }
        });
    }

    /// Marks a window ready once [`READY_FALLBACK`] has passed without its
    /// webview reporting, so a crashed or hung webview cannot leave it unseen.
    fn start_fallback(&self, label: &str) {
        let handle = self.app_handle.clone();
        let fallback_label = label.to_string();
        let fallback = tauri::async_runtime::spawn(async move {
            tokio::time::sleep(READY_FALLBACK).await;
            let Some(windows) = handle.try_state::<WindowManager>() else {
                return;
            };
            let first = windows.table.lock().ready(&fallback_label);
            if first == Some(true) {
                tracing::warn!(
                    "Window '{}' did not report ready within {}s, treating it as ready",
                    fallback_label,
                    READY_FALLBACK.as_secs()
                );
                windows.queue_apply(&fallback_label);
            }
        });
        let fallback = fallback.inner();
        let kept = self
            .table
            .lock()
            .set_watchdog(label, &fallback.abort_handle());
        // The window is already ready or destroyed, so nothing is left to wait for.
        if !kept {
            fallback.abort();
        }
    }
}

/// Whether the window belongs in the macOS Dock: the main UI, whichever window
/// it is in. The tray menu and the editors open without it.
#[cfg(any(target_os = "macos", test))]
fn uses_dock_icon(label: &str) -> bool {
    use crate::consts::{FIRST_RUN_WINDOW_LABEL, MAIN_WINDOW_LABEL, SECTION_WINDOW_LABEL};

    matches!(label, MAIN_WINDOW_LABEL | FIRST_RUN_WINDOW_LABEL)
        || label
            .strip_prefix(SECTION_WINDOW_LABEL)
            .is_some_and(|rest| rest.starts_with('-'))
}

/// Makes the native window match the table, on the main thread, where a close
/// request is also handled: shown when it is ready and wanted, and gone, or
/// hidden, when it is not wanted. It reads the facts when it runs, so which
/// events queued it, and in which order, does not matter; one queued for a
/// window that is gone or replaced sees the facts of what is there. It never
/// builds a window, which would deadlock here on Windows. The table is not
/// held while Tauri is called, as showing a window can re-enter the event
/// handler.
fn apply(handle: &AppHandle, label: &str) {
    let Some(windows) = handle.try_state::<WindowManager>() else {
        return;
    };
    let Some(facts) = windows.table.lock().facts(label) else {
        return;
    };
    let Some(window) = handle.get_webview_window(label) else {
        if let Some(attempt) = facts.presentation {
            windows.table.lock().complete_presentation(
                label,
                &attempt,
                Err("native window is unavailable".into()),
            );
        }
        return;
    };
    let presented = window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false);
    let actions = facts.actions(presented);

    if actions.first_ready {
        engine::on_first_ready(&window);
    }

    if actions.show {
        #[cfg(target_os = "macos")]
        if uses_dock_icon(label) {
            crate::utils::dock::macos::show_dock_icon();
        }

        // The webview is in sight before its window, so it has drawn by then.
        engine::set_in_sight(&window, true);
        trace_err!(window.unminimize(), "set win unminimize");
        let shown = window.show();
        if let Err(error) = &shown {
            tracing::warn!(%error, %label, "failed to show window");
        } else {
            facts.hooks.on_presented(&window);
        }
        trace_err!(window.set_focus(), "set win focus");
        if let Some(attempt) = facts.presentation {
            let result = shown
                .and_then(|()| Ok(window.is_visible()? && !window.is_minimized()?))
                .map_err(|error| error.to_string())
                .and_then(|visible| {
                    visible
                        .then_some(())
                        .ok_or_else(|| "window remained hidden".into())
                });
            windows
                .table
                .lock()
                .complete_presentation(label, &attempt, result);
        }
    } else if actions.retire {
        if actions.dismiss {
            log_err!(
                facts.hooks.queue_geometry_save(&window),
                "failed to save window geometry"
            );
            facts.hooks.on_dismissed(&window);
        }
        let settings = handle
            .try_state::<nyanpasu_core::client::NyanpasuClient>()
            .map(|client| client.app_config_snapshot().window_close)
            .unwrap_or_default();
        match facts
            .hooks
            .close_override(&settings)
            .resolve(settings.global)
        {
            WindowCloseBehavior::Destroy => trace_err!(window.destroy(), "destroy window"),
            WindowCloseBehavior::Hide if actions.dismiss => {
                trace_err!(window.hide(), "hide window");
                engine::set_in_sight(&window, false);
            }
            WindowCloseBehavior::Hide => {}
        }
    }
}

/// Puts the webview out of sight when its window is minimized, and back when
/// a shown window is restored. Run inline from the window's listener, so a
/// restore by the taskbar reaches the webview while the window handles it,
/// which is the earliest anything can; that is safe because it only reads the
/// window and sets its webview, which dispatches no event for the window. A
/// hidden window is left to [`apply`], which hides it and shows it.
fn follow_minimized(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        engine::set_in_sight(window, false);
    } else if window.is_visible().unwrap_or(false) {
        engine::set_in_sight(window, true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_dock_icon_stays_while_a_page_has_its_own_window() {
        let mut table = WindowTable::<()>::default();
        table.open("main", true, ());
        table.open("section-logs", true, ());
        table.open("editor-css-a", true, ());

        table.unwant("main");
        assert!(table.any_wanted(uses_dock_icon));
        table.unwant("section-logs");
        assert!(!table.any_wanted(uses_dock_icon));
    }
}
