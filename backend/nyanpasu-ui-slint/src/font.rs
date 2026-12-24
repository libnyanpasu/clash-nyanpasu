use slint::fontique_012::fontique::{Blob, Collection, FallbackKey, Script};

/// Inter 4 at its 18pt optical size, whose family name `Theme.font-family`
/// names. SemiBold covers Latin and Cyrillic; other scripts take a system font either
/// way.
const INTER: [&[u8]; 2] = [
    include_bytes!("../assets/Inter-Regular.ttf"),
    include_bytes!("../assets/Inter-SemiBold.ttf"),
];

/// UI families for one form of the Han script and what is written with it.
struct CjkFamilies {
    /// The start of the application languages that use it.
    language: &'static str,
    names: &'static [&'static str],
}

/// Together these cover Chinese, Japanese and Korean on the supported systems.
const CJK_FAMILIES: [CjkFamilies; 4] = [
    CjkFamilies {
        language: "zh-cn",
        names: &[
            "Microsoft YaHei UI",
            "PingFang SC",
            "Noto Sans CJK SC",
            "Source Han Sans SC",
            "WenQuanYi Micro Hei",
        ],
    },
    CjkFamilies {
        language: "zh-tw",
        names: &[
            "Microsoft JhengHei UI",
            "PingFang TC",
            "Noto Sans CJK TC",
            "Source Han Sans TC",
        ],
    },
    CjkFamilies {
        language: "ja",
        names: &[
            "Yu Gothic UI",
            "Hiragino Sans",
            "Noto Sans CJK JP",
            "Source Han Sans JP",
        ],
    },
    CjkFamilies {
        language: "ko",
        names: &[
            "Malgun Gothic",
            "Apple SD Gothic Neo",
            "Noto Sans CJK KR",
            "Source Han Sans KR",
        ],
    },
];

/// Registers the bundled Inter and sets the CJK fallbacks of the process's font
/// collection for `language`, the application's language tag. Call it once the
/// Slint platform is set and before any text is shaped.
pub fn configure_fonts(language: &str) {
    let mut collection = slint::fontique_012::shared_collection();
    for font in INTER {
        collection.register_fonts(Blob::from(font.to_vec()), None);
    }
    set_font_language(language);
}

/// Changes the language [`configure_fonts`] chose the CJK fallbacks by.
pub fn set_font_language(language: &str) {
    let mut collection = slint::fontique_012::shared_collection();
    let (preferred, others) = cjk_families(language);
    set_cjk_fallbacks(&mut collection, &preferred, &others);
}

/// The families for `language`, and the rest. Any other language takes all as
/// the rest.
fn cjk_families(language: &str) -> (Vec<&'static str>, Vec<&'static str>) {
    let language = language.to_ascii_lowercase();
    let (preferred, others): (Vec<_>, Vec<_>) = CJK_FAMILIES
        .iter()
        .partition(|families| language.starts_with(families.language));
    let names = |families: Vec<&CjkFamilies>| {
        families
            .into_iter()
            .flat_map(|families| families.names.iter().copied())
            .collect()
    };
    (names(preferred), names(others))
}

/// Puts `preferred` before the system's own fallbacks of the CJK scripts and
/// `others` after them. Han characters look different by language, and a
/// system often picks the Japanese or Korean form for Chinese text; one family
/// also does not cover all of CJK.
pub fn set_cjk_fallbacks(collection: &mut Collection, preferred: &[&str], others: &[&str]) {
    let mut ids = |families: &[&str]| -> Vec<_> {
        families
            .iter()
            .filter_map(|name| collection.family_id(name))
            .collect()
    };
    let (preferred, others) = (ids(preferred), ids(others));
    for script in [*b"Hani", *b"Hira", *b"Kana", *b"Hang"] {
        let key = FallbackKey::new(Script::from_bytes(script), None);
        let mut fallbacks = preferred.clone();
        for family in collection.fallback_families(key).chain(others.clone()) {
            if !fallbacks.contains(&family) {
                fallbacks.push(family);
            }
        }
        collection.set_fallbacks(key, fallbacks.into_iter());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_application_language_chooses_the_han_form() {
        let first = |language| cjk_families(language).0.first().copied();
        assert_eq!(first("zh-CN"), Some("Microsoft YaHei UI"));
        assert_eq!(first("zh-tw"), Some("Microsoft JhengHei UI"));
        assert_eq!(first("ko"), Some("Malgun Gothic"));
        assert_eq!(first("en"), None);
        for language in ["zh-cn", "en"] {
            let (preferred, others) = cjk_families(language);
            assert_eq!(preferred.len() + others.len(), 17, "every family stays");
        }
    }
}
