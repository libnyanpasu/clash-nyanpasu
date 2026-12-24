//! Carries out what the user asks for in the statistic widget.

use nyanpasu_config::application::{NetworkStatisticWidgetConfig, NyanpasuAppConfigPatch};
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_runtime_values::hotkey::HotkeyAction;
use nyanpasu_widget_protocol::{ProxyMode, WidgetEvent};
use url::Url;

use super::{
    switches,
    ui_effects::ports::{WidgetActionFailure, WidgetCommands},
};
use crate::desktop::{
    deep_link,
    first_run::{EntryTrigger, open_app_entry},
};

/// The deep link to the settings page of the widget. The frontend opens only
/// the pages it lists for this scheme.
const WIDGET_SETTINGS_LINK: &str = "clash-nyanpasu://settings/widget";

/// Runs the widget's requests on the client and the application's windows.
pub struct ClientWidgetCommands {
    client: NyanpasuClient,
    app_handle: tauri::AppHandle,
}

impl ClientWidgetCommands {
    pub fn new(client: NyanpasuClient, app_handle: tauri::AppHandle) -> Self {
        Self { client, app_handle }
    }

    async fn configure(
        &self,
        widget: NetworkStatisticWidgetConfig,
    ) -> Result<(), WidgetActionFailure> {
        let patch = NyanpasuAppConfigPatch {
            network_statistic_widget: Some(widget),
            ..Default::default()
        };
        self.client
            .patch_app_config(patch)
            .await
            .map(drop)
            .map_err(|error| {
                tracing::warn!("could not change the widget from its menu: {error}");
                WidgetActionFailure::Widget
            })
    }

    async fn switch(
        &self,
        action: HotkeyAction,
        failure: WidgetActionFailure,
    ) -> Result<(), WidgetActionFailure> {
        switches::took_effect(&self.client, action)
            .await
            .then_some(())
            .ok_or(failure)
    }
}

#[async_trait::async_trait]
impl WidgetCommands for ClientWidgetCommands {
    async fn run(&self, event: WidgetEvent) -> Result<(), WidgetActionFailure> {
        match event {
            WidgetEvent::OpenMainWindow => open_app_entry(&self.app_handle, EntryTrigger::User)
                .map_err(|error| {
                    tracing::error!("failed to open the main window from the widget: {error:#}");
                    WidgetActionFailure::Window
                }),
            WidgetEvent::OpenWidgetSettings => {
                let link = Url::parse(WIDGET_SETTINGS_LINK).expect("the link is a constant URL");
                deep_link::deliver(&self.app_handle, &link);
                Ok(())
            }
            WidgetEvent::Hide => self.configure(NetworkStatisticWidgetConfig::Disabled).await,
            WidgetEvent::SetVariant(variant) => {
                self.configure(NetworkStatisticWidgetConfig::Enabled(variant))
                    .await
            }
            WidgetEvent::ToggleSystemProxy => {
                self.switch(
                    HotkeyAction::ToggleSystemProxy,
                    WidgetActionFailure::SystemProxy,
                )
                .await
            }
            WidgetEvent::ToggleTunMode => {
                self.switch(HotkeyAction::ToggleTunMode, WidgetActionFailure::TunMode)
                    .await
            }
            WidgetEvent::SetMode(mode) => {
                let action = match mode {
                    ProxyMode::Rule => HotkeyAction::ClashModeRule,
                    ProxyMode::Global => HotkeyAction::ClashModeGlobal,
                    ProxyMode::Direct => HotkeyAction::ClashModeDirect,
                };
                self.switch(action, WidgetActionFailure::Mode).await
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desktop::deep_link::SCHEMES;

    #[test]
    fn the_settings_link_uses_a_scheme_the_app_handles() {
        let link = Url::parse(WIDGET_SETTINGS_LINK).unwrap();
        assert!(SCHEMES.contains(&link.scheme()));
    }
}
