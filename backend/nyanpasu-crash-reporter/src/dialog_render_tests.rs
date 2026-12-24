//! Shares the reporter's headless platform and UI thread.
use std::{cell::RefCell, rc::Rc};

use nyanpasu_material::testing::Snapshot;
use slint::{ComponentHandle as _, language::ColorScheme, platform::WindowEvent};

use crate::{DialogAnswer, DialogText, dialog, ui};

fn text(locale: &str) -> DialogText {
    let path = format!("../tauri/locales/{locale}.json");
    let json: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let get = |section: &str, key: &str| json["dialog"][section][key].as_str().unwrap().to_owned();
    DialogText {
        language: locale.into(),
        heading: get("storage_location", "heading"),
        message: get("storage_location", "unavailable")
            .replace("%{dir}", &get("storage_location", "data_dir"))
            .replace("%{path}", "/run/media/user/移动硬盘/Clash Nyanpasu/data")
            .replace(
                "%{file}",
                "/home/user/.config/clash-nyanpasu/storage-location.yaml",
            ),
        confirm: get("storage_location", "retry"),
        dismiss: get("startup_failure", "exit"),
    }
}

pub(crate) fn render_and_answer() {
    let answers = Rc::new(RefCell::new(Vec::new()));
    for locale in ["en", "zh-cn", "zh-tw", "ja", "ko", "ru"] {
        for (scheme, name) in [(ColorScheme::Light, "light"), (ColorScheme::Dark, "dark")] {
            let window = ui::DialogWindow::new().unwrap();
            dialog::prepare(&window, &text(locale), {
                let answers = answers.clone();
                move |answer| answers.borrow_mut().push(answer)
            });
            window.global::<ui::Palette>().set_color_scheme(scheme);
            window.show().unwrap();
            let size = (window.get_opening_width(), window.get_opening_height());
            assert_eq!(size.0, 400.);
            let snapshot = Snapshot::take(window.window(), size, 1.5);
            snapshot.save(&format!("dialog-{locale}-{name}"));
            let background = snapshot.at(2., 2.);
            // The text stays inside the padding, and the buttons above it.
            assert_eq!(snapshot.marks((377., 400.), (0., size.1), background), 0);
            assert_eq!(
                snapshot.marks((0., 400.), (size.1 - 23., size.1), background),
                0
            );
            window.hide().unwrap();
        }
    }

    let window = ui::DialogWindow::new().unwrap();
    dialog::prepare(&window, &text("en"), {
        let answers = answers.clone();
        move |answer| answers.borrow_mut().push(answer)
    });
    window.show().unwrap();
    for key in [slint::platform::Key::Return, slint::platform::Key::Escape] {
        let text = slint::SharedString::from(key);
        window
            .window()
            .dispatch_event(WindowEvent::KeyPressed { text: text.clone() });
        window
            .window()
            .dispatch_event(WindowEvent::KeyReleased { text });
    }
    window.invoke_confirm();
    window.invoke_dismiss();
    assert_eq!(
        answers.take(),
        [
            DialogAnswer::Confirmed,
            DialogAnswer::Dismissed,
            DialogAnswer::Confirmed,
            DialogAnswer::Dismissed
        ]
    );
    window.hide().unwrap();
}
