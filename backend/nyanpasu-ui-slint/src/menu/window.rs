use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    rc::{Rc, Weak},
    time::{Duration, Instant},
};

use i_slint_backend_winit::{EventResult, WinitWindowAccessor as _, winit::event::WindowEvent};
use slint::{ComponentHandle as _, Model as _, ModelRc, PlatformError, Timer, TimerMode, VecModel};

use super::{
    cascade::{Input, Key, Spot},
    model::{ChoiceDetail, DetailTone, EntryId, MenuIcon, MenuItem, MenuPage, TileAccent},
    session::{MenuAnchor, MenuSession, Outcome},
};
use crate::{
    WindowTheme, apply_theme,
    placement::{Point, Rect},
    platform::{WindowRole, activate, with_window_role},
    ui,
};

/// How long after a level lost the focus another one may take it before the
/// menu counts as left. Moving the focus between two windows is two events,
/// which X11 can deliver apart.
const FOCUS_GRACE: Duration = Duration::from_millis(50);
/// How long the pointer stays away from a menu that never got the focus, and so
/// cannot notice a click elsewhere, before it closes.
const UNFOCUSED_LINGER: Duration = Duration::from_secs(2);
/// How far back the pointer's direction is measured. A single move is too
/// short to tell where it goes.
const AIM_SPAN: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MenuEvent {
    /// The user chose the entry. The menu closes by itself if the entry says
    /// so, with [`Self::Closed`] following.
    Activated(EntryId),
    /// The menu was open and no longer is.
    Closed,
}

/// A menu and its windows. The windows are created on first use and kept
/// hidden between uses. It belongs to the event loop's thread.
pub struct Menu {
    inner: Rc<Inner>,
}

struct Inner {
    theme: RefCell<WindowTheme>,
    session: RefCell<Option<MenuSession>>,
    windows: RefCell<Vec<Rc<LevelWindow>>>,
    /// Where the pointer was lately, oldest first.
    trail: RefCell<VecDeque<(Instant, Point)>>,
    timer: Timer,
    focus_timer: Timer,
    /// Whether the open menu had the focus at least once. Windows can report
    /// a window as unfocused before it gets the focus.
    had_focus: Cell<bool>,
    on_event: Box<dyn Fn(MenuEvent)>,
}

struct LevelWindow {
    window: ui::MenuWindow,
    fixed: Rc<VecModel<ui::MenuRow>>,
    scroll: Rc<VecModel<ui::MenuRow>>,
    /// What the models were filled from, to leave unchanged rows alone.
    page: RefCell<Rc<MenuPage>>,
    /// Where it is and the scale of its size, as last asked for.
    place: Cell<Option<(Rect, f32)>>,
    /// Whether it takes the focus once winit has created its window.
    takes_focus: Cell<bool>,
    /// Whether it was put back where it belongs since it was shown.
    put_back: Cell<bool>,
    shown: Cell<bool>,
    focused: Cell<bool>,
}

impl Menu {
    /// `on_event` runs on the event loop's thread and may call back into the
    /// menu.
    pub fn new(theme: WindowTheme, on_event: impl Fn(MenuEvent) + 'static) -> Self {
        Self {
            inner: Rc::new(Inner {
                theme: RefCell::new(theme),
                session: RefCell::default(),
                windows: RefCell::default(),
                trail: RefCell::default(),
                timer: Timer::default(),
                focus_timer: Timer::default(),
                had_focus: Cell::new(false),
                on_event: Box::new(on_event),
            }),
        }
    }

    pub fn set_theme(&self, theme: WindowTheme) {
        for level in self.inner.windows.borrow().iter() {
            apply_theme!(&level.window, ui, &theme);
        }
        self.inner.theme.replace(theme);
    }

    /// Opens `page` at `anchor`, replacing a menu that is open.
    pub fn show(&self, page: MenuPage, anchor: MenuAnchor) -> Result<(), PlatformError> {
        self.inner.timer.stop();
        self.inner.focus_timer.stop();
        self.inner.had_focus.set(
            self.inner
                .windows
                .borrow()
                .iter()
                .any(|level| level.shown.get() && level.focused.get()),
        );
        self.inner.trail.borrow_mut().clear();
        self.inner
            .session
            .replace(Some(MenuSession::new(page, anchor)));
        // A level left open by the menu before moves on its own.
        self.inner.sync()?;
        if let Some(root) = self.inner.windows.borrow().first() {
            root.focus();
        }
        Ok(())
    }

    /// Shows a new version of the open menu and keeps the open submenus that
    /// are still in it. Does nothing while the menu is closed.
    pub fn update(&self, page: MenuPage) -> Result<(), PlatformError> {
        {
            let mut session = self.inner.session.borrow_mut();
            let Some(session) = session.as_mut() else {
                return Ok(());
            };
            self.inner.read_scroll(session);
            session.update(page);
        }
        self.inner.sync()
    }

    pub fn close(&self) {
        self.inner.close();
    }

    pub fn is_open(&self) -> bool {
        self.inner.session.borrow().is_some()
    }

    #[cfg(all(test, feature = "testing"))]
    pub(super) fn level(&self, level: usize) -> ui::MenuWindow {
        self.inner.windows.borrow()[level].window.clone_strong()
    }
}

impl Drop for Menu {
    fn drop(&mut self) {
        self.inner.hide_from(0);
    }
}

impl Inner {
    fn close(&self) {
        if self.session.take().is_none() {
            return;
        }
        self.timer.stop();
        self.focus_timer.stop();
        self.hide_from(0);
        (self.on_event)(MenuEvent::Closed);
    }

    fn hide_from(&self, level: usize) {
        // The deepest first, so that the focus never falls back to a level
        // that closes too.
        for level in self.windows.borrow().iter().skip(level).rev() {
            level.hide();
        }
    }

    fn read_scroll(&self, session: &mut MenuSession) {
        for (index, level) in self
            .windows
            .borrow()
            .iter()
            .enumerate()
            .take(session.depth())
        {
            session.set_scrolled(index, -level.window.get_scroll_y());
        }
    }

    fn handle(self: &Rc<Self>, input: Input) {
        let outcomes = {
            let mut session = self.session.borrow_mut();
            let Some(session) = session.as_mut() else {
                return;
            };
            self.read_scroll(session);
            session.handle(input)
        };
        if let Err(error) = self.sync() {
            // The levels that could be shown still work.
            eprintln!("Failed to show a menu level: {error}");
        }
        for outcome in outcomes {
            match outcome {
                Outcome::Activated(id) => (self.on_event)(MenuEvent::Activated(id)),
                Outcome::CloseMenu => self.close(),
                Outcome::StartTimer(delay) => {
                    let inner = Rc::downgrade(self);
                    self.timer.start(TimerMode::SingleShot, delay, move || {
                        if let Some(inner) = inner.upgrade() {
                            inner.handle(Input::TimerElapsed);
                        }
                    });
                }
                Outcome::StopTimer => self.timer.stop(),
            }
        }
    }

    fn hovered(self: &Rc<Self>, level: usize, spot: Spot) {
        let (from, to) = {
            let trail = self.trail.borrow();
            match (trail.front(), trail.back()) {
                (Some((_, from)), Some((_, to))) => (*from, *to),
                _ => return self.handle(still(level, spot)),
            }
        };
        self.handle(Input::Hover {
            level,
            spot,
            from,
            to,
        });
    }

    fn pointer_moved(self: &Rc<Self>, level: usize, x: f64, y: f64) {
        let Some(origin) = self
            .session
            .borrow()
            .as_ref()
            .filter(|session| level < session.depth())
            .map(|session| session.rect(level))
        else {
            return;
        };
        if !self.had_focus.get() {
            self.focus_timer.stop();
        }
        let (has_left_row, is_keyboard) = {
            let mut session = self.session.borrow_mut();
            let session = session.as_mut().expect("the menu is open, as seen above");
            self.read_scroll(session);
            let y = y as f32 / session.scale();
            (session.has_left_row(level, y), session.is_keyboard())
        };
        if has_left_row {
            self.handle(Input::PointerLeft);
        }
        let now = Instant::now();
        let mut trail = self.trail.borrow_mut();
        while trail
            .front()
            .is_some_and(|(at, _)| now.duration_since(*at) > AIM_SPAN)
        {
            trail.pop_front();
        }
        trail.push_back((
            now,
            Point {
                x: origin.x + x as i32,
                y: origin.y + y as i32,
            },
        ));
        drop(trail);
        // Only the highlight of the keyboard reacts to it, and the pointer
        // moves often.
        if is_keyboard {
            self.handle(Input::PointerMoved);
        }
    }

    fn focus_changed(self: &Rc<Self>, level: &LevelWindow, focused: bool) {
        level.focused.set(focused);
        if focused {
            self.had_focus.set(true);
            self.focus_timer.stop();
        } else if self.had_focus.get() {
            self.close_unless_focused(FOCUS_GRACE);
        }
    }

    fn pointer_left(self: &Rc<Self>) {
        self.handle(Input::PointerLeft);
        if !self.had_focus.get() {
            self.close_unless_focused(UNFOCUSED_LINGER);
        }
    }

    fn close_unless_focused(self: &Rc<Self>, delay: Duration) {
        let inner = Rc::downgrade(self);
        self.focus_timer
            .start(TimerMode::SingleShot, delay, move || {
                let Some(inner) = inner.upgrade() else {
                    return;
                };
                let focused = inner
                    .windows
                    .borrow()
                    .iter()
                    .any(|level| level.shown.get() && level.focused.get());
                if !focused {
                    inner.close();
                }
            });
    }

    /// Makes the windows show the session.
    fn sync(self: &Rc<Self>) -> Result<(), PlatformError> {
        let depth = self.session.borrow().as_ref().map_or(0, MenuSession::depth);
        while self.windows.borrow().len() < depth {
            let level = self.create_window()?;
            self.windows.borrow_mut().push(level);
        }
        let windows = self.windows.borrow().clone();

        // The focus goes back to the parent before its submenu disappears;
        // otherwise the system may hand it to another application.
        let loses_focus = windows
            .iter()
            .skip(depth)
            .any(|level| level.shown.get() && level.focused.get());
        if loses_focus && let Some(parent) = depth.checked_sub(1).and_then(|last| windows.get(last))
        {
            parent.focus();
        }
        self.hide_from(depth);

        for (index, level) in windows.iter().enumerate().take(depth) {
            // Setting properties can run Slint callbacks, so the session is
            // only borrowed to read it.
            let view = {
                let session = self.session.borrow();
                let Some(session) = session.as_ref() else {
                    return Ok(());
                };
                LevelView {
                    rect: session.rect(index),
                    scale: session.scale(),
                    scrolled: session.scrolled(index),
                    highlight: session.highlight(index),
                    keyboard: session.is_keyboard(),
                }
            };
            {
                let session = self.session.borrow();
                let Some(session) = session.as_ref() else {
                    return Ok(());
                };
                level.fill(session.page(index));
            }
            level.show(view)?;
        }
        Ok(())
    }

    fn create_window(self: &Rc<Self>) -> Result<Rc<LevelWindow>, PlatformError> {
        let window = with_window_role(WindowRole::Menu, || {
            let window = ui::MenuWindow::new()?;
            window.window();
            Ok::<_, PlatformError>(window)
        })?;
        apply_theme!(&window, ui, &self.theme.borrow());
        let level = Rc::new(LevelWindow {
            fixed: Rc::default(),
            scroll: Rc::default(),
            page: RefCell::default(),
            place: Cell::new(None),
            takes_focus: Cell::new(false),
            put_back: Cell::new(false),
            shown: Cell::new(false),
            focused: Cell::new(false),
            window,
        });
        level
            .window
            .set_fixed_rows(ModelRc::from(level.fixed.clone()));
        level
            .window
            .set_scroll_rows(ModelRc::from(level.scroll.clone()));

        let index = self.windows.borrow().len();
        let inner = Rc::downgrade(self);
        level.window.on_row_hovered({
            let inner = inner.clone();
            move |row, cell| with_spot(&inner, row, cell, |inner, spot| inner.hovered(index, spot))
        });
        level.window.on_row_activated({
            let inner = inner.clone();
            move |row, cell| {
                with_spot(&inner, row, cell, |inner, spot| {
                    inner.handle(Input::Click { level: index, spot });
                });
            }
        });
        level.window.on_key({
            let inner = inner.clone();
            move |text| {
                let (Some(inner), Some(key)) = (inner.upgrade(), key(&text)) else {
                    return false;
                };
                inner.handle(Input::Key(key));
                true
            }
        });
        let weak_level = Rc::downgrade(&level);
        level
            .window
            .window()
            .on_winit_window_event(move |_, event| {
                if let (Some(inner), Some(level)) = (inner.upgrade(), weak_level.upgrade()) {
                    level.settle(event);
                    match event {
                        WindowEvent::Focused(focused) => inner.focus_changed(&level, *focused),
                        WindowEvent::CursorMoved { position, .. } => {
                            inner.pointer_moved(index, position.x, position.y);
                        }
                        WindowEvent::CursorLeft { .. } => inner.pointer_left(),
                        _ => {}
                    }
                }
                EventResult::Propagate
            });
        Ok(level)
    }
}

struct LevelView {
    rect: Rect,
    scale: f32,
    scrolled: f32,
    highlight: Option<Spot>,
    keyboard: bool,
}

impl LevelWindow {
    /// Updates the rows that changed. Replacing them all would end a press
    /// that is on one.
    fn fill(&self, page: &Rc<MenuPage>) {
        // A page holds the pages of all its submenus, which take long to
        // compare.
        if Rc::ptr_eq(&self.page.borrow(), page) {
            return;
        }
        let previous = self.page.replace(page.clone());
        self.window.set_fixed_height(page.fixed_height());
        update_rows(&self.fixed, &previous.fixed, &page.fixed);
        update_rows(&self.scroll, &previous.scroll, &page.scroll);
    }

    fn show(&self, view: LevelView) -> Result<(), PlatformError> {
        let window = &self.window;
        let (width, height) = (
            view.rect.width as f32 / view.scale,
            view.rect.height as f32 / view.scale,
        );
        window.set_panel_width(width);
        window.set_panel_height(height);
        window.set_highlighted_row(index(view.highlight.map(|spot| spot.row)));
        window.set_highlighted_cell(index(view.highlight.map(|spot| spot.cell)));
        window.set_keyboard(view.keyboard);
        window.set_scroll_y(-view.scrolled);

        if self.place.replace(Some((view.rect, view.scale))) != Some((view.rect, view.scale)) {
            window
                .window()
                .set_position(slint::PhysicalPosition::new(view.rect.x, view.rect.y));
            window
                .window()
                .set_size(slint::LogicalSize::new(width, height));
        }
        if !self.shown.get() {
            self.put_back.set(false);
            window.show()?;
            self.shown.set(true);
            window.invoke_take_focus();
        }
        Ok(())
    }

    /// Finishes showing the window: Slint has winit create it only after
    /// `show`, and its first event is the earliest sign of it.
    fn settle(&self, event: &WindowEvent) {
        if !self.shown.get() {
            return;
        }
        if self.takes_focus.take() {
            self.focus();
        }
        // Some X11 window managers only place a window that is mapped.
        if let (WindowEvent::Moved(position), Some((rect, _))) = (event, self.place.get())
            && (position.x, position.y) != (rect.x, rect.y)
            && !self.put_back.replace(true)
        {
            self.window
                .window()
                .set_position(slint::PhysicalPosition::new(rect.x, rect.y));
        }
    }

    fn hide(&self) {
        if self.shown.replace(false) {
            self.focused.set(false);
            self.takes_focus.set(false);
            self.place.set(None);
            if let Err(error) = self.window.hide() {
                eprintln!("Failed to hide a menu level: {error}");
            }
        }
    }

    fn focus(&self) {
        let activated = self.window.window().with_winit_window(activate);
        self.takes_focus.set(activated.is_none());
    }
}

/// A hover without a known movement.
fn still(level: usize, spot: Spot) -> Input {
    let point = Point { x: 0, y: 0 };
    Input::Hover {
        level,
        spot,
        from: point,
        to: point,
    }
}

fn with_spot(inner: &Weak<Inner>, row: i32, cell: i32, act: impl FnOnce(&Rc<Inner>, Spot)) {
    if let (Some(inner), Ok(row), Ok(cell)) =
        (inner.upgrade(), usize::try_from(row), usize::try_from(cell))
    {
        act(&inner, Spot { row, cell });
    }
}

/// A row or cell number as Slint takes it, -1 for none.
fn index(position: Option<usize>) -> i32 {
    position
        .and_then(|position| i32::try_from(position).ok())
        .unwrap_or(-1)
}

fn key(text: &str) -> Option<Key> {
    let is = |key: slint::platform::Key| text == slint::SharedString::from(key).as_str();
    use slint::platform::Key as Slint;
    if is(Slint::UpArrow) {
        Some(Key::Up)
    } else if is(Slint::DownArrow) {
        Some(Key::Down)
    } else if is(Slint::LeftArrow) {
        Some(Key::Left)
    } else if is(Slint::RightArrow) {
        Some(Key::Right)
    } else if is(Slint::Return) || text == " " {
        Some(Key::Enter)
    } else if is(Slint::Escape) {
        Some(Key::Escape)
    } else {
        None
    }
}

fn update_rows(model: &VecModel<ui::MenuRow>, previous: &[MenuItem], next: &[MenuItem]) {
    if previous.len() != next.len() || model.row_count() != next.len() {
        model.set_vec(next.iter().map(menu_row).collect::<Vec<_>>());
        return;
    }
    for (index, (previous, next)) in previous.iter().zip(next).enumerate() {
        if previous != next {
            model.set_row_data(index, menu_row(next));
        }
    }
}

fn menu_row(item: &MenuItem) -> ui::MenuRow {
    let row = ui::MenuRow {
        height: item.height(),
        enabled: true,
        selected: -1,
        ..Default::default()
    };
    match item {
        MenuItem::Separator => ui::MenuRow {
            kind: ui::MenuRowKind::Separator,
            ..row
        },
        MenuItem::Note(text) => ui::MenuRow {
            kind: ui::MenuRowKind::Note,
            label: text.into(),
            ..row
        },
        MenuItem::Error(text) => ui::MenuRow {
            kind: ui::MenuRowKind::Error,
            label: text.into(),
            ..row
        },
        MenuItem::Tiles(tiles) => ui::MenuRow {
            kind: ui::MenuRowKind::Tiles,
            cells: tiles
                .iter()
                .map(|tile| ui::MenuCell {
                    label: tile.label.as_str().into(),
                    detail: tile.detail.as_str().into(),
                    icon: icon_name(tile.icon),
                    checked: tile.checked,
                    enabled: tile.enabled,
                    accent: match tile.accent {
                        TileAccent::Primary => ui::Accent::Primary,
                        TileAccent::Tertiary => ui::Accent::Tertiary,
                    },
                })
                .collect::<Vec<_>>()
                .as_slice()
                .into(),
            ..row
        },
        MenuItem::Segments(segments) => ui::MenuRow {
            kind: ui::MenuRowKind::Segments,
            options: segments
                .iter()
                .map(|segment| segment.label.as_str().into())
                .collect::<Vec<slint::SharedString>>()
                .as_slice()
                .into(),
            selected: index(segments.iter().position(|segment| segment.selected)),
            ..row
        },
        MenuItem::Action {
            label,
            icon,
            enabled,
            ..
        } => ui::MenuRow {
            kind: ui::MenuRowKind::Action,
            label: label.into(),
            icon: icon_name(*icon),
            enabled: *enabled,
            ..row
        },
        MenuItem::Toggle {
            label,
            icon,
            checked,
            enabled,
            ..
        } => ui::MenuRow {
            kind: ui::MenuRowKind::Toggle,
            label: label.into(),
            icon: icon_name(*icon),
            checked: *checked,
            enabled: *enabled,
            ..row
        },
        MenuItem::Choice {
            label,
            selected,
            detail,
            enabled,
            ..
        } => {
            let (value, value_icon, tone) = match detail {
                ChoiceDetail::None => (Default::default(), ui::IconName::None, DetailTone::Muted),
                ChoiceDetail::Unknown => {
                    (Default::default(), ui::IconName::Bolt, DetailTone::Muted)
                }
                ChoiceDetail::Text { text, tone } => (text.into(), ui::IconName::None, *tone),
            };
            ui::MenuRow {
                kind: ui::MenuRowKind::Choice,
                label: label.into(),
                checked: *selected,
                enabled: *enabled,
                value,
                value_icon,
                tone: match tone {
                    DetailTone::Muted => ui::MenuTone::Muted,
                    DetailTone::Good => ui::MenuTone::Good,
                    DetailTone::Slow => ui::MenuTone::Slow,
                    DetailTone::Bad => ui::MenuTone::Bad,
                },
                ..row
            }
        }
        MenuItem::Submenu {
            label,
            icon,
            value,
            pinned,
            ..
        } => ui::MenuRow {
            kind: ui::MenuRowKind::Submenu,
            label: label.into(),
            icon: icon_name(*icon),
            value: value.into(),
            value_icon: if *pinned {
                ui::IconName::Keep
            } else {
                ui::IconName::None
            },
            ..row
        },
    }
}

fn icon_name(icon: MenuIcon) -> ui::IconName {
    match icon {
        MenuIcon::None => ui::IconName::None,
        MenuIcon::Dashboard => ui::IconName::Dashboard,
        MenuIcon::SystemProxy => ui::IconName::NetworkPing,
        MenuIcon::Tun => ui::IconName::SettingsEthernet,
        MenuIcon::TransparentProxy => ui::IconName::AltRoute,
        MenuIcon::Proxies => ui::IconName::Public,
        MenuIcon::Environment => ui::IconName::Terminal,
        MenuIcon::Folder => ui::IconName::FolderCode,
        MenuIcon::Restart => ui::IconName::RestartAlt,
        MenuIcon::Exit => ui::IconName::ExitToApp,
        MenuIcon::DelayTest => ui::IconName::Bolt,
        MenuIcon::Unpin => ui::IconName::KeepOff,
        MenuIcon::Settings => ui::IconName::Tune,
        MenuIcon::Hide => ui::IconName::Close,
        MenuIcon::Shrink => ui::IconName::CloseFullscreen,
        MenuIcon::Expand => ui::IconName::OpenInFull,
    }
}
