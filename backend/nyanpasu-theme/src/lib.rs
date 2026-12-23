//! The application's theme, computed from a source color.
//!
//! The web UI and native windows share it, so both show the same colors for the
//! same settings.

mod syntax;
mod theme;

pub use syntax::{SyntaxColors, syntax_colors};
pub use theme::{DEFAULT_SOURCE, Schemes, Theme, ThemeOptions, generate};
