//! The 2025 rules for turning a role's definition into its tone.

use super::{
    DynamicScheme,
    color::{self, Constraint, DynamicColor, Polarity, ToneDeltaPair},
};
use crate::{Role, contrast, math};

pub(super) fn tone(role: Role, color: &DynamicColor, scheme: &DynamicScheme) -> f64 {
    match color.tone_delta_pair {
        Some(pair) => paired_tone(role, color, pair, scheme),
        None => lone_tone(role, color, scheme),
    }
}

fn paired_tone(
    role: Role,
    color: &DynamicColor,
    pair: ToneDeltaPair,
    scheme: &DynamicScheme,
) -> f64 {
    let downward = match pair.polarity {
        Polarity::Darker => true,
        Polarity::RelativeLighter => scheme.is_dark(),
        Polarity::Lighter | Polarity::Nearer => false,
    };
    let absolute_delta = if downward { -pair.delta } else { pair.delta };
    let (own_role, other_role, delta) = if role == pair.role_a {
        (pair.role_a, pair.role_b, absolute_delta)
    } else {
        (pair.role_b, pair.role_a, -absolute_delta)
    };
    let own = DynamicColor::of(own_role, scheme).tone;
    let bound = color::tone(other_role, scheme) + delta;

    let mut answer = match pair.constraint {
        Constraint::Exact => math::clamp(0.0, 100.0, bound),
        Constraint::Farther if delta > 0.0 => math::clamp(bound, 100.0, own),
        Constraint::Farther => math::clamp(0.0, bound, own),
    };
    if let (Some(background), Some(curve)) = (color.background, color.contrast_curve) {
        answer = readable(
            answer,
            color::tone(background, scheme),
            curve.get(scheme.contrast_level),
            scheme,
        );
    }
    settle_background(role, color, answer)
}

fn lone_tone(role: Role, color: &DynamicColor, scheme: &DynamicScheme) -> f64 {
    let (Some(background), Some(curve)) = (color.background, color.contrast_curve) else {
        return color.tone;
    };
    let background_tone = color::tone(background, scheme);
    let ratio = curve.get(scheme.contrast_level);
    let answer = settle_background(
        role,
        color,
        readable(color.tone, background_tone, ratio, scheme),
    );
    match color.second_background {
        Some(second) => color::between_backgrounds(
            answer,
            [background_tone, color::tone(second, scheme)],
            ratio,
        ),
        None => answer,
    }
}

fn readable(tone: f64, background_tone: f64, ratio: f64, scheme: &DynamicScheme) -> f64 {
    if scheme.contrast_level >= 0.0 && contrast::ratio_of_tones(background_tone, tone) >= ratio {
        tone
    } else {
        color::foreground_tone(background_tone, ratio)
    }
}

/// Keeps a background clear of the tones that take neither light nor dark text.
fn settle_background(role: Role, color: &DynamicColor, tone: f64) -> f64 {
    let fixed_dim = matches!(
        role,
        Role::PrimaryFixedDim | Role::SecondaryFixedDim | Role::TertiaryFixedDim
    );
    if !color.is_background || fixed_dim {
        tone
    } else if tone >= 57.0 {
        math::clamp(65.0, 100.0, tone)
    } else {
        math::clamp(0.0, 49.0, tone)
    }
}
