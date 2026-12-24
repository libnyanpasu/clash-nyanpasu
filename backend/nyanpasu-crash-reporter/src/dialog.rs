//! A question with two answers, for a process that does nothing else.
use std::{cell::Cell, rc::Rc};

use nyanpasu_material::{WindowTheme, apply_theme};
use serde::{Deserialize, Serialize};
use slint::ComponentHandle as _;
use snafu::ResultExt as _;

use crate::{
    CreateWindowSnafu, ReporterError, RunEventLoopSnafu, SelectBackendSnafu, platform, ui,
};

/// Localized text supplied by the host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DialogText {
    /// The language tag of the text, which chooses the form of Han characters.
    pub language: String,
    pub heading: String,
    pub message: String,
    pub confirm: String,
    pub dismiss: String,
}

/// What the user answered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DialogAnswer {
    Confirmed,
    /// The other button, Escape or closing the window.
    Dismissed,
}

/// Blocks until the user answers. Call once per process on its main thread.
///
/// # Errors
/// Returns backend, window construction or event loop failures to the host fallback.
pub fn show_dialog(text: &DialogText) -> Result<DialogAnswer, ReporterError> {
    let opening = Rc::new(Cell::new(None::<slint::Weak<ui::DialogWindow>>));
    platform::select_backend({
        let opening = opening.clone();
        move |event_loop| {
            if let Some(window) = opening.take().and_then(|weak| weak.upgrade()) {
                nyanpasu_slint::centre(
                    window.window(),
                    slint::LogicalSize::new(
                        window.get_opening_width(),
                        window.get_opening_height(),
                    ),
                    event_loop,
                );
            }
        }
    })
    .context(SelectBackendSnafu)?;
    platform::configure_fonts(&text.language);
    let window = ui::DialogWindow::new().context(CreateWindowSnafu)?;
    opening.set(Some(window.as_weak()));
    let answer = Rc::new(Cell::new(DialogAnswer::Dismissed));
    prepare(&window, text, {
        let answer = answer.clone();
        move |given| {
            answer.set(given);
            let _ = slint::quit_event_loop();
        }
    });
    window.run().context(RunEventLoopSnafu)?;
    Ok(answer.get())
}

pub(crate) fn prepare(
    window: &ui::DialogWindow,
    text: &DialogText,
    answer: impl Fn(DialogAnswer) + 'static,
) {
    apply_theme!(window, ui, &WindowTheme::default());
    window.set_heading(text.heading.as_str().into());
    window.set_message(text.message.as_str().into());
    window.set_confirm_label(text.confirm.as_str().into());
    window.set_dismiss_label(text.dismiss.as_str().into());
    let answer = Rc::new(answer);
    window.on_confirm({
        let answer = answer.clone();
        move || answer(DialogAnswer::Confirmed)
    });
    window.on_dismiss(move || answer(DialogAnswer::Dismissed));
}
