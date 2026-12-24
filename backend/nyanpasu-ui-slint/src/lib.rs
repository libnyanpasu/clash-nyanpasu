//! Material 3 Expressive components, menus and platform setup shared by the
//! application's native Slint windows.
//!
//! The `.slint` library is in `ui/`. A dependent's build script maps it as a
//! library path, from the `DEP_NYANPASU_UI_SLINT_PROJECT` this crate's build
//! script exports, and its `.slint` files import
//! `{ Button } from "@nyanpasu-ui"`. Every dependent compiles its own copy of
//! the components and so of the `Theme` global; [`apply_theme!`] fills it.

mod font;
#[cfg(feature = "testing")]
mod gallery;
pub mod menu;
pub mod placement;
pub mod platform;
#[cfg(feature = "testing")]
pub mod testing;
mod theme;
pub mod toast;

pub(crate) mod ui {
    slint::include_modules!();
}

pub use font::{configure_fonts, set_font_language};
#[cfg(feature = "testing")]
pub use gallery::Gallery;
pub use nyanpasu_theme::{Appearance, AppearanceMode};
pub use theme::{ThemeTokens, WindowTheme};
