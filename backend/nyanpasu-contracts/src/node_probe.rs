//! Contracts and shared wire types for proxy node inspection and extensible node probing.

use std::net::IpAddr;

use serde::{Deserialize, Serialize};
use specta::Type;

/// Address family of a resolved entry or exit IP address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum IpAddressFamily {
    Ipv4,
    Ipv6,
}

impl IpAddressFamily {
    /// Returns the address family of `ip`.
    #[must_use]
    pub const fn of(ip: IpAddr) -> Self {
        match ip {
            IpAddr::V4(_) => Self::Ipv4,
            IpAddr::V6(_) => Self::Ipv6,
        }
    }
}

/// Network reachability scope of a resolved entry address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum EntryIpScope {
    Public,
    Private,
    Loopback,
    LinkLocal,
    Other,
}

impl EntryIpScope {
    /// Classifies `ip` into a displayable reachability scope.
    #[must_use]
    pub fn classify(ip: IpAddr) -> Self {
        match ip.to_canonical() {
            IpAddr::V4(v4) => {
                let [a, b, ..] = v4.octets();
                let is_cgnat = a == 100 && (b & 0xc0) == 64;
                if v4.is_loopback() {
                    Self::Loopback
                } else if v4.is_link_local() {
                    Self::LinkLocal
                } else if v4.is_private() || is_cgnat {
                    Self::Private
                } else if v4.is_unspecified()
                    || v4.is_broadcast()
                    || v4.is_multicast()
                    || a == 0
                    || a >= 240
                {
                    Self::Other
                } else {
                    Self::Public
                }
            }
            IpAddr::V6(v6) => {
                if v6.is_loopback() {
                    Self::Loopback
                } else if v6.is_unicast_link_local() {
                    Self::LinkLocal
                } else if v6.is_unique_local() {
                    Self::Private
                } else if v6.is_unspecified() || v6.is_multicast() {
                    Self::Other
                } else {
                    Self::Public
                }
            }
        }
    }
}

/// How an entry host's IP addresses were obtained.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum EntryAddressResolutionSource {
    /// The configured `server` value is already an IP literal.
    Literal,
    /// Resolved through the running core's `/dns/query` endpoint.
    CoreDns,
    /// Resolved through direct DoH fallback after core DNS failed or returned only Fake-IPs.
    DirectDoh,
}

/// One resolved entry IP address with its scope and optional local GeoIP country code.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedEntryAddress {
    pub address: IpAddr,
    pub family: IpAddressFamily,
    pub scope: EntryIpScope,
    /// Upper-case ISO 3166-1 alpha-2 country code from local geodata when available.
    pub country: Option<String>,
}

/// Which diagnostic probe to run or read for a proxy node.
///
/// New probe families extend this enum while reusing the shared `NodeProbeActor`
/// cache, RPC surface, and frontend query model.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NodeProbeKind {
    /// Resolve the node's entry server host to IPv4/IPv6 addresses with local GeoIP.
    EntryAddress,
    /// Reserved for outbound exit IPv4/IPv6 + GeoIP/ASN probing through this node.
    ExitAddress,
    /// Reserved for exit IP purity and risk scoring.
    IpPurity,
    /// Reserved for service connectivity and media/AI unlock probing.
    ServiceConnectivity { service_id: String },
}

/// Why a probe kind cannot run for a given node or current runtime.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum NodeProbeUnsupportedReason {
    /// Reserved probe kind whose runner has not been implemented yet.
    NotImplementedYet,
    /// The active proxy core does not expose the capability this probe requires.
    UnsupportedByCore,
    /// Built-in nodes (DIRECT/REJECT) and proxy groups do not have a server endpoint.
    NotApplicableToNode,
    /// The node's static configuration could not be located in the runtime profile or providers.
    MissingNodeConfig,
}

/// Structured failure category for a probe that attempted execution and failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum NodeProbeFailureCode {
    /// DNS lookup completed without returning any usable IP address.
    NoAddress,
    /// DNS or DoH resolution failed.
    DnsFailed,
    /// The running core API was unavailable during probing.
    CoreUnavailable,
    /// Unexpected internal error while running the probe.
    Internal,
}

/// Successful payload produced by a probe runner.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NodeProbeData {
    EntryAddress {
        host: String,
        port: Option<u16>,
        source: EntryAddressResolutionSource,
        addresses: Vec<ResolvedEntryAddress>,
    },
}

/// Terminal outcome of a single `(node, probe)` execution.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum NodeProbeOutcome {
    Ready {
        data: NodeProbeData,
        duration_ms: u64,
    },
    Failed {
        code: NodeProbeFailureCode,
        message: String,
    },
    Unsupported {
        reason: NodeProbeUnsupportedReason,
    },
}

/// One cached or freshly computed probe result for a proxy node.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NodeProbeEntry {
    pub node: String,
    pub probe: NodeProbeKind,
    /// Unix timestamp in milliseconds when this entry was recorded.
    pub checked_at_ms: i64,
    pub outcome: NodeProbeOutcome,
}

/// Snapshot of cached probe entries across one or more nodes.
///
/// Keyed by runtime revision so future batch views or dedicated probe pages can
/// subscribe to or merge node-level results without restructuring the RPC contract.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NodeProbeSnapshot {
    pub revision: String,
    pub entries: Vec<NodeProbeEntry>,
}

/// Request payload for triggering a single probe on one proxy node.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RunProxyNodeProbeRequest {
    pub name: String,
    pub probe: NodeProbeKind,
    /// Bypass the cached result and run the probe again.
    #[serde(default)]
    pub force: bool,
}

/// Error returned by the direct DoH entry-address resolver port.
#[derive(Debug, Clone, PartialEq, Eq, snafu::Snafu)]
pub enum NodeEntryResolveError {
    #[snafu(display("direct DoH client is unavailable"))]
    ClientUnavailable,
    #[snafu(display("no usable DNS answer was returned for {host}"))]
    NoAnswer { host: String },
}

/// Resolves a proxy node's server hostname directly over DoH, bypassing system
/// and self proxies and filtering out Fake-IP answers (`198.18.0.0/15`).
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
#[async_trait::async_trait]
pub trait NodeEntryResolver: Send + Sync + 'static {
    /// Resolves `A` and `AAAA` records for `host` via direct DoH endpoints.
    async fn resolve_doh(&self, host: &str) -> Result<Vec<IpAddr>, NodeEntryResolveError>;
}

#[cfg(test)]
mod tests {
    use std::net::{Ipv4Addr, Ipv6Addr};

    use super::*;

    #[test]
    fn classifies_ipv4_and_ipv6_scopes() {
        assert_eq!(
            EntryIpScope::classify(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1))),
            EntryIpScope::Public
        );
        assert_eq!(
            EntryIpScope::classify(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1))),
            EntryIpScope::Private
        );
        assert_eq!(
            EntryIpScope::classify(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1))),
            EntryIpScope::Private
        );
        assert_eq!(
            EntryIpScope::classify(IpAddr::V4(Ipv4Addr::LOCALHOST)),
            EntryIpScope::Loopback
        );
        assert_eq!(
            EntryIpScope::classify(IpAddr::V4(Ipv4Addr::new(169, 254, 1, 1))),
            EntryIpScope::LinkLocal
        );
        assert_eq!(
            EntryIpScope::classify(IpAddr::V6(Ipv6Addr::LOCALHOST)),
            EntryIpScope::Loopback
        );
        assert_eq!(
            EntryIpScope::classify("2606:4700:4700::1111".parse().unwrap()),
            EntryIpScope::Public
        );
        assert_eq!(
            EntryIpScope::classify("fc00::1".parse().unwrap()),
            EntryIpScope::Private
        );
    }
}
