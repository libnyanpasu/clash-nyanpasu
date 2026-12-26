use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    sync::mpsc::{self, Receiver, Sender},
    time::Duration,
};

use i_slint_backend_winit::{EventResult, WinitWindowAccessor as _, winit::event::WindowEvent};
use nyanpasu_material::{
    Appearance, WindowTheme, apply_theme,
    menu::{Menu, MenuAnchor, MenuEvent, MenuPage},
    placement::Point,
    platform::{is_wayland, work_area_at},
    set_font_language,
};
use nyanpasu_widget_protocol::{
    Logo, LogoPreset, Message, StatisticMessage, StatisticWidgetStyle, StatisticWidgetVariant,
    WidgetEvent, WidgetInit, WidgetLayout, WidgetProxyState, WidgetText,
    ipc::{self, WidgetEventSender, WidgetReceiver},
};
use slint::{
    ComponentHandle as _, Image, LogicalSize, PhysicalPosition, PlatformError, Rgba8Pixel,
    SharedPixelBuffer,
};
use snafu::ResultExt as _;

use crate::{
    CreateWindowSnafu, RunEventLoopSnafu, SpawnEventThreadSnafu, WidgetError, curve::History,
    format, logo, menu, ui,
};

/// How long the widget may take to close after [`Message::Stop`] before the
/// process exits anyway.
const STOP_GRACE: Duration = Duration::from_secs(5);

type LogoPixels = SharedPixelBuffer<Rgba8Pixel>;

/// Shows the widget `init` describes and what `messages` change about it, sends
/// the user's requests to `events`, and runs the event loop until the
/// application stops the widget or goes away.
pub(crate) fn run(
    init: WidgetInit,
    messages: WidgetReceiver,
    events: WidgetEventSender,
) -> Result<(), WidgetError> {
    let (updates_tx, updates_rx) = mpsc::channel();
    let widget = Widget::new(init, updates_rx, send_events(events)?).context(CreateWindowSnafu)?;

    let weak = widget.window.as_weak();
    ipc::spawn_receiver(messages, move |message| {
        let result = match message {
            Message::Stop => {
                std::thread::spawn(|| {
                    std::thread::sleep(STOP_GRACE);
                    std::process::exit(0);
                });
                // From inside the loop: winit drops a quit sent before it runs.
                slint::invoke_from_event_loop(|| {
                    if let Err(error) = slint::quit_event_loop() {
                        eprintln!("Failed to quit the event loop: {error}");
                    }
                })
            }
            message => {
                // Decoding happens here, off the event loop's thread. The
                // widget outlives the event loop, which outlives this thread's
                // use for it.
                let _ = updates_tx.send(Update::from(message));
                weak.upgrade_in_event_loop(|window| window.invoke_message_queued())
            }
        };
        if let Err(error) = result {
            eprintln!("Failed to hand the message to the event loop: {error}");
        }
    });
    widget.window.run().context(RunEventLoopSnafu)
}

/// Sends events on a thread of their own: the application can take its time to
/// read them, and the event loop must not wait for that.
fn send_events(events: WidgetEventSender) -> Result<Sender<WidgetEvent>, WidgetError> {
    let (queue, queued) = mpsc::channel();
    std::thread::Builder::new()
        .name("widget-events".to_owned())
        .spawn(move || {
            for event in queued {
                if let Err(error) = events.send(&event) {
                    eprintln!("Failed to send {event:?} to the application: {error}");
                    break;
                }
            }
        })
        .context(SpawnEventThreadSnafu)?;
    Ok(queue)
}

/// A message as the event loop's thread takes it.
pub(crate) enum Update {
    Message(Message),
    Logo(LogoSource),
}

pub(crate) enum LogoSource {
    Builtin(LogoPreset),
    Image(LogoPixels),
}

impl From<Message> for Update {
    fn from(message: Message) -> Self {
        match message {
            Message::UpdateLogo(logo) => Self::Logo(logo.into()),
            message => Self::Message(message),
        }
    }
}

impl From<Logo> for LogoSource {
    fn from(logo: Logo) -> Self {
        match logo {
            Logo::Builtin(preset) => Self::Builtin(preset),
            Logo::Image(bytes) => logo::decode(&bytes).map_or_else(
                |error| {
                    eprintln!("Failed to load the logo, showing the bundled one: {error}");
                    Self::Builtin(LogoPreset::Default)
                },
                Self::Image,
            ),
        }
    }
}

/// The widget's window and its menu.
pub(crate) struct Widget {
    pub(crate) window: ui::WidgetWindow,
    menu: Menu,
    shown: RefCell<Shown>,
    /// The scale factor the logo is drawn for.
    logo_scale: Cell<f32>,
    updates: Receiver<Update>,
    events: Sender<WidgetEvent>,
}

/// What the application reported last.
struct Shown {
    layout: WidgetLayout,
    state: WidgetProxyState,
    text: WidgetText,
    history: History,
    /// An image logo as decoded, to rasterize it again at another size.
    logo: Option<LogoPixels>,
    /// Why the last command of the open menu did not take effect.
    failure: Option<String>,
}

impl Widget {
    pub(crate) fn new(
        init: WidgetInit,
        updates: Receiver<Update>,
        events: Sender<WidgetEvent>,
    ) -> Result<Rc<Self>, PlatformError> {
        let window = ui::WidgetWindow::new()?;
        let theme = WindowTheme::new(&init.appearance);
        let widget = Rc::new_cyclic(|widget: &std::rc::Weak<Self>| {
            let widget = widget.clone();
            Self {
                window,
                menu: Menu::new("Clash Nyanpasu Menu", theme, move |event| {
                    if let Some(widget) = widget.upgrade() {
                        widget.on_menu_event(event);
                    }
                }),
                shown: RefCell::new(Shown {
                    layout: init.layout,
                    state: init.state,
                    text: init.text,
                    history: History::default(),
                    logo: None,
                    failure: None,
                }),
                logo_scale: Cell::new(1.0),
                updates,
                events,
            }
        });
        widget.connect();
        apply_theme!(&widget.window, ui, &theme);
        widget.show_text();
        widget.show_state();
        widget.show_statistic(StatisticMessage::default());
        widget.show_layout();
        widget.show_logo(init.logo.into());
        Ok(widget)
    }

    fn connect(self: &Rc<Self>) {
        let widget = Rc::downgrade(self);
        self.window.on_message_queued(move || {
            if let Some(widget) = widget.upgrade() {
                while let Ok(update) = widget.updates.try_recv() {
                    widget.apply(update);
                }
            }
        });
        let widget = Rc::downgrade(self);
        self.window.on_clicked(move || {
            if let Some(widget) = widget.upgrade() {
                widget.request(WidgetEvent::OpenMainWindow);
            }
        });
        let widget = Rc::downgrade(self);
        self.window.on_menu_requested(move |x, y| {
            if let Some(widget) = widget.upgrade() {
                widget.open_menu(x, y);
            }
        });
        let widget = Rc::downgrade(self);
        self.window
            .window()
            .on_winit_window_event(move |window, event| {
                // winit does not report the first scale factor, which Slint
                // learns when the window is created, after the logo was drawn.
                let scale = match event {
                    WindowEvent::ScaleFactorChanged { scale_factor, .. } => *scale_factor as f32,
                    _ => window.scale_factor(),
                };
                if let Some(widget) = widget.upgrade()
                    && widget.logo_scale.get() != scale
                {
                    widget.rasterize_logo(scale);
                }
                EventResult::Propagate
            });
    }

    pub(crate) fn apply(&self, update: Update) {
        match update {
            Update::Logo(logo) => self.show_logo(logo),
            Update::Message(message) => match message {
                Message::UpdateStatistic(statistic) => self.show_statistic(statistic),
                Message::UpdateLayout(layout) => {
                    self.shown.borrow_mut().layout = layout;
                    self.show_layout();
                    self.keep_on_screen();
                    self.update_menu();
                }
                Message::UpdateAppearance(appearance) => self.show_appearance(&appearance),
                Message::UpdateState(state) => {
                    let previous = std::mem::replace(&mut self.shown.borrow_mut().state, state);
                    self.show_state();
                    if (state.system_proxy && !previous.system_proxy)
                        || (state.tun && !previous.tun)
                    {
                        self.window.invoke_celebrate(state.tun && !previous.tun);
                    }
                    self.update_menu();
                }
                Message::UpdateText(text) => {
                    set_font_language(&text.language);
                    self.shown.borrow_mut().text = *text;
                    self.show_text();
                    self.update_menu();
                }
                Message::ActionFailed(reason) => {
                    self.window.invoke_show_failure(reason.as_str().into());
                    if self.menu.is_open() {
                        self.shown.borrow_mut().failure = Some(reason);
                        self.update_menu();
                    }
                }
                // `Init` comes once, before the window; the receiver handles
                // `Stop`, and `Update::from` takes the logo out.
                Message::Init(_) | Message::Stop | Message::UpdateLogo(_) => {}
            },
        }
    }

    fn show_appearance(&self, appearance: &Appearance) {
        let theme = WindowTheme::new(appearance);
        apply_theme!(&self.window, ui, &theme);
        self.menu.set_theme(theme);
    }

    fn show_text(&self) {
        let shown = self.shown.borrow();
        self.window
            .set_open_label(shown.text.open_main_window.as_str().into());
        self.window
            .set_view_reason(shown.text.view_reason.as_str().into());
    }

    fn show_state(&self) {
        let state = self.shown.borrow().state;
        self.window.set_system_proxy(state.system_proxy);
        self.window.set_tun(state.tun);
    }

    fn show_layout(&self) {
        let layout = self.shown.borrow().layout;
        self.window
            .set_large(layout.variant == StatisticWidgetVariant::Large);
        self.window.set_style(match layout.style {
            StatisticWidgetStyle::Numbers => ui::WidgetStyle::Numbers,
            StatisticWidgetStyle::Curve => ui::WidgetStyle::Curve,
            StatisticWidgetStyle::Tinted => ui::WidgetStyle::Tinted,
        });
        self.window.window().set_size(LogicalSize::new(
            self.window.get_layout_width(),
            self.window.get_layout_height(),
        ));
        self.show_curve();
        self.rasterize_logo(self.window.window().scale_factor());
    }

    fn show_statistic(&self, statistic: StatisticMessage) {
        let global = self.window.global::<ui::Statistic>();
        global.set_download_total(format::total(statistic.download_total));
        global.set_upload_total(format::total(statistic.upload_total));
        global.set_download_speed(format::speed(statistic.download_speed));
        global.set_upload_speed(format::speed(statistic.upload_speed));
        self.shown
            .borrow_mut()
            .history
            .push(statistic.download_speed);
        self.show_curve();
    }

    fn show_curve(&self) {
        let height = self.window.get_curve_height();
        if height == 0.0 {
            return;
        }
        let paths = self
            .shown
            .borrow()
            .history
            .paths(self.window.get_layout_width(), height);
        let global = self.window.global::<ui::Statistic>();
        global.set_curve_line(paths.line.into());
        global.set_curve_area(paths.area.into());
    }

    fn show_logo(&self, logo: LogoSource) {
        let global = self.window.global::<ui::Statistic>();
        match logo {
            LogoSource::Builtin(preset) => {
                global.set_logo(match preset {
                    LogoPreset::Default => ui::LogoPreset::Default,
                    LogoPreset::System => ui::LogoPreset::System,
                    LogoPreset::Tun => ui::LogoPreset::Tun,
                });
                global.set_logo_image_shown(false);
                // Releases the pixels of an image shown before.
                global.set_logo_image(Image::default());
                self.shown.borrow_mut().logo = None;
            }
            LogoSource::Image(pixels) => {
                self.shown.borrow_mut().logo = Some(pixels);
                self.rasterize_logo(self.window.window().scale_factor());
                global.set_logo_image_shown(true);
            }
        }
    }

    /// Draws an image logo at the physical size of its place in the layout, so
    /// Slint never scales it.
    fn rasterize_logo(&self, scale_factor: f32) {
        self.logo_scale.set(scale_factor);
        let size = (self.window.get_logo_size() * scale_factor).round() as u32;
        if size == 0 {
            return;
        }
        if let Some(pixels) = &self.shown.borrow().logo {
            self.window
                .global::<ui::Statistic>()
                .set_logo_image(Image::from_rgba8_premultiplied(logo::rasterize(
                    pixels, size,
                )));
        }
    }

    /// Moves the window back where a layout that is larger than the one before
    /// reaches over the edge of the screen.
    fn keep_on_screen(&self) {
        let window = self.window.window();
        let position = window.position();
        let corner = Point {
            x: position.x,
            y: position.y,
        };
        let area = window
            .with_winit_window(|window| {
                (!is_wayland(window))
                    .then(|| work_area_at(window, corner))
                    .flatten()
            })
            .flatten();
        let Some((area, scale)) = area else {
            return;
        };
        let length = |logical: f32| (logical * scale).ceil() as i32;
        let x = position
            .x
            .min(area.right() - length(self.window.get_layout_width()));
        let y = position
            .y
            .min(area.bottom() - length(self.window.get_layout_height()));
        if (x, y) != (position.x, position.y) {
            window.set_position(PhysicalPosition::new(x, y));
        }
    }

    fn menu_page(&self) -> MenuPage {
        let shown = self.shown.borrow();
        menu::page(
            &shown.text,
            shown.state,
            shown.layout.variant,
            shown.failure.as_deref(),
        )
    }

    /// Opens the menu at a point in the window. Not on Wayland, where the
    /// compositor would put it anywhere.
    fn open_menu(&self, x: f32, y: f32) {
        let window = self.window.window();
        let position = window.position();
        let scale = window.scale_factor();
        let pointer = Point {
            x: position.x + (x * scale) as i32,
            y: position.y + (y * scale) as i32,
        };
        let area = window
            .with_winit_window(|window| {
                (!is_wayland(window))
                    .then(|| work_area_at(window, pointer))
                    .flatten()
            })
            .flatten();
        let Some((work_area, scale)) = area else {
            return;
        };
        self.shown.borrow_mut().failure = None;
        let anchor = MenuAnchor {
            pointer,
            work_area,
            scale,
        };
        if let Err(error) = self.menu.show(self.menu_page(), anchor) {
            eprintln!("Failed to show the menu: {error}");
        }
    }

    fn update_menu(&self) {
        if let Err(error) = self.menu.update(self.menu_page()) {
            eprintln!("Failed to update the menu: {error}");
        }
    }

    fn on_menu_event(&self, event: MenuEvent) {
        match event {
            MenuEvent::Activated(id) => {
                if let Some(event) = menu::event(&id) {
                    self.request(event);
                }
            }
            MenuEvent::Closed => {}
        }
    }

    fn request(&self, event: WidgetEvent) {
        // Here rather than on the next state: that one can arrive after the
        // failure of the very command that changed it.
        self.window.invoke_clear_failure();
        if self.shown.borrow_mut().failure.take().is_some() {
            self.update_menu();
        }
        // The sending thread is gone only once the application is, and then
        // the widget is about to stop as well.
        let _ = self.events.send(event);
    }
}
