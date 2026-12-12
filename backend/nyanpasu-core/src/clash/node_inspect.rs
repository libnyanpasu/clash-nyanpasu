//! Pure proxy node inspection service.
//!
//! Correlates a live [`clash_api::Proxy`] record with its static configuration in the rendered
//! runtime YAML profile (or an in-app proxy provider file) to produce a redacted, structured
//! inspection payload suitable for RPC and UI consumers. This module is a pure synchronous
//! service with no actor state or Tauri dependencies.

use std::{
    borrow::Cow,
    io,
    path::{Component, Path, PathBuf},
};

use clash_api::Proxy;
use serde::{Deserialize, Serialize};
use specta::Type;
use yaml_serde::{Mapping, Value};

const MAX_PROVIDER_FILE_BYTES: u64 = 16 * 1024 * 1024;
const REDACTED_PLACEHOLDER: &str = "<redacted>";

const BUILTIN_PROXY_NAMES: &[&str] = &["DIRECT", "REJECT", "REJECT-DROP", "PASS", "COMPATIBLE"];

const GROUP_PROXY_TYPES: &[&str] = &[
    "Selector",
    "URLTest",
    "Fallback",
    "LoadBalance",
    "Relay",
    "Smart",
];

const BUILTIN_PROXY_TYPES: &[&str] = &[
    "Direct",
    "Reject",
    "RejectDrop",
    "Pass",
    "Compatible",
    "Dns",
];

const EXTRA_FIELD_WHITELIST: &[&str] = &[
    "alterId",
    "packet-encoding",
    "udp-over-tcp",
    "udp-over-tcp-version",
    "mtu",
    "plugin",
    "disable-mtu-discovery",
    "fast-open",
    "disable-sni",
    "reduce-rtt",
    "heartbeat-interval",
    "request-timeout",
    "udp-relay-mode",
    "idle-session-check-interval",
    "idle-session-timeout",
    "min-idle-session",
    "remote-dns-resolve",
];

const SENSITIVE_KEYS: &[&str] = &[
    "password",
    "passwd",
    "uuid",
    "token",
    "secret",
    "private-key",
    "pre-shared-key",
    "psk",
    "shared-key",
    "auth",
    "auth-str",
    "authentication",
    "obfs-password",
    "short-id",
    "public-key",
    "username",
    "user",
    "authorization",
    "cookie",
    "proxy-authorization",
    "x-api-key",
    "api-key",
    "cert",
    "key",
    "keys",
    "client-key",
    "tls-key",
];

const SENSITIVE_HEADER_SUBSTRINGS: &[&str] = &["auth", "token", "secret", "cookie", "key"];

/// Why a proxy provider's backing configuration could not be read or parsed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ProviderConfigUnavailableReason {
    /// The referenced provider file does not exist on disk.
    MissingFile,
    /// The resolved provider path escapes the application data directory.
    PathOutsideAppDir,
    /// The provider file could not be parsed as a supported YAML proxy list.
    UnsupportedFormat,
    /// Reading the provider file failed or exceeded the size limit.
    ReadFailed,
}

/// Where a node's static proxy configuration was resolved from.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProxyNodeConfigSource {
    /// Found under the top-level `proxies:` sequence in the rendered runtime profile.
    RuntimeProfile,
    /// Found under `proxy-providers.<provider>.payload`.
    InlineProvider { provider: String },
    /// Found in a local provider file referenced by `proxy-providers.<provider>.path`.
    ProviderFile { provider: String },
    /// Built-in target (`DIRECT`, `REJECT`, etc.) or proxy group with no node transport config.
    BuiltInOrGroup,
    /// The node's provider entry exists but its backing file could not be inspected.
    ProviderUnavailable {
        provider: String,
        reason: ProviderConfigUnavailableReason,
    },
    /// No matching node configuration was found in the runtime profile or providers.
    NotFound,
}

/// Whitelisted transport-layer options extracted from a proxy node definition.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeTransportSpec {
    pub network: Option<String>,
    pub path: Option<String>,
    pub host: Option<String>,
    pub service_name: Option<String>,
    pub mode: Option<String>,
    pub http_method: Option<String>,
    pub early_data_header: Option<String>,
    pub max_early_data: Option<u32>,
    pub v2ray_http_upgrade: Option<bool>,
}

/// Whitelisted TLS, REALITY, encryption, and obfuscation fields (never credentials or keys).
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeSecuritySpec {
    pub tls: Option<bool>,
    pub reality: bool,
    pub sni: Option<String>,
    pub alpn: Vec<String>,
    pub client_fingerprint: Option<String>,
    pub skip_cert_verify: Option<bool>,
    pub cipher: Option<String>,
    pub flow: Option<String>,
    pub congestion_controller: Option<String>,
    pub obfs: Option<String>,
    pub version: Option<String>,
}

/// Whitelisted `smux` multiplexing parameters.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeSmuxSpec {
    pub enabled: bool,
    pub protocol: Option<String>,
    pub max_connections: Option<u32>,
    pub min_streams: Option<u32>,
    pub max_streams: Option<u32>,
    pub padding: Option<bool>,
}

/// A single non-sensitive whitelisted protocol attribute formatted for display.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeExtraField {
    pub key: String,
    pub value: String,
}

/// Structured, strictly whitelisted protocol configuration for a proxy node.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeProtocolSpec {
    pub protocol: String,
    pub server: Option<String>,
    pub port: Option<u16>,
    pub ports: Option<String>,
    pub ip_version: Option<String>,
    pub udp: Option<bool>,
    pub tfo: Option<bool>,
    pub mptcp: Option<bool>,
    pub dialer_proxy: Option<String>,
    pub interface_name: Option<String>,
    pub routing_mark: Option<i64>,
    pub up: Option<String>,
    pub down: Option<String>,
    pub transport: Option<ProxyNodeTransportSpec>,
    pub security: Option<ProxyNodeSecuritySpec>,
    pub smux: Option<ProxyNodeSmuxSpec>,
    pub extra_fields: Vec<ProxyNodeExtraField>,
}

/// Combined live metadata and redacted static configuration for a single proxy node or group.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeInspection {
    pub name: String,
    pub proxy_type: String,
    pub alive: Option<bool>,
    pub provider: Option<String>,
    pub udp: bool,
    pub uot: Option<bool>,
    pub xudp: Option<bool>,
    pub tfo: Option<bool>,
    pub mptcp: Option<bool>,
    pub smux: Option<bool>,
    pub dialer_proxy: Option<String>,
    pub interface: Option<String>,
    pub routing_mark: Option<i64>,
    pub is_group: bool,
    pub group_now: Option<String>,
    pub config_source: ProxyNodeConfigSource,
    pub protocol_spec: Option<ProxyNodeProtocolSpec>,
    pub redacted_yaml: Option<String>,
}

/// Inspects a live [`Proxy`] record against the optional rendered runtime YAML and app data dir.
///
/// Built-in targets and proxy groups return [`ProxyNodeConfigSource::BuiltInOrGroup`] without
/// parsing YAML. File-backed providers are only read when their canonical path resides within
/// `app_data_dir` and their size is at most 16 MiB. All credentials in `redacted_yaml` are
/// replaced with `<redacted>`, and `protocol_spec` only extracts explicitly whitelisted fields.
#[must_use]
pub fn inspect_node(
    proxy: &Proxy,
    runtime_yaml: Option<&str>,
    app_data_dir: Option<&Path>,
) -> ProxyNodeInspection {
    let provider_hint = proxy
        .provider
        .as_deref()
        .filter(|value| !value.is_empty())
        .or_else(|| {
            proxy
                .provider_name
                .as_deref()
                .filter(|value| !value.is_empty())
        })
        .map(str::to_owned);

    let is_group = proxy.all.is_some() || is_group_proxy_type(&proxy.proxy_type);

    let mut inspection = ProxyNodeInspection {
        name: proxy.name.as_str().to_owned(),
        proxy_type: proxy.proxy_type.clone(),
        alive: proxy.alive,
        provider: provider_hint.clone(),
        udp: proxy.udp,
        uot: proxy.uot,
        xudp: proxy.xudp,
        tfo: proxy.tfo,
        mptcp: proxy.mptcp,
        smux: proxy.smux,
        dialer_proxy: proxy.dialer_proxy.clone().filter(|value| !value.is_empty()),
        interface: proxy.interface.clone().filter(|value| !value.is_empty()),
        routing_mark: proxy.routing_mark,
        is_group,
        group_now: proxy
            .now
            .as_ref()
            .map(|now| now.as_str().to_owned())
            .filter(|value| !value.is_empty()),
        config_source: ProxyNodeConfigSource::NotFound,
        protocol_spec: None,
        redacted_yaml: None,
    };

    if is_group || is_builtin_proxy(proxy) {
        inspection.config_source = ProxyNodeConfigSource::BuiltInOrGroup;
        return inspection;
    }

    let Some(yaml) = runtime_yaml else {
        return inspection;
    };
    let Ok(root) = yaml_serde::from_str::<Value>(yaml) else {
        return inspection;
    };
    let Some(root_map) = root.as_mapping() else {
        return inspection;
    };

    let (config_source, node_value) = resolve_node_config(
        proxy.name.as_str(),
        provider_hint.as_deref(),
        root_map,
        app_data_dir,
    );

    if inspection.provider.is_none() {
        match &config_source {
            ProxyNodeConfigSource::InlineProvider { provider }
            | ProxyNodeConfigSource::ProviderFile { provider } => {
                inspection.provider = Some(provider.clone());
            }
            _ => {}
        }
    }

    inspection.config_source = config_source;
    if let Some(node_value) = node_value {
        if let Some(node_map) = node_value.as_mapping() {
            inspection.protocol_spec = Some(extract_protocol_spec(node_map, &proxy.proxy_type));
        }
        inspection.redacted_yaml = render_redacted_yaml(&node_value);
    }

    inspection
}

/// Extracts `(server, port)` from an inspection when `protocol_spec.server` is non-empty.
#[must_use]
pub fn extract_server_endpoint(inspection: &ProxyNodeInspection) -> Option<(String, Option<u16>)> {
    let spec = inspection.protocol_spec.as_ref()?;
    let server = spec
        .server
        .as_deref()
        .map(str::trim)
        .filter(|host| !host.is_empty())?;
    Some((server.to_owned(), spec.port))
}

fn is_group_proxy_type(proxy_type: &str) -> bool {
    GROUP_PROXY_TYPES
        .iter()
        .any(|candidate| proxy_type.eq_ignore_ascii_case(candidate))
}

fn is_builtin_proxy(proxy: &Proxy) -> bool {
    BUILTIN_PROXY_NAMES.contains(&proxy.name.as_str())
        || BUILTIN_PROXY_TYPES
            .iter()
            .any(|candidate| proxy.proxy_type.eq_ignore_ascii_case(candidate))
}

enum ProviderLookup {
    Found {
        node: Value,
        source: ProxyNodeConfigSource,
    },
    Unavailable(ProviderConfigUnavailableReason),
    NotFound,
}

fn resolve_node_config(
    target_name: &str,
    provider_hint: Option<&str>,
    root_map: &Mapping,
    app_data_dir: Option<&Path>,
) -> (ProxyNodeConfigSource, Option<Value>) {
    if let Some(proxies) = root_map.get("proxies").and_then(Value::as_sequence)
        && let Some(node) = find_named_proxy(proxies, target_name)
    {
        return (ProxyNodeConfigSource::RuntimeProfile, Some(node.clone()));
    }

    let Some(providers) = root_map.get("proxy-providers").and_then(Value::as_mapping) else {
        return (ProxyNodeConfigSource::NotFound, None);
    };

    if let Some(preferred) = provider_hint
        && let Some(provider_map) = providers.get(preferred).and_then(Value::as_mapping)
    {
        match lookup_in_provider(preferred, provider_map, target_name, app_data_dir) {
            ProviderLookup::Found { node, source } => return (source, Some(node)),
            ProviderLookup::Unavailable(reason) => {
                return (
                    ProxyNodeConfigSource::ProviderUnavailable {
                        provider: preferred.to_owned(),
                        reason,
                    },
                    None,
                );
            }
            ProviderLookup::NotFound => {}
        }
    }

    for (key, value) in providers {
        let Some(provider_name) = key.as_str() else {
            continue;
        };
        if provider_hint == Some(provider_name) {
            continue;
        }
        let Some(provider_map) = value.as_mapping() else {
            continue;
        };
        if let ProviderLookup::Found { node, source } =
            lookup_in_provider(provider_name, provider_map, target_name, app_data_dir)
        {
            return (source, Some(node));
        }
    }

    (ProxyNodeConfigSource::NotFound, None)
}

fn lookup_in_provider(
    provider_name: &str,
    provider_map: &Mapping,
    target_name: &str,
    app_data_dir: Option<&Path>,
) -> ProviderLookup {
    if let Some(payload) = provider_map.get("payload").and_then(Value::as_sequence) {
        return match find_named_proxy(payload, target_name) {
            Some(node) => ProviderLookup::Found {
                node: node.clone(),
                source: ProxyNodeConfigSource::InlineProvider {
                    provider: provider_name.to_owned(),
                },
            },
            None => ProviderLookup::NotFound,
        };
    }

    let Some(raw_path) = get_str(provider_map, "path") else {
        return ProviderLookup::NotFound;
    };
    let Some(base_dir) = app_data_dir else {
        return ProviderLookup::NotFound;
    };

    let target_path = match resolve_confined_provider_path(base_dir, &raw_path) {
        Ok(path) => path,
        Err(reason) => return ProviderLookup::Unavailable(reason),
    };

    let Ok(metadata) = fs_err::metadata(&target_path) else {
        return ProviderLookup::Unavailable(ProviderConfigUnavailableReason::ReadFailed);
    };
    if !metadata.is_file() || metadata.len() > MAX_PROVIDER_FILE_BYTES {
        return ProviderLookup::Unavailable(ProviderConfigUnavailableReason::ReadFailed);
    }

    let Ok(content) = fs_err::read_to_string(&target_path) else {
        return ProviderLookup::Unavailable(ProviderConfigUnavailableReason::ReadFailed);
    };
    if content.len() as u64 > MAX_PROVIDER_FILE_BYTES {
        return ProviderLookup::Unavailable(ProviderConfigUnavailableReason::ReadFailed);
    }

    let Ok(parsed) = yaml_serde::from_str::<Value>(&content) else {
        return ProviderLookup::Unavailable(ProviderConfigUnavailableReason::UnsupportedFormat);
    };

    let sequence = match &parsed {
        Value::Mapping(mapping) => mapping.get("proxies").and_then(Value::as_sequence),
        Value::Sequence(sequence) if sequence.iter().all(Value::is_mapping) => Some(sequence),
        _ => None,
    };

    let Some(sequence) = sequence else {
        return ProviderLookup::Unavailable(ProviderConfigUnavailableReason::UnsupportedFormat);
    };

    match find_named_proxy(sequence, target_name) {
        Some(node) => ProviderLookup::Found {
            node: node.clone(),
            source: ProxyNodeConfigSource::ProviderFile {
                provider: provider_name.to_owned(),
            },
        },
        None => ProviderLookup::NotFound,
    }
}

fn resolve_confined_provider_path(
    base_dir: &Path,
    raw_path: &str,
) -> Result<PathBuf, ProviderConfigUnavailableReason> {
    let canonical_base = fs_err::canonicalize(base_dir).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            ProviderConfigUnavailableReason::MissingFile
        } else {
            ProviderConfigUnavailableReason::ReadFailed
        }
    })?;

    let path = Path::new(raw_path);
    let candidate = if path.is_absolute() {
        path.to_path_buf()
    } else {
        base_dir.join(path)
    };

    match fs_err::canonicalize(&candidate) {
        Ok(canonical_target) => {
            if canonical_target.starts_with(&canonical_base) {
                Ok(canonical_target)
            } else {
                Err(ProviderConfigUnavailableReason::PathOutsideAppDir)
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let lexical = normalize_lexical_path(&canonical_base, path);
            if lexical.starts_with(&canonical_base) {
                Err(ProviderConfigUnavailableReason::MissingFile)
            } else {
                Err(ProviderConfigUnavailableReason::PathOutsideAppDir)
            }
        }
        Err(_) => Err(ProviderConfigUnavailableReason::ReadFailed),
    }
}

fn normalize_lexical_path(canonical_base: &Path, path: &Path) -> PathBuf {
    let combined = if path.is_absolute() {
        path.to_path_buf()
    } else {
        canonical_base.join(path)
    };

    let mut normalized = PathBuf::new();
    for component in combined.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                normalized.pop();
            }
            other => normalized.push(other.as_os_str()),
        }
    }
    normalized
}

fn find_named_proxy<'a>(sequence: &'a [Value], target_name: &str) -> Option<&'a Value> {
    sequence.iter().find(|entry| {
        entry
            .as_mapping()
            .and_then(|map| map.get("name"))
            .and_then(Value::as_str)
            == Some(target_name)
    })
}

fn extract_protocol_spec(mapping: &Mapping, fallback_type: &str) -> ProxyNodeProtocolSpec {
    ProxyNodeProtocolSpec {
        protocol: get_str(mapping, "type").unwrap_or_else(|| fallback_type.to_owned()),
        server: get_str(mapping, "server"),
        port: get_u16(mapping, "port"),
        ports: get_scalar_string(mapping, "ports"),
        ip_version: get_str(mapping, "ip-version"),
        udp: get_bool(mapping, "udp"),
        tfo: get_bool(mapping, "tfo"),
        mptcp: get_bool(mapping, "mptcp"),
        dialer_proxy: get_str(mapping, "dialer-proxy"),
        interface_name: get_str(mapping, "interface-name"),
        routing_mark: get_i64(mapping, "routing-mark"),
        up: get_scalar_string(mapping, "up"),
        down: get_scalar_string(mapping, "down"),
        transport: extract_transport_spec(mapping),
        security: extract_security_spec(mapping),
        smux: extract_smux_spec(mapping),
        extra_fields: extract_extra_fields(mapping),
    }
}

fn extract_transport_spec(mapping: &Mapping) -> Option<ProxyNodeTransportSpec> {
    let mut spec = ProxyNodeTransportSpec {
        network: get_str(mapping, "network"),
        ..ProxyNodeTransportSpec::default()
    };

    if let Some(ws) = mapping.get("ws-opts").and_then(Value::as_mapping) {
        spec.path = spec.path.or_else(|| get_str(ws, "path"));
        spec.host = spec.host.or_else(|| get_header_host(ws));
        spec.max_early_data = spec
            .max_early_data
            .or_else(|| get_u32(ws, "max-early-data"));
        spec.early_data_header = spec
            .early_data_header
            .or_else(|| get_str(ws, "early-data-header-name"));
        spec.v2ray_http_upgrade = spec
            .v2ray_http_upgrade
            .or_else(|| get_bool(ws, "v2ray-http-upgrade"));
    }

    if let Some(grpc) = mapping.get("grpc-opts").and_then(Value::as_mapping) {
        spec.service_name = spec
            .service_name
            .or_else(|| get_str(grpc, "grpc-service-name"));
    }

    if let Some(h2) = mapping.get("h2-opts").and_then(Value::as_mapping) {
        spec.path = spec.path.or_else(|| get_str(h2, "path"));
        spec.host = spec.host.or_else(|| get_joined_strings(h2, "host"));
    }

    if let Some(http) = mapping.get("http-opts").and_then(Value::as_mapping) {
        spec.http_method = spec.http_method.or_else(|| get_str(http, "method"));
        spec.path = spec.path.or_else(|| get_joined_strings(http, "path"));
        spec.host = spec.host.or_else(|| get_header_host(http));
    }

    if let Some(httpupgrade) = mapping.get("httpupgrade-opts").and_then(Value::as_mapping) {
        spec.path = spec.path.or_else(|| get_str(httpupgrade, "path"));
        spec.host = spec.host.or_else(|| get_str(httpupgrade, "host"));
    }

    for key in ["xhttp-opts", "splithttp-opts"] {
        if let Some(xhttp) = mapping.get(key).and_then(Value::as_mapping) {
            spec.path = spec.path.or_else(|| get_str(xhttp, "path"));
            spec.host = spec.host.or_else(|| get_str(xhttp, "host"));
            spec.mode = spec.mode.or_else(|| get_str(xhttp, "mode"));
        }
    }

    (spec != ProxyNodeTransportSpec::default()).then_some(spec)
}

fn extract_security_spec(mapping: &Mapping) -> Option<ProxyNodeSecuritySpec> {
    let spec = ProxyNodeSecuritySpec {
        tls: get_bool(mapping, "tls"),
        reality: mapping.contains_key("reality-opts"),
        sni: get_str(mapping, "sni")
            .or_else(|| get_str(mapping, "servername"))
            .or_else(|| get_str(mapping, "server-name")),
        alpn: get_string_list(mapping, "alpn"),
        client_fingerprint: get_str(mapping, "client-fingerprint"),
        skip_cert_verify: get_bool(mapping, "skip-cert-verify"),
        cipher: get_str(mapping, "cipher"),
        flow: get_str(mapping, "flow"),
        congestion_controller: get_str(mapping, "congestion-controller"),
        obfs: get_str(mapping, "obfs"),
        version: get_scalar_string(mapping, "version"),
    };

    (spec != ProxyNodeSecuritySpec::default()).then_some(spec)
}

fn extract_smux_spec(mapping: &Mapping) -> Option<ProxyNodeSmuxSpec> {
    let smux = mapping.get("smux").and_then(Value::as_mapping)?;
    if smux.is_empty() {
        return None;
    }

    Some(ProxyNodeSmuxSpec {
        enabled: get_bool(smux, "enabled").unwrap_or(false),
        protocol: get_str(smux, "protocol"),
        max_connections: get_u32(smux, "max-connections"),
        min_streams: get_u32(smux, "min-streams"),
        max_streams: get_u32(smux, "max-streams"),
        padding: get_bool(smux, "padding"),
    })
}

fn extract_extra_fields(mapping: &Mapping) -> Vec<ProxyNodeExtraField> {
    let mut fields = Vec::new();
    for key in EXTRA_FIELD_WHITELIST {
        if let Some(value) = get_scalar_string(mapping, key) {
            fields.push(ProxyNodeExtraField {
                key: (*key).to_owned(),
                value,
            });
        }
    }

    if let Some(ech_opts) = mapping.get("ech-opts").and_then(Value::as_mapping)
        && let Some(enable) = get_scalar_string(ech_opts, "enable")
    {
        fields.push(ProxyNodeExtraField {
            key: "ech-opts.enable".to_owned(),
            value: enable,
        });
    }

    fields
}

fn get_str(mapping: &Mapping, key: &str) -> Option<String> {
    mapping
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

fn get_scalar_string(mapping: &Mapping, key: &str) -> Option<String> {
    value_to_scalar_string(mapping.get(key)?)
}

fn value_to_scalar_string(value: &Value) -> Option<String> {
    match value {
        Value::String(text) if !text.is_empty() => Some(text.clone()),
        Value::Bool(flag) => Some(flag.to_string()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn get_bool(mapping: &Mapping, key: &str) -> Option<bool> {
    mapping.get(key).and_then(Value::as_bool)
}

fn get_u16(mapping: &Mapping, key: &str) -> Option<u16> {
    let value = mapping.get(key)?;
    if let Some(number) = value.as_u64() {
        return u16::try_from(number).ok();
    }
    value
        .as_str()
        .and_then(|text| text.trim().parse::<u16>().ok())
}

fn get_u32(mapping: &Mapping, key: &str) -> Option<u32> {
    let value = mapping.get(key)?;
    if let Some(number) = value.as_u64() {
        return u32::try_from(number).ok();
    }
    value
        .as_str()
        .and_then(|text| text.trim().parse::<u32>().ok())
}

fn get_i64(mapping: &Mapping, key: &str) -> Option<i64> {
    let value = mapping.get(key)?;
    if let Some(number) = value.as_i64() {
        return Some(number);
    }
    if let Some(number) = value.as_u64() {
        return i64::try_from(number).ok();
    }
    value
        .as_str()
        .and_then(|text| text.trim().parse::<i64>().ok())
}

fn get_string_list(mapping: &Mapping, key: &str) -> Vec<String> {
    let Some(value) = mapping.get(key) else {
        return Vec::new();
    };
    match value {
        Value::Sequence(items) => items.iter().filter_map(value_to_scalar_string).collect(),
        other => value_to_scalar_string(other).into_iter().collect(),
    }
}

fn get_joined_strings(mapping: &Mapping, key: &str) -> Option<String> {
    let items = get_string_list(mapping, key);
    (!items.is_empty()).then(|| items.join(", "))
}

fn get_header_host(opts: &Mapping) -> Option<String> {
    let headers = opts.get("headers").and_then(Value::as_mapping)?;
    for (key, value) in headers {
        if key
            .as_str()
            .is_some_and(|name| name.eq_ignore_ascii_case("host"))
        {
            match value {
                Value::Sequence(items) => {
                    let joined: Vec<String> =
                        items.iter().filter_map(value_to_scalar_string).collect();
                    if !joined.is_empty() {
                        return Some(joined.join(", "));
                    }
                }
                other => {
                    if let Some(host) = value_to_scalar_string(other) {
                        return Some(host);
                    }
                }
            }
        }
    }
    None
}

fn render_redacted_yaml(value: &Value) -> Option<String> {
    let mut cloned = value.clone();
    redact_yaml_value(&mut cloned, false);
    yaml_serde::to_string(&cloned).ok()
}

fn redact_yaml_value(value: &mut Value, in_headers: bool) {
    match value {
        Value::Mapping(mapping) => {
            for (key, entry_value) in mapping.iter_mut() {
                let normalized = key.as_str().map(normalize_key);
                if let Some(normalized) = normalized.as_deref() {
                    if is_sensitive_key(normalized, in_headers) {
                        *entry_value = Value::String(REDACTED_PLACEHOLDER.to_owned());
                    } else {
                        let child_in_headers = in_headers || normalized == "headers";
                        redact_yaml_value(entry_value, child_in_headers);
                    }
                } else {
                    redact_yaml_value(entry_value, in_headers);
                }
            }
        }
        Value::Sequence(items) => {
            for item in items {
                redact_yaml_value(item, in_headers);
            }
        }
        Value::String(text) => {
            if let Cow::Owned(stripped) = strip_url_credentials(text) {
                *text = stripped;
            }
        }
        Value::Tagged(tagged) => {
            redact_yaml_value(&mut tagged.value, in_headers);
        }
        Value::Null | Value::Bool(_) | Value::Number(_) => {}
    }
}

fn normalize_key(key: &str) -> String {
    key.to_ascii_lowercase().replace('_', "-")
}

fn is_sensitive_key(normalized_key: &str, in_headers: bool) -> bool {
    if SENSITIVE_KEYS.contains(&normalized_key) {
        return true;
    }
    in_headers
        && SENSITIVE_HEADER_SUBSTRINGS
            .iter()
            .any(|needle| normalized_key.contains(needle))
}

fn strip_url_credentials(input: &str) -> Cow<'_, str> {
    let mut cursor = 0;
    let mut output: Option<String> = None;

    while let Some(rel_sep) = input[cursor..].find("://") {
        let sep_index = cursor + rel_sep;
        let authority_start = sep_index + 3;
        if !has_valid_scheme_prefix(&input[..sep_index]) {
            cursor = authority_start;
            continue;
        }

        let rest = &input[authority_start..];
        let authority_len = rest
            .find(|ch: char| ch == '/' || ch == '?' || ch == '#' || ch.is_ascii_whitespace())
            .unwrap_or(rest.len());
        let authority = &rest[..authority_len];

        if let Some(at_rel) = authority.rfind('@')
            && at_rel > 0
        {
            let userinfo = &authority[..at_rel];
            if userinfo != REDACTED_PLACEHOLDER {
                let buf = output.get_or_insert_with(|| String::with_capacity(input.len()));
                let copy_start = if buf.is_empty() { 0 } else { cursor };
                buf.push_str(&input[copy_start..authority_start]);
                buf.push_str(REDACTED_PLACEHOLDER);
                buf.push('@');
                cursor = authority_start + at_rel + 1;
                continue;
            }
        }

        if let Some(buf) = output.as_mut() {
            buf.push_str(&input[cursor..authority_start]);
        }
        cursor = authority_start;
    }

    match output {
        Some(mut buf) => {
            buf.push_str(&input[cursor..]);
            Cow::Owned(buf)
        }
        None => Cow::Borrowed(input),
    }
}

fn has_valid_scheme_prefix(prefix: &str) -> bool {
    let scheme_start = prefix
        .rfind(|ch: char| !(ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.')))
        .map_or(0, |index| index + 1);
    let scheme = &prefix[scheme_start..];
    scheme
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphabetic)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn proxy_from_json(value: serde_json::Value) -> Proxy {
        serde_json::from_value(value).unwrap()
    }

    fn node_proxy(name: &str, proxy_type: &str) -> Proxy {
        proxy_from_json(json!({
            "name": name,
            "type": proxy_type,
            "udp": true,
            "alive": true,
            "history": [],
        }))
    }

    #[test]
    fn inspects_vmess_ws_tls_and_redacts_uuid_and_authorization_header() {
        let yaml = r#"
proxies:
  - name: "HK VMess"
    type: vmess
    server: hk.example.com
    port: 443
    uuid: 11111111-2222-3333-4444-555555555555
    alterId: 0
    cipher: auto
    udp: true
    tls: true
    servername: cdn.example.com
    client-fingerprint: chrome
    skip-cert-verify: false
    network: ws
    ws-opts:
      path: /v2ray
      headers:
        Host: ws.example.com
        Authorization: Bearer super-secret-bearer
        X-Custom-Token: tok-999
      max-early-data: 2048
      early-data-header-name: Sec-WebSocket-Protocol
      v2ray-http-upgrade: true
    ech-opts:
      enable: true
"#;

        let proxy = node_proxy("HK VMess", "Vmess");
        let inspection = inspect_node(&proxy, Some(yaml), None);

        assert_eq!(
            inspection.config_source,
            ProxyNodeConfigSource::RuntimeProfile
        );
        assert!(!inspection.is_group);
        assert_eq!(
            extract_server_endpoint(&inspection),
            Some(("hk.example.com".to_owned(), Some(443)))
        );

        let spec = inspection.protocol_spec.as_ref().unwrap();
        assert_eq!(spec.protocol, "vmess");
        assert_eq!(spec.server.as_deref(), Some("hk.example.com"));
        assert_eq!(spec.port, Some(443));
        assert_eq!(spec.udp, Some(true));

        let transport = spec.transport.as_ref().unwrap();
        assert_eq!(transport.network.as_deref(), Some("ws"));
        assert_eq!(transport.path.as_deref(), Some("/v2ray"));
        assert_eq!(transport.host.as_deref(), Some("ws.example.com"));
        assert_eq!(transport.max_early_data, Some(2048));
        assert_eq!(
            transport.early_data_header.as_deref(),
            Some("Sec-WebSocket-Protocol")
        );
        assert_eq!(transport.v2ray_http_upgrade, Some(true));

        let security = spec.security.as_ref().unwrap();
        assert_eq!(security.tls, Some(true));
        assert!(!security.reality);
        assert_eq!(security.sni.as_deref(), Some("cdn.example.com"));
        assert_eq!(security.client_fingerprint.as_deref(), Some("chrome"));
        assert_eq!(security.skip_cert_verify, Some(false));
        assert_eq!(security.cipher.as_deref(), Some("auto"));

        assert_eq!(
            spec.extra_fields,
            vec![
                ProxyNodeExtraField {
                    key: "alterId".to_owned(),
                    value: "0".to_owned(),
                },
                ProxyNodeExtraField {
                    key: "ech-opts.enable".to_owned(),
                    value: "true".to_owned(),
                },
            ]
        );

        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        assert!(!redacted.contains("11111111-2222-3333-4444-555555555555"));
        assert!(!redacted.contains("super-secret-bearer"));
        assert!(!redacted.contains("tok-999"));
        assert!(redacted.contains("ws.example.com"));

        let parsed: Value = yaml_serde::from_str(redacted).unwrap();
        assert_eq!(parsed["uuid"].as_str(), Some("<redacted>"));
        assert_eq!(
            parsed["ws-opts"]["headers"]["Authorization"].as_str(),
            Some("<redacted>")
        );
        assert_eq!(
            parsed["ws-opts"]["headers"]["X-Custom-Token"].as_str(),
            Some("<redacted>")
        );
        assert_eq!(
            parsed["ws-opts"]["headers"]["Host"].as_str(),
            Some("ws.example.com")
        );
    }

    #[test]
    fn inspects_vless_reality_grpc_and_hides_public_key_and_short_id() {
        let yaml = r#"
proxies:
  - name: "JP Reality"
    type: vless
    server: jp.example.com
    port: 8443
    uuid: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee
    flow: xtls-rprx-vision
    tls: true
    servername: www.cloudflare.com
    client-fingerprint: firefox
    network: grpc
    grpc-opts:
      grpc-service-name: tun-grpc
    reality-opts:
      public-key: SUPER_REALITY_PUBLIC_KEY_VALUE
      short-id: deadbeef1234
    packet-encoding: xudp
"#;

        let proxy = node_proxy("JP Reality", "Vless");
        let inspection = inspect_node(&proxy, Some(yaml), None);

        assert_eq!(
            inspection.config_source,
            ProxyNodeConfigSource::RuntimeProfile
        );

        let spec = inspection.protocol_spec.as_ref().unwrap();
        assert_eq!(spec.protocol, "vless");
        let security = spec.security.as_ref().unwrap();
        assert_eq!(security.tls, Some(true));
        assert!(security.reality);
        assert_eq!(security.sni.as_deref(), Some("www.cloudflare.com"));
        assert_eq!(security.flow.as_deref(), Some("xtls-rprx-vision"));
        assert_eq!(security.client_fingerprint.as_deref(), Some("firefox"));

        let transport = spec.transport.as_ref().unwrap();
        assert_eq!(transport.network.as_deref(), Some("grpc"));
        assert_eq!(transport.service_name.as_deref(), Some("tun-grpc"));

        assert_eq!(
            spec.extra_fields,
            vec![ProxyNodeExtraField {
                key: "packet-encoding".to_owned(),
                value: "xudp".to_owned(),
            }]
        );

        let serialized_spec = serde_json::to_string(spec).unwrap();
        assert!(!serialized_spec.contains("SUPER_REALITY_PUBLIC_KEY_VALUE"));
        assert!(!serialized_spec.contains("deadbeef1234"));
        assert!(!serialized_spec.contains("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"));

        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        assert!(!redacted.contains("SUPER_REALITY_PUBLIC_KEY_VALUE"));
        assert!(!redacted.contains("deadbeef1234"));
        assert!(!redacted.contains("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"));

        let parsed: Value = yaml_serde::from_str(redacted).unwrap();
        assert_eq!(parsed["uuid"].as_str(), Some("<redacted>"));
        assert_eq!(
            parsed["reality-opts"]["public-key"].as_str(),
            Some("<redacted>")
        );
        assert_eq!(
            parsed["reality-opts"]["short-id"].as_str(),
            Some("<redacted>")
        );
    }

    #[test]
    fn inspects_trojan_smux_alpn_and_redacts_password() {
        let yaml = r#"
proxies:
  - name: "SG Trojan"
    type: trojan
    server: sg.example.com
    port: 443
    password: my-trojan-password
    sni: sg-sni.example.com
    alpn:
      - h2
      - http/1.1
    udp: true
    tfo: true
    mptcp: true
    dialer-proxy: relay-group
    interface-name: eth0
    routing-mark: 666
    smux:
      enabled: true
      protocol: h2mux
      max-connections: 4
      min-streams: 2
      max-streams: 16
      padding: true
"#;

        let proxy = node_proxy("SG Trojan", "Trojan");
        let inspection = inspect_node(&proxy, Some(yaml), None);
        let spec = inspection.protocol_spec.as_ref().unwrap();

        assert_eq!(spec.protocol, "trojan");
        assert_eq!(spec.tfo, Some(true));
        assert_eq!(spec.mptcp, Some(true));
        assert_eq!(spec.dialer_proxy.as_deref(), Some("relay-group"));
        assert_eq!(spec.interface_name.as_deref(), Some("eth0"));
        assert_eq!(spec.routing_mark, Some(666));

        let security = spec.security.as_ref().unwrap();
        assert_eq!(security.sni.as_deref(), Some("sg-sni.example.com"));
        assert_eq!(security.alpn, vec!["h2".to_owned(), "http/1.1".to_owned()]);

        let smux = spec.smux.as_ref().unwrap();
        assert_eq!(
            *smux,
            ProxyNodeSmuxSpec {
                enabled: true,
                protocol: Some("h2mux".to_owned()),
                max_connections: Some(4),
                min_streams: Some(2),
                max_streams: Some(16),
                padding: Some(true),
            }
        );

        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        assert!(!redacted.contains("my-trojan-password"));
        let parsed: Value = yaml_serde::from_str(redacted).unwrap();
        assert_eq!(parsed["password"].as_str(), Some("<redacted>"));
    }

    #[test]
    fn inspects_hysteria2_ports_obfs_and_redacts_obfs_password() {
        let yaml = r#"
proxies:
  - name: "US Hy2"
    type: hysteria2
    server: hy2.example.com
    port: 443
    ports: 20000-40000
    password: hy2-main-password
    obfs: salamander
    obfs-password: hy2-salamander-secret
    up: 100 Mbps
    down: 500 Mbps
    sni: hy2.example.com
    alpn: h3
"#;

        let proxy = node_proxy("US Hy2", "Hysteria2");
        let inspection = inspect_node(&proxy, Some(yaml), None);
        let spec = inspection.protocol_spec.as_ref().unwrap();

        assert_eq!(spec.protocol, "hysteria2");
        assert_eq!(spec.ports.as_deref(), Some("20000-40000"));
        assert_eq!(spec.up.as_deref(), Some("100 Mbps"));
        assert_eq!(spec.down.as_deref(), Some("500 Mbps"));

        let security = spec.security.as_ref().unwrap();
        assert_eq!(security.obfs.as_deref(), Some("salamander"));
        assert_eq!(security.alpn, vec!["h3".to_owned()]);

        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        assert!(!redacted.contains("hy2-main-password"));
        assert!(!redacted.contains("hy2-salamander-secret"));
        let parsed: Value = yaml_serde::from_str(redacted).unwrap();
        assert_eq!(parsed["password"].as_str(), Some("<redacted>"));
        assert_eq!(parsed["obfs-password"].as_str(), Some("<redacted>"));
    }

    #[test]
    fn inspects_wireguard_and_redacts_all_keys() {
        let yaml = r#"
proxies:
  - name: "DE WG"
    type: wireguard
    server: wg.example.com
    port: 51820
    ip: 10.0.0.2
    private-key: WG_PRIVATE_KEY_SECRET
    public-key: WG_PUBLIC_KEY_SECRET
    pre-shared-key: WG_PSK_SECRET
    mtu: 1420
    remote-dns-resolve: true
    peers:
      - server: peer.example.com
        port: 51820
        public-key: PEER_PUBLIC_KEY_SECRET
        pre_shared_key: PEER_PSK_SECRET
"#;

        let proxy = node_proxy("DE WG", "WireGuard");
        let inspection = inspect_node(&proxy, Some(yaml), None);
        let spec = inspection.protocol_spec.as_ref().unwrap();

        assert_eq!(spec.protocol, "wireguard");
        assert_eq!(
            spec.extra_fields,
            vec![
                ProxyNodeExtraField {
                    key: "mtu".to_owned(),
                    value: "1420".to_owned(),
                },
                ProxyNodeExtraField {
                    key: "remote-dns-resolve".to_owned(),
                    value: "true".to_owned(),
                },
            ]
        );

        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        for secret in [
            "WG_PRIVATE_KEY_SECRET",
            "WG_PUBLIC_KEY_SECRET",
            "WG_PSK_SECRET",
            "PEER_PUBLIC_KEY_SECRET",
            "PEER_PSK_SECRET",
        ] {
            assert!(!redacted.contains(secret), "leaked secret: {secret}");
        }

        let parsed: Value = yaml_serde::from_str(redacted).unwrap();
        assert_eq!(parsed["private-key"].as_str(), Some("<redacted>"));
        assert_eq!(parsed["public-key"].as_str(), Some("<redacted>"));
        assert_eq!(parsed["pre-shared-key"].as_str(), Some("<redacted>"));
        assert_eq!(
            parsed["peers"][0]["public-key"].as_str(),
            Some("<redacted>")
        );
        assert_eq!(
            parsed["peers"][0]["pre_shared_key"].as_str(),
            Some("<redacted>")
        );
    }

    #[test]
    fn finds_node_in_inline_provider() {
        let yaml = r#"
proxies: []
proxy-providers:
  my-inline:
    type: inline
    payload:
      - name: "Inline Node"
        type: ss
        server: inline.example.com
        port: 8388
        cipher: aes-256-gcm
        password: ss-secret-password
"#;

        let mut proxy = node_proxy("Inline Node", "Shadowsocks");
        proxy.provider = Some("my-inline".to_owned());

        let inspection = inspect_node(&proxy, Some(yaml), None);
        assert_eq!(
            inspection.config_source,
            ProxyNodeConfigSource::InlineProvider {
                provider: "my-inline".to_owned(),
            }
        );
        assert_eq!(
            extract_server_endpoint(&inspection),
            Some(("inline.example.com".to_owned(), Some(8388)))
        );
        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        assert!(!redacted.contains("ss-secret-password"));
    }

    #[test]
    fn finds_node_in_provider_file_mapping_and_top_level_sequence() {
        let temp_dir = tempfile::tempdir().unwrap();
        let providers_dir = temp_dir.path().join("providers");
        fs_err::create_dir_all(&providers_dir).unwrap();

        fs_err::write(
            providers_dir.join("mapped.yaml"),
            r#"
proxies:
  - name: "Mapped Node"
    type: trojan
    server: mapped.example.com
    port: 443
    password: mapped-password
"#,
        )
        .unwrap();

        fs_err::write(
            providers_dir.join("seq.yaml"),
            r#"
- name: "Seq Node"
  type: vless
  server: seq.example.com
  port: 8443
  uuid: seq-uuid-secret
"#,
        )
        .unwrap();

        let runtime_yaml = r#"
proxy-providers:
  sub-map:
    type: file
    path: ./providers/mapped.yaml
  sub-seq:
    type: file
    path: ./providers/seq.yaml
"#;

        let mut mapped_proxy = node_proxy("Mapped Node", "Trojan");
        mapped_proxy.provider = Some("sub-map".to_owned());
        let mapped_inspection =
            inspect_node(&mapped_proxy, Some(runtime_yaml), Some(temp_dir.path()));
        assert_eq!(
            mapped_inspection.config_source,
            ProxyNodeConfigSource::ProviderFile {
                provider: "sub-map".to_owned(),
            }
        );
        assert_eq!(
            extract_server_endpoint(&mapped_inspection),
            Some(("mapped.example.com".to_owned(), Some(443)))
        );
        assert!(
            !mapped_inspection
                .redacted_yaml
                .as_deref()
                .unwrap()
                .contains("mapped-password")
        );

        // Also test scan without provider hint for the top-level sequence file.
        let seq_proxy = node_proxy("Seq Node", "Vless");
        let seq_inspection = inspect_node(&seq_proxy, Some(runtime_yaml), Some(temp_dir.path()));
        assert_eq!(
            seq_inspection.config_source,
            ProxyNodeConfigSource::ProviderFile {
                provider: "sub-seq".to_owned(),
            }
        );
        assert_eq!(seq_inspection.provider.as_deref(), Some("sub-seq"));
        assert_eq!(
            extract_server_endpoint(&seq_inspection),
            Some(("seq.example.com".to_owned(), Some(8443)))
        );
        assert!(
            !seq_inspection
                .redacted_yaml
                .as_deref()
                .unwrap()
                .contains("seq-uuid-secret")
        );
    }

    #[test]
    fn rejects_provider_path_traversal_outside_app_dir() {
        let parent_dir = tempfile::tempdir().unwrap();
        let app_dir = parent_dir.path().join("app");
        fs_err::create_dir_all(&app_dir).unwrap();

        // Create an actual file outside app_dir to ensure canonicalization rejects it.
        fs_err::write(
            parent_dir.path().join("outside.yaml"),
            "proxies:\n  - name: Escape\n    type: trojan\n    server: evil.example.com\n",
        )
        .unwrap();

        let runtime_yaml = r#"
proxy-providers:
  evil-existing:
    type: file
    path: ../outside.yaml
  evil-missing:
    type: file
    path: ../nonexistent-outside.yaml
"#;

        let mut proxy_existing = node_proxy("Escape", "Trojan");
        proxy_existing.provider = Some("evil-existing".to_owned());
        let inspection_existing = inspect_node(&proxy_existing, Some(runtime_yaml), Some(&app_dir));
        assert_eq!(
            inspection_existing.config_source,
            ProxyNodeConfigSource::ProviderUnavailable {
                provider: "evil-existing".to_owned(),
                reason: ProviderConfigUnavailableReason::PathOutsideAppDir,
            }
        );
        assert!(inspection_existing.protocol_spec.is_none());
        assert!(inspection_existing.redacted_yaml.is_none());

        let mut proxy_missing = node_proxy("Escape", "Trojan");
        proxy_missing.provider = Some("evil-missing".to_owned());
        let inspection_missing = inspect_node(&proxy_missing, Some(runtime_yaml), Some(&app_dir));
        assert_eq!(
            inspection_missing.config_source,
            ProxyNodeConfigSource::ProviderUnavailable {
                provider: "evil-missing".to_owned(),
                reason: ProviderConfigUnavailableReason::PathOutsideAppDir,
            }
        );
    }

    #[test]
    fn reports_missing_file_and_unsupported_provider_format() {
        let temp_dir = tempfile::tempdir().unwrap();
        let providers_dir = temp_dir.path().join("providers");
        fs_err::create_dir_all(&providers_dir).unwrap();

        fs_err::write(providers_dir.join("bad-yaml.yaml"), "::: [not valid yaml").unwrap();
        fs_err::write(
            providers_dir.join("base64-sub.txt"),
            "dm1lc3M6Ly9leGFtcGxlCg==",
        )
        .unwrap();

        let runtime_yaml = r#"
proxy-providers:
  missing-sub:
    type: file
    path: providers/missing.yaml
  broken-yaml:
    type: file
    path: providers/bad-yaml.yaml
  raw-base64:
    type: file
    path: providers/base64-sub.txt
"#;

        let mut missing_proxy = node_proxy("Node A", "Vless");
        missing_proxy.provider = Some("missing-sub".to_owned());
        assert_eq!(
            inspect_node(&missing_proxy, Some(runtime_yaml), Some(temp_dir.path())).config_source,
            ProxyNodeConfigSource::ProviderUnavailable {
                provider: "missing-sub".to_owned(),
                reason: ProviderConfigUnavailableReason::MissingFile,
            }
        );

        let mut broken_proxy = node_proxy("Node B", "Vless");
        broken_proxy.provider = Some("broken-yaml".to_owned());
        assert_eq!(
            inspect_node(&broken_proxy, Some(runtime_yaml), Some(temp_dir.path())).config_source,
            ProxyNodeConfigSource::ProviderUnavailable {
                provider: "broken-yaml".to_owned(),
                reason: ProviderConfigUnavailableReason::UnsupportedFormat,
            }
        );

        let mut raw_proxy = node_proxy("Node C", "Vless");
        raw_proxy.provider = Some("raw-base64".to_owned());
        assert_eq!(
            inspect_node(&raw_proxy, Some(runtime_yaml), Some(temp_dir.path())).config_source,
            ProxyNodeConfigSource::ProviderUnavailable {
                provider: "raw-base64".to_owned(),
                reason: ProviderConfigUnavailableReason::UnsupportedFormat,
            }
        );
    }

    #[test]
    fn classifies_builtin_targets_and_proxy_groups_as_builtin_or_group() {
        let runtime_yaml = r#"
proxies:
  - name: "DIRECT"
    type: vmess
    server: should-not-parse.example.com
"#;

        let direct = proxy_from_json(json!({
            "name": "DIRECT",
            "type": "Direct",
            "udp": true,
            "history": [],
        }));
        let direct_inspection = inspect_node(&direct, Some(runtime_yaml), None);
        assert_eq!(
            direct_inspection.config_source,
            ProxyNodeConfigSource::BuiltInOrGroup
        );
        assert!(!direct_inspection.is_group);
        assert!(direct_inspection.protocol_spec.is_none());
        assert!(direct_inspection.redacted_yaml.is_none());

        let selector = proxy_from_json(json!({
            "name": "Proxy",
            "type": "Selector",
            "udp": true,
            "history": [],
            "all": ["HK VMess", "DIRECT"],
            "now": "HK VMess",
        }));
        let selector_inspection = inspect_node(&selector, Some(runtime_yaml), None);
        assert_eq!(
            selector_inspection.config_source,
            ProxyNodeConfigSource::BuiltInOrGroup
        );
        assert!(selector_inspection.is_group);
        assert_eq!(selector_inspection.group_now.as_deref(), Some("HK VMess"));
        assert!(selector_inspection.protocol_spec.is_none());
        assert!(selector_inspection.redacted_yaml.is_none());
    }

    #[test]
    fn strips_url_credentials_and_extracts_alternate_transports() {
        let yaml = r#"
proxies:
  - name: "HTTP Node"
    type: vmess
    server: http.example.com
    port: "8080"
    network: http
    http-opts:
      method: GET
      path:
        - /a
        - /b
      headers:
        host:
          - h1.example.com
          - h2.example.com
    test-url: https://alice:topsecret@check.example.com/204
"#;

        let proxy = node_proxy("HTTP Node", "Vmess");
        let inspection = inspect_node(&proxy, Some(yaml), None);
        let spec = inspection.protocol_spec.as_ref().unwrap();
        assert_eq!(spec.port, Some(8080));

        let transport = spec.transport.as_ref().unwrap();
        assert_eq!(transport.http_method.as_deref(), Some("GET"));
        assert_eq!(transport.path.as_deref(), Some("/a, /b"));
        assert_eq!(
            transport.host.as_deref(),
            Some("h1.example.com, h2.example.com")
        );

        let redacted = inspection.redacted_yaml.as_deref().unwrap();
        assert!(!redacted.contains("alice"));
        assert!(!redacted.contains("topsecret"));
        assert!(redacted.contains("https://<redacted>@check.example.com/204"));
    }

    #[test]
    fn extract_server_endpoint_returns_none_when_server_missing_or_empty() {
        let proxy = node_proxy("Missing", "Vless");
        let inspection = inspect_node(&proxy, None, None);
        assert_eq!(inspection.config_source, ProxyNodeConfigSource::NotFound);
        assert_eq!(extract_server_endpoint(&inspection), None);
    }
}
