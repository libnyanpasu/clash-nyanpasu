//! Whether the bar the tray icon sits on is light or dark, so the bundled
//! normal cat stays visible on it.
//!
//! An adapter over each OS's own setting: the Windows taskbar theme. Linux
//! panels are colored by the desktop or the user, and the portal's color
//! scheme describes applications rather than the panel (GNOME keeps a dark top
//! bar in its light theme). macOS does not offer automatic black/white
//! switching either. Both therefore report a dark bar and show the white cat.

use tauri::{Runtime, tray::TrayIcon};

/// The brightness of the taskbar or menu bar behind the tray icon.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BarAppearance {
    #[cfg_attr(
        all(not(windows), not(test)),
        expect(dead_code, reason = "only Windows detects a light bar")
    )]
    Light,
    Dark,
}

/// The appearance of the bar `tray` sits on now.
#[cfg(windows)]
pub fn bar_appearance<R: Runtime>(_tray: &TrayIcon<R>) -> BarAppearance {
    windows::bar_appearance()
}

/// The appearance of the bar `tray` sits on now.
#[cfg(not(windows))]
pub fn bar_appearance<R: Runtime>(_tray: &TrayIcon<R>) -> BarAppearance {
    BarAppearance::Dark
}

/// Watches the taskbar theme until it is dropped.
#[cfg(windows)]
pub struct BarAppearanceWatch {
    stop: std::sync::Arc<std::os::windows::io::OwnedHandle>,
}

#[cfg(windows)]
impl Drop for BarAppearanceWatch {
    fn drop(&mut self) {
        windows::signal(&self.stop);
    }
}

/// No-op watch where the bar appearance is fixed.
#[cfg(not(windows))]
pub struct BarAppearanceWatch;

/// Calls `on_change` on a thread of its own whenever the taskbar theme
/// changes, until the returned watch is dropped.
///
/// # Errors
///
/// Fails when the theme cannot be watched; the tray then keeps the appearance
/// it read last.
#[cfg(windows)]
pub fn watch(on_change: impl Fn() + Send + 'static) -> std::io::Result<BarAppearanceWatch> {
    windows::watch(on_change).map(|stop| BarAppearanceWatch { stop })
}

/// Never calls `on_change`: the appearance is fixed here.
///
/// # Errors
///
/// Never fails; the signature matches Windows.
#[cfg(not(windows))]
pub fn watch(_on_change: impl Fn() + Send + 'static) -> std::io::Result<BarAppearanceWatch> {
    Ok(BarAppearanceWatch)
}

#[cfg(windows)]
mod windows {
    use std::{
        os::windows::io::{AsRawHandle as _, FromRawHandle as _, OwnedHandle},
        sync::Arc,
    };

    use windows_sys::Win32::{
        Foundation::{ERROR_SUCCESS, WAIT_OBJECT_0},
        System::{
            Registry::{REG_NOTIFY_CHANGE_LAST_SET, RegNotifyChangeKeyValue},
            Threading::{CreateEventW, INFINITE, SetEvent, WaitForMultipleObjects},
        },
    };
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};

    use super::BarAppearance;

    const PERSONALIZE: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
    /// The taskbar's theme. `AppsUseLightTheme` is the applications' theme,
    /// which Windows lets differ from the taskbar's.
    const SYSTEM_USES_LIGHT_THEME: &str = "SystemUsesLightTheme";

    pub(super) fn bar_appearance() -> BarAppearance {
        let value = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey(PERSONALIZE)
            .and_then(|key| key.get_value::<u32, _>(SYSTEM_USES_LIGHT_THEME));
        from_system_uses_light_theme(value.ok())
    }

    /// A missing value means a Windows without light taskbars, so a dark one.
    pub(super) fn from_system_uses_light_theme(value: Option<u32>) -> BarAppearance {
        match value {
            Some(1) => BarAppearance::Light,
            _ => BarAppearance::Dark,
        }
    }

    /// A new unsignaled event, or the OS error that refused it.
    fn event(manual_reset: bool) -> std::io::Result<OwnedHandle> {
        // SAFETY: no security attributes and no name are valid arguments; the
        // returned handle is checked before it is owned.
        let handle = unsafe {
            CreateEventW(
                std::ptr::null(),
                manual_reset.into(),
                false.into(),
                std::ptr::null(),
            )
        };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        // SAFETY: `handle` is a new event handle that nothing else owns.
        Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
    }

    pub(super) fn signal(event: &OwnedHandle) {
        // SAFETY: `event` is an open event handle for the whole call.
        unsafe { SetEvent(event.as_raw_handle()) };
    }

    /// Starts the watching thread and returns the event that stops it.
    pub(super) fn watch(
        on_change: impl Fn() + Send + 'static,
    ) -> std::io::Result<Arc<OwnedHandle>> {
        let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(PERSONALIZE)?;
        let changed = event(false)?;
        let stop = Arc::new(event(true)?);

        let thread_stop = stop.clone();
        std::thread::Builder::new()
            .name("tray-bar-appearance".into())
            .spawn(move || {
                let handles = [changed.as_raw_handle(), thread_stop.as_raw_handle()];
                loop {
                    // SAFETY: `key` and `changed` stay open for the whole loop,
                    // and an asynchronous notification signals `changed` once.
                    let armed = unsafe {
                        RegNotifyChangeKeyValue(
                            key.raw_handle(),
                            false.into(),
                            REG_NOTIFY_CHANGE_LAST_SET,
                            changed.as_raw_handle(),
                            true.into(),
                        )
                    };
                    if armed != ERROR_SUCCESS {
                        tracing::warn!(armed, "cannot watch the taskbar theme");
                        return;
                    }
                    // SAFETY: both handles are open events this thread owns or
                    // keeps alive through its `Arc`.
                    let woken = unsafe {
                        WaitForMultipleObjects(
                            handles.len() as u32,
                            handles.as_ptr(),
                            false.into(),
                            INFINITE,
                        )
                    };
                    if woken != WAIT_OBJECT_0 {
                        return;
                    }
                    on_change();
                }
            })?;
        Ok(stop)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::{BarAppearance, windows::from_system_uses_light_theme};

    #[test]
    fn the_taskbar_theme_decides_the_bar_appearance() {
        assert_eq!(from_system_uses_light_theme(Some(1)), BarAppearance::Light);
        assert_eq!(from_system_uses_light_theme(Some(0)), BarAppearance::Dark);
        assert_eq!(from_system_uses_light_theme(None), BarAppearance::Dark);
    }
}
