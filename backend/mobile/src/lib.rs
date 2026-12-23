//! The Tauri mobile shell: core runs in the app process and answers the webview over Tauri IPC.

// The workspace also builds on Windows, which has no mobile shell.
#![cfg(unix)]

mod events;
mod icons;
mod ipc;
mod root_service;
mod setup;
#[cfg(target_os = "android")]
mod vpn;

/// The host of the packaged frontend on Android.
const APP_HOST: &str = "tauri.localhost";

/// Identifies the webview's surface to the shared frontend before any of its scripts run.
const DECLARE_SURFACE: &str = "window.__NYANPASU_SURFACE__ = 'mobile'";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "android")]
    trust_system_certificates();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(vpn::plugin());
    let app = builder
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol("nyanpasu-icons", icons::handle)
        .invoke_handler(tauri::generate_handler![ipc::call_rpc])
        .on_page_load(|webview, payload| {
            use tauri::Manager as _;

            if payload.event() == tauri::webview::PageLoadEvent::Started
                && let Some(ipc) = webview.try_state::<ipc::Ipc>()
            {
                ipc.end_streams();
            }
        })
        .setup(|app| {
            setup::setup(app)?;
            main_window(app.handle()).build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("build the mobile shell");
    app.run(|app, event| {
        use tauri::Manager as _;

        match event {
            tauri::RunEvent::Exit => {
                if let Some(ipc) = app.try_state::<ipc::Ipc>() {
                    ipc.client.request_shutdown();
                    tauri::async_runtime::block_on(ipc.client.wait_shutdown());
                }
            }
            // The user swiped the app away, which should not disconnect the VPN.
            #[cfg(target_os = "android")]
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } if vpn::is_open(app) => api.prevent_exit(),
            #[cfg(target_os = "android")]
            tauri::RunEvent::ActivityRequested { activity_id, .. } => {
                if let Err(error) = main_window(app).activity_id(activity_id).build() {
                    tracing::error!(%error, "failed to open the window again");
                }
            }
            _ => {}
        }
    });
}

fn main_window(
    app: &tauri::AppHandle,
) -> tauri::WebviewWindowBuilder<'_, tauri::Wry, tauri::AppHandle> {
    let handle = app.clone();
    tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("/main".into()))
        .initialization_script(DECLARE_SURFACE)
        .on_navigation(move |url| {
            let internal = url.host_str() == Some(APP_HOST);
            if !internal {
                open_outside(&handle, url.to_string());
            }
            internal
        })
}

/// Opens a link in the system browser. The webview is the whole app, so it never leaves its page.
fn open_outside(app: &tauri::AppHandle, url: String) {
    use tauri_plugin_opener::OpenerExt as _;

    let app = app.clone();
    // The plugin waits for the main thread, which is delivering the navigation.
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = app.opener().open_url(url, None::<&str>) {
            tracing::warn!(%error, "failed to open a link outside the app");
        }
    });
}

/// No JVM is registered with `rustls-platform-verifier`, so it verifies with WebPKI against
/// the system trust store, which it finds through this variable.
#[cfg(target_os = "android")]
fn trust_system_certificates() {
    // Android 14 moved the store into the Conscrypt module.
    let directory = [
        "/apex/com.android.conscrypt/cacerts",
        "/system/etc/security/cacerts",
    ]
    .into_iter()
    .find(|directory| std::path::Path::new(directory).is_dir());
    if let Some(directory) = directory {
        // SAFETY: the entry point runs before this library starts any thread. The JVM's own
        // threads exist, and bionic keeps the old environment alive across a `setenv`.
        unsafe { std::env::set_var("SSL_CERT_DIR", directory) };
    }
}
