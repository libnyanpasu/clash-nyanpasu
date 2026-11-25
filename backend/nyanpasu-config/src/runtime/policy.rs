//! Final-artifact deep policy validation applied after all profile transforms,
//! `keep_inherited`, managed settings, defaults, and builtin transforms have run.

use std::net::IpAddr;

use serde::{Deserialize, Serialize};
use specta::Type;
use url::Url;

use super::{
    outbound::{OutboundPolicy, validate_outbound_url},
    value::{ConfigObject, ConfigValue},
};

/// Top-level keys prohibited in hardened/OpenWrt final Mihomo configs.
pub const OPENWRT_FORBIDDEN_TOP_LEVEL_KEYS: &[&str] = &[
    "external-ui",
    "external-ui-url",
    "external-ui-name",
    "external-controller-unix",
    "external-controller-pipe",
    "external-controller-tls",
    "geox-url",
    "ebpf",
    "tunnels",
    "listeners",
    "iptables",
    "auto-redir",
    "experimental",
];

/// Host-injected policy checked on the final rendered runtime config before publication.
///
/// `Default::default()` leaves all restrictions disabled so desktop behavior is unchanged.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FinalArtifactPolicy {
    /// Top-level keys that must not appear in the final document (matched ASCII case-insensitively).
    pub forbidden_top_level_keys: Vec<String>,
    /// Reject `profile.store-fake-ip: true` to prevent flash wear.
    pub forbid_store_fake_ip: bool,
    /// Require `external-controller` (when present and non-empty) to bind a loopback address.
    pub require_loopback_controller: bool,
    /// Require `dns.listen` (when present and non-empty) to bind a loopback address.
    pub require_loopback_dns_listen: bool,
    /// Escape hatch used only when managed transparent-proxy DNS explicitly injects non-loopback `dns.listen`.
    pub allow_managed_dns_listen: bool,
    /// Restrict `proxy-providers` and `rule-providers`: forbid `type: file`, validate relative `path`,
    /// and enforce `OutboundPolicy::PublicOnly` on every provider `url`.
    pub restrict_providers: bool,
    /// Forbid any `External` local-path profile anywhere in the runtime build dependency graph.
    pub forbid_external_profiles: bool,
}

impl FinalArtifactPolicy {
    /// Hardened policy for OpenWrt / multi-user router deployments.
    #[must_use]
    pub fn openwrt_strict() -> Self {
        Self {
            forbidden_top_level_keys: OPENWRT_FORBIDDEN_TOP_LEVEL_KEYS
                .iter()
                .map(|key| (*key).to_owned())
                .collect(),
            forbid_store_fake_ip: true,
            require_loopback_controller: true,
            require_loopback_dns_listen: true,
            allow_managed_dns_listen: false,
            restrict_providers: true,
            forbid_external_profiles: true,
        }
    }

    #[must_use]
    pub fn is_unrestricted(&self) -> bool {
        self.forbidden_top_level_keys.is_empty()
            && !self.forbid_store_fake_ip
            && !self.require_loopback_controller
            && !self.require_loopback_dns_listen
            && !self.restrict_providers
            && !self.forbid_external_profiles
    }
}

/// One policy violation found in the final rendered runtime document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FinalArtifactViolation {
    RootNotMapping,
    ForbiddenTopLevelKey {
        key: String,
    },
    ForbiddenNestedField {
        path: String,
        reason: String,
    },
    NonLoopbackBind {
        path: String,
        value: String,
    },
    InvalidProvider {
        section: String,
        name: String,
        reason: String,
    },
}

/// Validates the final rendered config artifact against `policy`.
///
/// # Errors
/// Returns all policy violations found so callers can reject publication deterministically.
pub fn validate_final_artifact(
    config: &ConfigValue,
    policy: &FinalArtifactPolicy,
) -> Result<(), Vec<FinalArtifactViolation>> {
    let Some(root) = config.as_object_arc() else {
        return Err(vec![FinalArtifactViolation::RootNotMapping]);
    };
    if policy.is_unrestricted() {
        return Ok(());
    }

    let mut violations = Vec::new();

    // 1. Forbidden top-level keys (case-insensitive)
    for key in root.keys() {
        let lower = key.to_ascii_lowercase();
        if policy
            .forbidden_top_level_keys
            .iter()
            .any(|forbidden| forbidden.eq_ignore_ascii_case(&lower))
        {
            violations.push(FinalArtifactViolation::ForbiddenTopLevelKey {
                key: key.to_string(),
            });
        }
    }

    // 2. profile.store-fake-ip
    if policy.forbid_store_fake_ip
        && let Some(profile) = get_object_ci(root, "profile")
        && matches!(
            get_ci(profile, "store-fake-ip"),
            Some(ConfigValue::Bool(true))
        )
    {
        violations.push(FinalArtifactViolation::ForbiddenNestedField {
            path: "profile.store-fake-ip".to_owned(),
            reason: "storing fake-ip mappings on flash is disabled by host policy".to_owned(),
        });
    }

    // 3. external-controller must stay loopback-only
    if policy.require_loopback_controller
        && let Some(ConfigValue::String(controller)) = get_ci(root, "external-controller")
    {
        let trimmed = controller.trim();
        if !trimmed.is_empty() && !is_loopback_listen_addr(trimmed) {
            violations.push(FinalArtifactViolation::NonLoopbackBind {
                path: "external-controller".to_owned(),
                value: trimmed.to_owned(),
            });
        }
    }

    // 4. dns.listen must stay loopback-only unless managed DNS explicitly permits it
    if policy.require_loopback_dns_listen
        && !policy.allow_managed_dns_listen
        && let Some(dns) = get_object_ci(root, "dns")
        && let Some(ConfigValue::String(listen)) = get_ci(dns, "listen")
    {
        let trimmed = listen.trim();
        if !trimmed.is_empty() && !is_loopback_listen_addr(trimmed) {
            violations.push(FinalArtifactViolation::NonLoopbackBind {
                path: "dns.listen".to_owned(),
                value: trimmed.to_owned(),
            });
        }
    }

    // 5. proxy-providers & rule-providers deep inspection
    if policy.restrict_providers {
        for section in ["proxy-providers", "rule-providers"] {
            if let Some(providers) = get_object_ci(root, section) {
                validate_provider_section(section, providers, &mut violations);
            }
        }
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

fn validate_provider_section(
    section: &str,
    providers: &ConfigObject,
    violations: &mut Vec<FinalArtifactViolation>,
) {
    for (name, value) in providers.iter() {
        let Some(entry) = value.as_object_arc() else {
            violations.push(FinalArtifactViolation::InvalidProvider {
                section: section.to_owned(),
                name: name.to_string(),
                reason: "provider entry must be a mapping".to_owned(),
            });
            continue;
        };

        let provider_type = get_ci(entry, "type")
            .and_then(value_as_str)
            .map(str::to_ascii_lowercase);

        match provider_type.as_deref() {
            Some("http") => match get_ci(entry, "url").and_then(value_as_str) {
                Some(raw_url) => match Url::parse(raw_url) {
                    Ok(url) => {
                        if let Err(error) = validate_outbound_url(&url, OutboundPolicy::PublicOnly)
                        {
                            violations.push(FinalArtifactViolation::InvalidProvider {
                                section: section.to_owned(),
                                name: name.to_string(),
                                reason: error.to_string(),
                            });
                        }
                    }
                    Err(error) => {
                        violations.push(FinalArtifactViolation::InvalidProvider {
                            section: section.to_owned(),
                            name: name.to_string(),
                            reason: format!("invalid provider url: {error}"),
                        });
                    }
                },
                None => {
                    violations.push(FinalArtifactViolation::InvalidProvider {
                        section: section.to_owned(),
                        name: name.to_string(),
                        reason: "http provider requires a url".to_owned(),
                    });
                }
            },
            Some("inline") => {}
            Some(other) => {
                violations.push(FinalArtifactViolation::InvalidProvider {
                    section: section.to_owned(),
                    name: name.to_string(),
                    reason: format!("provider type `{other}` is forbidden by host policy"),
                });
            }
            None => {
                violations.push(FinalArtifactViolation::InvalidProvider {
                    section: section.to_owned(),
                    name: name.to_string(),
                    reason: "provider must declare an allowed type (`http` or `inline`)".to_owned(),
                });
            }
        }

        if let Some(path_value) = get_ci(entry, "path") {
            match value_as_str(path_value) {
                Some(path) if is_safe_relative_provider_path(path) => {}
                Some(path) => {
                    violations.push(FinalArtifactViolation::InvalidProvider {
                        section: section.to_owned(),
                        name: name.to_string(),
                        reason: format!("provider path `{path}` escapes safe working directory"),
                    });
                }
                None => {
                    violations.push(FinalArtifactViolation::InvalidProvider {
                        section: section.to_owned(),
                        name: name.to_string(),
                        reason: "provider path must be a string".to_owned(),
                    });
                }
            }
        }
    }
}

fn is_safe_relative_provider_path(path: &str) -> bool {
    if path.is_empty()
        || path.contains('\0')
        || path.starts_with('/')
        || path.starts_with('\\')
        || path.contains('\\')
        || path.starts_with('~')
    {
        return false;
    }
    // Reject Windows drive-letter prefixes like `C:...`
    if path.as_bytes().get(1) == Some(&b':') {
        return false;
    }
    !path.split('/').any(|segment| segment == "..")
}

fn is_loopback_listen_addr(addr: &str) -> bool {
    let trimmed = addr.trim();
    // Strip optional scheme if present (e.g. `udp://127.0.0.1:53`)
    let without_scheme = trimmed.split_once("://").map_or(trimmed, |(_, rest)| rest);
    // Extract host portion from `host:port`, `[ipv6]:port`, or bare `host`
    let host = if let Some(rest) = without_scheme.strip_prefix('[') {
        let Some((ipv6, _)) = rest.split_once(']') else {
            return false;
        };
        ipv6
    } else if let Some((host, port)) = without_scheme.rsplit_once(':') {
        if port.parse::<u16>().is_ok() {
            host
        } else {
            without_scheme
        }
    } else {
        without_scheme
    };

    if host.is_empty() {
        return false;
    }
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

fn value_as_str(value: &ConfigValue) -> Option<&str> {
    match value {
        ConfigValue::String(s) => Some(s.as_ref()),
        _ => None,
    }
}

fn get_ci<'a>(object: &'a ConfigObject, target: &str) -> Option<&'a ConfigValue> {
    object
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(target))
        .map(|(_, value)| value)
}

fn get_object_ci<'a>(object: &'a ConfigObject, target: &str) -> Option<&'a ConfigObject> {
    get_ci(object, target).and_then(|value| match value {
        ConfigValue::Object(map) => Some(map.as_ref()),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(yaml: &str) -> ConfigValue {
        let value: yaml_serde::Value = yaml_serde::from_str(yaml).unwrap();
        ConfigValue::try_from(value).unwrap()
    }

    #[test]
    fn openwrt_strict_rejects_forbidden_top_level_and_nested_fields() {
        let doc = parse(
            r#"
external-ui: /etc
geox-url:
  geoip: https://evil.example/geoip.dat
external-controller: 0.0.0.0:9090
profile:
  store-fake-ip: true
dns:
  listen: 0.0.0.0:53
"#,
        );
        let violations =
            validate_final_artifact(&doc, &FinalArtifactPolicy::openwrt_strict()).unwrap_err();
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::ForbiddenTopLevelKey { key } if key == "external-ui"
        )));
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::ForbiddenTopLevelKey { key } if key == "geox-url"
        )));
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::ForbiddenNestedField { path, .. } if path == "profile.store-fake-ip"
        )));
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::NonLoopbackBind { path, .. } if path == "external-controller"
        )));
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::NonLoopbackBind { path, .. } if path == "dns.listen"
        )));
    }

    #[test]
    fn openwrt_strict_rejects_file_providers_path_traversal_and_private_urls() {
        let doc = parse(
            r#"
proxy-providers:
  leak:
    type: file
    path: /etc/shadow
  escape:
    type: http
    url: https://example.com/proxies.yaml
    path: ../../etc/nyanpasu/config/application.yaml
  ssrf:
    type: http
    url: http://127.0.0.1:8080/internal
    path: providers/ssrf.yaml
rule-providers:
  ok-remote:
    type: http
    url: https://example.com/rules.yaml
    path: rules/ok.yaml
  ok-inline:
    type: inline
"#,
        );
        let violations =
            validate_final_artifact(&doc, &FinalArtifactPolicy::openwrt_strict()).unwrap_err();
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::InvalidProvider { section, name, .. }
                if section == "proxy-providers" && name == "leak"
        )));
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::InvalidProvider { section, name, .. }
                if section == "proxy-providers" && name == "escape"
        )));
        assert!(violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::InvalidProvider { section, name, .. }
                if section == "proxy-providers" && name == "ssrf"
        )));
        assert!(!violations.iter().any(|v| matches!(
            v,
            FinalArtifactViolation::InvalidProvider { name, .. }
                if name == "ok-remote" || name == "ok-inline"
        )));
    }

    #[test]
    fn openwrt_strict_accepts_clean_loopback_config_and_rejects_non_mapping_root() {
        let ok = parse(
            r#"
mixed-port: 7890
external-controller: 127.0.0.1:9090
profile:
  store-fake-ip: false
dns:
  listen: "[::1]:1053"
proxy-providers:
  sub:
    type: http
    url: https://example.com/list.yaml
    path: providers/sub.yaml
"#,
        );
        assert!(validate_final_artifact(&ok, &FinalArtifactPolicy::openwrt_strict()).is_ok());

        let seq = parse("- a\n- b\n");
        assert_eq!(
            validate_final_artifact(&seq, &FinalArtifactPolicy::default()),
            Err(vec![FinalArtifactViolation::RootNotMapping])
        );
    }
}
