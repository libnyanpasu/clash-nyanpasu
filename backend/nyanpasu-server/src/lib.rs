//! Headless application composition with an unconditional refusal of elevation.

pub mod compose;
pub mod ipc_service;
pub mod logging;
pub mod process;
pub mod run;
mod script_extensions;

/// The build identity every shell of this application reports.
pub fn bundle_metadata() -> nyanpasu_contracts::bundle_metadata::BundleMetadata {
    nyanpasu_contracts::bundle_metadata::BundleMetadata {
        app_version: env!("NYANPASU_VERSION"),
        package_version: env!("CARGO_PKG_VERSION"),
        build_date: env!("BUILD_DATE"),
        is_appimage: false,
        main_window_label: "main",
        is_portable: false,
        is_fixed_webview: false,
        release_channel: nyanpasu_config::application::ReleaseChannel::Stable,
        sourceforge_project: option_env!("SOURCEFORGE_PROJECT"),
    }
}
