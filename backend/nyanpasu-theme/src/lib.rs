//! The application's theme, computed from a source color.
//!
//! The web UI and native windows share it, so both show the same colors for the
//! same settings.

#[cfg(feature = "image")]
mod image_source;
mod syntax;
mod theme;

#[cfg(feature = "image")]
pub use image_source::{ImageSourceError, source_colors_from_image};
pub use syntax::{SyntaxColors, syntax_colors};
pub use theme::{DEFAULT_SOURCE, Schemes, Theme, ThemeOptions, generate};
