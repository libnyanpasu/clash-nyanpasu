//! Tells the user what a shortcut did while the main window is not in front.

use nyanpasu_config::clash::config::overrides::Mode;
use nyanpasu_core::client::{NyanpasuClient, effects::plan::TrayPartDesired};
use nyanpasu_material::{menu::MenuIcon, toast::ToastContent};
use nyanpasu_runtime_values::{hotkey::HotkeyAction, runtime::Degradation};
use rust_i18n::t;
use tauri::{AppHandle, Manager as _};

use super::switches;
use crate::{
    consts::MAIN_WINDOW_LABEL,
    core::tray::{is_wayland_session, toast_place},
    desktop::shell_ui::{ShellUiClient, tray_menu::TrayMenuFailure},
};

/// Shows the outcome of shortcuts in the shell UI.
pub struct HotkeyToasts {
    client: NyanpasuClient,
    app_handle: AppHandle,
    shell_ui: ShellUiClient,
}

impl HotkeyToasts {
    pub fn new(client: NyanpasuClient, app_handle: AppHandle, shell_ui: ShellUiClient) -> Self {
        Self {
            client,
            app_handle,
            shell_ui,
        }
    }

    /// Shows what became of `action`, once that is known. `committed` is what
    /// did not follow its change, or `None` if there was no change.
    pub async fn report(&self, action: HotkeyAction, committed: Option<Vec<Degradation>>) {
        let config = self.client.app_config_snapshot();
        // A Wayland client cannot place its windows.
        if !config.hotkey_toast || Subject::of(action).is_none() || is_wayland_session() {
            return;
        }
        let worked = match committed {
            Some(degradations) => switches::is_in_effect(&self.client, action, &degradations).await,
            None => false,
        };
        if self.is_main_window_in_front() {
            return;
        }
        let part = self.client.tray_view().part;
        let Some(content) = toast(action, worked, &part, config.language.as_str()) else {
            return;
        };
        match toast_place(&self.app_handle) {
            Some(place) => self.shell_ui.show_toast(content, place),
            None => tracing::warn!("no monitor to show the outcome of {action} on"),
        }
    }

    fn is_main_window_in_front(&self) -> bool {
        self.app_handle
            .get_webview_window(MAIN_WINDOW_LABEL)
            .is_some_and(|window| window.is_focused().unwrap_or(false))
    }
}

/// What an action switches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Subject {
    Mode,
    SystemProxy,
    TunMode,
    TransparentProxy,
}

impl Subject {
    /// `None` for the action whose outcome is a window.
    fn of(action: HotkeyAction) -> Option<Self> {
        match action {
            HotkeyAction::OpenOrCloseDashboard => None,
            HotkeyAction::ClashModeRule
            | HotkeyAction::ClashModeGlobal
            | HotkeyAction::ClashModeDirect => Some(Self::Mode),
            HotkeyAction::ToggleSystemProxy
            | HotkeyAction::EnableSystemProxy
            | HotkeyAction::DisableSystemProxy => Some(Self::SystemProxy),
            HotkeyAction::ToggleTunMode
            | HotkeyAction::EnableTunMode
            | HotkeyAction::DisableTunMode => Some(Self::TunMode),
            HotkeyAction::ToggleTransparentProxy
            | HotkeyAction::EnableTransparentProxy
            | HotkeyAction::DisableTransparentProxy => Some(Self::TransparentProxy),
        }
    }
}

/// The toast for `action`. A change that worked shows the committed state in
/// `part` rather than what the action asked for.
fn toast(
    action: HotkeyAction,
    worked: bool,
    part: &TrayPartDesired,
    language: &str,
) -> Option<ToastContent> {
    let text = |key: &str| t!(key, locale = language).into_owned();
    let switch = |label: &str, on: bool| {
        let state = if on {
            "tray.proxy_action.enabled"
        } else {
            "tray.proxy_action.disabled"
        };
        (text(label), text(state))
    };
    let (icon, failure, (label, detail)) = match Subject::of(action)? {
        Subject::Mode => {
            let mode = match part.mode {
                Mode::Rule => "tray.rule_mode",
                Mode::Global => "tray.global_mode",
                Mode::Direct => "tray.direct_mode",
            };
            (
                MenuIcon::Public,
                TrayMenuFailure::Mode,
                (text(mode), String::new()),
            )
        }
        Subject::SystemProxy => (
            MenuIcon::NetworkPing,
            TrayMenuFailure::SystemProxy,
            switch("tray.system_proxy", part.system_proxy),
        ),
        Subject::TunMode => (
            MenuIcon::SettingsEthernet,
            TrayMenuFailure::TunMode,
            switch("tray.tun_mode", part.tun),
        ),
        Subject::TransparentProxy => (
            MenuIcon::AltRoute,
            TrayMenuFailure::TransparentProxy,
            switch("tray.transparent_proxy", part.transparent_proxy),
        ),
    };
    Some(if worked {
        ToastContent {
            icon,
            label,
            detail,
            failed: false,
        }
    } else {
        ToastContent {
            icon,
            label: failure.text(language),
            detail: String::new(),
            failed: true,
        }
    })
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{TrayLeftClickAction, TrayNormalIconTone};

    use super::*;

    fn part() -> TrayPartDesired {
        TrayPartDesired {
            mode: Mode::Global,
            system_proxy: true,
            tun: false,
            transparent_proxy: false,
            service_mode: true,
            text: false,
            traffic: false,
            left_click_action: TrayLeftClickAction::OpenApp,
            normal_icon_tone: TrayNormalIconTone::Auto,
        }
    }

    fn shown(action: HotkeyAction, worked: bool) -> Option<(String, String, bool)> {
        toast(action, worked, &part(), "en").map(|toast| (toast.label, toast.detail, toast.failed))
    }

    #[test]
    fn a_change_that_worked_shows_the_committed_state() {
        let expected = |label: &str, detail: &str| Some((label.into(), detail.into(), false));
        assert_eq!(
            shown(HotkeyAction::ToggleSystemProxy, true),
            expected("System Proxy", "Enabled")
        );
        assert_eq!(
            shown(HotkeyAction::ToggleTunMode, true),
            expected("TUN Mode", "Disabled")
        );
        assert_eq!(
            shown(HotkeyAction::ClashModeRule, true),
            expected("Global Mode", "")
        );
    }

    #[test]
    fn a_change_that_did_not_work_says_so() {
        for action in HotkeyAction::all() {
            let toast = shown(*action, false);
            if *action == HotkeyAction::OpenOrCloseDashboard {
                assert_eq!(toast, None);
                continue;
            }
            let (label, detail, failed) = toast.unwrap();
            assert!(failed && detail.is_empty() && !label.contains("failed."));
        }
    }
}
