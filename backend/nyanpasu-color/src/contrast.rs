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

/// The tone at least `ratio` lighter than `tone`, if one exists.
pub(crate) fn lighter(tone: f64, ratio: f64) -> Option<f64> {
    if !(0.0..=100.0).contains(&tone) {
        return None;
    }
    let dark_y = color_space::y_from_lstar(tone);
    let light_y = ratio * (dark_y + 5.0) - 5.0;
    let real = ratio_of_ys(light_y, dark_y);
    if real < ratio && (real - ratio).abs() > 0.04 {
        return None;
    }
    // Rounding to sRGB must not lose the ratio.
    let value = color_space::lstar_from_y(light_y) + 0.4;
    (0.0..=100.0).contains(&value).then_some(value)
}

/// The tone at least `ratio` darker than `tone`, if one exists.
pub(crate) fn darker(tone: f64, ratio: f64) -> Option<f64> {
    if !(0.0..=100.0).contains(&tone) {
        return None;
    }
    let light_y = color_space::y_from_lstar(tone);
    let dark_y = ((light_y + 5.0) / ratio) - 5.0;
    let real = ratio_of_ys(light_y, dark_y);
    if real < ratio && (real - ratio).abs() > 0.04 {
        return None;
    }
    let value = color_space::lstar_from_y(dark_y) - 0.4;
    (0.0..=100.0).contains(&value).then_some(value)
}
