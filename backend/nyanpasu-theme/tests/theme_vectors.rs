//! Compares the theme with what the web UI builds from the same settings (see
//! `frontend/theme/tests/color-vectors.test.ts`).

use nyanpasu_color::{Argb, Mode, ThemeVariant};
use nyanpasu_theme::{ThemeOptions, generate, syntax_colors};

fn argb(hex: &str) -> Argb {
    Argb(0xff00_0000 | u32::from_str_radix(hex, 16).expect("hex color"))
}

#[test]
fn theme_has_the_shape_the_web_ui_reads() {
    let theme = generate(&ThemeOptions::default());
    assert_eq!(
        serde_json::to_string(&theme).expect("theme"),
        include_str!("fixtures/theme.txt").trim_end()
    );
}

#[test]
fn syntax_colors_match_the_web_ui() {
    for line in include_str!("fixtures/syntax.txt").lines() {
        let fields: Vec<&str> = line.split(' ').collect();
        let [seed, variant, mode, ref expected @ ..] = fields[..] else {
            panic!("unknown vector: {line}");
        };
        let variant = match variant {
            "TonalSpot" => ThemeVariant::TonalSpot,
            "Vibrant" => ThemeVariant::Vibrant,
            "Monochrome" => ThemeVariant::Monochrome,
            _ => panic!("unknown variant: {line}"),
        };
        let mode = if mode == "Dark" {
            Mode::Dark
        } else {
            Mode::Light
        };
        let theme = generate(&ThemeOptions {
            source: argb(seed),
            variant,
            ..ThemeOptions::default()
        });
        let colors = syntax_colors(&theme, mode);
        let actual = [
            colors.foreground,
            colors.comment,
            colors.keyword,
            colors.function,
            colors.constant,
            colors.string,
            colors.string_expression,
            colors.parameter,
            colors.punctuation,
            colors.link,
            colors.inserted,
            colors.deleted,
            colors.changed,
        ];
        let expected: Vec<Argb> = expected.iter().map(|&color| argb(color)).collect();
        assert_eq!(actual.as_slice(), expected, "{line}");
    }
}
