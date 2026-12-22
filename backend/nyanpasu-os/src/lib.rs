//! OS mechanisms implementing neutral application contracts.

// Android gives a daemon no autostart, PAC or system proxy facility.
#[cfg(not(target_os = "android"))]
pub mod autostart;
mod blocking;
pub mod core_install;
pub mod core_version;
pub mod device_identity;
pub mod elevation;
pub mod local_networks;
#[cfg(feature = "network-environment")]
pub mod network_environment;
#[cfg(not(target_os = "android"))]
pub mod pac;
pub mod remote_auth;
pub mod service;
pub mod system_dns;
#[cfg(not(target_os = "android"))]
pub mod system_proxy;
#[cfg(not(target_os = "android"))]
pub mod system_proxy_source;
