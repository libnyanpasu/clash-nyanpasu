use serde::{Deserialize, Serialize};

use crate::ThemeOptions;

/// Whether a window is light or dark.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AppearanceMode {
    /// Follows the system, which the window itself watches.
    #[default]
    System,
    Light,
    Dark,
}

/// What the application tells a native window about its looks: the theme
/// settings, from which the window computes the same colors as the web UI, and
/// the mode.
#[derive(Debug, Default, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Appearance {
    pub options: ThemeOptions,
    pub mode: AppearanceMode,
}
