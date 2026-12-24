//! The widget's context menu: what it lists, and what its entries ask for.

use nyanpasu_material::menu::{MenuIcon, MenuItem, MenuPage, Segment};
use nyanpasu_widget_protocol::{
    ProxyMode, StatisticWidgetVariant, WidgetEvent, WidgetProxyState, WidgetText,
};

/// The width of the panel in logical pixels.
const WIDTH: u16 = 196;
/// How wide it gets for the labels of a language that needs more.
const MAX_WIDTH: u16 = 300;

const OPEN: &str = "open";
const SYSTEM_PROXY: &str = "system-proxy";
const TUN: &str = "tun";
const RULE: &str = "rule";
const GLOBAL: &str = "global";
const DIRECT: &str = "direct";
const LARGE: &str = "large";
const SMALL: &str = "small";
const SETTINGS: &str = "settings";
const HIDE: &str = "hide";

/// `failure` is why the last command of this menu did not take effect.
pub(crate) fn page(
    text: &WidgetText,
    state: WidgetProxyState,
    variant: StatisticWidgetVariant,
    failure: Option<&str>,
) -> MenuPage {
    let action = |id: &str, label: &str, icon| MenuItem::Action {
        id: id.to_owned(),
        label: label.to_owned(),
        icon,
        keeps_open: false,
        enabled: true,
    };
    let toggle = |id: &str, label: &str, icon, checked| MenuItem::Toggle {
        id: id.to_owned(),
        label: label.to_owned(),
        icon,
        checked,
        enabled: true,
    };
    let segment = |id: &str, label: &str, mode| Segment {
        id: id.to_owned(),
        label: label.to_owned(),
        selected: state.mode == mode,
    };
    let resize = match variant {
        StatisticWidgetVariant::Large => {
            action(SMALL, &text.switch_to_small, MenuIcon::CloseFullscreen)
        }
        StatisticWidgetVariant::Small => action(LARGE, &text.switch_to_large, MenuIcon::OpenInFull),
    };
    let mut fixed = vec![
        action(OPEN, &text.open_main_window, MenuIcon::Dashboard),
        MenuItem::Separator,
        toggle(
            SYSTEM_PROXY,
            &text.system_proxy,
            MenuIcon::NetworkPing,
            state.system_proxy,
        ),
        toggle(TUN, &text.tun, MenuIcon::SettingsEthernet, state.tun),
        MenuItem::Segments(vec![
            segment(RULE, &text.rule, ProxyMode::Rule),
            segment(GLOBAL, &text.global, ProxyMode::Global),
            segment(DIRECT, &text.direct, ProxyMode::Direct),
        ]),
        MenuItem::Separator,
        resize,
        action(SETTINGS, &text.widget_settings, MenuIcon::Tune),
        action(HIDE, &text.hide, MenuIcon::Close),
    ];
    fixed.extend(failure.map(|failure| MenuItem::Error(failure.to_owned())));
    MenuPage {
        width: WIDTH,
        fixed,
        scroll: Vec::new(),
    }
    .widened(MAX_WIDTH)
}

/// What the entry `id` of [`page`] asks the application for.
pub(crate) fn event(id: &str) -> Option<WidgetEvent> {
    Some(match id {
        OPEN => WidgetEvent::OpenMainWindow,
        SYSTEM_PROXY => WidgetEvent::ToggleSystemProxy,
        TUN => WidgetEvent::ToggleTunMode,
        RULE => WidgetEvent::SetMode(ProxyMode::Rule),
        GLOBAL => WidgetEvent::SetMode(ProxyMode::Global),
        DIRECT => WidgetEvent::SetMode(ProxyMode::Direct),
        LARGE => WidgetEvent::SetVariant(StatisticWidgetVariant::Large),
        SMALL => WidgetEvent::SetVariant(StatisticWidgetVariant::Small),
        SETTINGS => WidgetEvent::OpenWidgetSettings,
        HIDE => WidgetEvent::Hide,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(page: &MenuPage) -> Vec<&str> {
        page.fixed
            .iter()
            .flat_map(|item| match item {
                MenuItem::Action { id, .. } | MenuItem::Toggle { id, .. } => vec![id.as_str()],
                MenuItem::Segments(segments) => {
                    segments.iter().map(|segment| segment.id.as_str()).collect()
                }
                _ => Vec::new(),
            })
            .collect()
    }

    #[test]
    fn every_entry_asks_for_something_of_its_own() {
        for variant in [StatisticWidgetVariant::Large, StatisticWidgetVariant::Small] {
            let page = page(
                &WidgetText::default(),
                WidgetProxyState::default(),
                variant,
                None,
            );
            let events: Vec<_> = ids(&page)
                .into_iter()
                .map(|id| event(id).expect("the entry has an event"))
                .collect();
            assert_eq!(events.len(), 9);
            for (index, event) in events.iter().enumerate() {
                assert!(!events[..index].contains(event), "{event:?} twice");
            }
            assert!(!events.contains(&WidgetEvent::SetVariant(variant)));
        }
    }

    #[test]
    fn the_menu_shows_the_reported_state_and_the_last_failure() {
        let state = WidgetProxyState {
            system_proxy: false,
            tun: true,
            mode: ProxyMode::Global,
        };
        let page = page(
            &WidgetText::default(),
            state,
            StatisticWidgetVariant::Large,
            Some("no"),
        );
        let checked: Vec<_> = page
            .fixed
            .iter()
            .filter_map(|item| match item {
                MenuItem::Toggle { checked, .. } => Some(*checked),
                _ => None,
            })
            .collect();
        assert_eq!(checked, [false, true]);
        assert!(page.fixed.iter().any(|item| matches!(
            item,
            MenuItem::Segments(segments)
                if segments.iter().map(|segment| segment.selected).eq([false, true, false])
        )));
        assert_eq!(page.fixed.last(), Some(&MenuItem::Error("no".to_owned())));
    }
}
