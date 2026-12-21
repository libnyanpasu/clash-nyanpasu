//! Desktop delivery has no dialog fallback and cannot withdraw a submitted banner.
use std::sync::Arc;

use nyanpasu_core::client::activity::policy::{
    Availability, DeliveryOutcome, OsNotificationPort, SystemNotice,
};
use tauri::{AppHandle, Manager, plugin::PermissionState};
use tauri_plugin_notification::NotificationExt;
use tokio_util::sync::CancellationToken;

use crate::{
    consts::MAIN_WINDOW_LABEL, desktop::main_thread::MainThreadExecutor, window::WindowManager,
};

pub(crate) struct TauriOsNotification {
    pub app: AppHandle,
    pub executor: Arc<dyn MainThreadExecutor>,
    pub portable: bool,
    pub shutdown: CancellationToken,
}

impl TauriOsNotification {
    fn inspect(app: &AppHandle, portable: bool, shutdown: &CancellationToken) -> Availability {
        if portable {
            return Availability::Unsupported;
        }
        if shutdown.is_cancelled() || app.try_state::<WindowManager>().is_none() {
            return Availability::Unknown;
        }
        if !app
            .try_state::<nyanpasu_core::client::NyanpasuClient>()
            .is_some_and(|client| client.app_config_snapshot().enable_activity_notifications)
        {
            return Availability::Denied;
        }
        match app.notification().permission_state() {
            Ok(PermissionState::Granted) => {}
            Ok(_) => return Availability::Denied,
            Err(_) => return Availability::Unknown,
        }
        let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return Availability::Absent;
        };
        match (window.is_minimized(), window.is_visible()) {
            (Ok(true), Ok(_)) => Availability::Minimized,
            (Ok(false), Ok(false)) => Availability::Hidden,
            (Ok(false), Ok(true)) => Availability::Visible,
            _ => Availability::Unknown,
        }
    }
}

#[async_trait::async_trait]
impl OsNotificationPort for TauriOsNotification {
    async fn availability(&self) -> Availability {
        let app = self.app.clone();
        let shutdown = self.shutdown.clone();
        let portable = self.portable;
        self.executor
            .run(move || Self::inspect(&app, portable, &shutdown))
            .await
            .unwrap_or(Availability::Unknown)
    }
    async fn show_if_hidden(
        &self,
        notice: SystemNotice,
        revoked: CancellationToken,
    ) -> DeliveryOutcome {
        let app = self.app.clone();
        let shutdown = self.shutdown.clone();
        let portable = self.portable;
        self.executor
            .run(move || {
                let availability = Self::inspect(&app, portable, &shutdown);
                if !availability.hidden() || revoked.is_cancelled() {
                    tracing::debug!(
                        target: "nyanpasu::activity",
                        gate = "G8", outcome = "suppressed", reason = ?availability
                    );
                    return match availability {
                        Availability::Unsupported => DeliveryOutcome::Unsupported,
                        Availability::Denied => DeliveryOutcome::Denied,
                        _ => DeliveryOutcome::Suppressed,
                    };
                }
                let class: &'static str = notice.class.into();
                let key = format!("activity.{class}");
                let mut body = rust_i18n::t!(&key).into_owned();
                if notice.count > 1 {
                    body.push_str(&format!(" (×{})", notice.count))
                }
                match app
                    .notification()
                    .builder()
                    .title("Clash Nyanpasu")
                    .body(body)
                    .show()
                {
                    Ok(()) => DeliveryOutcome::Submitted,
                    Err(_) => {
                        tracing::warn!(
                            target: "nyanpasu::activity",
                            gate = "G8", outcome = "failed", reason = "submission"
                        );
                        DeliveryOutcome::Failed
                    }
                }
            })
            .await
            .unwrap_or(DeliveryOutcome::Failed)
    }
}

#[cfg(test)]
mod tests {
    use nyanpasu_core::client::activity::policy::NotificationClass;
    use strum::VariantArray as _;

    #[test]
    fn desktop_banners_have_fixed_templates_in_every_locale() {
        for locale in [
            include_str!("../../locales/en.json"),
            include_str!("../../locales/ja.json"),
            include_str!("../../locales/ko.json"),
            include_str!("../../locales/ru.json"),
            include_str!("../../locales/zh-cn.json"),
            include_str!("../../locales/zh-tw.json"),
        ] {
            let messages: serde_json::Value = serde_json::from_str(locale).unwrap();
            for class in NotificationClass::VARIANTS {
                let key: &'static str = class.into();
                let body = messages["activity"][key].as_str().unwrap();
                assert!(!body.is_empty() && !body.contains("%{"));
            }
        }
    }
}
