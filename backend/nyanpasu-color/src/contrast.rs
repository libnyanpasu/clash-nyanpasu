//! Contrast between L* tones.

use crate::color_space;

/// The contrast ratio, `1..=21`, of two tones.
#[must_use]
pub fn ratio_of_tones(a: f64, b: f64) -> f64 {
    let a = a.clamp(0.0, 100.0);
    let b = b.clamp(0.0, 100.0);
    ratio_of_ys(color_space::y_from_lstar(a), color_space::y_from_lstar(b))
}

fn ratio_of_ys(a: f64, b: f64) -> f64 {
    let lighter = if a > b { a } else { b };
    let darker = if lighter == b { a } else { b };
    (lighter + 5.0) / (darker + 5.0)
}
