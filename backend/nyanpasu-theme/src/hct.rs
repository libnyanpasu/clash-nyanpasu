//! The HCT channels a color picker edits.

use nyanpasu_color::{Argb, Hct};
use serde::{Deserialize, Serialize};

/// A color by hue (degrees), chroma and tone (`0..=100`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct HctColor {
    pub hue: f64,
    pub chroma: f64,
    pub tone: f64,
}

/// The channels of `argb`. Its alpha is ignored.
#[must_use]
pub fn hct_of(argb: Argb) -> HctColor {
    let hct = Hct::from_argb(argb);
    HctColor {
        hue: hct.hue(),
        chroma: hct.chroma(),
        tone: hct.tone(),
    }
}

/// The opaque sRGB color closest to `color`, keeping its tone.
#[must_use]
pub fn argb_of(color: HctColor) -> Argb {
    Hct::new(color.hue, color.chroma, color.tone).argb()
}
