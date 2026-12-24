//! The roles as the 2025 specification defines them for phones.

use super::{
    DynamicScheme,
    color::{self, Constraint, ContrastCurve, DynamicColor, Polarity, ToneDeltaPair},
};
use crate::{Hct, Mode, Role, ThemeVariant, TonalPalette, hct};

const CURVE_1_5: ContrastCurve = ContrastCurve::new(1.5, 1.5, 3.0, 5.5);
const CURVE_3: ContrastCurve = ContrastCurve::new(3.0, 3.0, 4.5, 7.0);
const CURVE_4_5: ContrastCurve = ContrastCurve::new(4.5, 4.5, 7.0, 11.0);
const CURVE_6: ContrastCurve = ContrastCurve::new(6.0, 6.0, 7.0, 11.0);
const CURVE_7: ContrastCurve = ContrastCurve::new(7.0, 7.0, 11.0, 21.0);
const CURVE_9: ContrastCurve = ContrastCurve::new(9.0, 9.0, 11.0, 21.0);
const CURVE_11: ContrastCurve = ContrastCurve::new(11.0, 11.0, 21.0, 21.0);

/// The tone with the most chroma the palette reaches, searched from the top.
fn most_chromatic_tone(palette: TonalPalette, lower: f64, upper: f64) -> f64 {
    best_tone(palette, 100.0, -1.0).clamp(lower, upper)
}

/// The same, searched from the bottom.
fn least_chromatic_tone(palette: TonalPalette, lower: f64, upper: f64) -> f64 {
    best_tone(palette, 0.0, 1.0).clamp(lower, upper)
}

fn best_tone(palette: TonalPalette, start: f64, step: f64) -> f64 {
    let (hue, chroma) = (palette.hue(), palette.chroma());
    let mut tone = start;
    let mut answer = start;
    let mut best = Hct::new(hue, chroma, answer);
    while best.chroma() < chroma {
        if !(0.0..=100.0).contains(&tone) {
            break;
        }
        tone += step;
        let candidate = Hct::new(hue, chroma, tone);
        if best.chroma() < candidate.chroma() {
            best = candidate;
            answer = tone;
        }
    }
    answer
}

/// How much surfaces tint in the variants that have a 2025 specification.
fn tint(
    scheme: &DynamicScheme,
    neutral: f64,
    tonal_spot: f64,
    expressive_yellow: f64,
    expressive: f64,
    vibrant: f64,
) -> f64 {
    match scheme.variant {
        ThemeVariant::Neutral => neutral,
        ThemeVariant::TonalSpot => tonal_spot,
        ThemeVariant::Expressive if hct::is_yellow(scheme.palettes.neutral.hue()) => {
            expressive_yellow
        }
        ThemeVariant::Expressive => expressive,
        ThemeVariant::Vibrant => vibrant,
        _ => 1.0,
    }
}

/// How much text and outlines on surfaces tint.
fn text_tint(scheme: &DynamicScheme) -> f64 {
    let yellow = if scheme.is_dark() { 3.0 } else { 2.3 };
    tint(scheme, 2.2, 1.7, yellow, 1.6, 1.0)
}

/// A role without a tone of its own starts from its background's.
fn following(
    scheme: &DynamicScheme,
    palette: TonalPalette,
    background: Role,
    curve: ContrastCurve,
) -> DynamicColor {
    DynamicColor::new(palette, color::tone(background, scheme)).on(background, curve)
}

fn highest_surface(scheme: &DynamicScheme) -> Role {
    if scheme.is_dark() {
        Role::SurfaceBright
    } else {
        Role::SurfaceDim
    }
}

/// An accent container. It only takes a contrast curve when more contrast is
/// asked for.
fn container(scheme: &DynamicScheme, palette: TonalPalette, tone: f64) -> DynamicColor {
    DynamicColor {
        background: Some(highest_surface(scheme)),
        contrast_curve: (scheme.contrast_level > 0.0).then_some(CURVE_1_5),
        ..DynamicColor::new(palette, tone).as_background()
    }
}

/// An accent that stays apart from its container.
fn accent(
    scheme: &DynamicScheme,
    palette: TonalPalette,
    tone: f64,
    accent_container: Role,
    accent: Role,
) -> DynamicColor {
    DynamicColor::new(palette, tone)
        .as_background()
        .on(highest_surface(scheme), CURVE_4_5)
        .paired(ToneDeltaPair {
            role_a: accent_container,
            role_b: accent,
            delta: 5.0,
            polarity: Polarity::RelativeLighter,
            stay_together: true,
            constraint: Constraint::Farther,
        })
}

/// The container's tone in the light, standard-contrast scheme, on this
/// scheme's palettes.
fn fixed(scheme: &DynamicScheme, palette: TonalPalette, of: Role) -> DynamicColor {
    let light = DynamicScheme {
        mode: Mode::Light,
        contrast_level: 0.0,
        resolved: Default::default(),
        ..*scheme
    };
    container(scheme, palette, color::tone(of, &light))
}

fn fixed_dim(
    scheme: &DynamicScheme,
    palette: TonalPalette,
    dim: Role,
    fixed: Role,
) -> DynamicColor {
    DynamicColor::new(palette, color::tone(fixed, scheme))
        .as_background()
        .paired(ToneDeltaPair {
            role_a: dim,
            role_b: fixed,
            delta: 5.0,
            polarity: Polarity::Darker,
            stay_together: true,
            constraint: Constraint::Exact,
        })
}

pub(super) fn color(role: Role, scheme: &DynamicScheme) -> DynamicColor {
    let palettes = &scheme.palettes;
    let primary = palettes.primary;
    let secondary = palettes.secondary;
    let tertiary = palettes.tertiary;
    let neutral = palettes.neutral;
    let error = palettes.error;

    let dark = scheme.is_dark();
    let variant = scheme.variant;
    let pick = |dark_tone: f64, light_tone: f64| if dark { dark_tone } else { light_tone };
    // A light surface's tone, which yellow and vibrant schemes move.
    let light_surface = |yellow: f64, vibrant: f64, other: f64| {
        if hct::is_yellow(neutral.hue()) {
            yellow
        } else if variant == ThemeVariant::Vibrant {
            vibrant
        } else {
            other
        }
    };
    let surface = |tone, chroma_multiplier| DynamicColor {
        chroma_multiplier,
        ..DynamicColor::new(neutral, tone).as_background()
    };
    let surface_text = |curve| DynamicColor {
        chroma_multiplier: text_tint(scheme),
        ..following(scheme, neutral, highest_surface(scheme), curve)
    };
    let new = DynamicColor::new;
    let on = |palette, background, curve| following(scheme, palette, background, curve);

    match role {
        Role::Background | Role::Surface => surface(
            if dark {
                4.0
            } else {
                light_surface(99.0, 97.0, 98.0)
            },
            1.0,
        ),
        Role::SurfaceDim => surface(
            if dark {
                4.0
            } else {
                light_surface(90.0, 85.0, 87.0)
            },
            if dark {
                1.0
            } else {
                tint(scheme, 2.5, 1.7, 2.7, 1.75, 1.36)
            },
        ),
        Role::SurfaceBright => surface(
            if dark {
                18.0
            } else {
                light_surface(99.0, 97.0, 98.0)
            },
            if dark {
                tint(scheme, 2.5, 1.7, 2.7, 1.75, 1.36)
            } else {
                1.0
            },
        ),
        Role::SurfaceContainerLowest => surface(pick(0.0, 100.0), 1.0),
        Role::SurfaceContainerLow => surface(
            if dark {
                6.0
            } else {
                light_surface(98.0, 95.0, 96.0)
            },
            tint(scheme, 1.3, 1.25, 1.3, 1.15, 1.08),
        ),
        Role::SurfaceContainer => surface(
            if dark {
                9.0
            } else {
                light_surface(96.0, 92.0, 94.0)
            },
            tint(scheme, 1.6, 1.4, 1.6, 1.3, 1.15),
        ),
        Role::SurfaceContainerHigh => surface(
            if dark {
                12.0
            } else {
                light_surface(94.0, 90.0, 92.0)
            },
            tint(scheme, 1.9, 1.5, 1.95, 1.45, 1.22),
        ),
        Role::SurfaceContainerHighest | Role::SurfaceVariant => surface(
            if dark {
                15.0
            } else {
                light_surface(92.0, 88.0, 90.0)
            },
            tint(scheme, 2.2, 1.7, 2.3, 1.6, 1.29),
        ),
        Role::OnSurface | Role::OnBackground => {
            let curve = if dark { CURVE_11 } else { CURVE_9 };
            let mut text = surface_text(curve);
            if variant == ThemeVariant::Vibrant {
                let stronger = TonalPalette::from_hue_chroma(neutral.hue(), neutral.chroma() * 1.1);
                text.tone = most_chromatic_tone(stronger, 0.0, 100.0);
            }
            if role == Role::OnBackground {
                text.tone = color::tone(Role::OnSurface, scheme);
            }
            text
        }
        Role::OnSurfaceVariant => surface_text(if dark { CURVE_6 } else { CURVE_4_5 }),
        Role::Outline => surface_text(CURVE_3),
        Role::OutlineVariant => surface_text(CURVE_1_5),
        Role::InverseSurface => surface(pick(98.0, 4.0), 1.0),
        Role::InverseOnSurface => on(neutral, Role::InverseSurface, CURVE_7),
        Role::Shadow | Role::Scrim => new(neutral, 0.0),

        Role::Primary | Role::SurfaceTint => {
            let tone = match variant {
                ThemeVariant::Neutral => pick(80.0, 40.0),
                ThemeVariant::TonalSpot if dark => 80.0,
                ThemeVariant::TonalSpot => most_chromatic_tone(primary, 0.0, 100.0),
                ThemeVariant::Expressive if hct::is_yellow(primary.hue()) => {
                    most_chromatic_tone(primary, 0.0, 25.0)
                }
                _ => {
                    let upper = if hct::is_cyan(primary.hue()) {
                        88.0
                    } else {
                        98.0
                    };
                    most_chromatic_tone(primary, 0.0, upper)
                }
            };
            accent(scheme, primary, tone, Role::PrimaryContainer, Role::Primary)
        }
        Role::OnPrimary => on(primary, Role::Primary, CURVE_6),
        Role::PrimaryContainer => {
            let cyan = hct::is_cyan(primary.hue());
            let tone = match variant {
                ThemeVariant::Neutral => pick(30.0, 90.0),
                ThemeVariant::TonalSpot if dark => least_chromatic_tone(primary, 35.0, 93.0),
                ThemeVariant::TonalSpot => most_chromatic_tone(primary, 0.0, 90.0),
                ThemeVariant::Expressive if dark => most_chromatic_tone(primary, 30.0, 93.0),
                ThemeVariant::Expressive => {
                    most_chromatic_tone(primary, 78.0, if cyan { 88.0 } else { 90.0 })
                }
                _ if dark => least_chromatic_tone(primary, 66.0, 93.0),
                _ => most_chromatic_tone(primary, 66.0, if cyan { 88.0 } else { 93.0 }),
            };
            container(scheme, primary, tone)
        }
        Role::OnPrimaryContainer => on(primary, Role::PrimaryContainer, CURVE_6),
        Role::InversePrimary => {
            new(primary, most_chromatic_tone(primary, 0.0, 100.0)).on(Role::InverseSurface, CURVE_6)
        }

        Role::Secondary => {
            let tone = match variant {
                ThemeVariant::Neutral if dark => least_chromatic_tone(secondary, 0.0, 98.0),
                ThemeVariant::Neutral => most_chromatic_tone(secondary, 0.0, 100.0),
                ThemeVariant::Vibrant => most_chromatic_tone(secondary, 0.0, pick(90.0, 98.0)),
                _ if dark => 80.0,
                _ => most_chromatic_tone(secondary, 0.0, 100.0),
            };
            accent(
                scheme,
                secondary,
                tone,
                Role::SecondaryContainer,
                Role::Secondary,
            )
        }
        Role::OnSecondary => on(secondary, Role::Secondary, CURVE_6),
        Role::SecondaryContainer => {
            let tone = match variant {
                ThemeVariant::Vibrant if dark => least_chromatic_tone(secondary, 30.0, 40.0),
                ThemeVariant::Vibrant => most_chromatic_tone(secondary, 84.0, 90.0),
                ThemeVariant::Expressive if dark => 15.0,
                ThemeVariant::Expressive => most_chromatic_tone(secondary, 90.0, 95.0),
                _ => pick(25.0, 90.0),
            };
            container(scheme, secondary, tone)
        }
        Role::OnSecondaryContainer => on(secondary, Role::SecondaryContainer, CURVE_6),

        Role::Tertiary => {
            let tone = match variant {
                ThemeVariant::Expressive | ThemeVariant::Vibrant => {
                    let upper = if hct::is_cyan(tertiary.hue()) {
                        88.0
                    } else {
                        pick(98.0, 100.0)
                    };
                    most_chromatic_tone(tertiary, 0.0, upper)
                }
                _ => most_chromatic_tone(tertiary, 0.0, pick(98.0, 100.0)),
            };
            accent(
                scheme,
                tertiary,
                tone,
                Role::TertiaryContainer,
                Role::Tertiary,
            )
        }
        Role::OnTertiary => on(tertiary, Role::Tertiary, CURVE_6),
        Role::TertiaryContainer => {
            let tone = match variant {
                ThemeVariant::Neutral => most_chromatic_tone(tertiary, 0.0, pick(93.0, 96.0)),
                ThemeVariant::TonalSpot => most_chromatic_tone(tertiary, 0.0, pick(93.0, 100.0)),
                ThemeVariant::Expressive => {
                    let upper = if hct::is_cyan(tertiary.hue()) {
                        88.0
                    } else {
                        pick(93.0, 100.0)
                    };
                    most_chromatic_tone(tertiary, 75.0, upper)
                }
                _ if dark => most_chromatic_tone(tertiary, 0.0, 93.0),
                _ => most_chromatic_tone(tertiary, 72.0, 100.0),
            };
            container(scheme, tertiary, tone)
        }
        Role::OnTertiaryContainer => on(tertiary, Role::TertiaryContainer, CURVE_6),

        Role::Error => {
            let tone = if dark {
                least_chromatic_tone(error, 0.0, 98.0)
            } else {
                most_chromatic_tone(error, 0.0, 100.0)
            };
            accent(scheme, error, tone, Role::ErrorContainer, Role::Error)
        }
        Role::OnError => on(error, Role::Error, CURVE_6),
        Role::ErrorContainer => {
            let tone = if dark {
                least_chromatic_tone(error, 30.0, 93.0)
            } else {
                most_chromatic_tone(error, 0.0, 90.0)
            };
            container(scheme, error, tone)
        }
        Role::OnErrorContainer => on(error, Role::ErrorContainer, CURVE_4_5),

        Role::PrimaryFixed => fixed(scheme, primary, Role::PrimaryContainer),
        Role::PrimaryFixedDim => {
            fixed_dim(scheme, primary, Role::PrimaryFixedDim, Role::PrimaryFixed)
        }
        Role::OnPrimaryFixed => on(primary, Role::PrimaryFixedDim, CURVE_7),
        Role::OnPrimaryFixedVariant => on(primary, Role::PrimaryFixedDim, CURVE_4_5),

        Role::SecondaryFixed => fixed(scheme, secondary, Role::SecondaryContainer),
        Role::SecondaryFixedDim => fixed_dim(
            scheme,
            secondary,
            Role::SecondaryFixedDim,
            Role::SecondaryFixed,
        ),
        Role::OnSecondaryFixed => on(secondary, Role::SecondaryFixedDim, CURVE_7),
        Role::OnSecondaryFixedVariant => on(secondary, Role::SecondaryFixedDim, CURVE_4_5),

        Role::TertiaryFixed => fixed(scheme, tertiary, Role::TertiaryContainer),
        Role::TertiaryFixedDim => fixed_dim(
            scheme,
            tertiary,
            Role::TertiaryFixedDim,
            Role::TertiaryFixed,
        ),
        Role::OnTertiaryFixed => on(tertiary, Role::TertiaryFixedDim, CURVE_7),
        Role::OnTertiaryFixedVariant => on(tertiary, Role::TertiaryFixedDim, CURVE_4_5),
    }
}
