//! The colors of the application's theme. Frontends ask for them with the
//! settings they show, saved or only previewed; native surfaces show the saved
//! ones.

use nyanpasu_color::Argb;
use nyanpasu_config::application::NyanpasuAppConfig;
use nyanpasu_theme::{HctColor, Theme, ThemeOptions};

use super::NyanpasuClient;

/// The options of the saved theme. The source is `None` when it follows the
/// system, whose accent color the host fills in.
pub fn theme_options(app: &NyanpasuAppConfig) -> ThemeOptions {
    ThemeOptions {
        source: app.theme_color.as_ref().map(|color| {
            let [red, green, blue, _] = color.to_rgba8();
            Argb::from_rgb(red, green, blue)
        }),
        variant: app.theme_variant,
        contrast_level: app.theme_contrast_level,
        spec_version: app.theme_spec_version,
    }
}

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
