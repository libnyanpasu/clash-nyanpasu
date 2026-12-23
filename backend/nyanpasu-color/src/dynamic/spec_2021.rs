//! The roles as the 2021 specification defines them.

use super::{
    DynamicScheme,
    color::{self, Constraint, ContrastCurve, DynamicColor, Polarity, ToneDeltaPair},
};
use crate::{Hct, Role, ThemeVariant, dislike};

const TEXT: ContrastCurve = ContrastCurve::new(4.5, 7.0, 11.0, 21.0);
const SOFT_TEXT: ContrastCurve = ContrastCurve::new(3.0, 4.5, 7.0, 11.0);
const ACCENT: ContrastCurve = ContrastCurve::new(3.0, 4.5, 7.0, 7.0);
const CONTAINER: ContrastCurve = ContrastCurve::new(1.0, 1.0, 3.0, 4.5);

pub(super) fn color(role: Role, scheme: &DynamicScheme) -> DynamicColor {
    let palettes = &scheme.palettes;
    let primary = palettes.primary;
    let secondary = palettes.secondary;
    let tertiary = palettes.tertiary;
    let neutral = palettes.neutral;
    let neutral_variant = palettes.neutral_variant;
    let error = palettes.error;

    let dark = scheme.is_dark();
    let monochrome = scheme.variant == ThemeVariant::Monochrome;
    let fidelity = matches!(
        scheme.variant,
        ThemeVariant::Fidelity | ThemeVariant::Content
    );
    let pick = |dark_tone: f64, light_tone: f64| if dark { dark_tone } else { light_tone };
    let graded = |low, normal, medium, high| {
        ContrastCurve::new(low, normal, medium, high).get(scheme.contrast_level)
    };
    let highest_surface = if dark {
        Role::SurfaceBright
    } else {
        Role::SurfaceDim
    };
    // What a fidelity scheme puts on a container, before any adjustment.
    let on_container = |container| color::foreground_tone(color(container, scheme).tone, 4.5);
    let accent_pair = |container, accent| ToneDeltaPair {
        role_a: container,
        role_b: accent,
        delta: 10.0,
        polarity: Polarity::Nearer,
        stay_together: false,
        constraint: Constraint::Exact,
    };
    let fixed_pair = |fixed, dim| ToneDeltaPair {
        role_a: fixed,
        role_b: dim,
        delta: 10.0,
        polarity: Polarity::Lighter,
        stay_together: true,
        constraint: Constraint::Exact,
    };

    let new = DynamicColor::new;
    let surface = |tone| new(neutral, tone).as_background();

    match role {
        Role::Background | Role::Surface => surface(pick(6.0, 98.0)),
        Role::OnBackground => new(neutral, pick(90.0, 10.0))
            .on(Role::Background, ContrastCurve::new(3.0, 3.0, 4.5, 7.0)),
        Role::SurfaceDim => surface(if dark {
            6.0
        } else {
            graded(87.0, 87.0, 80.0, 75.0)
        }),
        Role::SurfaceBright => surface(if dark {
            graded(24.0, 24.0, 29.0, 34.0)
        } else {
            98.0
        }),
        Role::SurfaceContainerLowest => surface(if dark {
            graded(4.0, 4.0, 2.0, 0.0)
        } else {
            100.0
        }),
        Role::SurfaceContainerLow => surface(if dark {
            graded(10.0, 10.0, 11.0, 12.0)
        } else {
            graded(96.0, 96.0, 96.0, 95.0)
        }),
        Role::SurfaceContainer => surface(if dark {
            graded(12.0, 12.0, 16.0, 20.0)
        } else {
            graded(94.0, 94.0, 92.0, 90.0)
        }),
        Role::SurfaceContainerHigh => surface(if dark {
            graded(17.0, 17.0, 21.0, 25.0)
        } else {
            graded(92.0, 92.0, 88.0, 85.0)
        }),
        Role::SurfaceContainerHighest => surface(if dark {
            graded(22.0, 22.0, 26.0, 30.0)
        } else {
            graded(90.0, 90.0, 84.0, 80.0)
        }),
        Role::OnSurface => new(neutral, pick(90.0, 10.0)).on(highest_surface, TEXT),
        Role::SurfaceVariant => new(neutral_variant, pick(30.0, 90.0)).as_background(),
        Role::OnSurfaceVariant => {
            new(neutral_variant, pick(80.0, 30.0)).on(highest_surface, SOFT_TEXT)
        }
        Role::InverseSurface => surface(pick(90.0, 20.0)),
        Role::InverseOnSurface => new(neutral, pick(20.0, 95.0)).on(Role::InverseSurface, TEXT),
        Role::Outline => new(neutral_variant, pick(60.0, 50.0))
            .on(highest_surface, ContrastCurve::new(1.5, 3.0, 4.5, 7.0)),
        Role::OutlineVariant => new(neutral_variant, pick(30.0, 80.0))
            .on(highest_surface, ContrastCurve::new(1.0, 1.0, 3.0, 4.5)),
        Role::Shadow | Role::Scrim => new(neutral, 0.0),
        Role::SurfaceTint => new(primary, pick(80.0, 40.0)).as_background(),

        Role::Primary => new(
            primary,
            if monochrome {
                pick(100.0, 0.0)
            } else {
                pick(80.0, 40.0)
            },
        )
        .as_background()
        .on(highest_surface, ACCENT)
        .paired(accent_pair(Role::PrimaryContainer, Role::Primary)),
        Role::OnPrimary => new(
            primary,
            if monochrome {
                pick(10.0, 90.0)
            } else {
                pick(20.0, 100.0)
            },
        )
        .on(Role::Primary, TEXT),
        Role::PrimaryContainer => new(
            primary,
            if fidelity {
                scheme.source.tone()
            } else if monochrome {
                pick(85.0, 25.0)
            } else {
                pick(30.0, 90.0)
            },
        )
        .as_background()
        .on(highest_surface, CONTAINER)
        .paired(accent_pair(Role::PrimaryContainer, Role::Primary)),
        Role::OnPrimaryContainer => new(
            primary,
            if fidelity {
                on_container(Role::PrimaryContainer)
            } else if monochrome {
                pick(0.0, 100.0)
            } else {
                pick(90.0, 30.0)
            },
        )
        .on(Role::PrimaryContainer, SOFT_TEXT),
        Role::InversePrimary => new(primary, pick(40.0, 80.0)).on(Role::InverseSurface, ACCENT),

        Role::Secondary => new(secondary, pick(80.0, 40.0))
            .as_background()
            .on(highest_surface, ACCENT)
            .paired(accent_pair(Role::SecondaryContainer, Role::Secondary)),
        Role::OnSecondary => new(
            secondary,
            if monochrome {
                pick(10.0, 100.0)
            } else {
                pick(20.0, 100.0)
            },
        )
        .on(Role::Secondary, TEXT),
        Role::SecondaryContainer => {
            let initial = pick(30.0, 90.0);
            let tone = if monochrome {
                pick(30.0, 85.0)
            } else if fidelity {
                tone_with_chroma(secondary.hue(), secondary.chroma(), initial, !dark)
            } else {
                initial
            };
            new(secondary, tone)
                .as_background()
                .on(highest_surface, CONTAINER)
                .paired(accent_pair(Role::SecondaryContainer, Role::Secondary))
        }
        Role::OnSecondaryContainer => new(
            secondary,
            if monochrome {
                pick(90.0, 10.0)
            } else if fidelity {
                on_container(Role::SecondaryContainer)
            } else {
                pick(90.0, 30.0)
            },
        )
        .on(Role::SecondaryContainer, SOFT_TEXT),

        Role::Tertiary => new(
            tertiary,
            if monochrome {
                pick(90.0, 25.0)
            } else {
                pick(80.0, 40.0)
            },
        )
        .as_background()
        .on(highest_surface, ACCENT)
        .paired(accent_pair(Role::TertiaryContainer, Role::Tertiary)),
        Role::OnTertiary => new(
            tertiary,
            if monochrome {
                pick(10.0, 90.0)
            } else {
                pick(20.0, 100.0)
            },
        )
        .on(Role::Tertiary, TEXT),
        Role::TertiaryContainer => {
            let tone = if monochrome {
                pick(60.0, 49.0)
            } else if fidelity {
                let proposed = Hct::from_argb(tertiary.tone(scheme.source.tone()));
                dislike::fix_if_disliked(proposed).tone()
            } else {
                pick(30.0, 90.0)
            };
            new(tertiary, tone)
                .as_background()
                .on(highest_surface, CONTAINER)
                .paired(accent_pair(Role::TertiaryContainer, Role::Tertiary))
        }
        Role::OnTertiaryContainer => new(
            tertiary,
            if monochrome {
                pick(0.0, 100.0)
            } else if fidelity {
                on_container(Role::TertiaryContainer)
            } else {
                pick(90.0, 30.0)
            },
        )
        .on(Role::TertiaryContainer, SOFT_TEXT),

        Role::Error => new(error, pick(80.0, 40.0))
            .as_background()
            .on(highest_surface, ACCENT)
            .paired(accent_pair(Role::ErrorContainer, Role::Error)),
        Role::OnError => new(error, pick(20.0, 100.0)).on(Role::Error, TEXT),
        Role::ErrorContainer => new(error, pick(30.0, 90.0))
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(accent_pair(Role::ErrorContainer, Role::Error)),
        Role::OnErrorContainer => new(
            error,
            if monochrome {
                pick(90.0, 10.0)
            } else {
                pick(90.0, 30.0)
            },
        )
        .on(Role::ErrorContainer, SOFT_TEXT),

        Role::PrimaryFixed => new(primary, if monochrome { 40.0 } else { 90.0 })
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(fixed_pair(Role::PrimaryFixed, Role::PrimaryFixedDim)),
        Role::PrimaryFixedDim => new(primary, if monochrome { 30.0 } else { 80.0 })
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(fixed_pair(Role::PrimaryFixed, Role::PrimaryFixedDim)),
        Role::OnPrimaryFixed => new(primary, if monochrome { 100.0 } else { 10.0 })
            .on(Role::PrimaryFixedDim, TEXT)
            .or_on(Role::PrimaryFixed),
        Role::OnPrimaryFixedVariant => new(primary, if monochrome { 90.0 } else { 30.0 })
            .on(Role::PrimaryFixedDim, SOFT_TEXT)
            .or_on(Role::PrimaryFixed),

        Role::SecondaryFixed => new(secondary, if monochrome { 80.0 } else { 90.0 })
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(fixed_pair(Role::SecondaryFixed, Role::SecondaryFixedDim)),
        Role::SecondaryFixedDim => new(secondary, if monochrome { 70.0 } else { 80.0 })
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(fixed_pair(Role::SecondaryFixed, Role::SecondaryFixedDim)),
        Role::OnSecondaryFixed => new(secondary, 10.0)
            .on(Role::SecondaryFixedDim, TEXT)
            .or_on(Role::SecondaryFixed),
        Role::OnSecondaryFixedVariant => new(secondary, if monochrome { 25.0 } else { 30.0 })
            .on(Role::SecondaryFixedDim, SOFT_TEXT)
            .or_on(Role::SecondaryFixed),

        Role::TertiaryFixed => new(tertiary, if monochrome { 40.0 } else { 90.0 })
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(fixed_pair(Role::TertiaryFixed, Role::TertiaryFixedDim)),
        Role::TertiaryFixedDim => new(tertiary, if monochrome { 30.0 } else { 80.0 })
            .as_background()
            .on(highest_surface, CONTAINER)
            .paired(fixed_pair(Role::TertiaryFixed, Role::TertiaryFixedDim)),
        Role::OnTertiaryFixed => new(tertiary, if monochrome { 100.0 } else { 10.0 })
            .on(Role::TertiaryFixedDim, TEXT)
            .or_on(Role::TertiaryFixed),
        Role::OnTertiaryFixedVariant => new(tertiary, if monochrome { 90.0 } else { 30.0 })
            .on(Role::TertiaryFixedDim, SOFT_TEXT)
            .or_on(Role::TertiaryFixed),
    }
}

/// Walks the tone from `tone` toward the one that can hold `chroma`.
fn tone_with_chroma(hue: f64, chroma: f64, tone: f64, decreasing: bool) -> f64 {
    let mut answer = tone;
    let mut closest = Hct::new(hue, chroma, tone);
    if closest.chroma() >= chroma {
        return answer;
    }
    let mut peak = closest.chroma();
    while closest.chroma() < chroma {
        answer += if decreasing { -1.0 } else { 1.0 };
        let candidate = Hct::new(hue, chroma, answer);
        if peak > candidate.chroma() || (candidate.chroma() - chroma).abs() < 0.4 {
            break;
        }
        if (candidate.chroma() - chroma).abs() < (closest.chroma() - chroma).abs() {
            closest = candidate;
        }
        peak = f64::max(peak, candidate.chroma());
    }
    answer
}
