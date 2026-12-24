//! What a new window's page is handed before any of its scripts run, so it can
//! paint without asking first. Each item stands in until the page's own query
//! answers, and one that is not at hand without waiting is left out.

use nyanpasu_color::Argb;
use nyanpasu_config::application::{NyanpasuAppConfig, ThemeMode};
use nyanpasu_core::client::{NyanpasuClient, theme_options};
use nyanpasu_theme::{Theme, ThemeOptions};
use serde::Serialize;
use specta::Type;

#[derive(Debug, Serialize, Type)]
pub(crate) struct WindowBoot {
    pub theme: Option<BootTheme>,
}

#[derive(Debug, Serialize, Type)]
pub(crate) struct BootTheme {
    pub mode: ThemeMode,
    pub palette: Theme,
}

impl WindowBoot {
    /// `accent` is the system's accent color, `None` while it is not yet known.
    pub(super) fn new(
        client: &NyanpasuClient,
        app: &NyanpasuAppConfig,
        accent: Option<Option<Argb>>,
    ) -> Self {
        let theme = theme_request(app, accent)
            .and_then(|options| client.generate_themes(&[options]).pop())
            .map(|palette| BootTheme {
                mode: app.theme_mode,
                palette,
            });

        Self { theme }
    }

    /// The script that leaves the data where the page's entry point reads it.
    pub(super) fn script(&self) -> serde_json::Result<String> {
        Ok(format!(
            "window.__NYANPASU_BOOT__ = {};",
            serde_json::to_string(self)?
        ))
    }
}

/// The options of the saved theme, or `None` while it follows an accent color
/// that is not yet known.
fn theme_request(app: &NyanpasuAppConfig, accent: Option<Option<Argb>>) -> Option<ThemeOptions> {
    let mut options = theme_options(app);

    if options.source.is_none() {
        options.source = accent?;
    }

    Some(options)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ACCENT: Argb = Argb::from_rgb(0, 0, 255);

    #[test]
    fn a_saved_color_wins_over_the_accent_color() {
        let app = NyanpasuAppConfig {
            theme_color: Some("#ff0000".parse().unwrap()),
            ..Default::default()
        };
        let red = Some(Argb::from_rgb(255, 0, 0));

        assert_eq!(theme_request(&app, None).unwrap().source, red);
        assert_eq!(theme_request(&app, Some(Some(ACCENT))).unwrap().source, red);
    }

    #[test]
    fn following_the_system_takes_its_accent_color() {
        let app = NyanpasuAppConfig::default();

        assert_eq!(
            theme_request(&app, Some(Some(ACCENT))).unwrap().source,
            Some(ACCENT)
        );
        // A system without one gets the default theme.
        assert_eq!(theme_request(&app, Some(None)).unwrap().source, None);
    }

    #[test]
    fn an_unknown_accent_color_leaves_the_theme_out() {
        assert!(theme_request(&NyanpasuAppConfig::default(), None).is_none());
    }
}
