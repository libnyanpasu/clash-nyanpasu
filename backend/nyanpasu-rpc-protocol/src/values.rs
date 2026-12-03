//! Neutral values shared by RPC commands.

use std::fmt::{Display, Formatter};

use serde::{Deserialize, Serialize};
use specta::Type;

// The icon mode; asset bytes belong to the composing shell.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum TrayIcon {
    #[default]
    Normal,
    Tun,
    SystemProxy,
    /// The transparent proxy, which only Linux offers.
    TransparentProxy,
}

impl Display for TrayIcon {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            TrayIcon::Normal => write!(f, "normal"),
            TrayIcon::Tun => write!(f, "tun"),
            TrayIcon::SystemProxy => write!(f, "system_proxy"),
            TrayIcon::TransparentProxy => write!(f, "transparent_proxy"),
        }
    }
}

impl From<TrayIcon> for &'static str {
    fn from(icon: TrayIcon) -> Self {
        match icon {
            TrayIcon::Normal => "normal",
            TrayIcon::Tun => "tun",
            TrayIcon::SystemProxy => "system_proxy",
            TrayIcon::TransparentProxy => "transparent_proxy",
        }
    }
}

impl From<&TrayIcon> for &'static str {
    fn from(icon: &TrayIcon) -> Self {
        match icon {
            TrayIcon::Normal => "normal",
            TrayIcon::Tun => "tun",
            TrayIcon::SystemProxy => "system_proxy",
            TrayIcon::TransparentProxy => "transparent_proxy",
        }
    }
}

impl TrayIcon {
    /// Every mode, including the Linux-only transparent proxy.
    pub fn all_supported() -> &'static [TrayIcon] {
        &[
            TrayIcon::Normal,
            TrayIcon::Tun,
            TrayIcon::SystemProxy,
            TrayIcon::TransparentProxy,
        ]
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            TrayIcon::Normal => "normal",
            TrayIcon::Tun => "tun",
            TrayIcon::SystemProxy => "system_proxy",
            TrayIcon::TransparentProxy => "transparent_proxy",
        }
    }
}
