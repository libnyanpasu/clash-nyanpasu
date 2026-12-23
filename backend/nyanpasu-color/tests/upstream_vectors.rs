//! Compares the port with the vectors the upstream package wrote.

use nyanpasu_color::{
    Argb, DynamicScheme, Hct, Mode, Role, ThemeSpecVersion, ThemeVariant, TonalPalette, blend,
    contrast, quantize,
    score::{self, ScoreOptions},
};
use strum::VariantArray;

fn argb(hex: &str) -> Argb {
    Argb(0xff00_0000 | u32::from_str_radix(hex, 16).expect("hex color"))
}

fn number(text: &str) -> f64 {
    text.parse().expect("number")
}

/// Upstream takes `pow`, `sin` and `cos` from its host, so only colors are
/// exact. The last bits of the floats behind them differ.
fn assert_close(actual: f64, expected: f64, line: &str) {
    assert!(
        (actual - expected).abs() < 1e-9,
        "{actual} != {expected}: {line}"
    );
}

#[test]
fn hct_matches_upstream() {
    for line in include_str!("fixtures/hct.txt").lines() {
        match line.split(' ').collect::<Vec<_>>()[..] {
            ["solve", hue, chroma, tone, color] => {
                let solved = Hct::new(number(hue), number(chroma), number(tone));
                assert_eq!(solved.argb(), argb(color), "{line}");
            }
            ["read", color, hue, chroma, tone] => {
                let read = Hct::from_argb(argb(color));
                assert_close(read.hue(), number(hue), line);
                assert_close(read.chroma(), number(chroma), line);
                assert_close(read.tone(), number(tone), line);
            }
            _ => panic!("unknown vector: {line}"),
        }
    }
}

#[test]
fn palette_blend_and_contrast_match_upstream() {
    for line in include_str!("fixtures/primitives.txt").lines() {
        match line.split(' ').collect::<Vec<_>>()[..] {
            ["tone", hue, chroma, tone, color] => {
                let palette = TonalPalette::from_hue_chroma(number(hue), number(chroma));
                assert_eq!(palette.tone(number(tone)), argb(color), "{line}");
            }
            ["harmonize", design, source, color] => {
                assert_eq!(
                    blend::harmonize(argb(design), argb(source)),
                    argb(color),
                    "{line}"
                );
            }
            ["ratio", a, b, ratio] => {
                assert_close(
                    contrast::ratio_of_tones(number(a), number(b)),
                    number(ratio),
                    line,
                );
            }
            _ => panic!("unknown vector: {line}"),
        }
    }
}

#[test]
fn dynamic_schemes_match_upstream() {
    let mut lines = include_str!("fixtures/scheme.txt").lines();
    let roles: Vec<String> = Role::VARIANTS
        .iter()
        .map(|role| format!("{role:?}"))
        .collect();
    assert_eq!(
        lines.next(),
        Some(format!("roles {}", roles.join(" ")).as_str())
    );

    let mut mismatches = Vec::new();
    for line in lines {
        let fields: Vec<&str> = line.split(' ').collect();
        let [
            seed,
            variant,
            mode,
            spec_version,
            contrast_level,
            ref colors @ ..,
        ] = fields[..]
        else {
            panic!("unknown vector: {line}");
        };
        let scheme = DynamicScheme::new(
            Hct::from_argb(argb(seed)),
            *ThemeVariant::VARIANTS
                .iter()
                .find(|candidate| format!("{candidate:?}") == variant)
                .expect("variant"),
            if mode == "Dark" {
                Mode::Dark
            } else {
                Mode::Light
            },
            number(contrast_level),
            match spec_version {
                "2025" => ThemeSpecVersion::V2025,
                _ => ThemeSpecVersion::V2021,
            },
        );
        assert_eq!(colors.len(), Role::VARIANTS.len(), "{line}");
        for (&role, &color) in Role::VARIANTS.iter().zip(colors) {
            if scheme.argb(role) != argb(color) {
                mismatches.push(format!(
                    "{seed} {variant} {mode} {spec_version} {contrast_level} {role:?}: \
                     {:06x} != {color}",
                    scheme.argb(role).0 & 0x00ff_ffff
                ));
            }
        }
    }
    assert!(
        mismatches.is_empty(),
        "{} colors differ, first ones:\n{}",
        mismatches.len(),
        mismatches[..mismatches.len().min(30)].join("\n")
    );
}

/// `argb:population` pairs, as the quantizer returns and the scorer takes them.
fn populations(fields: &[&str]) -> Vec<(Argb, u32)> {
    fields
        .iter()
        .map(|field| {
            let (color, population) = field.split_once(':').expect("color:population");
            (full_argb(color), population.parse().expect("population"))
        })
        .collect()
}

/// A color with its alpha, as eight hex digits.
fn full_argb(hex: &str) -> Argb {
    Argb(u32::from_str_radix(hex, 16).expect("hex color"))
}

#[test]
fn quantize_and_score_match_upstream() {
    for line in include_str!("fixtures/quantize.txt").lines() {
        let fields: Vec<&str> = line.split(' ').collect();
        let arrow = fields
            .iter()
            .position(|&field| field == "=>")
            .expect("result");
        let (input, expected) = (&fields[..arrow], &fields[arrow + 1..]);
        match input[..] {
            ["quantize", max_colors, ref pixels @ ..] => {
                let pixels: Vec<Argb> = pixels.iter().map(|&pixel| full_argb(pixel)).collect();
                let max_colors = max_colors.parse().expect("max colors");
                assert_eq!(
                    quantize::celebi(&pixels, max_colors),
                    populations(expected),
                    "{line}"
                );
            }
            ["score", desired, fallback, filter, ref colors @ ..] => {
                let options = ScoreOptions {
                    desired: desired.parse().expect("desired"),
                    fallback: (fallback != "none").then(|| full_argb(fallback)),
                    filter: filter == "true",
                };
                let expected: Vec<Argb> = expected.iter().map(|&color| full_argb(color)).collect();
                assert_eq!(
                    score::score(&populations(colors), options),
                    expected,
                    "{line}"
                );
            }
            _ => panic!("unknown vector: {line}"),
        }
    }
}

#[test]
fn degenerate_inputs_do_not_panic() {
    assert!(quantize::celebi(&[Argb::from_rgb(1, 2, 3)], 0).is_empty());
    assert!(quantize::celebi(&[], usize::MAX).is_empty());
    let nothing = ScoreOptions {
        desired: 0,
        fallback: None,
        filter: true,
    };
    assert!(score::score(&[(Argb::from_rgb(1, 2, 3), 0)], nothing).is_empty());
    assert_eq!(
        Hct::new(f64::NAN, f64::INFINITY, f64::NAN).argb(),
        argb("000000")
    );
}
