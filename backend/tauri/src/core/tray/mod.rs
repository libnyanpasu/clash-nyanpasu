use std::{borrow::Cow, ops::ControlFlow};

use crate::{
    desktop::{
        first_run::{self, EntryTrigger},
        shell_ui::ShellUiClient,
    },
    ipc, log_err,
    utils::{help, proxy_env, proxy_env::CopyEnvOption},
    window::kinds::show_tray_menu_window,
};
use anyhow::Result;
use nyanpasu_config::{
    application::{ClashCore, TrayLeftClickAction, TrayMenuMode, TrayNormalIconTone},
    clash::config::overrides::Mode,
};
use nyanpasu_core::client::{
    NyanpasuClient,
    effects::plan::{TrayPartDesired, TrayView},
};
use nyanpasu_material::{
    menu::MenuAnchor,
    placement::{Point, Rect},
    toast::ToastPlace,
};
use nyanpasu_rpc_protocol::values::TrayIcon as TrayIconMode;
use nyanpasu_runtime_values::hotkey::HotkeyAction;
use parking_lot::Mutex;
use rust_i18n::t;
use tauri::{
    AppHandle, Manager, PhysicalPosition, Runtime,
    menu::{Menu, MenuBuilder, MenuEvent, MenuItemBuilder, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
};
use tracing_attributes::instrument;

mod appearance;
mod display;
mod executor;
pub mod icon;
pub mod proxies;
use self::{
    appearance::BarAppearance,
    display::{Paint, ProxySection, Publication, Shown, TrayDisplay},
    executor::{Step, TrayQueue, TrayTarget},
    icon::NormalCat,
    proxies::SystemTrayMenuProxiesExt,
};
pub use self::{appearance::BarAppearanceWatch, executor::TrayWork, icon::on_scale_factor_changed};

/// Managed by the composition root before anything can build the tray.
///
/// Each lock is taken only to read or record, never held across a Tauri call
/// or a `Tray::request`: the steps run on the main thread, where tray and menu
/// event handlers read this state too, and none of these locks is
/// re-entrant.
pub struct TrayState<R: Runtime> {
    /// The only input tray rendering reads. Replaced by every tray effect.
    view: Mutex<TrayView>,
    /// Tray work waiting for the drain. Narrow boundary state rather than an
    /// actor: menu calls have to run on the main thread, which only takes
    /// closures, and this queue is what keeps one drain at a time there.
    queue: Mutex<TrayQueue>,
    /// What the tray displays: the menu and its proxy selections, as one
    /// record that only a complete publication replaces. Any failure after
    /// the live menu may have changed leaves it unknown until a rebuild
    /// completes.
    display: Mutex<TrayDisplay<Attached<R>>>,
}

/// A menu the tray icon holds, and the mode the icon was built for.
struct Attached<R: Runtime> {
    menu: Menu<R>,
    mode: TrayMenuMode,
}

// Not derived: a derive would also require `R: Clone`.
impl<R: Runtime> Clone for Attached<R> {
    fn clone(&self) -> Self {
        Self {
            menu: self.menu.clone(),
            mode: self.mode,
        }
    }
}

impl<R: Runtime> TrayState<R> {
    pub fn new(view: TrayView) -> Self {
        Self {
            view: Mutex::new(shown_here(view)),
            queue: Mutex::new(TrayQueue::default()),
            display: Mutex::new(TrayDisplay::new()),
        }
    }
}

/// The view the tray renders, or `None` before the state is seeded.
fn tray_view<R: Runtime>(app_handle: &AppHandle<R>) -> Option<TrayView> {
    app_handle
        .try_state::<TrayState<R>>()
        .map(|state| *state.view.lock())
}

pub struct Tray {}

/// `view` with the menu this session can show.
fn shown_here(mut view: TrayView) -> TrayView {
    view.menu.menu_mode = shown_menu_mode(view.menu.menu_mode, is_wayland_session());
    view
}

/// A Wayland client can neither place its windows nor learn where the pointer
/// is, so the Slint menu gives way to the panel's own there.
fn shown_menu_mode(mode: TrayMenuMode, wayland: bool) -> TrayMenuMode {
    match mode {
        TrayMenuMode::Slint if wayland => TrayMenuMode::Native,
        mode => mode,
    }
}

/// Whether the windows of the shell UI would be Wayland windows, decided as
/// winit decides it.
pub(crate) fn is_wayland_session() -> bool {
    cfg!(target_os = "linux")
        && ["WAYLAND_DISPLAY", "WAYLAND_SOCKET"]
            .into_iter()
            .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
}

/// Brings an open Slint menu up to date.
fn refresh_slint_menu<R: Runtime>(app_handle: &AppHandle<R>) {
    // Absent until the composition root has built it, and nothing is open then.
    if let Some(shell_ui) = app_handle.try_state::<ShellUiClient>() {
        shell_ui.refresh();
    }
}

fn open_slint_menu(app_handle: &AppHandle, cursor: PhysicalPosition<f64>) {
    let Some(shell_ui) = app_handle.try_state::<ShellUiClient>() else {
        tracing::warn!("the tray was clicked before its menu was ready");
        return;
    };
    match menu_anchor(app_handle, cursor) {
        Some(anchor) => shell_ui.show_tray_menu(anchor),
        None => tracing::error!("no monitor to show the tray menu on"),
    }
}

/// The place for a menu at `cursor`, on the monitor it is on or else the
/// first one.
fn menu_anchor(app_handle: &AppHandle, cursor: PhysicalPosition<f64>) -> Option<MenuAnchor> {
    let monitors = app_handle.available_monitors().ok()?;
    let pointer = Point {
        x: cursor.x.round() as i32,
        y: cursor.y.round() as i32,
    };
    let area = |monitor: &tauri::Monitor| area(*monitor.position(), *monitor.size());
    let monitor = monitors
        .iter()
        .find(|monitor| area(monitor).contains(pointer))
        .or_else(|| monitors.first())?;
    let work_area = monitor.work_area();
    let usable = work_area.size.width > 0 && work_area.size.height > 0;
    Some(MenuAnchor {
        pointer,
        work_area: if usable {
            self::area(work_area.position, work_area.size)
        } else {
            area(monitor)
        },
        scale: monitor.scale_factor() as f32,
    })
}

/// The place for a toast: on the monitor the pointer is on.
pub(crate) fn toast_place(app_handle: &AppHandle) -> Option<ToastPlace> {
    let anchor = menu_anchor(app_handle, app_handle.cursor_position().ok()?)?;
    Some(ToastPlace {
        work_area: anchor.work_area,
        scale: anchor.scale,
    })
}

fn area(position: PhysicalPosition<i32>, size: tauri::PhysicalSize<u32>) -> Rect {
    Rect {
        x: position.x,
        y: position.y,
        width: size.width as i32,
        height: size.height as i32,
    }
}

pub(crate) fn has_transparent_proxy(core: ClashCore) -> bool {
    cfg!(target_os = "linux") && matches!(core, ClashCore::Mihomo | ClashCore::MihomoAlpha)
}

/// The state the tray icon shows, the most specific one first.
/// `transparent_proxy_shown` says whether this install has the transparent
/// proxy state at all.
fn icon_mode(part: &TrayPartDesired, transparent_proxy_shown: bool) -> TrayIconMode {
    if part.tun {
        TrayIconMode::Tun
    } else if transparent_proxy_shown && part.transparent_proxy {
        TrayIconMode::TransparentProxy
    } else if part.system_proxy {
        TrayIconMode::SystemProxy
    } else {
        TrayIconMode::Normal
    }
}

/// macOS does not offer the black normal cat or automatic black/white
/// switching, so it always uses the white cat.
#[cfg(target_os = "macos")]
fn normal_cat(_tone: TrayNormalIconTone, _bar: BarAppearance) -> NormalCat {
    NormalCat::White
}

/// The bundled normal cat for `tone`, the automatic one standing out from a
/// bar with the `bar` appearance.
#[cfg(not(target_os = "macos"))]
fn normal_cat(tone: TrayNormalIconTone, bar: BarAppearance) -> NormalCat {
    match (tone, bar) {
        (TrayNormalIconTone::White, _) | (TrayNormalIconTone::Auto, BarAppearance::Dark) => {
            NormalCat::White
        }
        (TrayNormalIconTone::Black, _) | (TrayNormalIconTone::Auto, BarAppearance::Light) => {
            NormalCat::Black
        }
    }
}

/// What a click on the tray icon does, besides a menu the system shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrayClickEffect {
    OpenMainWindow,
    OpenWebviewMenu,
    OpenSlintMenu,
    /// The system shows the native menu, or the button does nothing.
    None,
}

/// A right click opens the menu; a left click does what `left_action` says.
fn click_effect(
    button: MouseButton,
    left_action: TrayLeftClickAction,
    menu_mode: TrayMenuMode,
) -> TrayClickEffect {
    let opens_menu = match button {
        MouseButton::Left => left_action == TrayLeftClickAction::OpenMenu,
        MouseButton::Right => true,
        MouseButton::Middle => return TrayClickEffect::None,
    };
    match (opens_menu, menu_mode) {
        (false, _) => TrayClickEffect::OpenMainWindow,
        (true, TrayMenuMode::Webview) => TrayClickEffect::OpenWebviewMenu,
        (true, TrayMenuMode::Slint) => TrayClickEffect::OpenSlintMenu,
        (true, TrayMenuMode::Native) => TrayClickEffect::None,
    }
}

/// Whether the system shows the native menu on a left click too. Linux
/// panels decide this themselves.
fn native_menu_on_left_click(view: &TrayView) -> bool {
    view.menu.menu_mode == TrayMenuMode::Native
        && view.part.left_click_action == TrayLeftClickAction::OpenMenu
}

/// The short status word macOS shows next to the icon, when the text is on.
#[cfg(any(test, target_os = "macos"))]
fn status_word(mode: TrayIconMode, text: bool) -> Option<&'static str> {
    match mode {
        _ if !text => None,
        TrayIconMode::Tun => Some("TUN"),
        TrayIconMode::SystemProxy => Some("SYS"),
        TrayIconMode::Normal | TrayIconMode::TransparentProxy => None,
    }
}

/// Repaints the tray whenever the bar behind it may have turned light or
/// dark, until the returned watch is dropped.
///
/// # Errors
///
/// Fails when the OS refuses the subscription.
pub fn watch_bar_appearance(
    app_handle: AppHandle<tauri::Wry>,
) -> std::io::Result<BarAppearanceWatch> {
    appearance::watch(move || log_err!(Tray::request(&app_handle, TrayWork::PART)))
}

const TRAY_ID: &str = "main-tray";

#[cfg(target_os = "linux")]
const LINUX_TRAY_ID: u16 = 0;

#[inline]
fn get_tray_id<'n>() -> Cow<'n, str> {
    #[cfg(target_os = "linux")]
    {
        Cow::Owned(format!("{}-{}", TRAY_ID, LINUX_TRAY_ID))
    }
    #[cfg(not(target_os = "linux"))]
    {
        Cow::Borrowed(TRAY_ID)
    }
}

// fn dummy_print_submenu<R: Runtime>(submenu: &Submenu<R>) {
//     for item in submenu.items().unwrap() {
//         tracing::debug!("item: {:#?}", item.id());
//         match item {
//             tauri::menu::MenuItemKind::MenuItem(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: MenuItem, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//             tauri::menu::MenuItemKind::Submenu(submenu) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Submenu, text: {:#?}",
//                     submenu.id(),
//                     submenu.text()
//                 );
//                 dummy_print_submenu(&submenu);
//             }
//             tauri::menu::MenuItemKind::Predefined(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Predefined, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//             tauri::menu::MenuItemKind::Check(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Check, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//             tauri::menu::MenuItemKind::Icon(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Icon, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//         }
//     }
// }

// fn dummy_print_menu<R: Runtime>(menu: &Menu<R>) {
//     for item in menu.items().unwrap() {
//         tracing::debug!("item: {:#?}", item.id());
//         match item {
//             tauri::menu::MenuItemKind::MenuItem(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: MenuItem, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//             tauri::menu::MenuItemKind::Submenu(submenu) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Submenu, text: {:#?}",
//                     submenu.id(),
//                     submenu.text()
//                 );
//                 dummy_print_submenu(&submenu);
//             }
//             tauri::menu::MenuItemKind::Predefined(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Predefined, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//             tauri::menu::MenuItemKind::Check(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Check, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//             tauri::menu::MenuItemKind::Icon(item) => {
//                 tracing::debug!(
//                     "item: {:#?}, type: Icon, text: {:#?}",
//                     item.id(),
//                     item.text()
//                 );
//             }
//         }
//     }
// }

impl Tray {
    /// Stores the view that every later build and repaint renders.
    pub fn store_view<R: Runtime>(app_handle: &AppHandle<R>, view: TrayView) {
        match app_handle.try_state::<TrayState<R>>() {
            Some(state) => {
                *state.view.lock() = shown_here(view);
                refresh_slint_menu(app_handle);
            }
            None => tracing::warn!("a tray view arrived before the tray state was seeded"),
        }
    }

    /// Asks for tray work. Any thread may ask, a running step included: the
    /// work merges into the queue, and one drain on the main thread runs it.
    ///
    /// Requests made during a drain only merge work. A request made on an
    /// idle main thread may run the drain inline: Tauri runs the task it
    /// schedules there at once. Nothing is locked by then, and a running drain
    /// keeps the queue scheduled, so a request from inside one never starts
    /// another.
    pub fn request(app_handle: &AppHandle<tauri::Wry>, work: TrayWork) -> tauri::Result<()> {
        let Some(state) = app_handle.try_state::<TrayState<tauri::Wry>>() else {
            tracing::warn!("the tray state is not seeded yet, dropping the tray work");
            return Ok(());
        };
        executor::request(&state.queue, work, || {
            let handle = app_handle.clone();
            app_handle.run_on_main_thread(move || Tray::drain(&handle))
        })
    }

    /// Runs the queued tray work, on the main thread that `request` scheduled
    /// it on.
    fn drain(app_handle: &AppHandle<tauri::Wry>) {
        let Some(state) = app_handle.try_state::<TrayState<tauri::Wry>>() else {
            return;
        };
        executor::drain(
            &state.queue,
            &mut LiveTray {
                app_handle,
                state: state.inner(),
            },
        );
    }

    /// The menu for `view`, with its proxy section apart: that describes the
    /// tray only once the menu is published.
    #[instrument(skip(app_handle))]
    fn tray_menu<R: Runtime>(
        app_handle: &AppHandle<R>,
        view: &TrayView,
    ) -> Result<(Menu<R>, ProxySection)> {
        let version = env!("NYANPASU_VERSION");
        let (menu, section) = MenuBuilder::new(app_handle)
            .text("open_window", t!("tray.dashboard"))
            .text("core_manager", t!("tray.core_manager"))
            .setup_proxies(app_handle, view)?; // Setup the proxies menu
        let mut menu = menu
            .separator()
            .check("rule_mode", t!("tray.rule_mode"))
            .check("global_mode", t!("tray.global_mode"))
            .check("direct_mode", t!("tray.direct_mode"));
        menu = menu
            .separator()
            .check("system_proxy", t!("tray.system_proxy"))
            .check("tun_mode", t!("tray.tun_mode"));
        if has_transparent_proxy(view.menu.core) {
            menu = menu.check("transparent_proxy", t!("tray.transparent_proxy"));
        }
        menu = menu
            .separator()
            .text("copy_env_sh", t!("tray.copy_env.sh"))
            .text("copy_env_cmd", t!("tray.copy_env.cmd"))
            .text("copy_env_ps", t!("tray.copy_env.ps"))
            .item(
                &SubmenuBuilder::new(app_handle, t!("tray.open_dir.menu"))
                    .text("open_app_config_dir", t!("tray.open_dir.app_config_dir"))
                    .text("open_app_data_dir", t!("tray.open_dir.app_data_dir"))
                    .text("open_core_dir", t!("tray.open_dir.core_dir"))
                    .text("open_logs_dir", t!("tray.open_dir.log_dir"))
                    .build()?,
            )
            .item(
                &SubmenuBuilder::new(app_handle, t!("tray.more.menu"))
                    .text("restart_app", t!("tray.more.restart_app"))
                    .text("restart_core", t!("tray.more.restart_core"))
                    .item(
                        &MenuItemBuilder::new(format!("Version {version}"))
                            .id("app_version")
                            .enabled(false)
                            .build(app_handle)?,
                    )
                    .build()?,
            )
            .separator()
            .item(
                &MenuItemBuilder::new(t!("tray.quit"))
                    .id("quit")
                    .accelerator("CmdOrControl+Q")
                    .build(app_handle)?,
            );

        Ok((menu.build()?, section))
    }

    /// Builds the menu for the stored view and publishes it.
    #[instrument(skip(app_handle, state))]
    fn rebuild(app_handle: &AppHandle<tauri::Wry>, state: &TrayState<tauri::Wry>) -> Result<()> {
        let view = *state.view.lock();
        // Built before the live tray is touched, so a failure here leaves the
        // tray, and the record of it, as they were.
        let (menu, section) = match Tray::tray_menu(app_handle, &view) {
            Ok(built) => built,
            Err(error) => {
                state.display.lock().published(Publication::NotStarted);
                return Err(error);
            }
        };
        let mut attached = state.display.lock().attached();
        let published = Tray::attach(app_handle, &view, menu, &mut attached);
        let publication = match (&published, attached) {
            (Ok(()), Some(attached)) => Publication::Complete { attached, section },
            (_, attached) => Publication::Interrupted { attached },
        };
        state.display.lock().published(publication);
        published?;
        tracing::debug!("full update tray finished");
        Ok(())
    }

    /// Puts `menu` on the tray and shows it. `attached` follows the menu
    /// object the icon holds through every step, so a failure part-way still
    /// says which one it holds.
    fn attach(
        app_handle: &AppHandle<tauri::Wry>,
        view: &TrayView,
        menu: Menu<tauri::Wry>,
        attached: &mut Option<Attached<tauri::Wry>>,
    ) -> Result<()> {
        let tray_id = get_tray_id();
        let menu_mode = view.menu.menu_mode;
        let use_native_menu = menu_mode == TrayMenuMode::Native;
        let menu_mode_changed = attached.as_ref().is_some_and(|held| held.mode != menu_mode);
        let tray = if menu_mode_changed {
            tracing::debug!("tray menu mode changed, recreating tray icon");
            let tray = app_handle.remove_tray_by_id(tray_id.as_ref());
            drop(tray);
            *attached = None;
            None
        } else {
            app_handle.tray_by_id(tray_id.as_ref())
        };

        let tray = match tray {
            None => {
                // A part repaint follows every rebuild, with the normal cat
                // for the bar this icon turns out to sit on.
                let icon = icon::tray_icon(
                    &app_handle.state::<nyanpasu_paths::PathResolver>(),
                    icon_mode(&view.part, has_transparent_proxy(view.menu.core)),
                    NormalCat::White,
                );
                let mut builder =
                    TrayIconBuilder::with_id(tray_id).icon(tauri::image::Image::from_bytes(&icon)?);
                if use_native_menu {
                    builder = builder.menu(&menu).on_menu_event(|app, event| {
                        Tray::on_menu_item_event(app, event);
                    });
                }
                let tray = builder
                    .on_tray_icon_event(|tray_icon, event| {
                        Tray::on_system_tray_event(tray_icon, event);
                    })
                    .show_menu_on_left_click(native_menu_on_left_click(view))
                    .build(app_handle)?;
                *attached = Some(Attached {
                    menu,
                    mode: menu_mode,
                });
                tray
            }
            Some(tray) => {
                let native = use_native_menu.then(|| menu.clone());
                tray.set_menu(native)?;
                *attached = Some(Attached {
                    menu,
                    mode: menu_mode,
                });
                tray
            }
        };
        tray.set_visible(true)?;
        Ok(())
    }

    /// Repaints the checkmarks, icon and tooltip from the stored view.
    #[instrument(skip(app_handle, state))]
    fn repaint_part(
        app_handle: &AppHandle<tauri::Wry>,
        state: &TrayState<tauri::Wry>,
    ) -> Result<ControlFlow<()>> {
        let tray = app_handle.tray_by_id(get_tray_id().as_ref());
        let paint = state.display.lock().paint();
        // Checked before the icon is needed, so an icon that is gone gets a
        // rebuild rather than a skipped repaint.
        if executor::needs_rebuild(&paint, tray.is_some()) {
            tracing::debug!("the tray menu is unknown or has no icon, rebuilding it instead");
            Tray::request(app_handle, TrayWork::REBUILD)?;
            return Ok(ControlFlow::Break(()));
        }
        let (Paint::Menu(attached), Some(tray)) = (paint, tray) else {
            // The first build renders the latest view, so a repaint that comes
            // before it has nothing to repaint and nothing to lose.
            tracing::debug!("the tray menu is not built yet, skipping the part refresh");
            return Ok(ControlFlow::Break(()));
        };
        let menu = attached.menu;
        let view = *state.view.lock();
        let mode = view.part.mode;

        #[allow(unused_variables)]
        let (system_proxy, tun_mode, enable_tray_text) =
            (view.part.system_proxy, view.part.tun, view.part.text);

        // Every item here exists in a menu this tray built, so one that is
        // missing or refuses its check leaves the menu unknown.
        let check = |id: &str, checked: bool| {
            menu.get(id)
                .and_then(|item| item.as_check_menuitem()?.set_checked(checked).ok())
                .is_some()
        };
        let mut whole = check("rule_mode", mode == Mode::Rule)
            & check("global_mode", mode == Mode::Global)
            & check("direct_mode", mode == Mode::Direct);
        whole &= check("system_proxy", system_proxy) & check("tun_mode", tun_mode);
        whole &= menu
            .get("tun_mode")
            .and_then(|item| {
                item.as_check_menuitem()?
                    .set_enabled(tun_mode || !view.part.transparent_proxy)
                    .ok()
            })
            .is_some();
        if has_transparent_proxy(view.menu.core) {
            let enabled = view.part.transparent_proxy || (view.part.service_mode && !tun_mode);
            whole &= check("transparent_proxy", view.part.transparent_proxy);
            whole &= menu
                .get("transparent_proxy")
                .and_then(|item| item.as_check_menuitem()?.set_enabled(enabled).ok())
                .is_some();
        }
        let shown = if whole { Shown::Whole } else { Shown::Partly };
        state.display.lock().repainted(None, shown);

        let icon_state = icon_mode(&view.part, has_transparent_proxy(view.menu.core));
        let icon = icon::tray_icon(
            &app_handle.state::<nyanpasu_paths::PathResolver>(),
            icon_state,
            normal_cat(
                view.part.normal_icon_tone,
                appearance::bar_appearance(&tray),
            ),
        );
        let _ = tray.set_icon(Some(tauri::image::Image::from_bytes(&icon)?));
        let _ = tray.set_show_menu_on_left_click(native_menu_on_left_click(&view));
        #[cfg(target_os = "macos")]
        {
            let _ = tray.set_title(status_word(icon_state, enable_tray_text));
        }

        let switch_map = {
            let mut map = std::collections::HashMap::new();
            map.insert(true, t!("tray.proxy_action.enabled"));
            map.insert(false, t!("tray.proxy_action.disabled"));
            map
        };

        let mut tooltip = format!(
            "{}: {}\n{}: {}",
            t!("tray.system_proxy"),
            switch_map[&system_proxy],
            t!("tray.tun_mode"),
            switch_map[&tun_mode]
        );
        if has_transparent_proxy(view.menu.core) {
            tooltip.push_str(&format!(
                "\n{}: {}",
                t!("tray.transparent_proxy"),
                switch_map[&view.part.transparent_proxy]
            ));
        }

        #[cfg(not(target_os = "linux"))]
        {
            let _ = tray.set_tooltip(Some(&tooltip));
        }
        #[cfg(target_os = "linux")]
        {
            // Under ksni, `ToolTip` carries both `title` and `description` (`tooltip`).
            // Put the status text in only one slot so panels do not render it twice.
            if enable_tray_text {
                let _ = tray.set_title(Some(&tooltip));
                let _ = tray.set_tooltip::<&str>(None);
            } else {
                let _ = tray.set_title::<&str>(None);
                let _ = tray.set_tooltip(Some(&tooltip));
            }
        }

        // A partial repaint left the menu unknown, and the next request
        // rebuilds it.
        Ok(match shown {
            Shown::Whole => ControlFlow::Continue(()),
            Shown::Partly => ControlFlow::Break(()),
        })
    }

    /// Tray items and global shortcuts run the same actions, so they go
    /// through one mapping in the facade rather than two parallel ones.
    #[instrument(skip(app_handle, event))]
    pub fn on_menu_item_event(app_handle: &AppHandle, event: MenuEvent) {
        let id = event.id().0.as_str();
        match id {
            "rule_mode" => dispatch_action(app_handle, HotkeyAction::ClashModeRule),
            "global_mode" => dispatch_action(app_handle, HotkeyAction::ClashModeGlobal),
            "direct_mode" => dispatch_action(app_handle, HotkeyAction::ClashModeDirect),

            "open_window" | "core_manager" => {
                let trigger = if id == "core_manager" {
                    EntryTrigger::CoreManager
                } else {
                    EntryTrigger::User
                };
                // Not on the main thread: building a window from a main-thread
                // handler can deadlock on Windows.
                let app_handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    log_err!(first_run::open_app_entry(&app_handle, trigger));
                });
            }
            "system_proxy" => dispatch_action(app_handle, HotkeyAction::ToggleSystemProxy),
            "tun_mode" => dispatch_action(app_handle, HotkeyAction::ToggleTunMode),
            "transparent_proxy" => {
                dispatch_action(app_handle, HotkeyAction::ToggleTransparentProxy)
            }
            "copy_env_sh" => copy_clash_env(app_handle, CopyEnvOption::Shell),
            #[cfg(target_os = "windows")]
            "copy_env_cmd" => copy_clash_env(app_handle, CopyEnvOption::Cmd),
            #[cfg(target_os = "windows")]
            "copy_env_ps" => copy_clash_env(app_handle, CopyEnvOption::Pwsh),
            "open_app_config_dir" => {
                crate::log_err!(ipc::system::os::open_app_config_dir(app_handle.state()))
            }
            "open_app_data_dir" => {
                crate::log_err!(ipc::system::os::open_app_data_dir(app_handle.state()))
            }
            "open_core_dir" => {
                crate::log_err!(ipc::system::core::open_core_dir(app_handle.state()))
            }
            "open_logs_dir" => crate::log_err!(ipc::system::os::open_logs_dir(app_handle.state())),
            "restart_core" => restart_core(app_handle),
            "restart_app" => help::restart_application(app_handle),
            "quit" => {
                help::quit_application(app_handle);
            }
            _ => {
                proxies::on_system_tray_event(app_handle, id);
            }
        }
    }

    pub fn on_system_tray_event(tray_icon: &TrayIcon, event: TrayIconEvent) {
        // A click arrives once on press and once on release; act on release.
        let TrayIconEvent::Click {
            button,
            button_state: MouseButtonState::Up,
            position,
            ..
        } = event
        else {
            return;
        };
        let Some(view) = tray_view(tray_icon.app_handle()) else {
            return;
        };
        let app_handle = tray_icon.app_handle().clone();
        match click_effect(button, view.part.left_click_action, view.menu.menu_mode) {
            TrayClickEffect::OpenMainWindow => {
                tauri::async_runtime::spawn(async move {
                    log_err!(first_run::open_app_entry(&app_handle, EntryTrigger::User));
                });
            }
            TrayClickEffect::OpenWebviewMenu => {
                tauri::async_runtime::spawn(async move {
                    log_err!(
                        show_tray_menu_window(&app_handle, position),
                        "failed to show webview tray menu"
                    );
                });
            }
            TrayClickEffect::OpenSlintMenu => {
                // Not on the main thread, which the monitor query waits for.
                tauri::async_runtime::spawn(async move {
                    open_slint_menu(&app_handle, position);
                });
            }
            TrayClickEffect::None => {}
        }
    }
}

/// The live tray, as the drain runs it on the main thread.
struct LiveTray<'a> {
    app_handle: &'a AppHandle<tauri::Wry>,
    state: &'a TrayState<tauri::Wry>,
}

impl TrayTarget for LiveTray<'_> {
    type Menu = Attached<tauri::Wry>;

    fn observe(&self) -> (Paint<Self::Menu>, bool) {
        let paint = self.state.display.lock().paint();
        let icon = self.app_handle.tray_by_id(get_tray_id().as_ref()).is_some();
        (paint, icon)
    }

    fn run(&mut self, step: Step) -> ControlFlow<()> {
        let ran = match step {
            Step::Rebuild => Tray::rebuild(self.app_handle, self.state).map(ControlFlow::Continue),
            Step::Part => Tray::repaint_part(self.app_handle, self.state),
            Step::Proxies => proxies::repaint_proxies(self.app_handle, self.state),
        };
        ran.unwrap_or_else(|error| {
            tracing::error!(?step, "tray step failed: {error:#}");
            ControlFlow::Break(())
        })
    }
}

/// Copies the proxy environment for the port the facade reports.
fn copy_clash_env(app_handle: &AppHandle, option: CopyEnvOption) {
    let Some(client) = app_handle.try_state::<NyanpasuClient>() else {
        tracing::warn!("the tray copied the proxy env before the client was ready");
        return;
    };
    proxy_env::copy_clash_env(app_handle, client.clash_info().port, &option);
}

/// Restarts the core from the tray menu.
fn restart_core(app_handle: &AppHandle) {
    let Some(client) = app_handle
        .try_state::<NyanpasuClient>()
        .map(|state| state.inner().clone())
    else {
        log::warn!(target: "app", "the core restart fired before the client was ready");
        return;
    };
    // The clash view refresh follows from the effects every core lifecycle
    // command publishes.
    tauri::async_runtime::spawn(async move {
        if let Err(err) = client.reconcile_core().await {
            log::error!(target:"app", "{err:?}");
        }
    });
}

/// Runs a tray item through the facade, the same path a global shortcut takes.
fn dispatch_action(app_handle: &AppHandle, action: HotkeyAction) {
    // A tray click during startup can arrive before the client is managed;
    // dropping it is better than taking the whole app down.
    let Some(client) = app_handle
        .try_state::<NyanpasuClient>()
        .map(|state| state.inner().clone())
    else {
        tracing::warn!(%action, "the tray fired before the client was ready");
        return;
    };
    tauri::async_runtime::spawn(async move {
        if let Err(error) = client.dispatch_hotkey_action(action).await {
            tracing::error!(%error, %action, "tray action failed");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(system_proxy: bool, tun: bool, transparent_proxy: bool) -> TrayPartDesired {
        TrayPartDesired {
            mode: Mode::Rule,
            system_proxy,
            tun,
            transparent_proxy,
            service_mode: true,
            text: false,
            traffic: false,
            left_click_action: TrayLeftClickAction::OpenApp,
            normal_icon_tone: TrayNormalIconTone::Auto,
        }
    }

    #[test]
    fn the_icon_shows_the_most_specific_state() {
        use TrayIconMode::*;
        // (system proxy, TUN, transparent proxy, transparent proxy shown) -> icon
        let cases = [
            ((false, false, false, true), Normal),
            ((true, false, false, true), SystemProxy),
            ((false, true, false, true), Tun),
            ((true, true, true, true), Tun),
            ((false, false, true, true), TransparentProxy),
            ((true, false, true, true), TransparentProxy),
            ((true, false, true, false), SystemProxy),
            ((false, false, true, false), Normal),
        ];
        for ((system_proxy, tun, transparent_proxy, shown), expected) in cases {
            assert_eq!(
                icon_mode(&part(system_proxy, tun, transparent_proxy), shown),
                expected,
                "system proxy {system_proxy}, TUN {tun}, transparent proxy {transparent_proxy}, shown {shown}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_always_uses_the_white_normal_cat() {
        use BarAppearance::{Dark, Light};
        use TrayNormalIconTone::{Auto, Black, White};
        for tone in [Auto, White, Black] {
            for bar in [Dark, Light] {
                assert_eq!(
                    normal_cat(tone, bar),
                    NormalCat::White,
                    "{tone:?} on {bar:?}"
                );
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn the_automatic_normal_cat_stands_out_from_the_bar() {
        use BarAppearance::{Dark, Light};
        use TrayNormalIconTone::{Auto, Black, White};
        let cases = [
            (Auto, Dark, NormalCat::White),
            (Auto, Light, NormalCat::Black),
            (White, Light, NormalCat::White),
            (White, Dark, NormalCat::White),
            (Black, Dark, NormalCat::Black),
            (Black, Light, NormalCat::Black),
        ];
        for (tone, bar, expected) in cases {
            assert_eq!(normal_cat(tone, bar), expected, "{tone:?} on {bar:?}");
        }
    }

    #[test]
    fn a_right_click_opens_the_menu_and_a_left_click_follows_the_setting() {
        use MouseButton::{Left, Middle, Right};
        use TrayClickEffect::{None as Nothing, OpenMainWindow, OpenSlintMenu, OpenWebviewMenu};
        use TrayLeftClickAction::{OpenApp, OpenMenu};
        use TrayMenuMode::{Native, Slint, Webview};
        let cases = [
            (Left, OpenApp, Slint, OpenMainWindow),
            (Left, OpenMenu, Slint, OpenSlintMenu),
            (Right, OpenApp, Slint, OpenSlintMenu),
            (Middle, OpenMenu, Slint, Nothing),
            (Left, OpenApp, Native, OpenMainWindow),
            (Left, OpenApp, Webview, OpenMainWindow),
            (Left, OpenMenu, Native, Nothing),
            (Left, OpenMenu, Webview, OpenWebviewMenu),
            (Right, OpenApp, Native, Nothing),
            (Right, OpenApp, Webview, OpenWebviewMenu),
            (Right, OpenMenu, Native, Nothing),
            (Right, OpenMenu, Webview, OpenWebviewMenu),
            (Middle, OpenMenu, Webview, Nothing),
        ];
        for (button, left_action, menu_mode, expected) in cases {
            assert_eq!(
                click_effect(button, left_action, menu_mode),
                expected,
                "{button:?} click, left {left_action:?}, {menu_mode:?} menu"
            );
        }
    }

    #[test]
    fn only_the_slint_menu_gives_way_on_wayland() {
        use TrayMenuMode::{Native, Slint, Webview};
        assert_eq!(shown_menu_mode(Slint, false), Slint);
        assert_eq!(shown_menu_mode(Slint, true), Native);
        assert_eq!(shown_menu_mode(Webview, true), Webview);
        assert_eq!(shown_menu_mode(Native, true), Native);
    }

    #[test]
    fn macos_shows_a_status_word_for_tun_and_the_system_proxy_only() {
        assert_eq!(status_word(TrayIconMode::Tun, true), Some("TUN"));
        assert_eq!(status_word(TrayIconMode::SystemProxy, true), Some("SYS"));
        assert_eq!(status_word(TrayIconMode::Normal, true), None);
        assert_eq!(status_word(TrayIconMode::Tun, false), None);
        assert_eq!(status_word(TrayIconMode::SystemProxy, false), None);
    }
}
