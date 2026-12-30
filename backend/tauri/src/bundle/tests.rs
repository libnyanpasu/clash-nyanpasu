use super::*;
use serde_json::json;

fn config(nightly: bool) -> Config {
    let mut config: Config = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    if nightly {
        let overrides: serde_json::Value =
            serde_json::from_str(include_str!("../../overrides/nightly.conf.json")).unwrap();
        config
            .plugins
            .0
            .insert("updater".into(), overrides["plugins"]["updater"].clone());
    }
    config
}

fn add_runtime(directory: &Path) {
    std::fs::create_dir_all(directory).unwrap();
    std::fs::write(directory.join("msedgewebview2.exe"), b"runtime").unwrap();
}

#[test]
fn resolves_portable_and_fixed_webview_independently() {
    for portable in [false, true] {
        for fixed in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            if portable {
                std::fs::create_dir(directory.path().join(".config")).unwrap();
                std::fs::write(directory.path().join(".config/PORTABLE"), b"").unwrap();
            }
            if fixed {
                add_runtime(&directory.path().join("WebView2"));
            }
            for windows in [false, true] {
                let metadata =
                    resolve(windows, &mut config(false), directory.path(), || false).unwrap();
                assert_eq!(metadata.is_portable, windows && portable);
                assert_eq!(metadata.is_fixed_webview, windows && fixed);
            }
        }
    }
}

#[test]
fn compiled_runtime_path_takes_precedence_over_directory_detection() {
    let directory = tempfile::tempdir().unwrap();
    add_runtime(&directory.path().join("WebView2"));
    let mut config = config(false);
    config.bundle.windows.webview_install_mode = WebviewInstallMode::FixedRuntime {
        path: "custom-runtime".into(),
    };
    assert!(matches!(
        resolve(true, &mut config, directory.path(), || false),
        Err(Error::ValidateWebview { path }) if path == directory.path().join("custom-runtime")
    ));
    add_runtime(&directory.path().join("custom-runtime"));
    let metadata = resolve(true, &mut config, directory.path(), || false).unwrap();
    assert!(metadata.is_fixed_webview);
    setup(&metadata, &mut config).unwrap();
    assert!(matches!(
        config.bundle.windows.webview_install_mode,
        WebviewInstallMode::FixedRuntime { path } if path == directory.path().join("custom-runtime")
    ));
}

#[test]
fn incomplete_runtime_fails_without_changing_configuration() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir(directory.path().join("WebView2")).unwrap();
    let mut config = config(false);
    let before = serde_json::to_value(&config).unwrap();
    let error = resolve(true, &mut config, directory.path(), || false).unwrap_err();
    assert!(
        matches!(error, Error::ValidateWebview { path } if path == directory.path().join("WebView2"))
    );
    assert_eq!(serde_json::to_value(&config).unwrap(), before);
}

#[test]
fn setup_injects_runtime_and_preserves_compiled_feeds() {
    for fixed in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        if fixed {
            add_runtime(&directory.path().join("WebView2"));
        }
        for nightly in [false, true] {
            let mut config = config(nightly);
            let mut expected = serde_json::to_value(&config).unwrap();
            let mut metadata = resolve(true, &mut config, directory.path(), || false).unwrap();
            metadata.release_channel = if nightly {
                ReleaseChannel::Nightly
            } else {
                ReleaseChannel::Stable
            };
            setup(&metadata, &mut config).unwrap();
            if fixed {
                expected["bundle"]["windows"]["webviewInstallMode"] = json!({
                    "type": "fixedRuntime", "path": directory.path().join("WebView2"),
                });
            }
            assert_eq!(serde_json::to_value(config).unwrap(), expected);
        }
    }
}

#[test]
fn metadata_selects_matching_update_downloads() {
    let release: tauri_plugin_updater::RemoteRelease = serde_json::from_value(json!({
        "version": "2.0.0",
        "platforms": {
            "windows-x86_64": {"url": "https://example.com/standard-x86_64.zip", "signature": "standard"},
            "windows-x86_64-fixed-webview": {"url": "https://example.com/fixed-x86_64.zip", "signature": "fixed"},
            "windows-aarch64": {"url": "https://example.com/standard-aarch64.zip", "signature": "standard"},
            "windows-aarch64-fixed-webview": {"url": "https://example.com/fixed-aarch64.zip", "signature": "fixed"},
        },
    })).unwrap();
    for arch in ["x86_64", "aarch64"] {
        for fixed in [false, true] {
            let metadata = BundleMetadata {
                is_portable: false,
                is_fixed_webview: fixed,
                release_channel: ReleaseChannel::Stable,
                sourceforge_project: None,
                ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
            };
            let target = updater_target(&metadata, &format!("windows-{arch}"));
            let variant = if fixed { "fixed" } else { "standard" };
            assert_eq!(
                release.download_url(&target).unwrap().as_str(),
                format!("https://example.com/{variant}-{arch}.zip")
            );
            assert_eq!(release.signature(&target).unwrap(), variant);
        }
    }
}

#[test]
fn release_channel_uses_compiled_feature_and_version() {
    assert_eq!(
        compiled_channel(false, "2.0.0").unwrap(),
        ReleaseChannel::Stable
    );
    assert_eq!(
        compiled_channel(false, "2.1.0-beta.2").unwrap(),
        ReleaseChannel::Beta
    );
    assert_eq!(
        compiled_channel(false, "2.1.0-rc.1").unwrap(),
        ReleaseChannel::Beta
    );
    for version in ["2.0.0", "2.0.0-alpha+hash", "2.0.0+alpha.hash"] {
        assert_eq!(
            compiled_channel(true, version).unwrap(),
            ReleaseChannel::Nightly
        );
    }
    assert_eq!(ReleaseChannel::Beta.resolve(None), ReleaseChannel::Beta);
    assert_eq!(
        ReleaseChannel::Beta.resolve(Some(ReleaseChannel::Stable)),
        ReleaseChannel::Stable
    );
    assert_eq!(
        ReleaseChannel::Nightly.resolve(Some(ReleaseChannel::Stable)),
        ReleaseChannel::Nightly
    );
}

#[test]
fn update_download_urls_keep_the_artifact_and_selected_priority() {
    let path = "/libnyanpasu/clash-nyanpasu/releases/download/pre-release/Clash%20Nyanpasu_2.0.0_x64-setup.nsis.zip";
    for origin in ["github.com", "nyanpasu-script.majokeiko.com"] {
        let announced = url::Url::parse(&format!("https://{origin}{path}")).unwrap();
        for sources in [
            vec![UpdateSource::Github],
            vec![UpdateSource::Nyanpasu],
            vec![UpdateSource::Ghfast],
            vec![UpdateSource::Github, UpdateSource::Nyanpasu],
            vec![UpdateSource::Nyanpasu, UpdateSource::Github],
            vec![
                UpdateSource::Ghfast,
                UpdateSource::Nyanpasu,
                UpdateSource::Github,
            ],
            vec![
                UpdateSource::Github,
                UpdateSource::Ghfast,
                UpdateSource::Nyanpasu,
            ],
        ] {
            let resolved =
                update_download_urls(&announced, &sources, &json!({}), "windows-x86_64").unwrap();
            assert_eq!(
                resolved
                    .iter()
                    .map(|(source, _)| *source)
                    .collect::<Vec<_>>(),
                sources
            );
            for (source, url) in resolved {
                let expected_path = if source == UpdateSource::Ghfast {
                    format!("/https://github.com{path}")
                } else {
                    path.to_owned()
                };
                assert_eq!(url.path(), expected_path);
                assert_eq!(
                    url.host_str(),
                    Some(match source {
                        UpdateSource::Github => "github.com",
                        UpdateSource::Nyanpasu => "nyanpasu-script.majokeiko.com",
                        UpdateSource::Ghfast => "ghfast.top",
                        UpdateSource::Sourceforge => unreachable!(),
                    })
                );
            }
        }
    }
}

#[test]
fn ghfast_download_keeps_escaped_paths_and_query_parameters() {
    let path =
        "/libnyanpasu/clash-nyanpasu/releases/download/v2.0.0%2Balpha.hash/Clash%20Nyanpasu.zip";
    let announced = url::Url::parse(&format!(
        "https://nyanpasu-script.majokeiko.com{path}?download=1"
    ))
    .unwrap();
    let resolved = update_download_urls(
        &announced,
        &[UpdateSource::Ghfast],
        &json!({}),
        "windows-x86_64",
    )
    .unwrap();
    assert_eq!(
        resolved[0].1.as_str(),
        format!("https://ghfast.top/https://github.com{path}?download=1")
    );
}

#[test]
fn update_download_urls_reject_invalid_sources_and_unrecognized_artifacts() {
    let valid = url::Url::parse(
        "https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.0/app.zip",
    )
    .unwrap();
    for invalid in [
        vec![],
        vec![UpdateSource::Github, UpdateSource::Github],
        vec![UpdateSource::Ghfast, UpdateSource::Ghfast],
    ] {
        assert!(update_download_urls(&valid, &invalid, &json!({}), "windows-x86_64").is_err());
    }
    for invalid in [
        "http://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.0/app.zip",
        "https://example.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.0/app.zip",
        "https://github.com/someone/another-app/releases/download/v2.0.0/app.zip",
    ] {
        assert!(
            update_download_urls(
                &url::Url::parse(invalid).unwrap(),
                &[UpdateSource::Github],
                &json!({}),
                "windows-x86_64",
            )
            .is_err()
        );
    }
}

#[test]
fn sourceforge_download_uses_only_explicit_immutable_platform_metadata() {
    let announced = url::Url::parse(
        "https://github.com/libnyanpasu/clash-nyanpasu/releases/download/pre-release/Clash%20Nyanpasu_2.0.0_x64-setup.nsis.zip",
    )
    .unwrap();
    let raw_json = json!({
        "platforms": {
            "windows-x86_64": {
                "project": "future-project",
                "build_id": "123-2-0123456789abcdef",
                "mirrors": {
                    "sourceforge": "https://downloads.sourceforge.net/project/future-project/nightly/123-2-0123456789abcdef/Clash%20Nyanpasu_2.0.0_x64-setup.nsis.zip"
                }
            }
        }
    });
    assert!(
        sourceforge_download_url(&raw_json, "windows-x86_64", &announced)
            .unwrap()
            .is_some()
    );
    let resolved = update_download_urls(
        &announced,
        &[UpdateSource::Sourceforge, UpdateSource::Github],
        &raw_json,
        "windows-x86_64",
    )
    .unwrap();
    assert_eq!(resolved[0].0, UpdateSource::Sourceforge);
    assert_eq!(
        resolved[0].1.as_str(),
        "https://downloads.sourceforge.net/project/future-project/nightly/123-2-0123456789abcdef/Clash%20Nyanpasu_2.0.0_x64-setup.nsis.zip"
    );
    assert_eq!(resolved[1].0, UpdateSource::Github);
    assert!(
        update_download_urls(
            &announced,
            &[UpdateSource::Sourceforge],
            &json!({ "platforms": { "windows-x86_64": {} } }),
            "windows-x86_64",
        )
        .is_err()
    );
}

#[test]
fn sourceforge_download_rejects_untrusted_or_mutable_metadata() {
    let announced = url::Url::parse(
        "https://github.com/libnyanpasu/clash-nyanpasu/releases/download/pre-release/app.zip",
    )
    .unwrap();
    for (project, build_id, url) in [
        (
            "project",
            "build-1",
            "https://example.com/project/project/nightly/build-1/app.zip",
        ),
        (
            "project",
            "build-1",
            "https://downloads.sourceforge.net/project/other/nightly/build-1/app.zip",
        ),
        (
            "project",
            "build-1",
            "https://downloads.sourceforge.net/project/project/nightly/other/app.zip",
        ),
        (
            "project",
            "build-1",
            "https://downloads.sourceforge.net/project/project/nightly/build-1/other.zip",
        ),
        (
            "project",
            "build-1",
            "https://downloads.sourceforge.net/project/project%2Fother/nightly/build-1/app.zip",
        ),
        (
            "project",
            "build-1",
            "https://downloads.sourceforge.net/project/project/nightly/build%2F1/app.zip",
        ),
        (
            "project",
            "build-1",
            "https://downloads.sourceforge.net/project/project/nightly/build-1/app%2Fother.zip",
        ),
        (
            "project",
            "latest",
            "https://downloads.sourceforge.net/project/project/nightly/latest/app.zip",
        ),
    ] {
        let raw_json = json!({
            "platforms": {
                "linux-x86_64": {
                    "project": project,
                    "build_id": build_id,
                    "mirrors": { "sourceforge": url }
                }
            }
        });
        assert!(
            update_download_urls(
                &announced,
                &[UpdateSource::Sourceforge, UpdateSource::Github],
                &raw_json,
                "linux-x86_64",
            )
            .unwrap()
            .iter()
            .all(|(source, _)| *source != UpdateSource::Sourceforge)
        );
    }
}

#[test]
fn release_channel_selects_feeds_without_changing_fixed_target() {
    for channel in [
        ReleaseChannel::Stable,
        ReleaseChannel::Beta,
        ReleaseChannel::Nightly,
    ] {
        let endpoints = update_endpoints(channel);
        assert!(endpoints.len() >= 4);
        let suffix = match channel {
            ReleaseChannel::Stable => "",
            ReleaseChannel::Beta => "-beta",
            ReleaseChannel::Nightly => "-nightly",
        };
        assert!(endpoints[2].ends_with(&format!("/update{suffix}.json")));
        assert_eq!(endpoints[3], format!("https://ghfast.top/{}", endpoints[2]));
        for fixed in [false, true] {
            let metadata = BundleMetadata {
                is_portable: false,
                is_fixed_webview: fixed,
                release_channel: channel,
                sourceforge_project: option_env!("NYANPASU_SOURCEFORGE_PROJECT"),
                ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
            };
            let mut config = config(false);
            setup(&metadata, &mut config).unwrap();
            assert_eq!(config.plugins.0["updater"]["endpoints"], json!(endpoints));
            assert_eq!(
                updater_target(&metadata, "windows-aarch64"),
                if fixed {
                    "windows-aarch64-fixed-webview"
                } else {
                    "windows-aarch64"
                }
            );
        }
    }
}

#[test]
fn sourceforge_manifest_feed_is_optional_validated_and_appended_after_existing_feeds() {
    for (channel, suffix) in [
        (ReleaseChannel::Stable, ""),
        (ReleaseChannel::Beta, "-beta"),
        (ReleaseChannel::Nightly, "-nightly"),
    ] {
        let base = endpoints::update_endpoints_for_project(channel, None).unwrap();
        let blank = endpoints::update_endpoints_for_project(channel, Some("  ")).unwrap();
        assert_eq!(blank, base);
        let configured =
            endpoints::update_endpoints_for_project(channel, Some("nyanpasu-project")).unwrap();
        assert_eq!(&configured[..base.len()], base.as_slice());
        assert_eq!(
            configured.last().unwrap(),
            &format!("https://nyanpasu-project.sourceforge.io/updater/update{suffix}.json")
        );
        for invalid in [
            "../project",
            "project/path",
            "project.example",
            "-project",
            "project-",
        ] {
            assert!(endpoints::update_endpoints_for_project(channel, Some(invalid)).is_err());
        }
    }
}

#[test]
fn sourceforge_metadata_decodes_equivalent_url_path_components() {
    let announced = url::Url::parse(
        "https://github.com/libnyanpasu/clash-nyanpasu/releases/download/pre-release/Clash%20Nyanpasu+nightly.zip",
    )
    .unwrap();
    let raw_json = json!({
        "platforms": {
            "linux-x86_64": {
                "project": "nightly-project",
                "build_id": "123-2-abcdef0123456789",
                "mirrors": {
                    "sourceforge": "https://downloads.sourceforge.net/project/nightly-project/nightly/123-2-abcdef0123456789/Clash%20Nyanpasu%2bnightly.zip"
                }
            }
        }
    });
    let result = update_download_urls(
        &announced,
        &[UpdateSource::Sourceforge],
        &raw_json,
        "linux-x86_64",
    )
    .unwrap();
    assert_eq!(result[0].0, UpdateSource::Sourceforge);
}

#[test]
fn release_channel_never_downgrades_beta_when_returning_to_stable() {
    let now = jiff::Timestamp::UNIX_EPOCH;
    let local = semver::Version::parse("2.1.0-beta.2").unwrap();
    for (version, expected) in [
        ("2.0.0", false),
        ("2.1.0-beta.3", false),
        ("2.1.0", true),
        ("2.2.0", true),
    ] {
        let remote = serde_json::from_value(
            json!({ "version": version, "url": "https://example.com/app.zip", "signature": "sig" }),
        )
        .unwrap();
        assert_eq!(
            is_newer_in_feed(
                ReleaseChannel::Stable,
                ReleaseChannel::Stable,
                &local,
                &remote,
                now
            ),
            expected,
            "{version}"
        );
    }
    let remote = serde_json::from_value(json!({ "version": "2.1.0-beta.10", "url": "https://example.com/app.zip", "signature": "sig" })).unwrap();
    assert!(is_newer_in_feed(
        ReleaseChannel::Beta,
        ReleaseChannel::Beta,
        &local,
        &remote,
        now
    ));
}

#[test]
fn release_channel_only_nightly_accepts_newer_build_of_same_version() {
    let local = semver::Version::parse("2.1.0-alpha+old").unwrap();
    for (date, expected) in [
        ("1970-01-01T00:00:00Z", false),
        ("1970-01-02T00:00:00Z", true),
    ] {
        let remote = serde_json::from_value(json!({ "version": "2.1.0-alpha+new", "pub_date": date, "url": "https://example.com/app.zip", "signature": "sig" })).unwrap();
        assert_eq!(
            is_newer_in_feed(
                ReleaseChannel::Nightly,
                ReleaseChannel::Nightly,
                &local,
                &remote,
                jiff::Timestamp::UNIX_EPOCH
            ),
            expected
        );
        assert!(!is_newer_in_feed(
            ReleaseChannel::Beta,
            ReleaseChannel::Beta,
            &local,
            &remote,
            jiff::Timestamp::UNIX_EPOCH
        ));
    }
}

#[test]
fn portable_incomplete_runtime_never_uses_system_webview() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(directory.path().join(".config")).unwrap();
    std::fs::write(directory.path().join(".config/PORTABLE"), b"").unwrap();
    let mut config = config(false);
    config.bundle.windows.webview_install_mode = WebviewInstallMode::FixedRuntime {
        path: "WebView2".into(),
    };
    let before = serde_json::to_value(&config).unwrap();
    let error = resolve(true, &mut config, directory.path(), || {
        panic!("portable startup must not probe system WebView2")
    })
    .unwrap_err();
    assert!(
        matches!(error, Error::ValidateWebview { path } if path == directory.path().join("WebView2"))
    );
    assert_eq!(serde_json::to_value(&config).unwrap(), before);
}

#[tokio::test]
async fn installed_webview_fallback_configures_runtime_and_selects_fixed_update_package() {
    use std::io::{BufRead as _, Write as _};
    use tauri_plugin_updater::UpdaterExt as _;

    for compiled_fixed in [false, true] {
        let directory = tempfile::tempdir().unwrap();
        std::fs::create_dir(directory.path().join("WebView2")).unwrap();
        let mut config = config(false);
        if compiled_fixed {
            config.bundle.windows.webview_install_mode = WebviewInstallMode::FixedRuntime {
                path: "WebView2".into(),
            };
        }
        let mut probed = false;
        let metadata = resolve(true, &mut config, directory.path(), || {
            probed = true;
            true
        })
        .unwrap();
        assert!(probed);
        assert!(!metadata.is_portable);
        assert!(metadata.is_fixed_webview);
        let updater = setup(&metadata, &mut config).unwrap();
        assert!(!matches!(
            config.bundle.windows.webview_install_mode,
            WebviewInstallMode::FixedRuntime { .. }
        ));

        let target = tauri_plugin_updater::target().unwrap();
        let manifest = json!({
            "version": "99.0.0",
            "platforms": {
                target.clone(): {"url": "https://example.com/standard.zip", "signature": "standard"},
                format!("{target}-fixed-webview"): {"url": "https://example.com/fixed.zip", "signature": "fixed"},
            }
        }).to_string();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/update.json", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(10)))
                .unwrap();
            let mut request = std::io::BufReader::new(&mut stream);
            loop {
                let mut line = String::new();
                assert!(request.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
            }
            drop(request);
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{manifest}", manifest.len()).unwrap();
        });
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        *context.config_mut() = config;
        let app = tauri::test::mock_builder()
            .plugin(updater.build())
            .build(context)
            .unwrap();
        let update = app
            .updater_builder()
            .endpoints(vec![endpoint.parse().unwrap()])
            .unwrap()
            .build()
            .unwrap()
            .check()
            .await
            .unwrap()
            .unwrap();
        server.join().unwrap();
        assert_eq!(update.target, format!("{target}-fixed-webview"));
        assert_eq!(
            update.download_url.as_str(),
            "https://example.com/fixed.zip"
        );
        assert_eq!(update.signature, "fixed");
        assert!(!matches!(
            app.config().bundle.windows.webview_install_mode,
            WebviewInstallMode::FixedRuntime { .. }
        ));
    }
}
