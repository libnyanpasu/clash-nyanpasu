//! What a new window's page is handed before any of its scripts run, so its
//! first screen does not wait for the queries that would ask for it.
//!
//! Only what a first screen waits for belongs here, already at hand without
//! waiting, and never a credential, a free-form URL, a connection target, a
//! local path or a host interface. See
//! `docs/spec/2026-12-25-window-boot-preload/design.md`.

use nyanpasu_color::Argb;
use nyanpasu_config::application::{ApplicationSettings, NyanpasuAppConfig};
use nyanpasu_core::client::{
    NyanpasuClient,
    first_run::{FirstRunStatus, USAGE_NOTICE_REVISION},
    theme_options,
};
use nyanpasu_rpc_protocol::RpcDescribeResponse;
use nyanpasu_theme::{Theme, ThemeOptions};
use serde::Serialize;
use specta::Type;

#[derive(Debug, Serialize, Type)]
pub(crate) struct WindowBoot {
    pub constants: BootConstants,
    pub state: BootState,
}

/// Fixed for the life of the process, so every load may read it.
#[derive(Debug, Serialize, Type)]
pub(crate) struct BootConstants {
    /// The answer to `rpc_describe`.
    pub describe: RpcDescribeResponse,
    pub is_appimage: bool,
}

/// As it was when the window was built, all from one configuration snapshot.
/// Only the first load may read it: a reload runs the same script again.
#[derive(Debug, Serialize, Type)]
pub(crate) struct BootState {
    pub settings: ApplicationSettings,
    pub first_run: FirstRunStatus,
    pub usage_notice_required: bool,
    /// `None` while the theme follows an accent color that is not yet known.
    pub palette: Option<Theme>,
}

impl WindowBoot {
    /// `accent` is the system's accent color, `None` while it is not yet known.
    #[must_use]
    pub(super) fn new(
        client: &NyanpasuClient,
        describe: RpcDescribeResponse,
        app: &NyanpasuAppConfig,
        accent: Option<Option<Argb>>,
    ) -> Self {
        let first_run = FirstRunStatus::derive(&app.first_run, USAGE_NOTICE_REVISION);

        Self {
            constants: BootConstants {
                describe,
                is_appimage: *crate::consts::IS_APPIMAGE,
            },
            state: BootState {
                settings: ApplicationSettings::from(app),
                usage_notice_required: first_run.notice_required(),
                first_run,
                palette: theme_request(app, accent)
                    .and_then(|options| client.generate_themes(&[options]).pop()),
            },
        }
    }

    /// The script that leaves the data where the page's entry point reads it.
    ///
    /// The webview runs it in every document it loads, and WebView2 in every
    /// frame, so it writes only to a top-level page of `origin`.
    pub(super) fn script(&self, origin: &str) -> serde_json::Result<String> {
        let origin = js_string(origin)?;
        // Parsed rather than evaluated: a `__proto__` key stays a plain key.
        let data = js_string(&serde_json::to_string(self)?)?;

        Ok(format!(
            "if (window === window.top && location.origin === {origin}) \
             window.__NYANPASU_BOOT__ = JSON.parse({data});"
        ))
    }
}

/// `value` as a JavaScript string literal. The settings hold text that an HTTP
/// administrator may write, which must not become code running as the desktop
/// owner: not here, nor where an old Android WebView inlines the script in the
/// page's HTML and a `</script>` would end it.
fn js_string(value: &str) -> serde_json::Result<String> {
    Ok(serde_json::to_string(value)?
        .replace('<', "\\u003c")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029"))
}

/// The `location.origin` of the application's own pages.
pub(super) fn page_origin(app: &tauri::AppHandle) -> String {
    let dev_url = if tauri::is_dev() {
        app.config().build.dev_url.as_ref()
    } else {
        None
    };

    origin_of(dev_url)
}

/// Not `Url::origin` for the shipped pages: it is opaque, `null`, for `tauri:`.
/// `http` holds while no window turns `use_https_scheme` on.
fn origin_of(dev_url: Option<&tauri::Url>) -> String {
    match dev_url {
        Some(url) => url.origin().ascii_serialization(),
        None if cfg!(any(windows, target_os = "android")) => "http://tauri.localhost".into(),
        None => "tauri://localhost".into(),
    }
}

/// The options of the saved theme, or `None` while it follows an accent color
/// that is not yet known.
fn theme_request(app: &NyanpasuAppConfig, accent: Option<Option<Argb>>) -> Option<ThemeOptions> {
    let mut options = theme_options(app);

    if options.source.is_none() {
        options.source = accent?;
    }

    Some(options)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_config::application::{Resource, ThemeMode};
    use nyanpasu_rpc::registry::RpcCaller;
    use nyanpasu_rpc_protocol::{RpcTarget, permission::RESOURCES};

    const ACCENT: Argb = Argb::from_rgb(0, 0, 255);

    #[test]
    fn a_saved_color_wins_over_the_accent_color() {
        let app = NyanpasuAppConfig {
            theme_color: Some("#ff0000".parse().unwrap()),
            ..Default::default()
        };
        let red = Some(Argb::from_rgb(255, 0, 0));

        assert_eq!(theme_request(&app, None).unwrap().source, red);
        assert_eq!(theme_request(&app, Some(Some(ACCENT))).unwrap().source, red);
    }

    #[test]
    fn following_the_system_takes_its_accent_color() {
        let app = NyanpasuAppConfig::default();

        assert_eq!(
            theme_request(&app, Some(Some(ACCENT))).unwrap().source,
            Some(ACCENT)
        );
        // A system without one gets the default theme.
        assert_eq!(theme_request(&app, Some(None)).unwrap().source, None);
    }

    #[test]
    fn an_unknown_accent_color_leaves_the_theme_out() {
        assert!(theme_request(&NyanpasuAppConfig::default(), None).is_none());
    }

    async fn boot_of(app: &NyanpasuAppConfig, accent: Option<Option<Argb>>) -> WindowBoot {
        let fixture = nyanpasu_rpc::test_support::Fixture::new(false).await;
        let describe = fixture.rpc.describe(
            RpcTarget::Desktop,
            RpcCaller::desktop(crate::consts::MAIN_WINDOW_LABEL).auth(),
        );

        WindowBoot::new(&fixture.rpc.dependencies().client, describe, app, accent)
    }

    #[tokio::test]
    async fn an_unknown_accent_color_costs_nothing_but_the_palette() {
        let app = NyanpasuAppConfig {
            theme_mode: ThemeMode::Dark,
            ..Default::default()
        };

        let boot = boot_of(&app, None).await;
        assert!(boot.state.palette.is_none());
        assert_eq!(boot.state.settings.theme_mode, ThemeMode::Dark);
        assert!(boot_of(&app, Some(None)).await.state.palette.is_some());
    }

    /// Destructured in full, so a new field does not compile until the command
    /// it stands in for is named here.
    #[tokio::test]
    async fn every_item_is_one_the_window_may_already_ask_for() {
        let WindowBoot {
            constants:
                BootConstants {
                    describe: _,
                    is_appimage: _,
                },
            state:
                BootState {
                    settings: _,
                    first_run: _,
                    usage_notice_required: _,
                    palette: _,
                },
        } = boot_of(&NyanpasuAppConfig::default(), None).await;

        for command in [
            "rpc_describe",
            "is_appimage",
            "get_app_settings",
            "get_first_run_status",
            "get_usage_notice_required",
            "generate_themes",
        ] {
            let resource = RESOURCES
                .iter()
                .find(|resource| resource.name == command)
                .unwrap();
            assert!(!resource.sensitive, "{command}");
            assert_ne!(resource.permission.resource, Resource::Remote, "{command}");
        }
    }

    #[test]
    fn a_page_is_known_by_its_origin() {
        let dev = tauri::Url::parse("http://localhost:3040/main?x=1").unwrap();
        assert_eq!(origin_of(Some(&dev)), "http://localhost:3040");

        let shipped = if cfg!(any(windows, target_os = "android")) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        };
        assert_eq!(origin_of(None), shipped);
    }

    #[cfg(feature = "script-javascript")]
    #[tokio::test]
    async fn only_the_top_page_of_the_application_gets_the_data_unchanged() {
        const ORIGIN: &str = "tauri://localhost";
        let hostile = "'\"`\\\n</script><script>\u{2028}\u{2029}${x}'); globalThis.pwned = 1;//";
        let mut boot = boot_of(&NyanpasuAppConfig::default(), None).await;
        boot.state.settings.system_proxy_bypass = hostile.into();
        let script = boot.script(ORIGIN).unwrap();
        assert!(!script.contains('<'));

        let run = |top: &str, origin: &str| {
            let mut context = boa_engine::Context::default();
            context
                .eval(boa_engine::Source::from_bytes(&format!(
                    "var window = globalThis; {top}; var location = {{ origin: '{origin}' }}; \
                     {script}\n JSON.stringify([window.__NYANPASU_BOOT__ ?? null, typeof pwned])"
                )))
                .unwrap()
                .to_string(&mut context)
                .unwrap()
                .to_std_string()
                .unwrap()
        };

        let page: serde_json::Value =
            serde_json::from_str(&run("window.top = window", ORIGIN)).unwrap();
        assert_eq!(page[0]["state"]["settings"]["system_proxy_bypass"], hostile);
        assert_eq!(
            page[0]["constants"],
            serde_json::to_value(&boot.constants).unwrap()
        );
        assert_eq!(page[1], "undefined");
        assert_eq!(run("window.top = {}", ORIGIN), r#"[null,"undefined"]"#);
        assert_eq!(
            run("window.top = window", "https://example.com"),
            r#"[null,"undefined"]"#
        );
    }
}
