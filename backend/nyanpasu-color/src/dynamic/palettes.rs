//! The six tonal palettes each variant derives from the source color.

use crate::{
    Hct, Mode, ThemeSpecVersion, ThemeVariant, TonalPalette, dislike, hct, math,
    temperature::TemperatureCache,
};

#[derive(Debug, Clone, Copy)]
pub(super) struct Palettes {
    pub primary: TonalPalette,
    pub secondary: TonalPalette,
    pub tertiary: TonalPalette,
    pub neutral: TonalPalette,
    pub neutral_variant: TonalPalette,
    pub error: TonalPalette,
}

impl Palettes {
    pub(super) fn new(
        source: Hct,
        variant: ThemeVariant,
        mode: Mode,
        spec_version: ThemeSpecVersion,
    ) -> Self {
        match spec_version {
            ThemeSpecVersion::V2021 => spec_2021(source, variant),
            ThemeSpecVersion::V2025 => spec_2025(source, variant, mode),
        }
    }
}

fn palette(hue: f64, chroma: f64) -> TonalPalette {
    TonalPalette::from_hue_chroma(hue, chroma)
}

/// The entry of `hues` for the segment of `breakpoints` the source hue is in, or
/// the source hue itself outside every segment.
fn piecewise_hue(source: Hct, breakpoints: &[f64], hues: &[f64]) -> f64 {
    let hue = source.hue();
    breakpoints
        .windows(2)
        .zip(hues)
        .find(|(segment, _)| hue >= segment[0] && hue < segment[1])
        .map_or(hue, |(_, &to)| math::sanitize_degrees(to))
}

fn rotated_hue(source: Hct, breakpoints: &[f64], rotations: &[f64]) -> f64 {
    math::sanitize_degrees(source.hue() + piecewise_hue(source, breakpoints, rotations))
}

fn spec_2021(source: Hct, variant: ThemeVariant) -> Palettes {
    let hue = source.hue();
    let chroma = source.chroma();
    let turned = |degrees: f64| math::sanitize_degrees(hue + degrees);

    let (primary, secondary, tertiary, neutral, neutral_variant) = match variant {
        ThemeVariant::Content | ThemeVariant::Fidelity => {
            let cache = TemperatureCache::new(source);
            let third = if variant == ThemeVariant::Content {
                cache.next_analogous(6)
            } else {
                cache.complement()
            };
            (
                palette(hue, chroma),
                palette(hue, f64::max(chroma - 32.0, chroma * 0.5)),
                TonalPalette::from_hct(dislike::fix_if_disliked(third)),
                palette(hue, chroma / 8.0),
                palette(hue, chroma / 8.0 + 4.0),
            )
        }
        ThemeVariant::FruitSalad => (
            palette(turned(-50.0), 48.0),
            palette(turned(-50.0), 36.0),
            palette(hue, 36.0),
            palette(hue, 10.0),
            palette(hue, 16.0),
        ),
        ThemeVariant::Monochrome => (
            palette(hue, 0.0),
            palette(hue, 0.0),
            palette(hue, 0.0),
            palette(hue, 0.0),
            palette(hue, 0.0),
        ),
        ThemeVariant::Neutral => (
            palette(hue, 12.0),
            palette(hue, 8.0),
            palette(hue, 16.0),
            palette(hue, 2.0),
            palette(hue, 2.0),
        ),
        ThemeVariant::Rainbow => (
            palette(hue, 48.0),
            palette(hue, 16.0),
            palette(turned(60.0), 24.0),
            palette(hue, 0.0),
            palette(hue, 0.0),
        ),
        ThemeVariant::TonalSpot => (
            palette(hue, 36.0),
            palette(hue, 16.0),
            palette(turned(60.0), 24.0),
            palette(hue, 6.0),
            palette(hue, 8.0),
        ),
        ThemeVariant::Expressive => {
            const BREAKPOINTS: [f64; 9] =
                [0.0, 21.0, 51.0, 121.0, 151.0, 191.0, 271.0, 321.0, 360.0];
            (
                palette(turned(240.0), 40.0),
                palette(
                    rotated_hue(
                        source,
                        &BREAKPOINTS,
                        &[45.0, 95.0, 45.0, 20.0, 45.0, 90.0, 45.0, 45.0, 45.0],
                    ),
                    24.0,
                ),
                palette(
                    rotated_hue(
                        source,
                        &BREAKPOINTS,
                        &[120.0, 120.0, 20.0, 45.0, 20.0, 15.0, 20.0, 120.0, 120.0],
                    ),
                    32.0,
                ),
                palette(turned(15.0), 8.0),
                palette(turned(15.0), 12.0),
            )
        }
        ThemeVariant::Vibrant => {
            const BREAKPOINTS: [f64; 9] =
                [0.0, 41.0, 61.0, 101.0, 131.0, 181.0, 251.0, 301.0, 360.0];
            (
                palette(hue, 200.0),
                palette(
                    rotated_hue(
                        source,
                        &BREAKPOINTS,
                        &[18.0, 15.0, 10.0, 12.0, 15.0, 18.0, 15.0, 12.0, 12.0],
                    ),
                    24.0,
                ),
                palette(
                    rotated_hue(
                        source,
                        &BREAKPOINTS,
                        &[35.0, 30.0, 20.0, 25.0, 30.0, 35.0, 30.0, 25.0, 25.0],
                    ),
                    32.0,
                ),
                palette(hue, 10.0),
                palette(hue, 12.0),
            )
        }
    };

    Palettes {
        primary,
        secondary,
        tertiary,
        neutral,
        neutral_variant,
        error: palette(25.0, 84.0),
    }
}

fn spec_2025(source: Hct, variant: ThemeVariant, mode: Mode) -> Palettes {
    let hue = source.hue();
    let dark = mode == Mode::Dark;
    let error_hue = piecewise_hue(
        source,
        &[0.0, 3.0, 13.0, 23.0, 33.0, 43.0, 153.0, 273.0, 360.0],
        &[12.0, 22.0, 32.0, 12.0, 22.0, 32.0, 22.0, 12.0],
    );

    match variant {
        ThemeVariant::Neutral => Palettes {
            primary: palette(hue, if hct::is_blue(hue) { 12.0 } else { 8.0 }),
            secondary: palette(hue, if hct::is_blue(hue) { 6.0 } else { 4.0 }),
            tertiary: palette(
                rotated_hue(
                    source,
                    &[0.0, 38.0, 105.0, 161.0, 204.0, 278.0, 333.0, 360.0],
                    &[-32.0, 26.0, 10.0, -39.0, 24.0, -15.0, -32.0],
                ),
                20.0,
            ),
            neutral: palette(hue, 1.4),
            neutral_variant: palette(hue, 1.4 * 2.2),
            error: palette(error_hue, 50.0),
        },
        ThemeVariant::TonalSpot => Palettes {
            primary: palette(hue, if dark { 26.0 } else { 32.0 }),
            secondary: palette(hue, 16.0),
            tertiary: palette(
                rotated_hue(
                    source,
                    &[0.0, 20.0, 71.0, 161.0, 333.0, 360.0],
                    &[-40.0, 48.0, -32.0, 40.0, -32.0],
                ),
                28.0,
            ),
            neutral: palette(hue, 5.0),
            neutral_variant: palette(hue, 5.0 * 1.7),
            error: palette(error_hue, 60.0),
        },
        ThemeVariant::Expressive => {
            const BREAKPOINTS: [f64; 9] =
                [0.0, 105.0, 140.0, 204.0, 253.0, 278.0, 300.0, 333.0, 360.0];
            let neutral_hue = rotated_hue(
                source,
                &[0.0, 71.0, 124.0, 253.0, 278.0, 300.0, 360.0],
                &[10.0, 0.0, 10.0, 0.0, 10.0, 0.0],
            );
            let neutral_chroma = match (dark, hct::is_yellow(neutral_hue)) {
                (true, true) => 6.0,
                (true, false) => 14.0,
                (false, _) => 18.0,
            };
            let variant_factor = if hct::is_yellow(neutral_hue) {
                1.6
            } else {
                2.3
            };
            Palettes {
                primary: palette(hue, if dark { 36.0 } else { 48.0 }),
                secondary: palette(
                    rotated_hue(
                        source,
                        &BREAKPOINTS,
                        &[-160.0, 155.0, -100.0, 96.0, -96.0, -156.0, -165.0, -160.0],
                    ),
                    if dark { 16.0 } else { 24.0 },
                ),
                tertiary: palette(
                    rotated_hue(
                        source,
                        &BREAKPOINTS,
                        &[-165.0, 160.0, -105.0, 101.0, -101.0, -160.0, -170.0, -165.0],
                    ),
                    48.0,
                ),
                neutral: palette(neutral_hue, neutral_chroma),
                neutral_variant: palette(neutral_hue, neutral_chroma * variant_factor),
                error: palette(error_hue, 64.0),
            }
        }
        ThemeVariant::Vibrant => {
            const BREAKPOINTS: [f64; 6] = [0.0, 38.0, 105.0, 140.0, 333.0, 360.0];
            let neutral_hue = rotated_hue(source, &BREAKPOINTS, &[-14.0, 10.0, -14.0, 10.0, -14.0]);
            Palettes {
                primary: palette(hue, 74.0),
                secondary: palette(neutral_hue, 56.0),
                tertiary: palette(
                    rotated_hue(
                        source,
                        &[0.0, 38.0, 71.0, 105.0, 140.0, 161.0, 253.0, 333.0, 360.0],
                        &[-72.0, 35.0, 24.0, -24.0, 62.0, 50.0, 62.0, -72.0],
                    ),
                    56.0,
                ),
                neutral: palette(neutral_hue, 28.0),
                neutral_variant: palette(neutral_hue, 28.0 * 1.29),
                error: palette(error_hue, 80.0),
            }
        }
        // `DynamicScheme::new` sends every other variant to the 2021 palettes.
        ThemeVariant::Fidelity
        | ThemeVariant::Content
        | ThemeVariant::Monochrome
        | ThemeVariant::Rainbow
        | ThemeVariant::FruitSalad => spec_2021(source, variant),
    }
}
