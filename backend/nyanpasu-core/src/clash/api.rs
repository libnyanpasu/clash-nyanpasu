use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use specta::Type;
use tracing_attributes::instrument;

// The container rename only names the TS export (JSON ignores struct names):
// the typed persistent `ClashConfig` owns the plain name.
#[derive(Debug, Clone, Default, Deserialize, Serialize, Type)]
#[serde(rename = "ClashApiConfig")]
pub struct ClashConfig {
    pub port: Option<u16>,
    pub mode: Option<String>,
    pub ipv6: Option<bool>,
    #[serde(rename = "socket-port")]
    pub socket_port: Option<u16>,
    #[serde(rename = "allow-lan")]
    pub allow_lan: Option<bool>,
    #[serde(rename = "log-level")]
    pub log_level: Option<String>,
    #[serde(rename = "mixed-port")]
    pub mixed_port: Option<u16>,
    #[serde(rename = "redir-port")]
    pub redir_port: Option<u16>,
    #[serde(rename = "socks-port")]
    pub socks_port: Option<u16>,
    #[serde(rename = "tproxy-port")]
    pub tproxy_port: Option<u16>,
    #[serde(rename = "external-controller")]
    pub external_controller: Option<String>,
    pub secret: Option<String>,
    /// Whether the core's TUN listener is running, as `tun.enable` reports it. The core turns it
    /// off when it cannot create the interface, so it can differ from the requested TUN mode.
    /// Absent when the core does not report TUN.
    #[serde(rename = "tun-enabled")]
    pub tun_enabled: Option<bool>,
}

/// The live core configuration without the controller secret, for callers that only hold `read`.
///
/// `external_controller` is a validated socket address, or absent. The core reports it as free
/// text, which can be shaped like a URL with credentials in its userinfo, path, query or host, so
/// text that is not exactly an `ip:port` is not forwarded. The conversion destructures
/// [`ClashConfig`] without `..`, so a new field must be classified.
#[derive(Debug, Clone, Default, Serialize, Type)]
pub struct ClashApiSettings {
    pub port: Option<u16>,
    pub mode: Option<String>,
    pub ipv6: Option<bool>,
    #[serde(rename = "socket-port")]
    pub socket_port: Option<u16>,
    #[serde(rename = "allow-lan")]
    pub allow_lan: Option<bool>,
    #[serde(rename = "log-level")]
    pub log_level: Option<String>,
    #[serde(rename = "mixed-port")]
    pub mixed_port: Option<u16>,
    #[serde(rename = "redir-port")]
    pub redir_port: Option<u16>,
    #[serde(rename = "socks-port")]
    pub socks_port: Option<u16>,
    #[serde(rename = "tproxy-port")]
    pub tproxy_port: Option<u16>,
    #[serde(rename = "external-controller")]
    #[specta(type = Option<String>)]
    pub external_controller: Option<std::net::SocketAddr>,
    /// See [`ClashConfig::tun_enabled`].
    #[serde(rename = "tun-enabled")]
    pub tun_enabled: Option<bool>,
}

impl From<ClashConfig> for ClashApiSettings {
    fn from(config: ClashConfig) -> Self {
        let ClashConfig {
            port,
            mode,
            ipv6,
            socket_port,
            allow_lan,
            log_level,
            mixed_port,
            redir_port,
            socks_port,
            tproxy_port,
            external_controller,
            // The controller secret is only in the full config.
            secret: _,
            tun_enabled,
        } = config;
        Self {
            port,
            mode,
            ipv6,
            socket_port,
            allow_lan,
            log_level,
            mixed_port,
            redir_port,
            socks_port,
            tproxy_port,
            external_controller: external_controller
                .and_then(|address| address.parse::<std::net::SocketAddr>().ok()),
            tun_enabled,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, Type)]
pub struct ClashVersion {
    pub version: String,
    pub meta: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Type)]
pub struct ClashRule {
    pub r#type: String,
    pub payload: String,
    pub proxy: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, Type)]
pub struct RulesRes {
    pub rules: Vec<ClashRule>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Type)]
pub struct RuleProviderItem {
    pub behavior: Option<String>,
    pub format: Option<String>,
    pub name: String,
    #[serde(rename = "ruleCount")]
    pub rule_count: Option<u32>,
    pub r#type: Option<String>,
    #[serde(rename = "updatedAt")]
    pub updated_at: Option<String>,
    #[serde(rename = "vehicleType")]
    pub vehicle_type: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Type)]
pub struct ProvidersRulesRes {
    pub providers: IndexMap<String, RuleProviderItem>,
}

/// Request parameters for reading a paginated slice of a rule provider's contents.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RuleProviderContentQuery {
    /// Registered rule-provider key.
    pub name: String,
    /// Zero-based offset into the matched rules list.
    #[serde(default)]
    pub offset: Option<u32>,
    /// Maximum number of rules to return in this page (clamped to `1..=500`).
    #[serde(default)]
    pub limit: Option<u32>,
    /// Case-insensitive substring filter applied across rule type, payload, and parameters.
    #[serde(default)]
    pub search: Option<String>,
}

/// Resolution outcome of loading a rule provider's underlying rule set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum RuleProviderContentStatus {
    /// Rules were loaded and parsed successfully.
    Ready,
    /// No rule provider with `name` exists in the active core configuration.
    NotFound,
    /// The provider's local or cached remote file has not been fetched yet.
    MissingFile,
    /// The rule format or binary version is not supported for inspection.
    UnsupportedFormat,
    /// The rule file exists but failed UTF-8, YAML, text, or MRS decoding.
    InvalidFormat,
    /// The rule file or decompressed binary payload exceeds safety size bounds.
    FileTooLarge,
}

/// Where a rule provider's entries came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum RuleProviderContentSource {
    /// Read from a contained rule-provider file on disk.
    File,
    /// Read from inline `payload` / `inline-rules` in the runtime configuration.
    Inline,
}

/// One parsed rule inside a rule provider.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RuleProviderRuleEntry {
    /// One-based index of this rule in the full (unfiltered) rule set.
    pub index: u32,
    /// Classical rule type (e.g. `DOMAIN-SUFFIX`, `IP-CIDR`, `AND`), when applicable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_type: Option<String>,
    /// Rule target payload (domain pattern, CIDR, port, or compound expression).
    pub payload: String,
    /// Optional trailing rule modifiers (e.g. `no-resolve`, `src`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub params: Vec<String>,
    /// Whether any field in this entry was truncated at the 4 KiB UTF-8 safety bound.
    #[serde(default)]
    pub truncated: bool,
}

/// Paginated slice of a rule provider's parsed contents.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RuleProviderContentPage {
    /// Outcome status of loading the rule set.
    pub status: RuleProviderContentStatus,
    /// Whether rules came from a file or an inline configuration payload.
    pub source: RuleProviderContentSource,
    /// Canonical rule behavior (`Domain`, `IPCIDR`, `Classical`, or raw value).
    pub behavior: String,
    /// Canonical rule format (`YamlRule`, `TextRule`, `MrsRule`, `Inline`, or raw value).
    pub format: String,
    /// Total number of rules in the provider before search filtering.
    pub total_rules: u32,
    /// Number of rules matching `search` (equals `total_rules` when `search` is empty).
    pub matched_rules: u32,
    /// Echoed zero-based offset applied to this page.
    pub offset: u32,
    /// Effective page size limit (`1..=500`).
    pub limit: u32,
    /// Matched rule entries in `[offset .. offset + limit)`.
    pub entries: Vec<RuleProviderRuleEntry>,
}

/// 缩短clash的日志
#[instrument]
pub fn parse_log(log: String) -> String {
    if log.starts_with("time=") && log.len() > 33 {
        return log[33..].to_owned();
    }
    if log.len() > 9 {
        return log[9..].to_owned();
    }
    log
}

/// 缩短clash -t的错误输出
/// 仅适配 clash p核 8-26、clash meta 1.13.1
#[instrument]
#[allow(dead_code)]
pub fn parse_check_output(log: String) -> String {
    let t = log.find("time=");
    let m = log.find("msg=");
    let mr = log.rfind('"');

    if let (Some(_), Some(m), Some(mr)) = (t, m, mr) {
        let e = match log.find("level=error msg=") {
            Some(e) => e + 17,
            None => m + 5,
        };

        if mr > m {
            return log[e..mr].to_owned();
        }
    }

    let l = log.find("error=");
    let r = log.find("path=").or(Some(log.len()));

    if let (Some(l), Some(r)) = (l, r) {
        return log[(l + 6)..(r - 1)].to_owned();
    }

    log
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clash_config_deserializes_partial_fields() {
        // Not all cores return all config fields; all must be optional
        let json = r#"{"mode":"rule","mixed-port":7890}"#;
        let cfg: ClashConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.mode.as_deref(), Some("rule"));
        assert_eq!(cfg.mixed_port, Some(7890));
        assert!(cfg.port.is_none());
        assert!(cfg.allow_lan.is_none());
    }

    fn settings_with_controller(controller: &str) -> ClashApiSettings {
        ClashConfig {
            mode: Some("rule".into()),
            allow_lan: Some(true),
            external_controller: Some(controller.into()),
            secret: Some("secret-sentinel".into()),
            ..Default::default()
        }
        .into()
    }

    #[test]
    fn live_settings_drop_the_secret_and_keep_ordinary_fields() {
        let settings = settings_with_controller("127.0.0.1:9090");
        let json = serde_json::to_string(&settings).unwrap();
        assert!(!json.contains("sentinel"), "{json}");
        assert!(!json.contains("secret"), "{json}");
        assert_eq!(settings.mode.as_deref(), Some("rule"));
        assert_eq!(settings.allow_lan, Some(true));
    }

    #[test]
    fn live_settings_keep_the_tun_listener_state() {
        let settings: ClashApiSettings = ClashConfig {
            tun_enabled: Some(false),
            ..Default::default()
        }
        .into();
        let value = serde_json::to_value(&settings).unwrap();
        assert_eq!(value["tun-enabled"], serde_json::json!(false));
    }

    #[test]
    fn controller_is_forwarded_only_as_a_socket_address() {
        for (raw, expected) in [
            ("127.0.0.1:9090", Some("127.0.0.1:9090")),
            ("0.0.0.0:9090", Some("0.0.0.0:9090")),
            ("[::1]:9090", Some("[::1]:9090")),
            ("[::]:9090", Some("[::]:9090")),
            ("admin:controller-sentinel@127.0.0.1:9090", None),
            ("127.0.0.1:9090/controller-sentinel", None),
            ("127.0.0.1:9090?token=controller-sentinel", None),
            ("controller-sentinel.example:9090", None),
            ("http://127.0.0.1:9090/controller-sentinel", None),
            ("127.0.0.1:9090@controller-sentinel.example", None),
            ("/run/clash/controller-sentinel.sock", None),
        ] {
            let json = serde_json::to_string(&settings_with_controller(raw)).unwrap();
            assert!(!json.contains("sentinel"), "{raw}: {json}");
            let value: serde_json::Value = serde_json::from_str(&json).unwrap();
            assert_eq!(
                value["external-controller"].as_str(),
                expected,
                "{raw}: {json}"
            );
        }
    }

    #[test]
    fn clash_version_deserializes_without_meta() {
        // clash-rs returns only version
        let json = r#"{"version":"2025.01.01"}"#;
        let v: ClashVersion = serde_json::from_str(json).unwrap();
        assert!(v.meta.is_none());
    }

    #[test]
    fn clash_version_deserializes_meta() {
        let json = r#"{"version":"1.18.0","meta":true}"#;
        let v: ClashVersion = serde_json::from_str(json).unwrap();
        assert_eq!(v.meta, Some(true));
    }

    #[test]
    fn rule_provider_item_deserializes_all_optional_fields_absent() {
        // clash-rs may return minimal provider info
        let json = r#"{"name":"GeoIP"}"#;
        let item: RuleProviderItem = serde_json::from_str(json).unwrap();
        assert_eq!(item.name, "GeoIP");
        assert!(item.rule_count.is_none());
        assert!(item.vehicle_type.is_none());
    }

    #[test]
    fn rule_provider_item_deserializes_full_mihomo_response() {
        let json = r#"{
            "behavior": "ipcidr",
            "format": "mrs",
            "name": "GeoIP",
            "ruleCount": 17523,
            "type": "Rule",
            "updatedAt": "2025-01-01T00:00:00Z",
            "vehicleType": "HTTP"
        }"#;
        let item: RuleProviderItem = serde_json::from_str(json).unwrap();
        assert_eq!(item.name, "GeoIP");
        assert_eq!(item.rule_count, Some(17523));
        assert_eq!(item.vehicle_type.as_deref(), Some("HTTP"));
    }
}

#[test]
fn test_parse_check_output() {
    let str1 = r#"xxxx\n time="2022-11-18T20:42:58+08:00" level=error msg="proxy 0: 'alpn' expected type 'string', got unconvertible type '[]interface {}'""#;
    let str2 = r#"20:43:49 ERR [Config] configuration file test failed error=proxy 0: unsupport proxy type: hysteria path=xxx"#;
    let str3 = r#"
    "time="2022-11-18T21:38:01+08:00" level=info msg="Start initial configuration in progress"
    time="2022-11-18T21:38:01+08:00" level=error msg="proxy 0: 'alpn' expected type 'string', got unconvertible type '[]interface {}'"
    configuration file xxx\n
    "#;

    let res1 = parse_check_output(str1.into());
    let res2 = parse_check_output(str2.into());
    let res3 = parse_check_output(str3.into());

    println!("res1: {res1}");
    println!("res2: {res2}");
    println!("res3: {res3}");

    assert_eq!(res1, res3);
}
