use nyanpasu_color::{Argb, ColorScheme, DynamicScheme, Hct, Mode, ThemeSpecVersion, ThemeVariant};
use serde::{Deserialize, Serialize};

use crate::syntax::{SyntaxColors, syntax_colors};

/// The source color to use when the settings follow the system and the host
/// reports no accent color.
pub const DEFAULT_SOURCE: Argb = Argb::from_rgb(0x18, 0x67, 0xc0);

/// The settings a theme is built from.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ThemeOptions {
    /// `None` when the settings follow the system and the host reports no
    /// accent color; the theme then takes [`DEFAULT_SOURCE`].
    pub source: Option<Argb>,
    pub variant: ThemeVariant,
    /// From -1 to 1, with 0 as the standard contrast.
    pub contrast_level: f64,
    pub spec_version: ThemeSpecVersion,
}

impl Default for ThemeOptions {
    fn default() -> Self {
        Self {
            source: None,
            variant: ThemeVariant::default(),
            contrast_level: 0.0,
            spec_version: ThemeSpecVersion::default(),
        }
    }
}

/// The light and dark schemes of a theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Schemes {
    pub light: ColorScheme,
    pub dark: ColorScheme,
}

impl Schemes {
    /// The scheme of `mode`.
    #[must_use]
    pub fn for_mode(&self, mode: Mode) -> &ColorScheme {
        match mode {
            Mode::Light => &self.light,
            Mode::Dark => &self.dark,
        }
    }
}

/// The syntax colors of both modes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SyntaxSchemes {
    pub light: SyntaxColors,
    pub dark: SyntaxColors,
}

/// Every color of the application's theme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Theme {
    /// The color the theme is built from, with the default filled in.
    pub source: Argb,
    pub schemes: Schemes,
    pub syntax: SyntaxSchemes,
}

/// Builds the theme for `options`. The source color's alpha is ignored by
/// the colors and kept in [`Theme::source`].
#[must_use]
pub fn generate(options: &ThemeOptions) -> Theme {
    let source = options.source.unwrap_or(DEFAULT_SOURCE);
    let hct = Hct::from_argb(source);
    let scheme = |mode| {
        DynamicScheme::new(
            hct,
            options.variant,
            mode,
            options.contrast_level,
            options.spec_version,
        )
        .colors()
    };
    let schemes = Schemes {
        light: scheme(Mode::Light),
        dark: scheme(Mode::Dark),
    };
    let syntax = |mode| syntax_colors(source, schemes.for_mode(mode), mode);

    Theme {
        source,
        schemes,
        syntax: SyntaxSchemes {
            light: syntax(Mode::Light),
            dark: syntax(Mode::Dark),
        },
    }
}
