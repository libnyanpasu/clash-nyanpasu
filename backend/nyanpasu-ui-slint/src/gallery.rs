use slint::{ComponentHandle as _, PlatformError};

use crate::{WindowTheme, apply_theme, ui};

/// A window with every component of the library.
pub struct Gallery(ui::Gallery);

impl Gallery {
    pub fn new(theme: &WindowTheme) -> Result<Self, PlatformError> {
        let window = ui::Gallery::new()?;
        apply_theme!(&window, ui, theme);
        Ok(Self(window))
    }

    pub fn window(&self) -> &slint::Window {
        self.0.window()
    }

    pub fn run(&self) -> Result<(), PlatformError> {
        self.0.run()
    }
}
