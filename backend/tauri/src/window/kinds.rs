//! The kinds of window this app opens: what each looks like, where it loads
//! from, and how it reacts to its own events. [`WindowManager`] does the rest.

use super::{
    AppWindow, WindowConfig, WindowManager, WindowParams, WindowParamsBuilder,
    build_url_with_params,
};
use crate::desktop::section_windows;
use anyhow::Result;
use nyanpasu_config::application::{NavigationSection, WindowCloseOverride, WindowCloseSettings};
use nyanpasu_runtime_values::candidate::CandidateSnapshotId;
use rust_i18n::t;
use std::collections::HashMap;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow, WindowEvent};

/// Decides when the webview tray menu is dismissed on focus loss, from the
/// window's focus events alone.
#[derive(Debug, Default)]
struct TrayMenuFocus {
    /// Set for the debug menu window, which stays open on focus loss.
    persistent: bool,
    /// Set to true only after the window has received Focused(true) at least once.
    /// Prevents spurious Focused(false) events during window creation from triggering
    /// hide/close before the user has ever seen the window.
    ready: bool,
}

impl TrayMenuFocus {
    /// The menu was shown at the cursor.
    fn shown(&mut self) {
        self.persistent = false;
        self.ready = false;
    }

    /// The debug menu window was opened.
    fn shown_persistent(&mut self) {
        self.persistent = true;
    }

    fn focused(&mut self) {
        self.ready = true;
    }

    /// Whether this focus loss dismisses the menu.
    fn blurred(&mut self) -> bool {
        if !self.persistent && self.ready {
            self.ready = false;
            return true;
        }
        false
    }
}

/// The tray menu window's focus state, managed as Tauri state by the
/// composition root.
#[derive(Debug, Default)]
pub struct TrayMenuWindowController {
    focus: parking_lot::Mutex<TrayMenuFocus>,
}

impl TrayMenuWindowController {
    fn shown(&self) {
        self.focus.lock().shown();
    }

    fn shown_persistent(&self) {
        self.focus.lock().shown_persistent();
    }

    fn focused(&self) {
        self.focus.lock().focused();
    }

    fn blurred(&self) -> bool {
        self.focus.lock().blurred()
    }
}

/// The parameter that opens a window of the main UI at a path of its own
/// instead of the kind's.
pub(crate) const PATH_PARAM: &str = "path";

fn url_at_path(default: &str, params: Option<&WindowParams>) -> String {
    params
        .and_then(|params| params.get(PATH_PARAM))
        .map_or(default, String::as_str)
        .to_owned()
}

/// Main window implementation (new UI)
#[derive(Clone)]
pub struct MainWindow;

impl AppWindow for MainWindow {
    fn label(&self) -> &str {
        crate::consts::MAIN_WINDOW_LABEL
    }

    fn title(&self) -> &str {
        crate::consts::APP_NAME
    }

    fn url(&self) -> &str {
        "/main"
    }

    fn url_with_params(&self, params: Option<&WindowParams>) -> String {
        url_at_path(self.url(), params)
    }

    fn config(&self) -> WindowConfig {
        WindowConfig::new()
            .singleton(true)
            .default_size(1152.0, 700.0)
            .min_size(400.0, 600.0)
            .center(true)
    }

    fn geometry_key(&self) -> Option<&str> {
        Some(crate::consts::MAIN_WINDOW_LABEL)
    }

    fn close_override(&self, settings: &WindowCloseSettings) -> WindowCloseOverride {
        settings.main
    }

    fn on_dismissed(&self, _window: &WebviewWindow) {
        log::debug!(target: "app", "window dismissed");
        #[cfg(target_os = "macos")]
        _window.state::<WindowManager>().release_dock_icon();
    }
}

/// One page of the navigation bar in a window of its own. It loads the page's
/// route of the main window, whose layout leaves the navigation bar out here.
#[derive(Clone)]
pub struct SectionWindow {
    section: NavigationSection,
    label: String,
    title: String,
    url: String,
}

impl SectionWindow {
    pub fn new(section: NavigationSection) -> Self {
        let name = section.as_str();
        Self {
            section,
            label: format!("{}-{name}", crate::consts::SECTION_WINDOW_LABEL),
            title: format!(
                "{} - {}",
                t!(format!("section.{name}")),
                crate::consts::APP_NAME
            ),
            url: format!("/main/{name}"),
        }
    }
}

impl AppWindow for SectionWindow {
    fn label(&self) -> &str {
        &self.label
    }

    fn title(&self) -> &str {
        &self.title
    }

    fn url(&self) -> &str {
        &self.url
    }

    fn url_with_params(&self, params: Option<&WindowParams>) -> String {
        url_at_path(self.url(), params)
    }

    fn config(&self) -> WindowConfig {
        WindowConfig::new()
            .singleton(true)
            .default_size(1000.0, 660.0)
            .min_size(400.0, 600.0)
            .center(true)
    }

    fn geometry_key(&self) -> Option<&str> {
        Some(&self.label)
    }

    fn close_override(&self, _: &WindowCloseSettings) -> WindowCloseOverride {
        WindowCloseOverride::Inherit
    }

    fn on_window_event(&self, window: &WebviewWindow, event: &WindowEvent) {
        if matches!(event, WindowEvent::Destroyed) {
            section_windows::on_destroyed(window.app_handle(), self.section);
        }
    }

    fn on_presented(&self, window: &WebviewWindow) {
        section_windows::on_presented(window.app_handle(), self.section);
    }

    fn on_dismissed(&self, window: &WebviewWindow) {
        section_windows::on_dismissed(window.app_handle(), self.section);
        #[cfg(target_os = "macos")]
        window.state::<WindowManager>().release_dock_icon();
    }
}

/// The separate, installation-local first-run setup window.
#[derive(Clone)]
pub struct FirstRunWindow;

impl AppWindow for FirstRunWindow {
    fn label(&self) -> &str {
        crate::consts::FIRST_RUN_WINDOW_LABEL
    }

    fn title(&self) -> &str {
        crate::consts::APP_NAME
    }

    fn url(&self) -> &str {
        "/first-run"
    }

    fn config(&self) -> WindowConfig {
        WindowConfig::new()
            .singleton(true)
            .default_size(640.0, 620.0)
            .min_size(400.0, 560.0)
            .center(true)
            .always_on_top(false)
            .skip_taskbar(false)
    }

    fn close_override(&self, _: &WindowCloseSettings) -> WindowCloseOverride {
        WindowCloseOverride::Destroy
    }

    fn on_dismissed(&self, window: &WebviewWindow) {
        crate::desktop::first_run::on_first_run_dismissed(window.app_handle());
    }
}

/// Type of content the editor window displays.
/// Used to derive the window label (for singleton logic) and URL path params.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "kebab-case")]
pub enum EditorWindowType {
    Profile,
    CssEditor,
    /// The `dns` and `hosts` settings as one YAML document.
    DnsHosts,
}

impl EditorWindowType {
    /// Stable string used to build the window label suffix.
    fn label_suffix(&self) -> &str {
        match self {
            Self::Profile => "profile",
            Self::CssEditor => "css",
            Self::DnsHosts => "dns-hosts",
        }
    }

    fn type_str(&self) -> &str {
        match self {
            Self::Profile => "profile",
            Self::CssEditor => "css",
            Self::DnsHosts => "dns-hosts",
        }
    }
}

/// Editor window
#[derive(Clone)]
pub struct EditorWindow {
    label: String,
    window_type: EditorWindowType,
}

impl EditorWindow {
    /// The editor for `window_type`, with the URL parameters that open it.
    pub fn for_type(
        window_type: EditorWindowType,
        uid: Option<&str>,
    ) -> Result<(Self, Option<WindowParams>)> {
        let window = match &window_type {
            EditorWindowType::Profile => {
                let uid = uid.ok_or_else(|| anyhow::anyhow!("uid required for Profile editor"))?;
                Self::profile(uid)
            }
            EditorWindowType::CssEditor => {
                let uid = uid.ok_or_else(|| anyhow::anyhow!("uid required for CSS editor"))?;
                Self::css_editor(uid)
            }
            EditorWindowType::DnsHosts => Self::dns_hosts(),
        };
        let mut builder = WindowParamsBuilder::new().param("type", window_type.type_str());
        if let Some(u) = uid {
            builder = builder.param("uid", u);
        }
        Ok((window, builder.build()))
    }

    /// Profile editor — non-singleton, one window per uid.
    fn profile(uid: &str) -> Self {
        Self {
            label: format!(
                "{}-{}-{}",
                crate::consts::EDITOR_WINDOW_LABEL,
                EditorWindowType::Profile.label_suffix(),
                uid
            ),
            window_type: EditorWindowType::Profile,
        }
    }

    /// CSS editor — singleton per custom CSS item uid.
    fn css_editor(uid: &str) -> Self {
        Self {
            label: format!(
                "{}-{}-{}",
                crate::consts::EDITOR_WINDOW_LABEL,
                EditorWindowType::CssEditor.label_suffix(),
                uid
            ),
            window_type: EditorWindowType::CssEditor,
        }
    }

    /// DNS and Hosts editor — a singleton, since the settings are one document.
    fn dns_hosts() -> Self {
        Self {
            label: format!(
                "{}-{}",
                crate::consts::EDITOR_WINDOW_LABEL,
                EditorWindowType::DnsHosts.label_suffix(),
            ),
            window_type: EditorWindowType::DnsHosts,
        }
    }
}

impl AppWindow for EditorWindow {
    fn label(&self) -> &str {
        &self.label
    }

    fn title(&self) -> &str {
        crate::consts::APP_EDITOR_NAME
    }

    fn url(&self) -> &str {
        "/editor"
    }

    fn url_with_params(&self, params: Option<&HashMap<String, String>>) -> String {
        let editor_type = params
            .and_then(|params| params.get("type"))
            .map(String::as_str)
            .unwrap_or_else(|| self.window_type.type_str());

        let query_params = params.map(|params| {
            params
                .iter()
                .filter(|(key, _)| key.as_str() != "type")
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect()
        });

        build_url_with_params(
            &format!("{}/{}", self.url(), editor_type),
            query_params.as_ref(),
        )
    }

    fn config(&self) -> WindowConfig {
        let singleton = matches!(
            self.window_type,
            EditorWindowType::CssEditor | EditorWindowType::DnsHosts
        );
        WindowConfig::new()
            .singleton(singleton)
            .default_size(800.0, 636.0)
            .min_size(400.0, 500.0)
            .center(true)
    }

    fn geometry_key(&self) -> Option<&str> {
        Some(crate::consts::EDITOR_WINDOW_LABEL)
    }

    fn close_override(&self, settings: &WindowCloseSettings) -> WindowCloseOverride {
        settings.editor
    }
}

/// The viewer of one candidate a failed change kept in this session.
#[derive(Debug, Clone)]
pub(crate) struct CandidateConfigWindow {
    label: String,
}

impl CandidateConfigWindow {
    /// The candidate's ID is validated on the wire, so it is safe in a
    /// label and a query string.
    pub(crate) fn for_snapshot(snapshot_id: &CandidateSnapshotId) -> (Self, Option<WindowParams>) {
        (
            Self {
                label: format!("candidate-config-{snapshot_id}"),
            },
            WindowParamsBuilder::new()
                .param("id", snapshot_id.as_str())
                .build(),
        )
    }
}

impl AppWindow for CandidateConfigWindow {
    fn label(&self) -> &str {
        &self.label
    }
    fn title(&self) -> &str {
        "Clash Nyanpasu - Candidate config"
    }
    fn url(&self) -> &str {
        "/candidate-config"
    }
    fn config(&self) -> WindowConfig {
        WindowConfig::new()
            .singleton(true)
            .default_size(1100.0, 720.0)
            .min_size(400.0, 500.0)
            .center(true)
    }
    /// A candidate lives only as long as this session keeps it, so a closed
    /// viewer is destroyed and never shows a candidate again from hiding.
    fn close_override(&self, _settings: &WindowCloseSettings) -> WindowCloseOverride {
        WindowCloseOverride::Destroy
    }
}

const TRAY_MENU_WIDTH: f64 = 240.0;
const TRAY_MENU_HEIGHT: f64 = if cfg!(target_os = "linux") {
    504.0
} else {
    448.0
};

/// Webview tray menu window
#[derive(Clone)]
struct TrayMenuWindow {
    /// Where a window built for this request is placed, before it can be shown.
    cursor: Option<PhysicalPosition<f64>>,
}

impl AppWindow for TrayMenuWindow {
    fn label(&self) -> &str {
        crate::consts::TRAY_MENU_WINDOW_LABEL
    }

    fn title(&self) -> &str {
        crate::consts::APP_NAME
    }

    fn url(&self) -> &str {
        "/tray-menu"
    }

    fn config(&self) -> WindowConfig {
        WindowConfig::new()
            .singleton(true)
            .default_size(TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT)
            .min_size(TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT)
            .center(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            // macOS builds it titled, like the main window, so the OS gives
            // it the same rounded corners and shadow; its traffic lights are
            // hidden on creation. A borderless window there has square
            // corners.
            .decorations(cfg!(target_os = "macos"))
            // Its focus loss dismisses it, so only the focus it gets when it
            // is shown may count as its first.
            .focused_on_create(false)
    }

    fn close_override(&self, settings: &WindowCloseSettings) -> WindowCloseOverride {
        settings.tray_menu
    }

    fn on_created(&self, window: &WebviewWindow) {
        #[cfg(target_os = "macos")]
        hide_traffic_lights(window);
        if let Some(cursor) = self.cursor {
            place_tray_menu_window(window, cursor);
        }
    }

    /// Closes the menu on focus loss, as [`TrayMenuFocus`] decides.
    fn on_window_event(&self, window: &WebviewWindow, event: &WindowEvent) {
        match event {
            WindowEvent::Focused(true) => {
                window.state::<TrayMenuWindowController>().focused();
            }
            WindowEvent::Focused(false) if window.state::<TrayMenuWindowController>().blurred() => {
                window.state::<WindowManager>().close(window.label());
            }
            _ => {}
        }
    }
}

/// Hides the close, minimize and zoom buttons of a titled window. Queued on
/// the main thread, so it runs before the window is shown, which is queued
/// after it.
#[cfg(target_os = "macos")]
fn hide_traffic_lights(win: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowButton};

    let window = win.clone();
    let _ = win.run_on_main_thread(move || {
        let Ok(ns_window) = window.ns_window() else {
            return;
        };
        // SAFETY: `ns_window` is the live NSWindow of `window`, and this runs
        // on the main thread.
        let ns_window = unsafe { &*ns_window.cast::<NSWindow>() };
        for kind in [
            NSWindowButton::CloseButton,
            NSWindowButton::MiniaturizeButton,
            NSWindowButton::ZoomButton,
        ] {
            if let Some(button) = ns_window.standardWindowButton(kind) {
                button.setHidden(true);
            }
        }
    });
}

/// Open a persistent tray menu window for debugging.
pub fn create_debug_tray_menu_window(app_handle: &AppHandle) -> Result<()> {
    app_handle
        .state::<TrayMenuWindowController>()
        .shown_persistent();

    let params = WindowParamsBuilder::new()
        .param("persistent", "true")
        .build();
    app_handle
        .state::<WindowManager>()
        .open(&TrayMenuWindow { cursor: None }, params)?;

    Ok(())
}

/// Show the webview tray menu window near the given cursor position.
pub fn show_tray_menu_window(app_handle: &AppHandle, cursor: PhysicalPosition<f64>) -> Result<()> {
    app_handle.state::<TrayMenuWindowController>().shown();

    // A window that is shown again is moved before it can be shown, so it
    // never appears at its old position first. A new one is placed as part of
    // its creation.
    if let Some(existing) = app_handle.get_webview_window(crate::consts::TRAY_MENU_WINDOW_LABEL) {
        place_tray_menu_window(&existing, cursor);
    }
    app_handle.state::<WindowManager>().open(
        &TrayMenuWindow {
            cursor: Some(cursor),
        },
        None,
    )?;

    Ok(())
}

/// Moves the tray menu window next to the cursor, inside the work area of the
/// monitor the cursor is on.
fn place_tray_menu_window(win: &WebviewWindow, cursor: PhysicalPosition<f64>) {
    let (menu_w, menu_h) = win
        .outer_size()
        .map(|size| {
            let width = if size.width == 0 {
                TRAY_MENU_WIDTH
            } else {
                size.width as f64
            };
            let height = if size.height == 0 {
                TRAY_MENU_HEIGHT
            } else {
                size.height as f64
            };
            (width, height)
        })
        .unwrap_or((TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT));
    let margin = 8.0_f64;

    let (screen_x, screen_y, screen_w, screen_h) = win
        .available_monitors()
        .ok()
        .and_then(|monitors| {
            monitors
                .iter()
                .find(|monitor| {
                    let position = monitor.position();
                    let size = monitor.size();
                    let left = position.x as f64;
                    let top = position.y as f64;
                    let right = left + size.width as f64;
                    let bottom = top + size.height as f64;

                    cursor.x >= left && cursor.x < right && cursor.y >= top && cursor.y < bottom
                })
                .or_else(|| monitors.first())
                .map(|monitor| {
                    let work_area = monitor.work_area();
                    let size = if work_area.size.width == 0 || work_area.size.height == 0 {
                        *monitor.size()
                    } else {
                        work_area.size
                    };
                    let position = if work_area.size.width == 0 || work_area.size.height == 0 {
                        *monitor.position()
                    } else {
                        work_area.position
                    };

                    (
                        position.x as f64,
                        position.y as f64,
                        size.width as f64,
                        size.height as f64,
                    )
                })
        })
        .unwrap_or((0.0, 0.0, 1920.0, 1080.0));

    let left = screen_x + margin;
    let top = screen_y + margin;
    let right = screen_x + screen_w - margin;
    let bottom = screen_y + screen_h - margin;

    let max_x = (right - menu_w).max(left);
    let max_y = (bottom - menu_h).max(top);
    let mut x = if cursor.x + menu_w > right {
        cursor.x - menu_w
    } else {
        cursor.x
    };
    let mut y = if cursor.y + menu_h > bottom {
        cursor.y - menu_h
    } else {
        cursor.y
    };

    x = x.max(left).min(max_x);
    y = y.max(top).min(max_y);

    let _ = win.set_position(PhysicalPosition {
        x: x as i32,
        y: y as i32,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_css_editor_needs_an_item_and_is_opened_once_per_item() {
        assert!(EditorWindow::for_type(EditorWindowType::CssEditor, None).is_err());

        let (first, _) = EditorWindow::for_type(EditorWindowType::CssEditor, Some("a")).unwrap();
        let (again, _) = EditorWindow::for_type(EditorWindowType::CssEditor, Some("a")).unwrap();
        let (second, _) = EditorWindow::for_type(EditorWindowType::CssEditor, Some("b")).unwrap();

        assert_eq!(first.label(), again.label());
        assert_ne!(first.label(), second.label());
        assert!(first.config().singleton);
    }

    #[test]
    fn the_dns_hosts_editor_needs_no_item_and_is_opened_once() {
        let (first, params) = EditorWindow::for_type(EditorWindowType::DnsHosts, None).unwrap();
        let (again, _) = EditorWindow::for_type(EditorWindowType::DnsHosts, None).unwrap();

        assert_eq!(first.label(), again.label());
        assert!(first.config().singleton);
        assert_eq!(first.url_with_params(params.as_ref()), "/editor/dns-hosts");
    }

    #[test]
    fn window_kinds_choose_geometry_memory() {
        let (profile, _) = EditorWindow::for_type(EditorWindowType::Profile, Some("a")).unwrap();
        let (css, _) = EditorWindow::for_type(EditorWindowType::CssEditor, Some("b")).unwrap();
        assert_eq!(
            MainWindow.geometry_key(),
            Some(crate::consts::MAIN_WINDOW_LABEL)
        );
        assert_eq!(
            profile.geometry_key(),
            Some(crate::consts::EDITOR_WINDOW_LABEL)
        );
        assert_eq!(css.geometry_key(), profile.geometry_key());
        assert_eq!(TrayMenuWindow { cursor: None }.geometry_key(), None);
        assert_eq!(FirstRunWindow.geometry_key(), None);
    }

    #[test]
    fn a_page_window_loads_its_own_page_or_the_path_it_is_given() {
        let window = SectionWindow::new(NavigationSection::Settings);
        assert_eq!(window.label(), "section-settings");
        assert_eq!(window.geometry_key(), Some("section-settings"));
        assert!(window.config().singleton);
        assert_eq!(window.url_with_params(None), "/main/settings");

        let params = WindowParamsBuilder::new()
            .param(PATH_PARAM, "/main/settings/nyanpasu/tray?from=dashboard")
            .build();
        assert_eq!(
            window.url_with_params(params.as_ref()),
            "/main/settings/nyanpasu/tray?from=dashboard"
        );
        assert_eq!(MainWindow.url_with_params(None), "/main");
    }

    #[test]
    fn every_page_window_has_a_translated_title() {
        use strum::VariantArray as _;
        for section in NavigationSection::VARIANTS {
            let window = SectionWindow::new(*section);
            assert!(!window.title().contains("section."), "{}", window.title());
        }
    }

    #[test]
    fn a_candidate_window_reuses_its_label() {
        use crate::window::table::{Opened, WindowTable};
        let id = "a_-012345678901234567";
        let (window, params) =
            CandidateConfigWindow::for_snapshot(&CandidateSnapshotId::parse(id).unwrap());
        assert_eq!(window.label(), format!("candidate-config-{id}"));
        assert_eq!(
            window.url_with_params(params.as_ref()),
            format!("/candidate-config?id={id}")
        );
        let mut table = WindowTable::default();
        assert_eq!(
            table.open(window.label(), window.config().singleton, ()),
            Opened::Build(window.label().to_owned())
        );
        assert_eq!(
            table.open(window.label(), window.config().singleton, ()),
            Opened::Existing(window.label().to_owned())
        );
    }

    #[test]
    fn a_candidate_window_is_destroyed_on_close_whatever_the_settings() {
        let (window, _) = CandidateConfigWindow::for_snapshot(
            &CandidateSnapshotId::parse("a_-012345678901234567").unwrap(),
        );
        let settings = WindowCloseSettings {
            global: nyanpasu_config::application::WindowCloseBehavior::Hide,
            editor: WindowCloseOverride::Hide,
            ..Default::default()
        };
        assert_eq!(
            window.close_override(&settings).resolve(settings.global),
            nyanpasu_config::application::WindowCloseBehavior::Destroy
        );
    }

    #[test]
    fn the_tray_menu_takes_no_focus_while_it_is_built_hidden() {
        assert!(!TrayMenuWindow { cursor: None }.config().focused_on_create);
    }

    #[test]
    fn a_blur_before_the_first_focus_keeps_the_menu() {
        let mut focus = TrayMenuFocus::default();
        focus.shown();
        assert!(!focus.blurred(), "never focused");
    }

    #[test]
    fn a_blur_after_focus_dismisses_the_menu() {
        let mut focus = TrayMenuFocus::default();
        focus.shown();
        focus.focused();
        assert!(focus.blurred());
    }

    #[test]
    fn a_dismissal_waits_for_the_next_focus() {
        let mut focus = TrayMenuFocus::default();
        focus.shown();
        focus.focused();
        assert!(focus.blurred());
        assert!(!focus.blurred());

        focus.focused();
        assert!(focus.blurred());
    }

    #[test]
    fn the_debug_menu_stays_open_until_shown_normally() {
        let mut focus = TrayMenuFocus::default();
        focus.shown_persistent();
        focus.focused();
        assert!(!focus.blurred());

        focus.shown();
        assert!(!focus.blurred(), "showing again waits for a new focus");
        focus.focused();
        assert!(focus.blurred());
    }
}
