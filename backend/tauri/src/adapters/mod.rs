//! GUI-specific adapters implementing core-owned ports and delivering frontend events.

pub(crate) mod app_update;
pub(crate) mod certificate_viewer;
pub(crate) mod cli_install;
pub(crate) mod connection_details;
pub(crate) mod core_version;
pub(crate) mod elevation;
pub(crate) mod event_delivery;
pub(crate) mod events;
pub(crate) mod hotkey;
pub(crate) mod hotkey_toast;
pub(crate) mod legacy_config_dir;
pub(crate) mod main_thread;
pub(crate) mod os_notification;
pub(crate) mod script_extensions;
pub(crate) mod shell_ui;
pub(crate) mod switches;
pub(crate) mod ui_effects;
pub(crate) mod widget_commands;

pub mod rpc_host;
