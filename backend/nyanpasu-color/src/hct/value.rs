use super::solver;
use crate::{Argb, cam16, color_space};

/// A color seen as hue, chroma and tone. It always denotes an sRGB color, so the
/// chroma read back may be lower than the one asked for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hct {
    hue: f64,
    chroma: f64,
    tone: f64,
    argb: Argb,
}

impl Hct {
    /// The color closest to `hue` (degrees) and `chroma` at exactly `tone`
    /// (`0..=100`) that sRGB can show. Non-finite arguments count as zero.
    #[must_use]
    pub fn new(hue: f64, chroma: f64, tone: f64) -> Self {
        let finite = |value: f64| if value.is_finite() { value } else { 0.0 };
        Self::from_argb(solver::solve(finite(hue), finite(chroma), finite(tone)))
    }

    /// Reads the hue, chroma and tone of a color. Its alpha is ignored.
    #[must_use]
    pub fn from_argb(argb: Argb) -> Self {
        let (hue, chroma) = cam16::hue_and_chroma(argb);
        Self {
            hue,
            chroma,
            tone: color_space::lstar_from_argb(argb),
            argb,
        }
    }

    /// The CAM16 hue in degrees, `0..=360`.
    #[must_use]
    pub fn hue(&self) -> f64 {
        self.hue
    }

    /// The CAM16 chroma: 0 is gray, and the ceiling depends on hue and tone.
    #[must_use]
    pub fn chroma(&self) -> f64 {
        self.chroma
    }

    /// The L* lightness, `0..=100`.
    #[must_use]
    pub fn tone(&self) -> f64 {
        self.tone
    }

    /// The opaque sRGB color these three describe.
    #[must_use]
    pub fn argb(&self) -> Argb {
        self.argb
    }
}

pub(crate) fn is_blue(hue: f64) -> bool {
    (250.0..270.0).contains(&hue)
}

pub(crate) fn is_yellow(hue: f64) -> bool {
    (105.0..125.0).contains(&hue)
}

pub(crate) fn is_cyan(hue: f64) -> bool {
    (170.0..207.0).contains(&hue)
}
