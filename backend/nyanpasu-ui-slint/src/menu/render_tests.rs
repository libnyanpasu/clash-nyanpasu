//! Renders the menu windows with the software renderer, without an OS window.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::Duration,
};

use slint::ComponentHandle as _;

use super::{
    ChoiceDetail, DetailTone, Menu, MenuAnchor, MenuEvent, MenuIcon, MenuItem, MenuPage, Segment,
    Tile, TileAccent,
};
use crate::{
    Appearance, AppearanceMode, Gallery, WindowTheme,
    placement::{Point, Rect},
    testing::{Snapshot, install_headless_platform},
    toast::{TOAST_DURATION, Toast, ToastContent, ToastPlace},
    ui,
};

fn action(id: &str, label: &str, icon: MenuIcon) -> MenuItem {
    MenuItem::Action {
        id: id.into(),
        label: label.into(),
        icon,
        keeps_open: false,
        enabled: true,
    }
}

fn tile(id: &str, label: &str, icon: MenuIcon, checked: bool, accent: TileAccent) -> Tile {
    Tile {
        id: id.into(),
        label: label.into(),
        detail: String::new(),
        icon,
        checked,
        enabled: true,
        accent,
    }
}

fn nodes() -> MenuPage {
    let node = |index: usize| MenuItem::Choice {
        enabled: true,
        id: format!("node-{index}"),
        label: match index % 3 {
            0 => format!("香港 {index:02}"),
            1 => format!("東京 さくら {index:02}"),
            _ => format!("서울 {index:02}"),
        },
        selected: index == 20,
        detail: match index % 4 {
            0 => ChoiceDetail::Text {
                text: "62 ms".into(),
                tone: DetailTone::Good,
            },
            1 => ChoiceDetail::Text {
                text: "245 ms".into(),
                tone: DetailTone::Slow,
            },
            2 => ChoiceDetail::Text {
                text: "超时".into(),
                tone: DetailTone::Bad,
            },
            _ => ChoiceDetail::Unknown,
        },
    };
    MenuPage {
        width: 224,
        fixed: vec![
            action("delay", "延迟测试", MenuIcon::DelayTest),
            MenuItem::Separator,
        ],
        scroll: (0..60).map(node).collect(),
    }
}

fn root() -> MenuPage {
    MenuPage {
        width: 272,
        fixed: vec![
            MenuItem::Tiles(vec![
                tile(
                    "system-proxy",
                    "系统代理",
                    MenuIcon::SystemProxy,
                    true,
                    TileAccent::Primary,
                ),
                tile(
                    "tun",
                    "TUN 模式",
                    MenuIcon::Tun,
                    false,
                    TileAccent::Tertiary,
                ),
            ]),
            MenuItem::Segments(
                ["规则", "全局", "直连"]
                    .into_iter()
                    .map(|label| Segment {
                        id: label.into(),
                        label: label.into(),
                        selected: label == "规则",
                    })
                    .collect(),
            ),
            MenuItem::Separator,
            MenuItem::Submenu {
                id: "proxies".into(),
                label: "选择代理".into(),
                icon: MenuIcon::Proxies,
                value: "香港 20 一个非常长的节点名称".into(),
                pinned: true,
                page: nodes(),
            },
            MenuItem::Error("系统代理开启失败".into()),
            action("exit", "退出", MenuIcon::Exit),
        ],
        scroll: Vec::new(),
    }
}

fn toast_shows(theme: &WindowTheme, name: &str, clock: &Cell<Duration>) {
    let toast = Toast::default();
    let content = |label: &str, detail: &str, failed| ToastContent {
        icon: MenuIcon::SystemProxy,
        label: label.into(),
        detail: detail.into(),
        failed,
    };
    let place = ToastPlace {
        work_area: Rect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        },
        scale: 1.5,
    };
    let shot = |file: &str| {
        let window = toast.window();
        let size = (window.get_toast_width(), window.get_toast_height());
        let snapshot = Snapshot::take(window.window(), size, place.scale);
        snapshot.assert_corners_transparent();
        // The last glyphs are inside the pill, left of its end padding.
        let background = snapshot.at(12.0, 28.0);
        assert!(snapshot.marks((size.0 - 60.0, size.0 - 22.0), (14.0, 42.0), background) > 20);
        assert_eq!(
            snapshot.marks((size.0 - 20.0, size.0 - 12.0), (24.0, 32.0), background),
            0
        );
        snapshot.save(&format!("{file}-{name}"));
        size.0
    };

    toast
        .show(theme, &content("系统代理", "已启用", false), place)
        .unwrap();
    let short = shot("toast");
    clock.set(clock.get() + TOAST_DURATION / 2);
    slint::platform::update_timers_and_animations();
    // The next one takes its place, resizes it and gets its full time.
    toast
        .show(theme, &content(&"长".repeat(60), "", true), place)
        .unwrap();
    assert!(shot("toast-failed") > short);
    assert_eq!(toast.window().get_toast_width(), 420.0);
    clock.set(clock.get() + TOAST_DURATION / 2);
    slint::platform::update_timers_and_animations();
    assert!(toast.is_shown());
    clock.set(clock.get() + TOAST_DURATION);
    slint::platform::update_timers_and_animations();
    assert!(!toast.is_shown());
}

/// A menu whose labels are the longest among the languages.
fn long_labels() -> MenuPage {
    MenuPage {
        width: 272,
        fixed: vec![
            MenuItem::Tiles(
                ["Системный прокси", "システムプロキシ"]
                    .into_iter()
                    .map(|label| tile(label, label, MenuIcon::Tun, false, TileAccent::Primary))
                    .collect(),
            ),
            MenuItem::Segments(
                ["Глобальный", "グローバル", "ダイレクト"]
                    .into_iter()
                    .map(|label| Segment {
                        id: label.into(),
                        label: label.into(),
                        selected: false,
                    })
                    .collect(),
            ),
            action("ja", "Clash Nyanpasu を再起動", MenuIcon::None),
            action("ru", "Перезапустить приложение", MenuIcon::None),
        ],
        scroll: Vec::new(),
    }
}

/// A cut label has other glyphs than one with room to spare.
fn long_labels_are_whole(theme: &WindowTheme, name: &str) {
    let menu = Menu::new(theme.clone(), |_| {});
    let draw = |page: MenuPage| {
        let width = f32::from(page.width);
        let work_area = Rect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let anchor = MenuAnchor {
            pointer: Point { x: 100, y: 100 },
            work_area,
            scale: 2.0,
        };
        menu.show(page, anchor).unwrap();
        let window = menu.level(0);
        let size = (width, window.get_panel_height());
        let shot = Snapshot::take(window.window(), size, 2.0);
        // Per tile and per segment, then per action.
        let columns = |count: usize, spacing: f32, inset: f32, y: (f32, f32)| {
            let cell = (width - 20.0 + spacing) / count as f32;
            (0..count)
                .map(|index| {
                    let left = 10.0 + cell * index as f32;
                    let background = shot.at(left + cell / 2.0, y.0);
                    shot.marks((left + inset, left + cell - spacing - 6.0), y, background)
                })
                .collect::<Vec<_>>()
        };
        let marks = [
            columns(2, 8.0, 40.0, (18.0, 54.0)),
            columns(3, 2.0, 6.0, (76.0, 100.0)),
            columns(1, 0.0, 6.0, (112.0, 142.0)),
            columns(1, 0.0, 6.0, (148.0, 178.0)),
        ]
        .concat();
        (shot, marks)
    };
    let (shot, fitted) = draw(long_labels().widened(384));
    shot.save(&format!("menu-long-labels-{name}"));
    let mut roomy = long_labels();
    roomy.width = 600;
    let (_, whole) = draw(roomy);
    for (index, (fitted, whole)) in fitted.iter().zip(&whole).enumerate() {
        assert!(*whole > 100, "label {index} is drawn");
        // The glyphs land on other fractions of a pixel.
        assert!(
            fitted.abs_diff(*whole) * 20 <= *whole,
            "label {index} is cut: {fitted} pixels instead of {whole}"
        );
    }
}

/// One test: the Slint platform is per process and the components belong to
/// the thread that created them.
#[test]
fn menus_cascade_and_render_in_both_modes() {
    let clock = install_headless_platform();

    for (mode, name) in [
        (AppearanceMode::Light, "light"),
        (AppearanceMode::Dark, "dark"),
    ] {
        let theme = WindowTheme::new(&Appearance {
            mode,
            ..Default::default()
        });
        let surface = match mode {
            AppearanceMode::Light => theme.light.surface,
            _ => theme.dark.surface,
        };

        let gallery = Gallery::new(&theme).unwrap();
        Snapshot::take(gallery.window(), (560.0, 400.0), 1.5).save(&format!("gallery-{name}"));

        toast_shows(&theme, name, &clock);
        long_labels_are_whole(&theme, name);

        let events = Rc::new(RefCell::new(Vec::new()));
        let menu = Menu::new(theme, {
            let events = events.clone();
            move |event| events.borrow_mut().push(event)
        });
        for scale in [1.0, 1.5, 2.0] {
            menu.show(
                root(),
                MenuAnchor {
                    pointer: Point { x: 100, y: 100 },
                    work_area: Rect {
                        x: 0,
                        y: 0,
                        width: 1920,
                        height: (700.0 * scale) as i32,
                    },
                    scale,
                },
            )
            .unwrap();
            let shot = |window: &ui::MenuWindow| {
                let size = (window.get_panel_width(), window.get_panel_height());
                (Snapshot::take(window.window(), size, scale), size)
            };
            let window = menu.level(0);
            let (snapshot, _) = shot(&window);
            snapshot.assert_corners_transparent();
            let background = snapshot.at(6.0, 100.0);
            assert_eq!(
                (background.r, background.g, background.b, background.a),
                (surface.red(), surface.green(), surface.blue(), 255)
            );

            // The proxy row opens the node list, which starts at its selection.
            window.invoke_row_activated(3, 0);
            let nodes = menu.level(1);
            assert_eq!(nodes.get_panel_height(), 684.0);
            let (snapshot, (width, height)) = shot(&nodes);
            snapshot.assert_corners_transparent();
            assert!(
                nodes.get_scroll_y() < 0.0,
                "scrolled to the selection: {}",
                nodes.get_scroll_y()
            );
            snapshot.save(&format!("menu-nodes-{name}-{scale}"));
            // The selected row is in the middle of the list, with its check
            // mark on the left and its delay on the right.
            let middle = (height + 6.0 + 45.0 - 6.0) / 2.0;
            let row = (middle - 14.0, middle + 14.0);
            assert!(snapshot.marks((16.0, 36.0), row, background) > 20);
            assert!(snapshot.marks((width - 60.0, width - 14.0), row, background) > 20);

            let (snapshot, _) = shot(&window);
            snapshot.save(&format!("menu-root-{name}-{scale}"));

            assert!(menu.is_open());
            window.invoke_row_activated(0, 1);
            assert!(menu.is_open(), "a tile keeps the menu open");
            nodes.invoke_row_activated(7, 0);
            assert!(!menu.is_open(), "a choice closes it");
            assert_eq!(
                events.take(),
                [
                    MenuEvent::Activated("tun".into()),
                    MenuEvent::Activated("node-5".into()),
                    MenuEvent::Closed,
                ]
            );
        }
    }
}
