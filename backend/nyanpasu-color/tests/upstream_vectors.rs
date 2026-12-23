//! Compares the port with the vectors the upstream package wrote.

use nyanpasu_color::{Argb, Hct, TonalPalette, blend, contrast};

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
