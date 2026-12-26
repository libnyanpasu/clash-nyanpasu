//! Chooses which window an app entry request shows and completes the first-run handoff.

use anyhow::{Context as _, Result};
use nyanpasu_core::client::{
    NyanpasuClient,
    activity::policy::{NotificationClass, OsNotificationPort as _, SystemNotice},
    first_run::FirstRunStatus,
};
use std::sync::Arc;
use tauri::{AppHandle, Manager as _};

use crate::{
    adapters::os_notification::TauriOsNotification,
    consts::{FIRST_RUN_WINDOW_LABEL, MAIN_WINDOW_LABEL},
    desktop::section_windows,
    window::{
        WindowManager, WindowPresentation,
        kinds::{FirstRunWindow, MainWindow},
    },
};

const CORE_MANAGER_PATH: &str = "/main/settings/clash/core-manager";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryTrigger {
    Startup,
    User,
    Hotkey,
    DeepLink,
    CoreManager,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EntryWindow {
    FirstRun,
    Main,
    Nothing,
}

fn entry_window(status: &FirstRunStatus, trigger: EntryTrigger, silent_start: bool) -> EntryWindow {
    if status.notice_required() {
        EntryWindow::FirstRun
    } else if trigger == EntryTrigger::Startup && silent_start {
        EntryWindow::Nothing
    } else {
        EntryWindow::Main
    }
}

/// Every entry into the app's main UI goes through this decision, including silent startup.
pub fn open_app_entry(app: &AppHandle, trigger: EntryTrigger) -> Result<()> {
    if let Some(presentation) = request_entry(app, trigger)? {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            crate::log_err!(complete_handoff(&app, presentation).await);
        });
    }
    Ok(())
}

/// For RPC callers, carry presentation failure back to the setup UI.
pub async fn open_app_entry_and_wait(app: &AppHandle, trigger: EntryTrigger) -> Result<()> {
    if let Some(presentation) = request_entry(app, trigger)? {
        complete_handoff(app, presentation).await?;
    }
    Ok(())
}

fn request_entry(app: &AppHandle, trigger: EntryTrigger) -> Result<Option<WindowPresentation>> {
    let windows = app
        .try_state::<WindowManager>()
        .context("window manager is not ready")?;
    let client = app
        .try_state::<NyanpasuClient>()
        .context("application client is not ready")?;
    let status = client.first_run_status();
    let silent_start = client.app_config_snapshot().enable_silent_start;
    match entry_window(&status, trigger, silent_start) {
        EntryWindow::FirstRun => {
            windows.open(&FirstRunWindow, None)?;
        }
        EntryWindow::Main if windows.is_wanted(FIRST_RUN_WINDOW_LABEL) => {
            let presentation = windows.open_presented(&MainWindow)?;
            section_windows::restore(app);
            return Ok(Some(presentation));
        }
        EntryWindow::Main
            if trigger == EntryTrigger::Hotkey && windows.is_wanted(MAIN_WINDOW_LABEL) =>
        {
            windows.close(MAIN_WINDOW_LABEL);
        }
        EntryWindow::Main if trigger == EntryTrigger::CoreManager => {
            section_windows::open_in_main(app, CORE_MANAGER_PATH)?;
        }
        EntryWindow::Main => {
            windows.open(&MainWindow, None)?;
            section_windows::restore(app);
        }
        EntryWindow::Nothing => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if app
                    .state::<NyanpasuClient>()
                    .selected_core_block()
                    .await
                    .is_some()
                {
                    let desktop = app.state::<Arc<TauriOsNotification>>();
                    desktop
                        .show_if_hidden(
                            SystemNotice {
                                class: NotificationClass::CoreBlocked,
                                count: 1,
                            },
                            desktop.shutdown.child_token(),
                        )
                        .await;
                }
            });
        }
    }
    Ok(None)
}

async fn complete_handoff(app: &AppHandle, presentation: WindowPresentation) -> Result<()> {
    open_then_dismiss(presentation.wait(), || {
        app.state::<WindowManager>().close(FIRST_RUN_WINDOW_LABEL);
    })
    .await?;
    if app
        .state::<NyanpasuClient>()
        .selected_core_block()
        .await
        .is_some()
    {
        section_windows::open_in_main(app, CORE_MANAGER_PATH)?;
    }
    Ok(())
}

async fn open_then_dismiss(
    presentation: impl std::future::Future<Output = Result<()>>,
    dismiss_first_run: impl FnOnce(),
) -> Result<()> {
    presentation.await?;
    dismiss_first_run();
    Ok(())
}

/// Closing an unaccepted notice is declining; after commitment closing only dismisses a window.
pub fn on_first_run_dismissed(app: &AppHandle) {
    let client = app.state::<NyanpasuClient>();
    if client.first_run_status().notice_required() {
        crate::utils::help::quit_application(app);
    } else {
        #[cfg(target_os = "macos")]
        app.state::<WindowManager>().release_dock_icon();
    }
}

#[cfg(test)]
mod tests {
    use jiff::Timestamp;
    use nyanpasu_config::application::{I18nLanguage, NoticeRevision};
    use nyanpasu_core::client::{
        NyanpasuClient,
        first_run::{FirstRunStatus, NoticeStatus, USAGE_NOTICE_REVISION},
        test_support,
    };
    use std::cell::RefCell;

    use super::{EntryTrigger, EntryWindow, entry_window, open_then_dismiss};

    #[test]
    fn every_entry_respects_pending_notice_even_in_silent_start() {
        let required = FirstRunStatus {
            notice: NoticeStatus::Required {
                revision: NoticeRevision(1),
                previous: None,
            },
        };
        let accepted = FirstRunStatus {
            notice: NoticeStatus::Accepted {
                revision: NoticeRevision(1),
                accepted_at: Timestamp::UNIX_EPOCH,
            },
        };
        for (trigger, silent_start, accepted_entry) in [
            (EntryTrigger::Startup, false, EntryWindow::Main),
            (EntryTrigger::Startup, true, EntryWindow::Nothing),
            (EntryTrigger::User, false, EntryWindow::Main),
            (EntryTrigger::User, true, EntryWindow::Main),
            (EntryTrigger::CoreManager, true, EntryWindow::Main),
            (EntryTrigger::Hotkey, false, EntryWindow::Main),
            (EntryTrigger::Hotkey, true, EntryWindow::Main),
            (EntryTrigger::DeepLink, false, EntryWindow::Main),
            (EntryTrigger::DeepLink, true, EntryWindow::Main),
        ] {
            assert_eq!(
                entry_window(&required, trigger, silent_start),
                EntryWindow::FirstRun
            );
            assert_eq!(
                entry_window(&accepted, trigger, silent_start),
                accepted_entry
            );
        }
    }

    #[tokio::test]
    async fn a_failed_main_open_leaves_setup_present_and_retry_dismisses_it_only_after_opening() {
        let dir = tempfile::tempdir().unwrap();
        let args = test_support::test_client_args_with_endpoint(
            &dir,
            test_support::TestControlEndpoint::succeeding(),
            test_support::profile_test_adapters(&dir),
        )
        .await;
        let client = NyanpasuClient::try_new(args).await.unwrap();
        client
            .accept_usage_notice(USAGE_NOTICE_REVISION, I18nLanguage::English)
            .await
            .unwrap();
        let committed = client.app_config_snapshot().first_run;
        let steps = RefCell::new(Vec::new());
        assert!(
            open_then_dismiss(
                async {
                    steps.borrow_mut().push("failed show");
                    Err(anyhow::anyhow!("main unavailable"))
                },
                || steps.borrow_mut().push("dismiss"),
            )
            .await
            .is_err()
        );
        assert_eq!(*steps.borrow(), ["failed show"]);
        assert_eq!(client.app_config_snapshot().first_run, committed);
        // The dismissal guard reads this committed status, so it cannot
        // treat closing the preserved setup window as a decline.
        assert!(!client.first_run_status().notice_required());
        open_then_dismiss(
            async {
                steps.borrow_mut().push("shown");
                Ok(())
            },
            || steps.borrow_mut().push("dismiss"),
        )
        .await
        .unwrap();
        assert_eq!(*steps.borrow(), ["failed show", "shown", "dismiss"]);
        assert_eq!(client.app_config_snapshot().first_run, committed);
        client.request_shutdown();
        client.wait_shutdown().await;
    }
}
