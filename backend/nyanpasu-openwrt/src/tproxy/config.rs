//! Typed configuration for OpenWrt transparent proxy (TProxy / Redirect / TUN) and DNS capture.

use ipnet::{Ipv4Net, Ipv6Net};
use serde::{Deserialize, Serialize};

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
    #[default]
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
