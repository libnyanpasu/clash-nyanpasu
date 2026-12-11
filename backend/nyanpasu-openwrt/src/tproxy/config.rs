//! Typed configuration for OpenWrt transparent proxy (TProxy / Redirect / TUN) and DNS capture.

use std::{fmt, str::FromStr};

use ipnet::{Ipv4Net, Ipv6Net};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use super::nft::sanitize_mac;

/// Default management ports hardcoded exempt from transparent interception (SSH, HTTP/HTTPS LuCI,
/// Nyanpasu LAN WebUI).
pub const DEFAULT_MANAGEMENT_PORTS: &[u16] = &[22, 80, 443, 7899];

/// Default fwmark chosen to avoid overlap with OpenWrt `mwan3` (`0x3f00`) and `pbr` (`0x00ff0000`).
pub const DEFAULT_FWMARK: u32 = 0x0000_0040;
pub const DEFAULT_FWMASK: u32 = 0x0000_00ff;
pub const DEFAULT_CORE_ROUTING_MARK: u32 = 0x0000_0042;
pub const DEFAULT_ROUTING_TABLE: u32 = 100;
pub const DEFAULT_RULE_PRIORITY: u32 = 100;

/// Transparent traffic interception mechanism.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransparentMode {
    /// M4a default: Linux TProxy (IPv4 TCP+UDP, optional IPv6 in M4b).
    ///
    /// Spelled `tproxy` on the wire (what LuCI posts); `snake_case` alone would give `t_proxy`,
    /// which stays accepted as an alias.
    #[default]
    #[serde(rename = "tproxy", alias = "t_proxy")]
    TProxy,
    /// M4b: TCP Redirect (+ optional UDP TProxy).
    Redirect,
    /// M4b: Mihomo TUN interface (incompatible with hardware flow offloading).
    Tun,
}

/// DNS capture architecture.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DnsHijackMode {
    /// M4a default (Mode B): nftables port-53 redirect to Mihomo (`0.0.0.0:1053` / `[::]:1053`)
    /// with `.lan` / DHCP domain / PTR forwarded back to local `dnsmasq` (`127.0.0.1:53`).
    #[default]
    NftablesRedirect,
    /// M4b optional (Mode A): dynamic `/tmp/dnsmasq.<cfgid>.d/` RAM fragment forwarding to Mihomo
    /// without touching UCI or Flash (`localuse` stays untouched).
    DnsmasqRamFragment,
}

/// One destination port or an inclusive `start-end` range, as written in `proxy_dst_ports`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PortSpec {
    start: u16,
    end: u16,
}

impl PortSpec {
    /// Returns `None` for port 0 or an inverted range.
    #[must_use]
    pub fn new(start: u16, end: u16) -> Option<Self> {
        (start >= 1 && start <= end).then_some(Self { start, end })
    }

    #[must_use]
    pub fn start(self) -> u16 {
        self.start
    }

    #[must_use]
    pub fn end(self) -> u16 {
        self.end
    }
}

impl fmt::Display for PortSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.start == self.end {
            write!(f, "{}", self.start)
        } else {
            write!(f, "{}-{}", self.start, self.end)
        }
    }
}

impl FromStr for PortSpec {
    type Err = String;

    fn from_str(raw: &str) -> Result<Self, Self::Err> {
        let invalid = || format!("invalid port or port range `{raw}`");
        let (start, end) = match raw.trim().split_once('-') {
            Some((start, end)) => (start.trim(), end.trim()),
            None => (raw.trim(), raw.trim()),
        };
        let start: u16 = start.parse().map_err(|_| invalid())?;
        let end: u16 = end.parse().map_err(|_| invalid())?;
        Self::new(start, end).ok_or_else(invalid)
    }
}

impl Serialize for PortSpec {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for PortSpec {
    /// Accepts `"1000-2000"`, `"443"` or the bare number `443`.
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            Number(u16),
            Text(String),
        }
        match Raw::deserialize(deserializer)? {
            Raw::Number(port) => Self::new(port, port)
                .ok_or_else(|| serde::de::Error::custom("port must be between 1 and 65535")),
            Raw::Text(text) => text.parse().map_err(serde::de::Error::custom),
        }
    }
}

/// Device / port ACL lists (M4b).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransparentAcl {
    /// Client MAC addresses bypassed from transparent interception.
    #[serde(default)]
    pub bypass_macs: Vec<String>,
    /// Client IPv4 CIDRs bypassed from transparent interception.
    #[serde(default)]
    pub bypass_ipv4: Vec<Ipv4Net>,
    /// Client IPv6 CIDRs bypassed from transparent interception.
    #[serde(default)]
    pub bypass_ipv6: Vec<Ipv6Net>,
    /// Destination TCP/UDP ports bypassed from interception.
    #[serde(default)]
    pub bypass_dst_ports: Vec<u16>,
    /// Optional allow-only client IPv4 CIDRs (when non-empty, only listed clients are captured).
    #[serde(default)]
    pub allow_ipv4: Vec<Ipv4Net>,
    /// Optional allow-only client IPv6 CIDRs.
    #[serde(default)]
    pub allow_ipv6: Vec<Ipv6Net>,
    /// Optional allow-only client MAC addresses.
    ///
    /// When any of `allow_ipv4` / `allow_ipv6` / `allow_macs` is non-empty, only sources matching
    /// one of them are intercepted (bypass lists still win).
    #[serde(default)]
    pub allow_macs: Vec<String>,
    /// When non-empty, only these destination ports / ranges are intercepted. `bypass_dst_ports`
    /// and the management ports always win.
    #[serde(default)]
    pub proxy_dst_ports: Vec<PortSpec>,
}

/// Complete OpenWrt transparent proxy & DNS plan inputs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpenWrtTransparentConfig {
    pub enabled: bool,
    #[serde(default)]
    pub mode: TransparentMode,
    #[serde(default)]
    pub dns_mode: DnsHijackMode,
    #[serde(default)]
    pub ipv6_enabled: bool,
    /// Block outbound DNS-over-TLS (TCP 853) from LAN clients so queries use managed DNS.
    #[serde(default)]
    pub block_dot_853: bool,
    /// Reject UDP/443 from intercepted clients so browsers fall back from QUIC to TCP.
    #[serde(default)]
    pub block_quic: bool,
    #[serde(default = "default_tproxy_port")]
    pub tproxy_port: u16,
    #[serde(default = "default_redir_port")]
    pub redir_port: u16,
    #[serde(default = "default_dns_port")]
    pub dns_listen_port: u16,
    #[serde(default = "default_fwmark")]
    pub fwmark: u32,
    #[serde(default = "default_fwmask")]
    pub fwmask: u32,
    #[serde(default = "default_core_mark")]
    pub core_routing_mark: u32,
    #[serde(default = "default_routing_table")]
    pub routing_table: u32,
    #[serde(default = "default_rule_priority")]
    pub rule_priority: u32,
    #[serde(default = "default_lan_interfaces")]
    pub lan_interfaces: Vec<String>,
    #[serde(default)]
    pub lan_ipv4_subnets: Vec<Ipv4Net>,
    #[serde(default)]
    pub lan_ipv6_subnets: Vec<Ipv6Net>,
    #[serde(default = "default_management_ports")]
    pub management_ports: Vec<u16>,
    #[serde(default = "default_fake_ip_v4")]
    pub fake_ip_v4: Ipv4Net,
    #[serde(default = "default_fake_ip_v6")]
    pub fake_ip_v6: Ipv6Net,
    #[serde(default)]
    pub dhcp_domain: Option<String>,
    #[serde(default)]
    pub acl: TransparentAcl,
}

fn default_tproxy_port() -> u16 {
    7894
}
fn default_redir_port() -> u16 {
    7892
}
fn default_dns_port() -> u16 {
    1053
}
fn default_fwmark() -> u32 {
    DEFAULT_FWMARK
}
fn default_fwmask() -> u32 {
    DEFAULT_FWMASK
}
fn default_core_mark() -> u32 {
    DEFAULT_CORE_ROUTING_MARK
}
fn default_routing_table() -> u32 {
    DEFAULT_ROUTING_TABLE
}
fn default_rule_priority() -> u32 {
    DEFAULT_RULE_PRIORITY
}
fn default_lan_interfaces() -> Vec<String> {
    vec!["br-lan".to_owned()]
}
fn default_management_ports() -> Vec<u16> {
    DEFAULT_MANAGEMENT_PORTS.to_vec()
}
fn default_fake_ip_v4() -> Ipv4Net {
    "198.18.0.0/15".parse().expect("valid IPv4 fake-ip CIDR")
}
fn default_fake_ip_v6() -> Ipv6Net {
    "fc00::/18".parse().expect("valid IPv6 fake-ip CIDR")
}

impl Default for OpenWrtTransparentConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: TransparentMode::TProxy,
            dns_mode: DnsHijackMode::NftablesRedirect,
            ipv6_enabled: false,
            block_dot_853: false,
            block_quic: false,
            tproxy_port: default_tproxy_port(),
            redir_port: default_redir_port(),
            dns_listen_port: default_dns_port(),
            fwmark: default_fwmark(),
            fwmask: default_fwmask(),
            core_routing_mark: default_core_mark(),
            routing_table: default_routing_table(),
            rule_priority: default_rule_priority(),
            lan_interfaces: default_lan_interfaces(),
            lan_ipv4_subnets: Vec::new(),
            lan_ipv6_subnets: Vec::new(),
            management_ports: default_management_ports(),
            fake_ip_v4: default_fake_ip_v4(),
            fake_ip_v6: default_fake_ip_v6(),
            dhcp_domain: Some("lan".to_owned()),
            acl: TransparentAcl::default(),
        }
    }
}

impl OpenWrtTransparentConfig {
    /// Rejects values `nyanpasu-netd` must not silently drop. An allow-list that lost entries
    /// would widen interception, so invalid `allow_macs` fail instead of being sanitized away.
    ///
    /// # Errors
    /// Returns the first invalid `allow_macs` entry.
    pub fn validate(&self) -> Result<(), String> {
        match self
            .acl
            .allow_macs
            .iter()
            .find(|m| sanitize_mac(m).is_none())
        {
            Some(mac) => Err(format!("invalid allow_macs entry `{mac}`")),
            None => Ok(()),
        }
    }

    /// Returns deduplicated management ports, ALWAYS including SSH(22), HTTP(80), HTTPS(443), and
    /// default Nyanpasu WebUI(7899) so the router control plane can never be hijacked.
    #[must_use]
    pub fn effective_management_ports(&self) -> Vec<u16> {
        let mut ports = DEFAULT_MANAGEMENT_PORTS.to_vec();
        for &p in &self.management_ports {
            if p > 0 && !ports.contains(&p) {
                ports.push(p);
            }
        }
        ports.sort_unstable();
        ports
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn port_spec_parses_ports_and_ranges() {
        assert_eq!("443".parse::<PortSpec>().unwrap().to_string(), "443");
        assert_eq!(
            "1000-2000".parse::<PortSpec>().unwrap().to_string(),
            "1000-2000"
        );
        for bad in ["0", "65536", "2000-1000", "a", "1-", "-5", ""] {
            assert!(bad.parse::<PortSpec>().is_err(), "`{bad}` must be rejected");
        }
    }

    #[test]
    fn acl_deserializes_new_fields_and_defaults_stay_empty() {
        let acl: TransparentAcl = serde_json::from_str(
            r#"{"allow_ipv6":["fd00::/64"],"allow_macs":["aa:bb:cc:dd:ee:01"],
                "proxy_dst_ports":[443,"1000-2000"]}"#,
        )
        .unwrap();
        assert_eq!(acl.proxy_dst_ports.len(), 2);
        assert_eq!(acl.allow_ipv6.len(), 1);
        let empty: TransparentAcl = serde_json::from_str("{}").unwrap();
        assert!(empty.allow_macs.is_empty() && empty.proxy_dst_ports.is_empty());
        assert!(serde_json::from_str::<TransparentAcl>(r#"{"proxy_dst_ports":["x"]}"#).is_err());
    }

    #[test]
    fn transparent_mode_uses_the_spelling_luci_posts() {
        for (text, mode) in [
            ("tproxy", TransparentMode::TProxy),
            ("t_proxy", TransparentMode::TProxy),
            ("redirect", TransparentMode::Redirect),
            ("tun", TransparentMode::Tun),
        ] {
            let parsed: OpenWrtTransparentConfig =
                serde_json::from_value(serde_json::json!({ "enabled": true, "mode": text }))
                    .unwrap_or_else(|error| panic!("mode `{text}`: {error}"));
            assert_eq!(parsed.mode, mode);
        }
        assert_eq!(
            serde_json::to_value(TransparentMode::TProxy).unwrap(),
            serde_json::json!("tproxy")
        );
    }

    #[test]
    fn validate_rejects_unusable_allow_macs() {
        let mut cfg = OpenWrtTransparentConfig::default();
        cfg.acl.allow_macs = vec!["aa:bb:cc:dd:ee:01".into()];
        assert!(cfg.validate().is_ok());
        cfg.acl.allow_macs.push("zz".into());
        assert!(cfg.validate().unwrap_err().contains("zz"));
    }
}
