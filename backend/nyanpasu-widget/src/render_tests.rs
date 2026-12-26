//! Renders every layout with the software renderer, without an OS window.

use std::{cell::Cell, rc::Rc, sync::mpsc, time::Duration};

use nyanpasu_material::{
    Appearance, AppearanceMode, WindowTheme,
    testing::{Snapshot, install_headless_platform},
};
use nyanpasu_widget_protocol::{
    Logo, LogoPreset, Message, StatisticMessage, StatisticWidgetStyle, StatisticWidgetVariant,
    WidgetEvent, WidgetInit, WidgetLayout, WidgetProxyState, WidgetText,
};
use slint::{
    ComponentHandle as _, LogicalPosition, Rgba8Pixel, SharedPixelBuffer,
    platform::{PointerEventButton, WindowEvent, update_timers_and_animations},
};

use crate::{
    app::{Update, Widget},
    logo,
};

const VARIANTS: [StatisticWidgetVariant; 2] =
    [StatisticWidgetVariant::Large, StatisticWidgetVariant::Small];
const STYLES: [StatisticWidgetStyle; 3] = [
    StatisticWidgetStyle::Numbers,
    StatisticWidgetStyle::Curve,
    StatisticWidgetStyle::Tinted,
];
const SCALES: [f32; 3] = [1.0, 1.5, 2.0];

const NEUTRAL: WidgetProxyState = WidgetProxyState {
    system_proxy: false,
    tun: false,
    mode: nyanpasu_widget_protocol::ProxyMode::Rule,
};

fn appearance(mode: AppearanceMode) -> Appearance {
    Appearance {
        mode,
        ..Appearance::default()
    }
}

fn text() -> WidgetText {
    WidgetText {
        language: "zh-cn".to_owned(),
        open_main_window: "打开主界面".to_owned(),
        view_reason: "点击查看原因".to_owned(),
        ..WidgetText::default()
    }
}

/// An image without padding, so that a circle has to be cut out of it.
fn image_logo() -> Vec<u8> {
    let data: Vec<u8> = (0..192u32 * 192)
        .flat_map(|index| [if index / 6 % 2 == 0 { 230 } else { 40 }, 90, 160, 255])
        .collect();
    let mut png = Vec::new();
    let mut encoder = png::Encoder::new(&mut png, 192, 192);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(&data)
        .unwrap();
    png
}

struct Fixture {
    clock: Rc<Cell<Duration>>,
    widget: Rc<Widget>,
    events: mpsc::Receiver<WidgetEvent>,
    _updates: mpsc::Sender<Update>,
}

impl Fixture {
    fn new(clock: Rc<Cell<Duration>>) -> Self {
        let (updates, updates_rx) = mpsc::channel();
        let (events_tx, events) = mpsc::channel();
        let init = WidgetInit {
            layout: WidgetLayout {
                variant: StatisticWidgetVariant::Large,
                style: StatisticWidgetStyle::Numbers,
            },
            appearance: Appearance::default(),
            state: NEUTRAL,
            text: text(),
            logo: Logo::default(),
        };
        Self {
            clock,
            widget: Widget::new(init, updates_rx, events_tx).unwrap(),
            events,
            _updates: updates,
        }
    }

    fn send(&self, message: Message) {
        self.widget.apply(Update::from(message));
    }

    fn sample(&self, download: u64, upload: u64) {
        self.send(Message::UpdateStatistic(StatisticMessage {
            download_total: download,
            upload_total: upload,
            download_speed: download,
            upload_speed: upload,
        }));
    }

    fn size(&self) -> (f32, f32) {
        (
            self.widget.window.get_layout_width(),
            self.widget.window.get_layout_height(),
        )
    }

    /// What the window looks like once its animations are over.
    fn settled(&self, scale: f32) -> Snapshot {
        self.after(Duration::from_secs(1), scale)
    }

    /// What it looks like `time` after the frame that shows the latest change,
    /// which is where animations start.
    fn after(&self, time: Duration, scale: f32) -> Snapshot {
        let window = self.widget.window.window();
        Snapshot::take(window, self.size(), scale);
        self.advance(time);
        Snapshot::take(window, self.size(), scale)
    }

    fn advance(&self, time: Duration) {
        self.clock.set(self.clock.get() + time);
        update_timers_and_animations();
    }

    fn press(&self, x: f32, y: f32, button: PointerEventButton) {
        self.dispatch(WindowEvent::PointerPressed {
            position: LogicalPosition::new(x, y),
            button,
        });
    }

    fn release(&self, x: f32, y: f32, button: PointerEventButton) {
        self.dispatch(WindowEvent::PointerReleased {
            position: LogicalPosition::new(x, y),
            button,
        });
    }

    fn dispatch(&self, event: WindowEvent) {
        self.widget.window.window().dispatch_event(event);
    }
}

fn near(actual: Rgba8Pixel, expected: slint::Color) -> bool {
    let expected = expected.to_argb_u8();
    actual.r.abs_diff(expected.red) <= 2
        && actual.g.abs_diff(expected.green) <= 2
        && actual.b.abs_diff(expected.blue) <= 2
        && actual.a.abs_diff(expected.alpha) <= 2
}

/// One test: the Slint platform is per process and the components belong to
/// the thread that created them.
#[test]
fn the_widget_shows_every_layout_and_answers_the_pointer() {
    let fixture = Fixture::new(install_headless_platform());

    every_layout_fits_and_takes_the_theme(&fixture);
    a_tinted_surface_shows_the_proxy_state(&fixture);
    an_image_logo_is_a_circle_and_not_scaled(&fixture);
    a_failure_replaces_the_values_for_a_while(&fixture);
    clicks_open_the_application(&fixture);
}

fn every_layout_fits_and_takes_the_theme(fixture: &Fixture) {
    for mode in [AppearanceMode::Light, AppearanceMode::Dark] {
        let appearance = appearance(mode);
        fixture.send(Message::UpdateAppearance(appearance));
        let theme = WindowTheme::new(&appearance);
        let tokens = if mode == AppearanceMode::Light {
            theme.light
        } else {
            theme.dark
        };
        for style in STYLES {
            for variant in VARIANTS {
                fixture.send(Message::UpdateLayout(WidgetLayout { variant, style }));
                for step in 0..60u64 {
                    fixture.sample(step * step * 7_000 % 9_000_000, 2_000_000);
                }
                fixture.sample(12_300_000, 1_240_000);
                for scale in SCALES {
                    let name = format!("{style:?}-{variant:?} {mode:?} at {scale}");
                    let shot = fixture.settled(scale);
                    shot.save(&format!("widget-{style:?}-{variant:?}-{mode:?}-{scale}"));
                    shot.assert_corners_transparent();
                    // The left edge between the border and the content.
                    let (_, height) = fixture.size();
                    let surface = shot.at(4.0, height / 2.0);
                    assert!(near(surface, tokens.card), "{name}: {surface:?}");
                }
                // Digits differ in width.
                for digit in 0..=9 {
                    for exponent in [100_000, 1_000_000, 10_000_000] {
                        let widest = 111 * digit.max(1) * exponent / 100;
                        fixture.sample(widest, widest);
                        update_timers_and_animations();
                        assert!(
                            fixture.widget.window.get_values_fit(),
                            "{style:?}-{variant:?} cuts off {widest}"
                        );
                    }
                }
            }
        }
    }
}

fn a_tinted_surface_shows_the_proxy_state(fixture: &Fixture) {
    let theme = WindowTheme::new(&appearance(AppearanceMode::Dark)).dark;
    for variant in VARIANTS {
        fixture.send(Message::UpdateLayout(WidgetLayout {
            variant,
            style: StatisticWidgetStyle::Tinted,
        }));
        for (system_proxy, tun, expected) in [
            (true, false, theme.primary),
            (true, true, theme.tertiary),
            (false, true, theme.tertiary),
            (false, false, theme.card),
        ] {
            fixture.send(Message::UpdateState(WidgetProxyState {
                system_proxy,
                tun,
                ..NEUTRAL
            }));
            let shot = fixture.settled(2.0);
            shot.save(&format!("widget-state-{variant:?}-{system_proxy}-{tun}"));
            let (_, height) = fixture.size();
            let surface = shot.at(4.0, height / 2.0);
            assert!(
                near(surface, expected),
                "{variant:?} with system proxy {system_proxy} and TUN {tun}: {surface:?}"
            );
        }
    }
}

fn an_image_logo_is_a_circle_and_not_scaled(fixture: &Fixture) {
    fixture.send(Message::UpdateLayout(WidgetLayout {
        variant: StatisticWidgetVariant::Large,
        style: StatisticWidgetStyle::Numbers,
    }));
    // The widget rasterizes for the scale factor the window has.
    fixture.settled(1.0);
    let png = image_logo();
    fixture.send(Message::UpdateLogo(Logo::Image(png.clone())));
    let source = logo::decode(&png).unwrap();
    let shot = fixture.settled(1.0);
    shot.save("widget-image-logo");
    let reference = logo::rasterize(&source, 34);
    // The logo's box is at (14, 13). Compare what is well inside the circle;
    // the clip layer rounds each blend, while scaling would mix the stripes.
    for (x, y) in [(17, 17), (8, 17), (26, 12), (17, 28)] {
        let expected = pixel(&reference, x, y);
        let actual = shot.at(14.0 + x as f32, 13.0 + y as f32);
        assert!(
            actual.r.abs_diff(expected.r) <= 4 && actual.g.abs_diff(expected.g) <= 4,
            "({x}, {y}): {actual:?} instead of {expected:?}"
        );
    }
    let theme = WindowTheme::new(&appearance(AppearanceMode::Dark)).dark;
    assert!(
        near(shot.at(15.0, 14.0), theme.card),
        "the corner is cut off"
    );
    fixture.send(Message::UpdateLogo(Logo::Builtin(LogoPreset::Tun)));
}

fn pixel(image: &SharedPixelBuffer<Rgba8Pixel>, x: u32, y: u32) -> Rgba8Pixel {
    image.as_slice()[(y * image.width() + x) as usize]
}

fn a_failure_replaces_the_values_for_a_while(fixture: &Fixture) {
    for style in STYLES {
        for variant in VARIANTS {
            fixture.send(Message::UpdateLayout(WidgetLayout { variant, style }));
            fixture.send(Message::ActionFailed(
                "システムプロキシを切り替えられませんでした".to_owned(),
            ));
            fixture
                .settled(2.0)
                .save(&format!("widget-failure-{style:?}-{variant:?}"));
        }
    }
    fixture.send(Message::UpdateLayout(WidgetLayout {
        variant: StatisticWidgetVariant::Large,
        style: StatisticWidgetStyle::Numbers,
    }));
    // The bundled font draws this one; the system may have none for Chinese.
    fixture.send(Message::ActionFailed(
        "The system proxy did not take effect".to_owned(),
    ));
    let shot = fixture.settled(2.0);
    shot.save("widget-failure");
    let theme = WindowTheme::new(&appearance(AppearanceMode::Dark)).dark;
    let error = theme.error.to_argb_u8();
    let red = shot
        .pixels()
        .as_slice()
        .iter()
        .filter(|pixel| pixel.r.abs_diff(error.red) < 8 && pixel.b.abs_diff(error.blue) < 8)
        .count();
    assert!(red > 100, "the reason is in the error color: {red} pixels");
    // A second failure stays as long as the first would have.
    fixture.advance(Duration::from_secs(3));
    fixture.send(Message::ActionFailed("again".to_owned()));
    fixture.advance(Duration::from_secs(3));
    assert_eq!(fixture.widget.window.get_failure(), "again");
    // The change the failed command committed may be reported after it.
    fixture.send(Message::UpdateState(WidgetProxyState::default()));
    assert_eq!(fixture.widget.window.get_failure(), "again");
    fixture.advance(Duration::from_secs(4));
    assert_eq!(fixture.widget.window.get_failure(), "");
}

fn clicks_open_the_application(fixture: &Fixture) {
    fixture.press(100.0, 30.0, PointerEventButton::Left);
    fixture
        .after(Duration::from_millis(150), 2.0)
        .save("widget-pressed");
    assert!(
        fixture.events.try_recv().is_err(),
        "nothing before the release"
    );
    fixture.release(100.0, 30.0, PointerEventButton::Left);
    assert_eq!(fixture.events.try_recv(), Ok(WidgetEvent::OpenMainWindow));
    // Without a monitor there is nowhere to put the menu; the right button
    // still does not count as a click.
    fixture.press(100.0, 30.0, PointerEventButton::Right);
    fixture.release(100.0, 30.0, PointerEventButton::Right);
    assert!(fixture.events.try_recv().is_err());
}
