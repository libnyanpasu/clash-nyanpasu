//! `nyanpasu-theme` for web pages with no backend, such as the gallery. The
//! application itself asks its backend over RPC; both run the same code.
//!
//! Colors are `0xAARRGGBB` numbers, and structured values are the same JSON the
//! RPC carries. `scripts/src/generate/theme-wasm` builds the module.

use nyanpasu_color::{Argb, Hct, contrast};
use nyanpasu_theme::{HctColor, ThemeOptions};
use wasm_bindgen::prelude::{JsError, wasm_bindgen};

/// The JSON of the `Theme` for the JSON of a `ThemeOptions`.
///
/// # Errors
///
/// Fails when `options` is not a `ThemeOptions`.
#[wasm_bindgen]
pub fn theme(options: &str) -> Result<String, JsError> {
    let options: ThemeOptions = serde_json::from_str(options)?;
    Ok(serde_json::to_string(&nyanpasu_theme::generate(&options))?)
}

/// The hue, chroma and tone of a color.
#[wasm_bindgen]
pub fn hct_of(argb: u32) -> Vec<f64> {
    let HctColor { hue, chroma, tone } = nyanpasu_theme::hct_of(Argb(argb));
    vec![hue, chroma, tone]
}

/// The color closest to a hue, chroma and tone.
#[wasm_bindgen]
pub fn argb_of(hue: f64, chroma: f64, tone: f64) -> u32 {
    nyanpasu_theme::argb_of(HctColor { hue, chroma, tone }).0
}

/// The WCAG contrast ratio of two colors, from 1 to 21.
#[wasm_bindgen]
pub fn contrast_ratio(a: u32, b: u32) -> f64 {
    let tone = |argb| Hct::from_argb(Argb(argb)).tone();
    contrast::ratio_of_tones(tone(a), tone(b))
}
