use std::{cell::Cell, fmt};

use strum::VariantArray as _;

use super::{color, color::DynamicColor, palettes};
use crate::{Argb, ColorScheme, Hct, Mode, Role, ThemeSpecVersion, ThemeVariant};

/// The palettes and settings that decide the color of every role.
#[derive(Debug, Clone)]
pub struct DynamicScheme {
    pub(super) source: Hct,
    pub(super) variant: ThemeVariant,
    pub(super) mode: Mode,
    pub(super) contrast_level: f64,
    pub(super) spec_version: ThemeSpecVersion,
    pub(super) palettes: palettes::Palettes,
    /// Must start empty in a copy with other settings.
    pub(super) resolved: Resolved,
}

/// What the roles of a scheme have resolved to so far. A role is built from
/// other roles, over and over without this.
#[derive(Clone)]
pub(super) struct Resolved {
    pub colors: [Cell<Option<DynamicColor>>; Role::VARIANTS.len()],
    pub tones: [Cell<Option<f64>>; Role::VARIANTS.len()],
}

impl Default for Resolved {
    fn default() -> Self {
        Self {
            colors: [const { Cell::new(None) }; Role::VARIANTS.len()],
            tones: [const { Cell::new(None) }; Role::VARIANTS.len()],
        }
    }
}

impl fmt::Debug for Resolved {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Resolved")
    }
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
            resolved: Resolved::default(),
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
