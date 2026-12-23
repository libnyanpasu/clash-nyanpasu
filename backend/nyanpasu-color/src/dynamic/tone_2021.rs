//! The 2021 rules for turning a role's definition into its tone.

use super::{
    DynamicScheme,
    color::{self, DynamicColor, Polarity, ToneDeltaPair},
};
use crate::{Role, contrast, math};

pub(super) fn tone(role: Role, color: &DynamicColor, scheme: &DynamicScheme) -> f64 {
    match color.tone_delta_pair {
        Some(pair) => paired_tone(role, color, pair, scheme),
        None => lone_tone(color, scheme),
    }
}

fn paired_tone(
    role: Role,
    color: &DynamicColor,
    pair: ToneDeltaPair,
    scheme: &DynamicScheme,
) -> f64 {
    let dark = scheme.is_dark();
    let a_is_nearer = match pair.polarity {
        Polarity::Nearer => true,
        Polarity::Lighter => !dark,
        Polarity::Darker => dark,
        Polarity::RelativeLighter => false,
    };
    let (nearer_role, farther_role) = if a_is_nearer {
        (pair.role_a, pair.role_b)
    } else {
        (pair.role_b, pair.role_a)
    };
    let nearer = DynamicColor::of(nearer_role, scheme);
    let farther = DynamicColor::of(farther_role, scheme);
    let expansion = if dark { 1.0 } else { -1.0 };
    let delta = pair.delta;
    let mut near_tone = nearer.tone;
    let mut far_tone = farther.tone;

    if let (Some(background), Some(near_curve), Some(far_curve)) = (
        color.background,
        nearer.contrast_curve,
        farther.contrast_curve,
    ) {
        let background_tone = color::tone(background, scheme);
        let near_ratio = near_curve.get(scheme.contrast_level);
        let far_ratio = far_curve.get(scheme.contrast_level);
        let decreasing = scheme.contrast_level < 0.0;
        if decreasing || contrast::ratio_of_tones(background_tone, near_tone) < near_ratio {
            near_tone = color::foreground_tone(background_tone, near_ratio);
        }
        if decreasing || contrast::ratio_of_tones(background_tone, far_tone) < far_ratio {
            far_tone = color::foreground_tone(background_tone, far_ratio);
        }
    }

    if (far_tone - near_tone) * expansion < delta {
        far_tone = math::clamp(0.0, 100.0, near_tone + delta * expansion);
        if (far_tone - near_tone) * expansion < delta {
            near_tone = math::clamp(0.0, 100.0, far_tone - delta * expansion);
        }
    }

    // Tones 50 to 59 take neither light nor dark text well.
    let near_awkward = (50.0..60.0).contains(&near_tone);
    let far_awkward = (50.0..60.0).contains(&far_tone);
    if near_awkward || (far_awkward && pair.stay_together) {
        if expansion > 0.0 {
            near_tone = 60.0;
            far_tone = f64::max(far_tone, near_tone + delta * expansion);
        } else {
            near_tone = 49.0;
            far_tone = f64::min(far_tone, near_tone + delta * expansion);
        }
    } else if far_awkward {
        far_tone = if expansion > 0.0 { 60.0 } else { 49.0 };
    }

    if role == nearer_role {
        near_tone
    } else {
        far_tone
    }
}

fn lone_tone(color: &DynamicColor, scheme: &DynamicScheme) -> f64 {
    let (Some(background), Some(curve)) = (color.background, color.contrast_curve) else {
        return color.tone;
    };
    let background_tone = color::tone(background, scheme);
    let ratio = curve.get(scheme.contrast_level);
    let mut answer = color.tone;
    if scheme.contrast_level < 0.0 || contrast::ratio_of_tones(background_tone, answer) < ratio {
        answer = color::foreground_tone(background_tone, ratio);
    }
    if color.is_background && (50.0..60.0).contains(&answer) {
        answer = if contrast::ratio_of_tones(49.0, background_tone) >= ratio {
            49.0
        } else {
            60.0
        };
    }
    match color.second_background {
        Some(second) => color::between_backgrounds(
            answer,
            [background_tone, color::tone(second, scheme)],
            ratio,
        ),
        None => answer,
    }
}
