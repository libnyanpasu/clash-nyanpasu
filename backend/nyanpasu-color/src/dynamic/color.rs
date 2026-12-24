//! What a role asks for, and the tone and color that follow from it.

use super::{DynamicScheme, spec_2021, spec_2025, tone_2021, tone_2025};
use crate::{Argb, Hct, Role, ThemeSpecVersion, TonalPalette, contrast, math};

/// The contrast a role wants at contrast levels -1, 0, 0.5 and 1.
#[derive(Clone, Copy)]
pub(super) struct ContrastCurve {
    low: f64,
    normal: f64,
    medium: f64,
    high: f64,
}

impl ContrastCurve {
    pub(super) const fn new(low: f64, normal: f64, medium: f64, high: f64) -> Self {
        Self {
            low,
            normal,
            medium,
            high,
        }
    }

    pub(super) fn get(self, contrast_level: f64) -> f64 {
        if contrast_level <= -1.0 {
            self.low
        } else if contrast_level < 0.0 {
            math::lerp(self.low, self.normal, contrast_level + 1.0)
        } else if contrast_level < 0.5 {
            math::lerp(self.normal, self.medium, contrast_level / 0.5)
        } else if contrast_level < 1.0 {
            math::lerp(self.medium, self.high, (contrast_level - 0.5) / 0.5)
        } else {
            self.high
        }
    }
}

/// Which way the tone of `role_a` lies from the tone of `role_b`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Polarity {
    Darker,
    Lighter,
    /// Closer to the surface than `role_b`.
    Nearer,
    /// Lighter in a light scheme, darker in a dark one.
    RelativeLighter,
}

/// How strictly the 2025 specification holds the tone difference.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Constraint {
    Exact,
    /// At least the difference.
    Farther,
}

/// Two roles that keep their tones apart.
#[derive(Clone, Copy)]
pub(super) struct ToneDeltaPair {
    pub role_a: Role,
    pub role_b: Role,
    pub delta: f64,
    pub polarity: Polarity,
    /// Read by the 2021 specification only.
    pub stay_together: bool,
    /// Read by the 2025 specification only.
    pub constraint: Constraint,
}

/// A role's definition in one scheme.
#[derive(Clone, Copy)]
pub(super) struct DynamicColor {
    pub palette: TonalPalette,
    /// Scales the palette's chroma; the 2025 specification only.
    pub chroma_multiplier: f64,
    /// The tone before the adjustments below.
    pub tone: f64,
    pub is_background: bool,
    pub background: Option<Role>,
    pub second_background: Option<Role>,
    pub contrast_curve: Option<ContrastCurve>,
    pub tone_delta_pair: Option<ToneDeltaPair>,
}

impl DynamicColor {
    pub(super) fn new(palette: TonalPalette, tone: f64) -> Self {
        Self {
            palette,
            chroma_multiplier: 1.0,
            tone,
            is_background: false,
            background: None,
            second_background: None,
            contrast_curve: None,
            tone_delta_pair: None,
        }
    }

    pub(super) fn of(role: Role, scheme: &DynamicScheme) -> Self {
        let resolved = &scheme.resolved.colors[role as usize];
        if let Some(color) = resolved.get() {
            return color;
        }
        let color = match scheme.spec_version {
            ThemeSpecVersion::V2021 => spec_2021::color(role, scheme),
            ThemeSpecVersion::V2025 => spec_2025::color(role, scheme),
        };
        resolved.set(Some(color));
        color
    }

    pub(super) fn as_background(self) -> Self {
        Self {
            is_background: true,
            ..self
        }
    }

    pub(super) fn on(self, background: Role, contrast_curve: ContrastCurve) -> Self {
        Self {
            background: Some(background),
            contrast_curve: Some(contrast_curve),
            ..self
        }
    }

    pub(super) fn or_on(self, second_background: Role) -> Self {
        Self {
            second_background: Some(second_background),
            ..self
        }
    }

    pub(super) fn paired(self, pair: ToneDeltaPair) -> Self {
        Self {
            tone_delta_pair: Some(pair),
            ..self
        }
    }
}

/// The tone of a role after its adjustments.
pub(super) fn tone(role: Role, scheme: &DynamicScheme) -> f64 {
    let resolved = &scheme.resolved.tones[role as usize];
    if let Some(tone) = resolved.get() {
        return tone;
    }
    let tone = adjusted_tone(role, &DynamicColor::of(role, scheme), scheme);
    resolved.set(Some(tone));
    tone
}

fn adjusted_tone(role: Role, color: &DynamicColor, scheme: &DynamicScheme) -> f64 {
    match scheme.spec_version {
        ThemeSpecVersion::V2021 => tone_2021::tone(role, color, scheme),
        ThemeSpecVersion::V2025 => tone_2025::tone(role, color, scheme),
    }
}

pub(super) fn argb(role: Role, scheme: &DynamicScheme) -> Argb {
    let color = DynamicColor::of(role, scheme);
    let tone = tone(role, scheme);
    match scheme.spec_version {
        ThemeSpecVersion::V2021 => color.palette.tone(tone),
        // Not `TonalPalette::tone`, so yellow gets no special tone 99.
        ThemeSpecVersion::V2025 => Hct::new(
            color.palette.hue(),
            color.palette.chroma() * color.chroma_multiplier,
            tone,
        )
        .argb(),
    }
}

/// Whether text on this tone should be light.
pub(super) fn prefers_light_foreground(tone: f64) -> bool {
    math::round(tone) < 60.0
}

/// The tone that reaches `ratio` against `background_tone`, or comes closest.
pub(super) fn foreground_tone(background_tone: f64, ratio: f64) -> f64 {
    let lighter = contrast::lighter(background_tone, ratio).unwrap_or(100.0);
    let darker = contrast::darker(background_tone, ratio).unwrap_or(0.0);
    let lighter_ratio = contrast::ratio_of_tones(lighter, background_tone);
    let darker_ratio = contrast::ratio_of_tones(darker, background_tone);
    if prefers_light_foreground(background_tone) {
        let negligible = (lighter_ratio - darker_ratio).abs() < 0.1
            && lighter_ratio < ratio
            && darker_ratio < ratio;
        if lighter_ratio >= ratio || lighter_ratio >= darker_ratio || negligible {
            lighter
        } else {
            darker
        }
    } else if darker_ratio >= ratio || darker_ratio >= lighter_ratio {
        darker
    } else {
        lighter
    }
}

/// Moves `tone` so that it reads on two backgrounds at once.
pub(super) fn between_backgrounds(tone: f64, backgrounds: [f64; 2], ratio: f64) -> f64 {
    let [first, second] = backgrounds;
    let upper = f64::max(first, second);
    let lower = f64::min(first, second);
    if contrast::ratio_of_tones(upper, tone) >= ratio
        && contrast::ratio_of_tones(lower, tone) >= ratio
    {
        return tone;
    }
    let light = contrast::lighter(upper, ratio);
    let dark = contrast::darker(lower, ratio);
    if prefers_light_foreground(first) || prefers_light_foreground(second) {
        return light.unwrap_or(100.0);
    }
    match (light, dark) {
        (Some(light), None) => light,
        (_, dark) => dark.unwrap_or(0.0),
    }
}
