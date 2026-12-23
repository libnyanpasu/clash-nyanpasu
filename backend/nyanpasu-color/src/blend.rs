//! Mixing colors in HCT.

use crate::{Argb, Hct, math};

/// Turns `design`'s hue toward `source`'s, by half the difference and at most 15
/// degrees, so that it sits well beside a theme built from `source`.
#[must_use]
pub fn harmonize(design: Argb, source: Argb) -> Argb {
    let from = Hct::from_argb(design);
    let to = Hct::from_argb(source);
    let rotation = f64::min(math::difference_degrees(from.hue(), to.hue()) * 0.5, 15.0);
    let direction = if math::sanitize_degrees(to.hue() - from.hue()) <= 180.0 {
        1.0
    } else {
        -1.0
    };
    let hue = math::sanitize_degrees(from.hue() + rotation * direction);
    Hct::new(hue, from.chroma(), from.tone()).argb()
}
