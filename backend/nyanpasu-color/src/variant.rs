/// The Material color scheme variant the application theme is built from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, strum::VariantArray)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "snake_case")
)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum ThemeVariant {
    #[default]
    TonalSpot,
    Expressive,
    Fidelity,
    Content,
    Neutral,
    Monochrome,
    Vibrant,
    Rainbow,
    FruitSalad,
}

/// The Material color specification the application theme follows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum ThemeSpecVersion {
    #[default]
    #[cfg_attr(feature = "serde", serde(rename = "2025"))]
    V2025,
    #[cfg_attr(feature = "serde", serde(rename = "2021"))]
    V2021,
}

/// Whether a scheme is for a light or a dark interface.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(
    feature = "serde",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "snake_case")
)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Mode {
    Light,
    Dark,
}
