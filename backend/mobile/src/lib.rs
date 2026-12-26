//! The Tauri mobile shell: core runs in the app process and answers the webview over Tauri IPC.

// The workspace also builds on Windows, which has no mobile shell.
#![cfg(unix)]

mod events;
mod icons;
mod ipc;
mod setup;

/// The host of the packaged frontend on Android.
const APP_HOST: &str = "tauri.localhost";

/// Identifies the webview's surface to the shared frontend before any of its scripts run.
const DECLARE_SURFACE: &str = "window.__NYANPASU_SURFACE__ = 'mobile'";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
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
            let handle = app.handle().clone();
            // `tauri android dev` serves the frontend from the development server instead.
            let dev_url = app
                .config()
                .build
                .dev_url
                .clone()
                .filter(|_| tauri::is_dev());
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("/main".into()))
                .initialization_script(DECLARE_SURFACE)
                .on_navigation(move |url| {
                    let internal = url.host_str() == Some(APP_HOST)
                        || dev_url
                            .as_ref()
                            .is_some_and(|dev| dev.origin() == url.origin());
                    if !internal {
                        open_outside(&handle, url.to_string());
                    }
                    internal
                })
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("build the mobile shell");
    app.run(|app, event| {
        use tauri::Manager as _;

        if let tauri::RunEvent::Exit = event
            && let Some(ipc) = app.try_state::<ipc::Ipc>()
        {
            ipc.client.request_shutdown();
            tauri::async_runtime::block_on(ipc.client.wait_shutdown());
        }
    });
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

/// Registers the JVM and application context with `rustls-platform-verifier`
/// before the app starts any TLS connection.
#[cfg(target_os = "android")]
#[unsafe(no_mangle)]
pub extern "system" fn Java_moe_elaina_clash_nyanpasu_MainActivity_initTls<'caller>(
    mut unowned_env: jni::EnvUnowned<'caller>,
    _class: jni::objects::JClass<'caller>,
    context: jni::objects::JObject<'caller>,
) {
    use jni::errors::ThrowRuntimeExAndDefault;

    unowned_env
        .with_env(|env| rustls_platform_verifier::android::init_with_env(env, context))
        .resolve::<ThrowRuntimeExAndDefault>();
}
