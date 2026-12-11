//! Rust typed cold-boot seeder for `application.yaml` (schema revision 4).
//!
//! Replaces fragile shell `uci-defaults` YAML templates: runs after `nyanpasu-migration` and
//! writes a properly stamped `application.yaml` ONLY when none exists yet.

use std::path::PathBuf;

use ipnet::IpNet;
use nyanpasu_config::application::{
    HttpAccessConfig, HttpAuthentication, HttpListen, HttpTls, LocalSocketAccessConfig,
    NyanpasuAppConfig, RemoteAccessConfig,
};
use nyanpasu_paths::PathResolver;
use nyanpasu_persistence::write::write_document;
use snafu::{ResultExt as _, Snafu};

/// Must match `nyanpasu_migration::modules::application::ApplicationDocument::SCHEMA_REVISION`.
pub const APPLICATION_SCHEMA_REVISION: u64 = 4;

/// Default HTTPS LAN port seeded on OpenWrt cold boot.
pub const DEFAULT_OPENWRT_HTTP_PORT: u16 = 7899;

/// Inputs supplied by the composition root when seeding a fresh OpenWrt install.
#[derive(Debug, Clone)]
pub struct ColdBootSeedOptions {
    /// Listening port for managed LAN HTTPS (default `7899`).
    pub http_port: u16,
    /// Usable non-link-local LAN subnets discovered at startup (IPv4 and/or IPv6).
    /// When empty, HTTP stays disabled (fail-closed) while LocalSocket stays enabled.
    pub lan_networks: Vec<IpNet>,
    /// Whether the daemon starts with profile scripts enabled (`--scripts-enabled`). The builtin
    /// enhance transforms are scripts too, so they are only enabled together with it: with the
    /// script engine unavailable, a build that includes them is refused and no profile can be
    /// activated.
    pub scripts_enabled: bool,
}

impl Default for ColdBootSeedOptions {
    fn default() -> Self {
        Self {
            http_port: DEFAULT_OPENWRT_HTTP_PORT,
            lan_networks: Vec::new(),
            scripts_enabled: false,
        }
    }
}

/// Outcome of the cold-boot seed attempt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SeedOutcome {
    /// An `application.yaml` already existed and was left completely untouched.
    AlreadyExists,
    /// Wrote a new rev-4 `application.yaml` with `http.enabled = false`, `local_socket.enabled = true`,
    /// and pre-populated `listen = lan` + `lan_allow` so LuCI Access can enable LAN HTTPS in one click.
    SeededWithPrepopulatedLan { port: u16, lan_allow: Vec<IpNet> },
    /// No usable LAN subnet was present at boot; wrote a fail-closed `application.yaml`
    /// with `http.enabled = false` and `local_socket.enabled = true`.
    SeededFailClosedNoLan,
}

#[derive(Debug, Snafu)]
pub enum SeedError {
    #[snafu(display("failed to serialize seeded application config"))]
    Serialize { source: yaml_serde::Error },
    #[snafu(display("seeded application config did not serialize as a YAML mapping"))]
    NotAMapping,
    #[snafu(display("failed to write seeded application config to {}", path.display()))]
    Write {
        path: PathBuf,
        source: nyanpasu_persistence::write::Error,
    },
}

/// Filters candidate LAN networks to non-loopback, non-link-local, non-unspecified, non-multicast
/// CIDRs, deduplicated in order.
#[must_use]
pub fn filter_usable_lan_networks(candidates: &[IpNet]) -> Vec<IpNet> {
    let mut out = Vec::new();
    for &net in candidates {
        let normalized = net.trunc();
        let usable = match normalized {
            IpNet::V4(v4) => {
                let addr = v4.network();
                !addr.is_loopback()
                    && !addr.is_link_local()
                    && !addr.is_unspecified()
                    && !addr.is_multicast()
            }
            IpNet::V6(v6) => {
                let addr = v6.network();
                !addr.is_loopback()
                    && !addr.is_unicast_link_local()
                    && !addr.is_unspecified()
                    && !addr.is_multicast()
            }
        };
        if usable && !out.contains(&normalized) {
            out.push(normalized);
        }
    }
    out
}

/// Builds the typed cold-boot `NyanpasuAppConfig` for OpenWrt without touching disk.
#[must_use]
pub fn build_cold_boot_config(options: &ColdBootSeedOptions) -> (NyanpasuAppConfig, SeedOutcome) {
    let lan_allow = filter_usable_lan_networks(&options.lan_networks);
    let port = if options.http_port == 0 {
        DEFAULT_OPENWRT_HTTP_PORT
    } else {
        options.http_port
    };

    let (http, outcome) = if lan_allow.is_empty() {
        (
            HttpAccessConfig {
                enabled: false,
                listen: HttpListen::Local,
                tls: HttpTls::SelfSigned,
                auth: HttpAuthentication::Required,
                port: Some(port),
                serve_webui: true,
                lan_allow: Vec::new(),
                ..HttpAccessConfig::default()
            },
            SeedOutcome::SeededFailClosedNoLan,
        )
    } else {
        (
            HttpAccessConfig {
                // Embedded LuCI mode runs over the local Unix socket; standalone LAN HTTPS stays
                // disabled on cold boot while pre-populating `lan_allow` for 1-click enablement.
                enabled: false,
                listen: HttpListen::Lan,
                tls: HttpTls::SelfSigned,
                auth: HttpAuthentication::Required,
                port: Some(port),
                serve_webui: true,
                lan_allow: lan_allow.clone(),
                ..HttpAccessConfig::default()
            },
            SeedOutcome::SeededWithPrepopulatedLan { port, lan_allow },
        )
    };

    let config = NyanpasuAppConfig {
        enable_builtin_enhanced: options.scripts_enabled,
        remote_access: RemoteAccessConfig {
            http,
            local_socket: LocalSocketAccessConfig { enabled: true },
        },
        ..NyanpasuAppConfig::default()
    };
    (config, outcome)
}

/// Returns `true` when neither `application.yaml` nor legacy `nyanpasu-config.yaml` exists yet.
///
/// Must be checked *before* `nyanpasu_migration::Runner::run_pending()`, because the
/// `typed_config/split_legacy_config` migration materializes a default `application.yaml` on
/// fresh installs.
#[must_use]
pub fn is_fresh_install(paths: &PathResolver) -> bool {
    !paths.application_config_path().as_std_path().exists()
        && !paths.nyanpasu_config_path().as_std_path().exists()
}

/// Atomically writes the OpenWrt cold-boot `application.yaml` (schema revision 4).
///
/// Callers MUST gate this with [`is_fresh_install`] sampled before migrations so existing
/// user configurations are never overwritten.
///
/// # Errors
/// Returns [`SeedError`] if serialization or atomic persistence fails.
pub fn write_cold_boot_application_config(
    paths: &PathResolver,
    options: &ColdBootSeedOptions,
) -> Result<SeedOutcome, SeedError> {
    let path = paths.application_config_path().into_std_path_buf();
    let (config, outcome) = build_cold_boot_config(options);
    let value = yaml_serde::to_value(&config).context(SerializeSnafu)?;
    let mapping = match value {
        yaml_serde::Value::Mapping(mapping) => mapping,
        _ => return Err(SeedError::NotAMapping),
    };
    write_document(
        &path,
        "application",
        APPLICATION_SCHEMA_REVISION,
        mapping,
        None,
    )
    .context(WriteSnafu { path })?;
    Ok(outcome)
}

/// Seeds `application.yaml` (schema revision 4) atomically if it does not already exist.
///
/// Never overwrites an existing `application.yaml`.
///
/// # Errors
/// Returns [`SeedError`] if serialization or atomic persistence fails.
pub fn seed_application_config_if_missing(
    paths: &PathResolver,
    options: &ColdBootSeedOptions,
) -> Result<SeedOutcome, SeedError> {
    if paths.application_config_path().as_std_path().exists() {
        return Ok(SeedOutcome::AlreadyExists);
    }
    write_cold_boot_application_config(paths, options)
}

#[cfg(test)]
mod tests {
    use nyanpasu_persistence::format::{Format as _, StampedDocument, StampedYamlFormat};

    use super::*;

    struct TestAppDoc;
    impl StampedDocument for TestAppDoc {
        const DOCUMENT: &'static str = "application";
        const SCHEMA_REVISION: u64 = APPLICATION_SCHEMA_REVISION;
    }

    #[test]
    fn cold_boot_with_lan_networks_seeds_http_disabled_with_prepopulated_lan_and_local_socket() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PathResolver::with_base_dirs(
            dir.path().join("config").to_str().unwrap().into(),
            dir.path().join("data").to_str().unwrap().into(),
        );
        let outcome = seed_application_config_if_missing(
            &paths,
            &ColdBootSeedOptions {
                http_port: 7899,
                lan_networks: vec![
                    "192.168.1.1/24".parse().unwrap(),
                    "fd00:1234::1/64".parse().unwrap(),
                    "127.0.0.1/8".parse().unwrap(),
                    "fe80::1/64".parse().unwrap(),
                    "169.254.1.1/16".parse().unwrap(),
                ],
                scripts_enabled: false,
            },
        )
        .unwrap();
        assert_eq!(
            outcome,
            SeedOutcome::SeededWithPrepopulatedLan {
                port: 7899,
                lan_allow: vec![
                    "192.168.1.0/24".parse().unwrap(),
                    "fd00:1234::/64".parse().unwrap(),
                ],
            }
        );

        let file = std::fs::File::open(paths.application_config_path()).unwrap();
        let decoded: NyanpasuAppConfig = StampedYamlFormat::<TestAppDoc>::default()
            .deserialize(file)
            .unwrap();
        assert!(!decoded.remote_access.http.enabled);
        assert_eq!(decoded.remote_access.http.listen, HttpListen::Lan);
        assert_eq!(decoded.remote_access.http.tls, HttpTls::SelfSigned);
        assert_eq!(
            decoded.remote_access.http.auth,
            HttpAuthentication::Required
        );
        assert_eq!(decoded.remote_access.http.port, Some(7899));
        assert!(decoded.remote_access.http.serve_webui);
        assert_eq!(
            decoded.remote_access.http.lan_allow,
            vec![
                "192.168.1.0/24".parse::<IpNet>().unwrap(),
                "fd00:1234::/64".parse::<IpNet>().unwrap(),
            ]
        );
        assert!(decoded.remote_access.local_socket.enabled);
        assert_eq!(decoded.remote_access.validate(), Ok(()));
        assert_eq!(
            crate::runtime_policy::openwrt_remote_access_config_policy()
                .validate_config(&decoded.remote_access),
            Ok(())
        );

        // Second invocation never overwrites existing file.
        let second =
            seed_application_config_if_missing(&paths, &ColdBootSeedOptions::default()).unwrap();
        assert_eq!(second, SeedOutcome::AlreadyExists);
    }

    #[test]
    fn builtin_enhance_scripts_follow_the_script_engine_policy() {
        for scripts_enabled in [false, true] {
            let (config, _) = build_cold_boot_config(&ColdBootSeedOptions {
                scripts_enabled,
                ..ColdBootSeedOptions::default()
            });
            assert_eq!(config.enable_builtin_enhanced, scripts_enabled);
        }
    }

    #[test]
    fn cold_boot_without_lan_fails_closed_while_keeping_local_socket_enabled() {
        let dir = tempfile::tempdir().unwrap();
        let paths = PathResolver::with_base_dirs(
            dir.path().join("config").to_str().unwrap().into(),
            dir.path().join("data").to_str().unwrap().into(),
        );
        let outcome = seed_application_config_if_missing(
            &paths,
            &ColdBootSeedOptions {
                http_port: 7899,
                lan_networks: vec!["fe80::1/64".parse().unwrap()],
                scripts_enabled: false,
            },
        )
        .unwrap();
        assert_eq!(outcome, SeedOutcome::SeededFailClosedNoLan);

        let file = std::fs::File::open(paths.application_config_path()).unwrap();
        let decoded: NyanpasuAppConfig = StampedYamlFormat::<TestAppDoc>::default()
            .deserialize(file)
            .unwrap();
        assert!(!decoded.remote_access.http.enabled);
        assert_eq!(decoded.remote_access.http.tls, HttpTls::SelfSigned);
        assert_eq!(
            decoded.remote_access.http.auth,
            HttpAuthentication::Required
        );
        assert!(decoded.remote_access.local_socket.enabled);
        assert_eq!(decoded.remote_access.validate(), Ok(()));
    }
}
