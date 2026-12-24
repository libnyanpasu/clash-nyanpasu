//! What the statistic widget is told: its messages from the committed view.

use nyanpasu_color::Argb;
use nyanpasu_config::{application::ThemeMode, clash::config::overrides::Mode};
use nyanpasu_core::client::effects::plan::{ThemeDesired, WidgetView};
use nyanpasu_theme::{Appearance, AppearanceMode, DEFAULT_SOURCE, ThemeOptions};
use nyanpasu_widget_protocol::{Message, ProxyMode, WidgetLayout, WidgetProxyState, WidgetText};
use rust_i18n::t;

/// Everything a running widget shows apart from the traffic and its logo.
#[derive(Debug, Clone, PartialEq)]
pub struct WidgetContent {
    pub layout: WidgetLayout,
    pub appearance: Appearance,
    pub state: WidgetProxyState,
    pub text: WidgetText,
}

impl WidgetContent {
    pub(super) fn new(view: &WidgetView, appearance: Appearance) -> Self {
        Self {
            layout: WidgetLayout {
                variant: view.variant,
                style: view.style,
            },
            appearance,
            state: WidgetProxyState {
                system_proxy: view.system_proxy,
                tun: view.tun,
                mode: match view.mode {
                    Mode::Rule => ProxyMode::Rule,
                    Mode::Global => ProxyMode::Global,
                    Mode::Direct => ProxyMode::Direct,
                },
            },
            text: text(view.language.as_str()),
        }
    }

    /// The messages that turn a widget showing `self` into one showing `next`.
    pub(super) fn changes(&self, next: &Self) -> Vec<Message> {
        let mut messages = Vec::new();
        if self.text != next.text {
            messages.push(Message::UpdateText(Box::new(next.text.clone())));
        }
        if self.appearance != next.appearance {
            messages.push(Message::UpdateAppearance(next.appearance));
        }
        if self.layout != next.layout {
            messages.push(Message::UpdateLayout(next.layout));
        }
        if self.state != next.state {
            messages.push(Message::UpdateState(next.state));
        }
        messages
    }
}

/// The appearance `theme` asks for. `accent` is the system's accent color,
/// which a theme without a color of its own takes.
pub(super) fn appearance(theme: &ThemeDesired, accent: Option<Argb>) -> Appearance {
    Appearance {
        options: ThemeOptions {
            source: theme.color.or(accent).unwrap_or(DEFAULT_SOURCE),
            variant: theme.variant,
            contrast_level: theme.contrast_level,
            spec_version: theme.spec_version,
        },
        mode: match theme.mode {
            ThemeMode::Light => AppearanceMode::Light,
            ThemeMode::Dark => AppearanceMode::Dark,
            ThemeMode::System => AppearanceMode::System,
        },
    }
}

fn text(language: &str) -> WidgetText {
    let text = |key: &str| t!(key, locale = language).into_owned();
    WidgetText {
        language: language.to_owned(),
        open_main_window: text("tray.dashboard"),
        system_proxy: text("tray.system_proxy"),
        tun: text("tray.tun_mode"),
        rule: text("widget.rule"),
        global: text("widget.global"),
        direct: text("widget.direct"),
        switch_to_small: text("widget.switch_to_small"),
        switch_to_large: text("widget.switch_to_large"),
        widget_settings: text("widget.settings"),
        hide: text("widget.hide"),
        view_reason: text("widget.view_reason"),
    }
}

#[cfg(test)]
pub(super) mod tests {
    use nyanpasu_color::{ThemeSpecVersion, ThemeVariant};
    use nyanpasu_config::application::{
        I18nLanguage, StatisticWidgetStyle, StatisticWidgetVariant,
    };

    use super::*;

    fn theme(color: Option<Argb>) -> ThemeDesired {
        ThemeDesired {
            mode: ThemeMode::Dark,
            color,
            variant: ThemeVariant::default(),
            contrast_level: 0.0,
            spec_version: ThemeSpecVersion::default(),
        }
    }

    pub(in crate::adapters::ui_effects) fn view(language: I18nLanguage) -> WidgetView {
        WidgetView {
            variant: StatisticWidgetVariant::Large,
            style: StatisticWidgetStyle::Curve,
            theme: theme(None),
            language,
            mode: Mode::Global,
            system_proxy: true,
            tun: false,
        }
    }

    #[test]
    fn a_theme_color_wins_over_the_accent_color() {
        let own = Argb::from_rgb(1, 2, 3);
        let accent = Argb::from_rgb(4, 5, 6);
        let source = |color, accent| appearance(&theme(color), accent).options.source;
        assert_eq!(source(Some(own), Some(accent)), own);
        assert_eq!(source(None, Some(accent)), accent);
        assert_eq!(source(None, None), DEFAULT_SOURCE);
    }

    #[test]
    fn every_language_has_every_text() {
        for language in [
            I18nLanguage::English,
            I18nLanguage::SimplifiedChinese,
            I18nLanguage::TraditionalChinese,
            I18nLanguage::Japanese,
            I18nLanguage::Korean,
            I18nLanguage::Russian,
        ] {
            let text = text(language.as_str());
            for value in [
                &text.open_main_window,
                &text.rule,
                &text.global,
                &text.direct,
                &text.switch_to_small,
                &text.switch_to_large,
                &text.widget_settings,
                &text.hide,
                &text.view_reason,
            ] {
                // A missing key comes back as itself.
                assert!(!value.contains("widget."), "{language:?}: {value}");
                assert!(!value.contains("tray."), "{language:?}: {value}");
            }
        }
    }

    #[test]
    fn only_what_changed_is_sent() {
        let before =
            WidgetContent::new(&view(I18nLanguage::English), appearance(&theme(None), None));
        assert!(before.changes(&before.clone()).is_empty());

        let mut view = view(I18nLanguage::Korean);
        view.tun = true;
        let after = WidgetContent::new(&view, before.appearance);
        let messages = before.changes(&after);
        assert!(
            matches!(
                messages.as_slice(),
                [Message::UpdateText(_), Message::UpdateState(state)]
                    if state.tun && state.mode == ProxyMode::Global
            ),
            "{messages:?}"
        );
    }
}
