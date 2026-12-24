//! A short message at the bottom of the screen that never takes the focus.

use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    time::Duration,
};

use i_slint_backend_winit::{EventResult, WinitWindowAccessor as _, winit::event::WindowEvent};
use serde::{Deserialize, Serialize};
use slint::{ComponentHandle as _, PlatformError, Timer, TimerMode};

use crate::{
    WindowTheme, apply_theme,
    menu::MenuIcon,
    placement::{Rect, Size, at_bottom},
    platform::{WindowRole, prevent_activation, with_window_role},
    ui,
};

/// How long a toast stays.
pub const TOAST_DURATION: Duration = Duration::from_secs(2);
/// The logical distance between a toast and the bottom of the work area.
const BOTTOM_MARGIN: f32 = 48.0;

/// What a toast says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToastContent {
    pub icon: MenuIcon,
    pub label: String,
    /// Emphasized text after the label, such as the new state; may be empty.
    pub detail: String,
    pub failed: bool,
}

/// Where a toast appears.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ToastPlace {
    /// The usable area of the monitor, in physical desktop pixels.
    pub work_area: Rect,
    /// The scale factor of that monitor.
    pub scale: f32,
}

/// The toast and its window, which exists only while it shows: only a window's
/// first appearance is sure to leave the focus alone. It belongs to the event
/// loop's thread.
#[derive(Default)]
pub struct Toast {
    window: Rc<RefCell<Option<ui::ToastWindow>>>,
    /// Where the window belongs.
    position: Rc<Cell<slint::PhysicalPosition>>,
    timer: Timer,
}

impl Toast {
    /// Shows `content` for [`TOAST_DURATION`], in place of what still shows.
    pub fn show(
        &self,
        theme: &WindowTheme,
        content: &ToastContent,
        place: ToastPlace,
    ) -> Result<(), PlatformError> {
        let shown = self
            .window
            .borrow()
            .as_ref()
            .map(ui::ToastWindow::clone_strong);
        let window = match &shown {
            Some(window) => window.clone_strong(),
            None => with_window_role(WindowRole::Notification, || {
                let window = ui::ToastWindow::new()?;
                window.window();
                Ok::<_, PlatformError>(window)
            })?,
        };
        apply_theme!(&window, ui, theme);
        window.set_symbol(content.icon.into());
        window.set_label(content.label.as_str().into());
        window.set_detail(content.detail.as_str().into());
        window.set_failed(content.failed);

        let (width, height) = (window.get_toast_width(), window.get_toast_height());
        let physical = |logical: f32| (logical * place.scale).round() as i32;
        let rect = at_bottom(
            Size {
                width: physical(width),
                height: physical(height),
            },
            physical(BOTTOM_MARGIN),
            place.work_area,
        );
        let position = slint::PhysicalPosition::new(rect.x, rect.y);
        self.position.set(position);
        window.window().set_position(position);
        window
            .window()
            .set_size(slint::LogicalSize::new(width, height));
        if shown.is_none() {
            window
                .window()
                .on_winit_window_event(finish_showing(self.position.clone()));
            window.show()?;
            self.window.replace(Some(window));
        }

        let window = self.window.clone();
        self.timer
            .start(TimerMode::SingleShot, TOAST_DURATION, move || hide(&window));
        Ok(())
    }

    pub fn hide(&self) {
        self.timer.stop();
        hide(&self.window);
    }

    pub fn is_shown(&self) -> bool {
        self.window.borrow().is_some()
    }

    #[cfg(all(test, feature = "testing"))]
    pub(crate) fn window(&self) -> ui::ToastWindow {
        self.window.borrow().as_ref().unwrap().clone_strong()
    }
}

impl Drop for Toast {
    fn drop(&mut self) {
        self.hide();
    }
}

/// Finishes showing the window at `belongs`: Slint has winit create it only
/// after `show`, and its first event is the earliest sign of it.
fn finish_showing(
    belongs: Rc<Cell<slint::PhysicalPosition>>,
) -> impl FnMut(&slint::Window, &WindowEvent) -> EventResult {
    let mut is_new = true;
    let mut put_back = false;
    move |window, event| {
        if std::mem::take(&mut is_new) {
            window.with_winit_window(prevent_activation);
        }
        // Some X11 window managers only place a window that is mapped.
        let belongs = belongs.get();
        if let WindowEvent::Moved(position) = event
            && (position.x, position.y) != (belongs.x, belongs.y)
            && !std::mem::replace(&mut put_back, true)
        {
            window.set_position(belongs);
        }
        EventResult::Propagate
    }
}

fn hide(window: &RefCell<Option<ui::ToastWindow>>) {
    if let Some(window) = window.take()
        && let Err(error) = window.hide()
    {
        eprintln!("Failed to hide the toast: {error}");
    }
}
