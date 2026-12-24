//! What the application and a statistic widget process share: the layouts, the
//! messages both sides send, and the IPC channel that carries them. Nothing
//! here renders, so every widget frontend can use it.

#[cfg(feature = "ipc")]
pub mod ipc;
#[cfg(feature = "ipc")]
mod message;

#[cfg(feature = "ipc")]
pub use message::{
    Logo, LogoPreset, Message, ProxyMode, StatisticMessage, WidgetEvent, WidgetInit,
    WidgetProxyState, WidgetText,
};

/// How much the widget shows.
#[derive(Debug, serde::Serialize, serde::Deserialize, specta::Type, Copy, Clone, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StatisticWidgetVariant {
    Large,
    Small,
}

/// What the widget looks like.
#[derive(
    Debug, Default, serde::Serialize, serde::Deserialize, specta::Type, Copy, Clone, PartialEq, Eq,
)]
#[serde(rename_all = "snake_case")]
pub enum StatisticWidgetStyle {
    /// The speeds and totals next to the logo.
    #[default]
    Numbers,
    /// The download speed over the curve of its last minute.
    Curve,
    /// The speeds on a surface colored by the proxy state.
    Tinted,
}

/// The window a widget shows.
#[derive(Debug, serde::Serialize, serde::Deserialize, Copy, Clone, PartialEq, Eq)]
pub struct WidgetLayout {
    pub variant: StatisticWidgetVariant,
    pub style: StatisticWidgetStyle,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layouts_keep_their_config_names() {
        for (variant, name) in [
            (StatisticWidgetVariant::Large, "\"large\""),
            (StatisticWidgetVariant::Small, "\"small\""),
        ] {
            assert_eq!(serde_json::to_string(&variant).unwrap(), name);
        }
        for (style, name) in [
            (StatisticWidgetStyle::Numbers, "\"numbers\""),
            (StatisticWidgetStyle::Curve, "\"curve\""),
            (StatisticWidgetStyle::Tinted, "\"tinted\""),
        ] {
            assert_eq!(serde_json::to_string(&style).unwrap(), name);
        }
    }
}
