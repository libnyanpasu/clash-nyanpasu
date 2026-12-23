use super::{color, palettes};
use crate::{Argb, ColorScheme, Hct, Mode, Role, ThemeSpecVersion, ThemeVariant};

/// The palettes and settings that decide the color of every role.
#[derive(Debug, Clone, Copy)]
pub struct DynamicScheme {
    pub(super) source: Hct,
    pub(super) variant: ThemeVariant,
    pub(super) mode: Mode,
    pub(super) contrast_level: f64,
    pub(super) spec_version: ThemeSpecVersion,
    pub(super) palettes: palettes::Palettes,
}

impl DynamicScheme {
    /// A scheme from one source color. `contrast_level` runs from -1 to 1 with 0
    /// as the standard contrast; a non-finite value counts as 0.
    ///
    /// Only the tonal spot, neutral, vibrant and expressive variants have a 2025
    /// specification; the others follow the 2021 one.
    #[must_use]
    pub fn new(
        source: Hct,
        variant: ThemeVariant,
        mode: Mode,
        contrast_level: f64,
        spec_version: ThemeSpecVersion,
    ) -> Self {
        let spec_version = match variant {
            ThemeVariant::TonalSpot
            | ThemeVariant::Neutral
            | ThemeVariant::Vibrant
            | ThemeVariant::Expressive => spec_version,
            _ => ThemeSpecVersion::V2021,
        };
        Self {
            source,
            variant,
            mode,
            contrast_level: if contrast_level.is_finite() {
                contrast_level
            } else {
                0.0
            },
            spec_version,
            palettes: palettes::Palettes::new(source, variant, mode, spec_version),
        }
    }

    /// The color of one role.
    #[must_use]
    pub fn argb(&self, role: Role) -> Argb {
        color::argb(role, self)
    }

    /// The colors of every role.
    #[must_use]
    pub fn colors(&self) -> ColorScheme {
        ColorScheme::from_fn(|role| self.argb(role))
    }

    pub(super) fn is_dark(&self) -> bool {
        self.mode == Mode::Dark
    }
}
