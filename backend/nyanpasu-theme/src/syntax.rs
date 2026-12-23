use nyanpasu_color::{Argb, Hct, Mode, blend};
use serde::{Deserialize, Serialize};

use crate::Theme;

// Hues the Material roles lack, pulled toward the theme's source color.
const GREEN: Argb = Argb::from_rgb(0x4c, 0xaf, 0x50);
const ORANGE: Argb = Argb::from_rgb(0xff, 0x98, 0x00);
const MAX_CHROMA: f64 = 48.0;

/// The colors code is highlighted in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SyntaxColors {
    pub foreground: Argb,
    pub comment: Argb,
    pub keyword: Argb,
    pub function: Argb,
    pub constant: Argb,
    pub string: Argb,
    pub string_expression: Argb,
    pub parameter: Argb,
    pub punctuation: Argb,
    pub link: Argb,
    pub inserted: Argb,
    pub deleted: Argb,
    pub changed: Argb,
}

/// The syntax colors that go with `theme` in `mode`.
#[must_use]
pub fn syntax_colors(theme: &Theme, mode: Mode) -> SyntaxColors {
    let scheme = theme.schemes.for_mode(mode);
    // The tones of the `primary` role, so every syntax color reads alike.
    let tone = match mode {
        Mode::Light => 40.0,
        Mode::Dark => 80.0,
    };
    let harmonized = |color| {
        let color = Hct::from_argb(blend::harmonize(color, theme.source));
        Hct::new(color.hue(), color.chroma().min(MAX_CHROMA), tone).argb()
    };
    let green = harmonized(GREEN);
    let orange = harmonized(ORANGE);

    SyntaxColors {
        foreground: scheme.on_surface,
        comment: scheme.outline,
        keyword: scheme.primary,
        function: scheme.tertiary,
        constant: orange,
        string: green,
        string_expression: green,
        parameter: scheme.secondary,
        punctuation: scheme.on_surface_variant,
        link: scheme.primary,
        inserted: green,
        deleted: scheme.error,
        changed: orange,
    }
}
