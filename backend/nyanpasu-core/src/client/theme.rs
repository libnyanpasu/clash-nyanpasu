//! The colors of the application's theme. Frontends ask for them with the
//! settings they show, saved or only previewed, so nothing here reads the
//! settings.

use nyanpasu_color::Argb;
use nyanpasu_theme::{HctColor, Theme, ThemeOptions};

use super::NyanpasuClient;

impl NyanpasuClient {
    /// One theme for each of `options`, in order.
    pub fn generate_themes(&self, options: &[ThemeOptions]) -> Vec<Theme> {
        options.iter().map(nyanpasu_theme::generate).collect()
    }

    /// The color picker channels of `color`.
    pub fn hct_color(&self, color: Argb) -> HctColor {
        nyanpasu_theme::hct_of(color)
    }

    /// The color of each of `channels`, in order.
    pub fn colors_from_hct(&self, channels: &[HctColor]) -> Vec<Argb> {
        channels
            .iter()
            .copied()
            .map(nyanpasu_theme::argb_of)
            .collect()
    }
}
