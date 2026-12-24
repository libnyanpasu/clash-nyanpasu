//! OS mechanisms implementing neutral application contracts.

#[cfg(all(target_os = "linux", feature = "accent-color"))]
pub mod accent_color;
pub mod autostart;
mod blocking;
pub mod core_install;
pub mod core_version;
pub mod device_identity;
pub mod elevation;
pub mod local_networks;
#[cfg(feature = "network-environment")]
pub mod network_environment;
pub mod pac;
pub mod remote_auth;
pub mod service;
pub mod system_dns;
pub mod system_proxy;
pub mod system_proxy_source;
#[cfg(windows)]
pub mod user_path;
