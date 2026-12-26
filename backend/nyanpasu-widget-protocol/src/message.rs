use nyanpasu_theme::Appearance;
use serde::{Deserialize, Serialize};

use crate::{StatisticWidgetVariant, WidgetLayout};

/// A state of the bundled cat logo, which has a colour per proxy state.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LogoPreset {
    #[default]
    Default,
    System,
    Tun,
}

/// The logo a widget shows.
#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
pub enum Logo {
    /// The bundled cat, drawn from its vector source.
    Builtin(LogoPreset),
    /// A PNG image, rasterized by the widget at the size it is drawn at.
    Image(Vec<u8>),
}

/// An image is shown as a preview: the whole PNG would be every byte of it.
impl std::fmt::Debug for Logo {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Builtin(preset) => f.debug_tuple("Builtin").field(preset).finish(),
            Self::Image(bytes) => f
                .debug_tuple("Image")
                .field(&nyanpasu_log_preview::bytes(bytes))
                .finish(),
        }
    }
}

impl Default for Logo {
    fn default() -> Self {
        Self::Builtin(LogoPreset::Default)
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub struct StatisticMessage {
    pub download_total: u64,
    pub upload_total: u64,
    pub download_speed: u64,
    pub upload_speed: u64,
}

/// How the core routes connections.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum ProxyMode {
    #[default]
    Rule,
    Global,
    Direct,
}

/// What the widget's menu switches. The widget shows what the application
/// reports here, never what it asked for.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub struct WidgetProxyState {
    pub system_proxy: bool,
    pub tun: bool,
    pub mode: ProxyMode,
}

/// The texts of the widget in the application's language, which the widget
/// process has no translations of.
#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct WidgetText {
    /// The application's language tag, to choose fonts by.
    pub language: String,
    pub open_main_window: String,
    pub system_proxy: String,
    pub tun: String,
    pub rule: String,
    pub global: String,
    pub direct: String,
    pub switch_to_small: String,
    pub switch_to_large: String,
    pub widget_settings: String,
    pub hide: String,
    /// What a click does while a failure is shown.
    pub view_reason: String,
}

/// Everything the first frame of a widget needs.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct WidgetInit {
    pub layout: WidgetLayout,
    pub appearance: Appearance,
    pub state: WidgetProxyState,
    pub text: WidgetText,
    pub logo: Logo,
}

/// What the application sends. A variant keeps its position: the encoding
/// names it by that.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub enum Message {
    Stop,
    UpdateStatistic(StatisticMessage),
    UpdateLogo(Logo),
    /// The first message; the widget shows nothing before it.
    Init(Box<WidgetInit>),
    UpdateLayout(WidgetLayout),
    UpdateAppearance(Appearance),
    UpdateState(WidgetProxyState),
    UpdateText(Box<WidgetText>),
    /// A command of the widget did not take effect. Carries a short text for
    /// the user.
    ActionFailed(String),
}

/// What the user asks for in the widget.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum WidgetEvent {
    OpenMainWindow,
    OpenWidgetSettings,
    /// Turn the widget off.
    Hide,
    SetVariant(StatisticWidgetVariant),
    ToggleSystemProxy,
    ToggleTunMode,
    SetMode(ProxyMode),
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::StatisticWidgetStyle;

    /// The payload nyanpasu-local-channel frames: the variant index, then the
    /// fields in declaration order.
    #[test]
    fn messages_keep_their_wire_layout() {
        let statistic = Message::UpdateStatistic(StatisticMessage {
            download_total: 1,
            upload_total: 2,
            download_speed: 3,
            upload_speed: 4,
        });
        let logo = |preset| Message::UpdateLogo(Logo::Builtin(preset));
        for (message, bytes) in [
            (Message::Stop, vec![0]),
            (statistic, vec![1, 1, 2, 3, 4]),
            (logo(LogoPreset::Default), vec![2, 0, 0]),
            (logo(LogoPreset::System), vec![2, 0, 1]),
            (logo(LogoPreset::Tun), vec![2, 0, 2]),
            (
                Message::UpdateLogo(Logo::Image(vec![0x89, b'P'])),
                vec![2, 1, 2, 0x89, b'P'],
            ),
            (
                Message::UpdateLayout(WidgetLayout {
                    variant: StatisticWidgetVariant::Small,
                    style: StatisticWidgetStyle::Tinted,
                }),
                vec![4, 1, 2],
            ),
            (
                Message::UpdateState(WidgetProxyState {
                    system_proxy: true,
                    tun: false,
                    mode: ProxyMode::Direct,
                }),
                vec![6, 1, 0, 2],
            ),
            (
                Message::ActionFailed("no".to_owned()),
                vec![8, 2, b'n', b'o'],
            ),
        ] {
            assert_eq!(postcard::to_stdvec(&message).unwrap(), bytes);
            assert_eq!(postcard::from_bytes::<Message>(&bytes).unwrap(), message);
        }
    }

    #[test]
    fn an_init_survives_the_channel_encoding() {
        let init = Message::Init(Box::new(WidgetInit {
            layout: WidgetLayout {
                variant: StatisticWidgetVariant::Large,
                style: StatisticWidgetStyle::Curve,
            },
            appearance: Appearance::default(),
            state: WidgetProxyState::default(),
            text: WidgetText {
                language: "zh-cn".to_owned(),
                hide: "隐藏".to_owned(),
                ..WidgetText::default()
            },
            logo: Logo::default(),
        }));
        let bytes = postcard::to_stdvec(&init).unwrap();
        assert_eq!(bytes[0], 3);
        assert_eq!(postcard::from_bytes::<Message>(&bytes).unwrap(), init);
    }

    #[test]
    fn image_logos_debug_as_a_preview() {
        let png = vec![0x42; 256 * 1024];
        let debug = format!("{:?}", Message::UpdateLogo(Logo::Image(png.clone())));
        assert_eq!(
            debug,
            format!("UpdateLogo(Image({:?}))", nyanpasu_log_preview::bytes(&png))
        );
        assert!(debug.len() < 100, "{debug}");
        assert_eq!(
            format!("{:?}", Logo::Builtin(LogoPreset::Tun)),
            "Builtin(Tun)"
        );
    }
}
