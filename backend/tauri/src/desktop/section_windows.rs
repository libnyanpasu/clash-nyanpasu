//! Navigation bar pages in windows of their own: which are detached from the
//! main window, how one is opened, and which come back when the app starts.
//!
//! A GUI-crate adapter over [`WindowManager`]. A page counts as detached once
//! its window is shown and until that window is dismissed, so the navigation
//! bar never loses a page to a window that failed to open.

use std::{
    collections::BTreeSet,
    sync::atomic::{AtomicBool, Ordering},
};

use anyhow::{Result, ensure};
use nyanpasu_config::application::{NavigationSection, SectionOpenMode, SectionOpenSettings};
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_rpc::events::EventBus;
use nyanpasu_rpc_protocol::EventName;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use strum::VariantArray as _;
use tauri::{AppHandle, Manager as _};

use crate::window::{
    AppWindow, WindowManager, WindowMessageEvent, WindowParamsBuilder,
    kinds::{MainWindow, PATH_PARAM, SectionWindow},
    send_message_to_window,
};

/// The inter-window message that asks a window to go to the path it carries.
const NAVIGATE_MESSAGE: &str = "navigate";

/// The set of detached pages changed. It carries nothing: a listener reads the
/// set again, so events and reads cannot be applied out of order.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
pub struct DetachedSectionsChangedEvent;

/// Managed as Tauri state by the composition root. Changed on the main thread
/// by the windows' own hooks, and read by the frontends.
#[derive(Debug, Default)]
pub struct SectionWindows {
    detached: Mutex<BTreeSet<NavigationSection>>,
    /// Pages come back once per run, with the first main window.
    restored: AtomicBool,
}

impl SectionWindows {
    pub fn detached(&self) -> BTreeSet<NavigationSection> {
        self.detached.lock().clone()
    }

    fn attach(&self, section: NavigationSection) -> bool {
        self.detached.lock().remove(&section)
    }

    fn detach(&self, section: NavigationSection) -> bool {
        self.detached.lock().insert(section)
    }

    /// Whether this is the first call of the run.
    fn begin_restore(&self) -> bool {
        !self.restored.swap(true, Ordering::Relaxed)
    }
}

/// The window of `section` is shown.
pub(crate) fn on_presented(app: &AppHandle, section: NavigationSection) {
    if app.state::<SectionWindows>().detach(section) {
        remember(app, section, true);
        publish(app);
    }
}

/// The window of `section` is closed, by the user or by the app. Quitting the
/// app does not come here, so what is open then is remembered.
pub(crate) fn on_dismissed(app: &AppHandle, section: NavigationSection) {
    if app.state::<SectionWindows>().attach(section) {
        remember(app, section, false);
        publish(app);
    }
}

/// The window of `section` is gone without having been closed: the page is
/// available in the main window again, and still remembered.
pub(crate) fn on_destroyed(app: &AppHandle, section: NavigationSection) {
    if app.state::<SectionWindows>().attach(section) {
        publish(app);
    }
}

fn remember(app: &AppHandle, section: NavigationSection, detached: bool) {
    crate::log_err!(
        app.state::<NyanpasuClient>()
            .queue_section_detached(section, detached),
        "failed to remember the detached page"
    );
}

fn publish(app: &AppHandle) {
    if let Err(error) = app.state::<EventBus>().publish_serialized(
        EventName::DetachedSectionsChanged,
        &DetachedSectionsChangedEvent,
    ) {
        tracing::error!(%error, "failed to publish the detached pages");
    }
}

/// Opens `section` in its own window, or focuses the one it has. With a path,
/// the window goes there.
///
/// # Errors
///
/// Fails if `path` is not a page of `section` or the window cannot be built.
pub fn open_section(app: &AppHandle, section: NavigationSection, path: Option<&str>) -> Result<()> {
    if let Some(path) = path {
        ensure!(
            section_of_path(path) == Some(section),
            "the path is not a page of {}",
            section.as_str()
        );
    }
    open_at(app, &SectionWindow::new(section), path)
}

/// Shows the main window at `path`, which leads to a page of the navigation bar.
///
/// # Errors
///
/// Fails if `path` leads elsewhere or the window cannot be built.
pub fn open_in_main(app: &AppHandle, path: &str) -> Result<()> {
    ensure!(
        section_of_path(path).is_some(),
        "the path is not a page of the navigation bar"
    );
    open_at(app, &MainWindow, Some(path))
}

/// A new window loads `path`; one that exists, shown or hidden, is told to go
/// there before it is shown.
fn open_at<K: AppWindow>(app: &AppHandle, window: &K, path: Option<&str>) -> Result<()> {
    let windows = app.state::<WindowManager>();
    if let Some(path) = path
        && !windows.instances(window.label()).is_empty()
        && app.get_webview_window(window.label()).is_some()
    {
        send_message_to_window(
            app,
            WindowMessageEvent::new(
                window.label(),
                window.label(),
                NAVIGATE_MESSAGE,
                path.into(),
            ),
        )?;
    }
    let params = WindowParamsBuilder::new()
        .param_opt(PATH_PARAM, path)
        .build();
    windows.open(window, params)?;
    Ok(())
}

/// Brings back the windows that were open when the app last quit, for the
/// pages set to remember it. Called with every main window; only the first
/// does anything.
pub(crate) fn restore(app: &AppHandle) {
    let state = app.state::<SectionWindows>();
    if !state.begin_restore() {
        return;
    }
    let client = app.state::<NyanpasuClient>();
    let remembered = client.detached_sections();
    let settings = client.app_config_snapshot().section_open;
    for section in &remembered {
        if !restores(&settings, *section) {
            remember(app, *section, false);
            continue;
        }
        // Detached from the start, so the main window that is loading does not
        // show the item and then drop it.
        state.detach(*section);
        if let Err(error) = open_section(app, *section, None) {
            tracing::warn!(?section, "failed to restore the page's window: {error:#}");
            state.attach(*section);
            remember(app, *section, false);
        }
    }
    if !remembered.is_empty() {
        publish(app);
    }
}

fn restores(settings: &SectionOpenSettings, section: NavigationSection) -> bool {
    settings.mode(section) == SectionOpenMode::Last
}

/// The page a frontend path belongs to: `/main/<section>` and what is under it.
fn section_of_path(path: &str) -> Option<NavigationSection> {
    let rest = path.strip_prefix("/main/")?;
    let name = rest.split(['/', '?', '#']).next()?;
    NavigationSection::VARIANTS
        .iter()
        .copied()
        .find(|section| section.as_str() == name)
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{SectionOpenBehavior, SectionOpenOverride};

    use super::*;

    #[test]
    fn a_path_belongs_to_the_page_it_is_under() {
        for (path, section) in [
            ("/main/settings", Some(NavigationSection::Settings)),
            (
                "/main/settings/nyanpasu/tray",
                Some(NavigationSection::Settings),
            ),
            (
                "/main/connections/list?search=a%2Fb",
                Some(NavigationSection::Connections),
            ),
            ("/main/logs#end", Some(NavigationSection::Logs)),
            ("/main/more", None),
            ("/main", None),
            ("/main/settings-other", None),
            ("https://example.com/main/settings", None),
            ("//example.com/main/settings", None),
        ] {
            assert_eq!(section_of_path(path), section, "{path}");
        }
    }

    #[test]
    fn only_pages_that_remember_come_back() {
        let settings = SectionOpenSettings {
            global: SectionOpenBehavior::Last,
            settings: SectionOpenOverride::Window,
            logs: SectionOpenOverride::Main,
            ..SectionOpenSettings::default()
        };
        assert!(restores(&settings, NavigationSection::Rules));
        assert!(!restores(&settings, NavigationSection::Settings));
        assert!(!restores(&settings, NavigationSection::Logs));
    }

    #[test]
    fn detaching_and_attaching_report_only_real_changes() {
        let state = SectionWindows::default();
        assert!(state.detach(NavigationSection::Logs));
        assert!(!state.detach(NavigationSection::Logs));
        assert_eq!(state.detached(), BTreeSet::from([NavigationSection::Logs]));
        assert!(state.attach(NavigationSection::Logs));
        assert!(!state.attach(NavigationSection::Logs));
    }

    #[test]
    fn pages_come_back_once_per_run() {
        let state = SectionWindows::default();
        assert!(state.begin_restore());
        assert!(!state.begin_restore());
    }
}
