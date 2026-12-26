//! The long-lived headless shell. All process policy is installed before Tokio starts.

mod logging;
#[cfg(feature = "panic-injection")]
mod panic_injection;

use std::{path::PathBuf, process::ExitCode, sync::Arc};

use anyhow::Context as _;
use camino::Utf8PathBuf;
use clap::Parser as _;
use nyanpasu_contracts::{
    auth::RemoteAuthPolicy, bundle_metadata::BundleMetadata, net::OutboundPolicy,
    service::ServiceHostManagement,
};
use nyanpasu_paths::{PathOverrides, PathResolver};
use nyanpasu_rpc_protocol::permission::HostTransportPolicy;
use nyanpasu_server::{
    compose::{HostProfile, ServerSetupArgs, TrafficDbMode},
    process::PanicPolicy,
    run::{self, RunOptions},
};
use nyanpasu_single_instance::{
    endpoint::Namespace,
    instance::{self, Claim, ClaimError, Primary},
};
use tokio_util::sync::CancellationToken;

/// One server per configuration directory; apart from the desktop's instances.
const INSTANCE_NAMESPACE: Namespace = Namespace::new("nyanpasu-server-instance");

/// CLI selector for the host deployment profile.
#[derive(clap::ValueEnum, Debug, Clone, Copy, Default, PartialEq, Eq)]
enum CliHostProfile {
    #[default]
    Standard,
    #[value(name = "openwrt")]
    OpenWrt,
}

impl From<CliHostProfile> for HostProfile {
    fn from(value: CliHostProfile) -> Self {
        match value {
            CliHostProfile::Standard => Self::Standard,
            CliHostProfile::OpenWrt => Self::OpenWrt,
        }
    }
}

#[derive(clap::Parser)]
#[command(
    version,
    about = "Serve one headless Nyanpasu application over local RPC"
)]
struct Options {
    #[arg(long)]
    config_dir: String,
    #[arg(long)]
    data_dir: String,
    /// Host deployment profile (`standard` or `openwrt`).
    #[arg(long, value_enum, default_value_t = CliHostProfile::Standard)]
    host_profile: CliHostProfile,
    /// Optional router hostname / FQDN included in dynamic TLS certificate SANs.
    #[arg(long)]
    announced_host: Option<String>,
    /// Optional LAN HTTPS port seeded during OpenWrt cold boot (default 7899).
    #[arg(long)]
    http_port: Option<u16>,
    /// Enable JS/Lua profile transform scripts on profiles that disable them by default (`openwrt`).
    #[arg(long)]
    scripts_enabled: bool,
    /// Optional volatile root for runtime files, sockets, and PIDs.
    #[arg(long)]
    runtime_dir: Option<String>,
    /// Optional volatile root for application, core, and migration logs.
    #[arg(long)]
    logs_dir: Option<String>,
    /// Optional volatile root for caches, scripts, and sync staging.
    #[arg(long)]
    cache_dir: Option<String>,
    /// Optional explicit path for `jobs.redb`.
    #[arg(long)]
    jobs_path: Option<String>,
    /// Optional explicit directory for traffic history files.
    #[arg(long)]
    traffic_dir: Option<String>,
    /// Optional explicit core working directory (`-d`).
    #[arg(long)]
    core_working_dir: Option<String>,
    /// Optional explicit directory for read-only geodata files.
    #[arg(long)]
    geodata_dir: Option<String>,
    /// Optional explicit core binary path (for example `/usr/bin/mihomo`).
    #[arg(long)]
    core_bin: Option<String>,
    #[arg(long)]
    endpoint: Option<PathBuf>,
    /// Optional traffic database mode: `off`, `memory`, or a directory path.
    #[arg(long, value_name = "off|memory|PATH")]
    traffic_db: Option<String>,
    /// Enable authenticated loopback HTTP on an ephemeral port; disabled by default.
    #[arg(long)]
    http: bool,
    /// Suppress printing the HTTP launch URL (which carries a credential) to standard output.
    #[arg(long)]
    no_print_launch_url: bool,
    /// Defer self-signed TLS certificate issuance until the system wall clock is synced.
    #[arg(long)]
    no_rtc_clock_guard: bool,
    /// Serve frontend files from this directory on the HTTP server (managed or `--http`).
    #[arg(long)]
    assets: Option<PathBuf>,
}

impl Options {
    fn path_resolver(&self) -> PathResolver {
        PathResolver::with_base_dirs(self.config_dir.clone().into(), self.data_dir.clone().into())
            .with_overrides(PathOverrides {
                runtime_dir: self.runtime_dir.clone().map(Into::into),
                logs_dir: self.logs_dir.clone().map(Into::into),
                cache_dir: self.cache_dir.clone().map(Into::into),
                jobs_path: self.jobs_path.clone().map(Into::into),
                traffic_dir: self.traffic_dir.clone().map(Into::into),
                core_working_dir: self.core_working_dir.clone().map(Into::into),
                geodata_dir: self.geodata_dir.clone().map(Into::into),
                core_binaries: Default::default(),
                default_core_binary: self.core_bin.clone().map(Into::into),
            })
    }

    /// The directory of this executable, where a package puts a core.
    fn install_dir() -> anyhow::Result<Utf8PathBuf> {
        let executable = std::env::current_exe()?;
        let directory = executable.parent().context("locate executable parent")?;
        Ok(Utf8PathBuf::try_from(directory.to_owned())?)
    }
}

fn main() -> ExitCode {
    if std::env::args().nth(1).as_deref() == Some("--internal-js-sandbox") {
        return match nyanpasu_scripts::js::run_sandboxed_js_stdio() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("js sandbox failed: {error:#}");
                ExitCode::FAILURE
            }
        };
    }
    let policy = PanicPolicy::install();
    match start(policy, Options::parse()) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::FAILURE,
        Err(error) => {
            eprintln!("server startup failed: {error:#}");
            ExitCode::FAILURE
        }
    }
}

fn start(policy: PanicPolicy, options: Options) -> anyhow::Result<bool> {
    let paths = options
        .path_resolver()
        .with_install_dir(Options::install_dir()?);
    paths.create_base_dirs()?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    // Before logging and composition: a second server must not touch either.
    // Owned until the runtime is gone, which ends every owner using the directory.
    let Some(_instance) = runtime.block_on(claim_instance(&paths))? else {
        eprintln!(
            "another nyanpasu-server already serves {}",
            paths.app_config_dir()
        );
        return Ok(false);
    };
    let capture = nyanpasu_core::client::jobs::capture();
    let (logger, logging) = logging::start(&paths, capture.clone())?;
    let result = (|| {
        let host_profile: HostProfile = options.host_profile.into();
        let is_openwrt = host_profile == HostProfile::OpenWrt;
        let frontend = options
            .assets
            .map(|path| nyanpasu_rpc::http::Frontend::Embedded(Arc::new(DirectoryAssets(path))));
        let traffic_db = options
            .traffic_db
            .as_deref()
            .map(TrafficDbMode::parse_cli)
            .unwrap_or_else(|| {
                if is_openwrt {
                    TrafficDbMode::Off
                } else {
                    TrafficDbMode::default()
                }
            });
        let no_print_launch_url = options.no_print_launch_url || is_openwrt;
        let min_tls_clock_unix_ms = (options.no_rtc_clock_guard || is_openwrt)
            .then_some(RemoteAuthPolicy::DEFAULT_MIN_TLS_CLOCK_UNIX_MS);
        let setup = ServerSetupArgs {
            paths: paths.clone(),
            bundle_metadata: BundleMetadata {
                app_version: env!("NYANPASU_VERSION"),
                package_version: env!("CARGO_PKG_VERSION"),
                build_date: env!("BUILD_DATE"),
                is_appimage: false,
                main_window_label: "main",
                is_portable: false,
                is_fixed_webview: false,
                release_channel: nyanpasu_config::application::ReleaseChannel::Stable,
                sourceforge_project: option_env!("SOURCEFORGE_PROJECT"),
            },
            executable: std::env::current_exe()?,
            logger: Arc::new(logger),
            jobs_capture: capture,
            frontend: frontend.clone(),
            traffic_db,
            min_tls_clock_unix_ms,
            transport_policy: if is_openwrt {
                nyanpasu_openwrt::http_policy::openwrt_transport_policy()
            } else {
                HostTransportPolicy::default()
            },
            allow_external_profiles: !is_openwrt,
            outbound_policy: if is_openwrt {
                nyanpasu_openwrt::runtime_policy::openwrt_outbound_policy()
            } else {
                OutboundPolicy::Unrestricted
            },
            service_management: if is_openwrt {
                ServiceHostManagement::Absent
            } else {
                ServiceHostManagement::Installable
            },
            enable_os_proxy: !is_openwrt,
            host_profile,
            announced_host: options.announced_host,
            http_port: options.http_port,
            scripts_enabled: if is_openwrt {
                options.scripts_enabled
            } else {
                true
            },
        };
        let options = RunOptions {
            data_directory: paths.app_data_dir().as_std_path().to_owned(),
            endpoint: options.endpoint,
            http: options.http,
            frontend,
        };
        let stop = CancellationToken::new();
        let shell_stop = stop.clone();
        let success = runtime.block_on(policy.supervise(stop, async move {
            let (ready, announced) = tokio::sync::oneshot::channel();
            let shell = run::run(setup, options, shell_stop.clone(), ready);
            tokio::pin!(shell);
            let signal = shutdown_signal();
            tokio::pin!(signal);
            tokio::select! {
                result = &mut shell => return result.map_err(Into::into),
                signal = &mut signal => {
                    shell_stop.cancel();
                    let result = shell.await;
                    signal?;
                    return result.map_err(Into::into);
                },
                ready = announced => if let Ok(ready) = ready {
                    println!("ready endpoint={}", ready.endpoint.display());
                    if !no_print_launch_url
                        && let Some(url) = ready.http_url
                    {
                        println!("HTTP access: {url}");
                    }
                },
            }
            tokio::select! {
                result = &mut shell => return result.map_err(Into::into),
                signal = &mut signal => {
                    shell_stop.cancel();
                    let result = shell.await;
                    signal?;
                    result?;
                }
            }
            Ok(())
        }));
        drop(runtime);
        Ok(success)
    })();
    logging.finish();
    result
}

/// The instance of the configuration directory, or `None` when another server owns it.
/// A server takes no hand-off: nothing it would do with a second launch's arguments.
async fn claim_instance(paths: &PathResolver) -> Result<Option<Primary>, ClaimError> {
    match instance::claim(INSTANCE_NAMESPACE, paths.app_config_dir().as_std_path()).await? {
        Claim::Primary(primary) => Ok(Some(primary)),
        Claim::AlreadyRunning(_) => Ok(None),
    }
}

async fn shutdown_signal() -> std::io::Result<()> {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
        tokio::select! {
            result = tokio::signal::ctrl_c() => result,
            _ = terminate.recv() => Ok(()),
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await
}

struct DirectoryAssets(PathBuf);

impl DirectoryAssets {
    fn mime_for(path: &str) -> &'static str {
        let ext = std::path::Path::new(path)
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or_default();
        match ext {
            "html" => "text/html; charset=utf-8",
            "js" | "mjs" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "json" => "application/json",
            "svg" => "image/svg+xml",
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "ico" => "image/x-icon",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "wasm" => "application/wasm",
            "map" => "application/json",
            "txt" => "text/plain; charset=utf-8",
            "xml" => "application/xml",
            _ => "application/octet-stream",
        }
    }

    fn resolve_under_root(&self, relative: &str) -> Option<PathBuf> {
        let root = self.0.canonicalize().ok()?;
        let file = root.join(relative).canonicalize().ok()?;
        if !file.starts_with(&root) || !file.is_file() {
            return None;
        }
        Some(file)
    }

    fn etag_for(file: &std::path::Path) -> Option<String> {
        let meta = std::fs::metadata(file).ok()?;
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos());
        Some(format!("W/\"{:x}-{:x}\"", meta.len(), modified))
    }
}

impl nyanpasu_rpc::http::FrontendAssets for DirectoryAssets {
    fn get(&self, path: &str) -> Option<(String, Vec<u8>)> {
        let file = self.resolve_under_root(path)?;
        Some((Self::mime_for(path).to_owned(), std::fs::read(file).ok()?))
    }

    fn get_encoded(
        &self,
        path: &str,
        accept_gzip: bool,
    ) -> Option<nyanpasu_rpc::http::FrontendAsset> {
        let mime = Self::mime_for(path).to_owned();
        if accept_gzip
            && let Some(gz_file) = self.resolve_under_root(&format!("{path}.gz"))
            && let Ok(bytes) = std::fs::read(&gz_file)
        {
            return Some(nyanpasu_rpc::http::FrontendAsset {
                mime,
                bytes,
                gzip: true,
                etag: Self::etag_for(&gz_file),
            });
        }
        let file = self.resolve_under_root(path)?;
        let bytes = std::fs::read(&file).ok()?;
        Some(nyanpasu_rpc::http::FrontendAsset {
            mime,
            bytes,
            gzip: false,
            etag: Self::etag_for(&file),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{DirectoryAssets, Options, TrafficDbMode, claim_instance};
    use clap::Parser as _;
    use nyanpasu_paths::PathResolver;
    use nyanpasu_rpc::http::FrontendAssets as _;

    #[tokio::test]
    async fn one_server_per_configuration_directory() {
        let directory = tempfile::tempdir().unwrap();
        let paths = |config: &str| {
            let path = |name: &str| directory.path().join(name).to_str().unwrap().into();
            let paths = PathResolver::with_base_dirs(path(config), path("data"));
            paths.create_base_dirs().unwrap();
            paths
        };
        let first = claim_instance(&paths("config")).await.unwrap();
        assert!(first.is_some());
        assert!(claim_instance(&paths("config")).await.unwrap().is_none());
        assert!(claim_instance(&paths("other")).await.unwrap().is_some());
        drop(first);
        assert!(claim_instance(&paths("config")).await.unwrap().is_some());
    }

    #[test]
    fn http_requires_explicit_enable_while_assets_and_hardening_flags_parse() {
        let options =
            Options::try_parse_from(["server", "--config-dir", "config", "--data-dir", "data"])
                .unwrap();
        assert!(!options.http);
        assert!(!options.no_print_launch_url);
        assert!(!options.no_rtc_clock_guard);
        assert!(options.traffic_db.is_none());

        // `--assets` is valid without `--http` so managed `HttpServerActor` can serve WebUI.
        let managed = Options::try_parse_from([
            "server",
            "--config-dir",
            "config",
            "--data-dir",
            "data",
            "--assets",
            "/usr/share/nyanpasu/web",
            "--traffic-db",
            "memory",
            "--no-print-launch-url",
            "--no-rtc-clock-guard",
        ])
        .unwrap();
        assert!(!managed.http);
        assert_eq!(
            managed.assets.as_deref(),
            Some(std::path::Path::new("/usr/share/nyanpasu/web"))
        );
        assert_eq!(
            managed.traffic_db.as_deref().map(TrafficDbMode::parse_cli),
            Some(TrafficDbMode::Memory)
        );
        assert_eq!(TrafficDbMode::parse_cli("off"), TrafficDbMode::Off);
        assert_eq!(
            TrafficDbMode::parse_cli("/tmp/t"),
            TrafficDbMode::Path(std::path::PathBuf::from("/tmp/t"))
        );
        assert!(managed.no_print_launch_url);
        assert!(managed.no_rtc_clock_guard);
    }

    #[test]
    fn directory_assets_serves_precompressed_gzip_etag_and_blocks_traversal() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("index.html"), b"<html>hi</html>").unwrap();
        std::fs::write(dir.path().join("assets/app.js"), b"console.log(1);").unwrap();
        std::fs::write(dir.path().join("assets/app.js.gz"), b"\x1f\x8bcompressed").unwrap();
        std::fs::write(dir.path().join("assets/icon.webp"), b"WEBP").unwrap();

        let assets = DirectoryAssets(dir.path().to_path_buf());
        let gz = assets.get_encoded("assets/app.js", true).unwrap();
        assert!(gz.gzip);
        assert_eq!(gz.mime, "text/javascript; charset=utf-8");
        assert_eq!(gz.bytes, b"\x1f\x8bcompressed");
        assert!(gz.etag.as_deref().is_some_and(|e| e.starts_with("W/\"")));

        let plain = assets.get_encoded("assets/app.js", false).unwrap();
        assert!(!plain.gzip);
        assert_eq!(plain.bytes, b"console.log(1);");

        // Falls back to uncompressed when `.gz` does not exist.
        let html = assets.get_encoded("index.html", true).unwrap();
        assert!(!html.gzip);
        assert_eq!(html.mime, "text/html; charset=utf-8");

        let webp = assets.get_encoded("assets/icon.webp", false).unwrap();
        assert_eq!(webp.mime, "image/webp");

        // Rejects directory traversal.
        assert!(assets.get_encoded("../etc/passwd", true).is_none());
    }

    #[test]
    fn cli_openwrt_host_profile_flags_parse() {
        let options = Options::try_parse_from([
            "server",
            "--config-dir",
            "/etc/nyanpasu/config",
            "--data-dir",
            "/etc/nyanpasu/data",
            "--host-profile",
            "openwrt",
            "--announced-host",
            "router.lan",
            "--http-port",
            "7899",
        ])
        .unwrap();
        assert_eq!(options.host_profile, super::CliHostProfile::OpenWrt);
        assert_eq!(options.announced_host.as_deref(), Some("router.lan"));
        assert_eq!(options.http_port, Some(7899));
        assert!(!options.scripts_enabled);
    }

    #[test]
    fn cli_volatile_path_flags_wire_into_path_resolver() {
        let options = Options::try_parse_from([
            "server",
            "--config-dir",
            "/etc/nyanpasu/config",
            "--data-dir",
            "/etc/nyanpasu/data",
            "--runtime-dir",
            "/tmp/nyanpasu/run",
            "--logs-dir",
            "/tmp/nyanpasu/logs",
            "--cache-dir",
            "/tmp/nyanpasu/cache",
            "--jobs-path",
            "/tmp/nyanpasu/run/jobs.redb",
            "--traffic-dir",
            "/tmp/nyanpasu/cache/traffic",
            "--geodata-dir",
            "/usr/share/nyanpasu/geodata",
        ])
        .unwrap();
        let paths = options.path_resolver();
        assert_eq!(paths.runtime_dir(), "/tmp/nyanpasu/run");
        assert_eq!(paths.core_working_dir(), "/tmp/nyanpasu/run/core");
        assert_eq!(paths.app_logs_dir(), "/tmp/nyanpasu/logs");
        assert_eq!(paths.cache_dir(), "/tmp/nyanpasu/cache");
        assert_eq!(paths.jobs_path(), "/tmp/nyanpasu/run/jobs.redb");
        assert_eq!(paths.traffic_dir(), "/tmp/nyanpasu/cache/traffic");
        assert_eq!(paths.geodata_dir(), "/usr/share/nyanpasu/geodata");
    }

    #[test]
    fn cores_come_from_the_data_dir_before_the_package_dir() {
        let dir = tempfile::tempdir().unwrap();
        let (data, packaged) = (dir.path().join("data"), dir.path().join("bin"));
        std::fs::create_dir(&data).unwrap();
        std::fs::create_dir(&packaged).unwrap();
        let options = Options::try_parse_from([
            "server",
            "--config-dir",
            "/etc/nyanpasu/config",
            "--data-dir",
            data.to_str().unwrap(),
        ])
        .unwrap();
        let paths = options
            .path_resolver()
            .with_install_dir(packaged.clone().try_into().unwrap());
        paths.find_binary_path("mihomo").unwrap_err();
        std::fs::write(packaged.join("mihomo"), "").unwrap();
        assert_eq!(
            paths.find_binary_path("mihomo").unwrap(),
            packaged.join("mihomo")
        );
        std::fs::write(data.join("mihomo"), "").unwrap();
        assert_eq!(
            paths.find_binary_path("mihomo").unwrap(),
            data.join("mihomo")
        );
    }
}
