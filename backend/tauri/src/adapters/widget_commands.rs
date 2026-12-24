//! Carries out what the user asks for in the statistic widget.

use nyanpasu_config::application::{NetworkStatisticWidgetConfig, NyanpasuAppConfigPatch};
use nyanpasu_core::client::{NyanpasuClient, effects::status::failure_text};
use nyanpasu_runtime_values::{
    configuration::EffectKind,
    hotkey::HotkeyAction,
    runtime::{Degradation, DegradationReason},
};
use nyanpasu_widget_protocol::{ProxyMode, WidgetEvent};
use url::Url;

use super::ui_effects::ports::{WidgetActionFailure, WidgetCommands};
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

    /// Runs `action`, whose failure and whose change left for later are both
    /// `failure` to the user.
    async fn dispatch(
        &self,
        action: HotkeyAction,
        failure: WidgetActionFailure,
    ) -> Result<(), WidgetActionFailure> {
        match self.client.dispatch_hotkey_action(action).await {
            Ok(degradations) if left_unapplied(&degradations) => Err(failure),
            Ok(_) => Ok(()),
            Err(error) => {
                tracing::warn!(%error, %action, "a widget action failed");
                Err(failure)
            }
        }
    }

    /// The system proxy is set after the commit, so its outcome is waited for
    /// apart.
    async fn toggle_system_proxy(&self) -> Result<(), WidgetActionFailure> {
        let failure = WidgetActionFailure::SystemProxy;
        self.dispatch(HotkeyAction::ToggleSystemProxy, failure)
            .await?;
        match self
            .client
            .settled_effect_failure(EffectKind::SystemProxy)
            .await
        {
            Ok(None) => Ok(()),
            // Logged by the effects owner.
            Ok(Some(_)) => Err(failure),
            Err(error) => {
                tracing::warn!(
                    "the outcome of the system proxy change is unknown: {}",
                    failure_text(&error)
                );
                Err(failure)
            }
        }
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
            WidgetEvent::ToggleSystemProxy => self.toggle_system_proxy().await,
            WidgetEvent::ToggleTunMode => {
                self.dispatch(HotkeyAction::ToggleTunMode, WidgetActionFailure::TunMode)
                    .await
            }
            WidgetEvent::SetMode(mode) => {
                let action = match mode {
                    ProxyMode::Rule => HotkeyAction::ClashModeRule,
                    ProxyMode::Global => HotkeyAction::ClashModeGlobal,
                    ProxyMode::Direct => HotkeyAction::ClashModeDirect,
                };
                self.dispatch(action, WidgetActionFailure::Mode).await
            }
        }
    }
}

/// Whether the running core does not follow the committed change yet. The
/// other degradations, such as connections left open, come after the switch
/// itself worked.
fn left_unapplied(degradations: &[Degradation]) -> bool {
    degradations.iter().any(|degradation| {
        matches!(
            degradation.reason,
            DegradationReason::RuntimeDeferred { .. }
        )
    })
}

#[cfg(test)]
mod tests {
    use nyanpasu_runtime_values::runtime::{DegradationPhase, InterruptFailure};

    use super::*;
    use crate::desktop::deep_link::SCHEMES;

    #[test]
    fn the_settings_link_uses_a_scheme_the_app_handles() {
        let link = Url::parse(WIDGET_SETTINGS_LINK).unwrap();
        assert!(SCHEMES.contains(&link.scheme()));
    }

    #[test]
    fn connections_left_open_do_not_fail_the_switch() {
        let degradation = Degradation {
            phase: DegradationPhase::RuntimeApply,
            reason: DegradationReason::ModeInterruptionFailed {
                cause: InterruptFailure::Timeout,
            },
            message: String::new(),
            retryable: false,
        };
        assert!(!left_unapplied(&[degradation]));
    }
}
