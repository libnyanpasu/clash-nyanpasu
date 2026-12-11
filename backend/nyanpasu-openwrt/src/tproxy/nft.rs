//! Pure `table inet nyanpasu` nftables script, policy routing, and targeted LAN conntrack
//! flush builders (design §6.1 & §6.2).
//!
//! Guarantees:
//! - Independent `table inet nyanpasu` (NEVER writes `/etc/nftables.d/*.nft`).
//! - Atomic delete-before-create so stale rules are unconditionally wiped.
//! - Hardcoded control-plane management port exemption BEFORE interception.
//! - Fake-IP pool interception placed BEFORE reserved-address bypass sets.
//! - Core `routing-mark` bypass in `output` chain to prevent routing loops.

use std::fmt::Write as _;

use super::config::{DnsHijackMode, OpenWrtTransparentConfig, TransparentMode};

/// Name of the dedicated OpenWrt nftables table owned exclusively by `nyanpasu-netd`.
pub const NFT_TABLE_NAME: &str = "nyanpasu";

/// Reserved / non-routable IPv4 CIDRs bypassed AFTER Fake-IP pool interception.
const RESERVED_V4: &[&str] = &[
    "0.0.0.0/8",
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "169.254.0.0/16",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "224.0.0.0/4",
    // Also covers 255.255.255.255; overlapping interval elements are rejected by `nft`.
    "240.0.0.0/4",
];

/// Reserved / non-routable IPv6 CIDRs bypassed AFTER Fake-IP pool interception.
const RESERVED_V6: &[&str] = &[
    "::/128",
    "::1/128",
    "::ffff:0:0/96",
    "fe80::/10",
    "fc00::/7",
    "ff00::/8",
];

fn sanitize_ifname(raw: &str) -> Option<&str> {
    let s = raw.trim();
    if !s.is_empty()
        && s.len() <= 15
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        Some(s)
    } else {
        None
    }
}

fn sanitize_mac(raw: &str) -> Option<String> {
    let s = raw.trim().to_ascii_lowercase();
    let parts: Vec<&str> = s.split(':').collect();
    if parts.len() == 6
        && parts
            .iter()
            .all(|p| p.len() == 2 && p.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        Some(s)
    } else {
        None
    }
}

/// Renders an atomic `nft -f -` script that cleanly deletes `table inet nyanpasu` if present.
#[must_use]
pub fn render_cleanup_nft() -> String {
    format!(
        "table inet {NFT_TABLE_NAME}\n\
         delete table inet {NFT_TABLE_NAME}\n"
    )
}

/// Renders the complete atomic `nft -f -` script for `table inet nyanpasu`.
#[must_use]
pub fn render_apply_nft(config: &OpenWrtTransparentConfig) -> String {
    let mut out = String::with_capacity(4096);
    let _ = writeln!(out, "table inet {NFT_TABLE_NAME}");
    let _ = writeln!(out, "delete table inet {NFT_TABLE_NAME}");
    let _ = writeln!(out);
    let _ = writeln!(out, "table inet {NFT_TABLE_NAME} {{");

    // Sets
    let lan_ifs: Vec<&str> = config
        .lan_interfaces
        .iter()
        .filter_map(|s| sanitize_ifname(s))
        .collect();
    let lan_ifs = if lan_ifs.is_empty() {
        vec!["br-lan"]
    } else {
        lan_ifs
    };
    let _ = writeln!(out, "  set lan_ifs {{");
    let _ = writeln!(out, "    type ifname");
    let _ = writeln!(
        out,
        "    elements = {{ {} }}",
        lan_ifs
            .iter()
            .map(|i| format!("\"{i}\""))
            .collect::<Vec<_>>()
            .join(", ")
    );
    let _ = writeln!(out, "  }}");

    let mgmt_ports = config.effective_management_ports();
    let _ = writeln!(out, "  set mgmt_ports {{");
    let _ = writeln!(out, "    type inet_service");
    let _ = writeln!(
        out,
        "    elements = {{ {} }}",
        mgmt_ports
            .iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(", ")
    );
    let _ = writeln!(out, "  }}");

    let _ = writeln!(out, "  set reserved_v4 {{");
    let _ = writeln!(out, "    type ipv4_addr");
    let _ = writeln!(out, "    flags interval");
    let _ = writeln!(out, "    elements = {{ {} }}", RESERVED_V4.join(", "));
    let _ = writeln!(out, "  }}");

    if config.ipv6_enabled {
        let _ = writeln!(out, "  set reserved_v6 {{");
        let _ = writeln!(out, "    type ipv6_addr");
        let _ = writeln!(out, "    flags interval");
        let _ = writeln!(out, "    elements = {{ {} }}", RESERVED_V6.join(", "));
        let _ = writeln!(out, "  }}");
    }

    let bypass_macs: Vec<String> = config
        .acl
        .bypass_macs
        .iter()
        .filter_map(|m| sanitize_mac(m))
        .collect();
    if !bypass_macs.is_empty() {
        let _ = writeln!(out, "  set bypass_macs {{");
        let _ = writeln!(out, "    type ether_addr");
        let _ = writeln!(out, "    elements = {{ {} }}", bypass_macs.join(", "));
        let _ = writeln!(out, "  }}");
    }

    if !config.acl.bypass_ipv4.is_empty() {
        let _ = writeln!(out, "  set bypass_ipv4 {{");
        let _ = writeln!(out, "    type ipv4_addr");
        let _ = writeln!(out, "    flags interval");
        let _ = writeln!(
            out,
            "    elements = {{ {} }}",
            config
                .acl
                .bypass_ipv4
                .iter()
                .map(|n| n.trunc().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        );
        let _ = writeln!(out, "  }}");
    }

    if config.ipv6_enabled && !config.acl.bypass_ipv6.is_empty() {
        let _ = writeln!(out, "  set bypass_ipv6 {{");
        let _ = writeln!(out, "    type ipv6_addr");
        let _ = writeln!(out, "    flags interval");
        let _ = writeln!(
            out,
            "    elements = {{ {} }}",
            config
                .acl
                .bypass_ipv6
                .iter()
                .map(|n| n.trunc().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        );
        let _ = writeln!(out, "  }}");
    }

    if !config.acl.allow_ipv4.is_empty() {
        let _ = writeln!(out, "  set allow_ipv4 {{");
        let _ = writeln!(out, "    type ipv4_addr");
        let _ = writeln!(out, "    flags interval");
        let _ = writeln!(
            out,
            "    elements = {{ {} }}",
            config
                .acl
                .allow_ipv4
                .iter()
                .map(|n| n.trunc().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        );
        let _ = writeln!(out, "  }}");
    }

    if !config.acl.bypass_dst_ports.is_empty() {
        let _ = writeln!(out, "  set bypass_dst_ports {{");
        let _ = writeln!(out, "    type inet_service");
        let _ = writeln!(
            out,
            "    elements = {{ {} }}",
            config
                .acl
                .bypass_dst_ports
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        );
        let _ = writeln!(out, "  }}");
    }

    // Mode B: DNS port-53 NAT redirect chain (runs at dstnat priority before mangle prerouting)
    if config.dns_mode == DnsHijackMode::NftablesRedirect {
        let _ = writeln!(out);
        let _ = writeln!(out, "  chain dns_prerouting {{");
        let _ = writeln!(
            out,
            "    type nat hook prerouting priority dstnat - 10; policy accept;"
        );
        let _ = writeln!(out, "    iifname != @lan_ifs return");
        if !bypass_macs.is_empty() {
            let _ = writeln!(out, "    ether saddr @bypass_macs return");
        }
        if !config.acl.bypass_ipv4.is_empty() {
            let _ = writeln!(out, "    ip saddr @bypass_ipv4 return");
        }
        if !config.acl.allow_ipv4.is_empty() {
            let _ = writeln!(out, "    meta nfproto ipv4 ip saddr != @allow_ipv4 return");
        }
        let _ = writeln!(
            out,
            "    meta nfproto ipv4 meta l4proto {{ udp, tcp }} th dport 53 redirect to :{}",
            config.dns_listen_port
        );
        if config.ipv6_enabled {
            if !config.acl.bypass_ipv6.is_empty() {
                let _ = writeln!(out, "    ip6 saddr @bypass_ipv6 return");
            }
            let _ = writeln!(
                out,
                "    meta nfproto ipv6 meta l4proto {{ udp, tcp }} th dport 53 redirect to :{}",
                config.dns_listen_port
            );
        }
        let _ = writeln!(out, "  }}");
    }

    // Optional DoT (TCP 853) block from LAN clients
    if config.block_dot_853 {
        let _ = writeln!(out);
        let _ = writeln!(out, "  chain dot_guard {{");
        let _ = writeln!(
            out,
            "    type filter hook forward priority filter - 5; policy accept;"
        );
        let _ = writeln!(out, "    iifname @lan_ifs tcp dport 853 reject");
        let _ = writeln!(out, "  }}");
    }

    // Mode-specific data-plane interception chain
    match config.mode {
        TransparentMode::TProxy => {
            let _ = writeln!(out);
            let _ = writeln!(out, "  chain prerouting {{");
            let _ = writeln!(
                out,
                "    type filter hook prerouting priority mangle; policy accept;"
            );
            let _ = writeln!(out, "    iifname != @lan_ifs return");
            // 1. Hardcoded management port exemption (SSH/LuCI/WebUI)
            let _ = writeln!(out, "    fib daddr type local tcp dport @mgmt_ports return");
            // 2. Skip Mihomo's own marked packets
            let _ = writeln!(out, "    meta mark 0x{:x} return", config.core_routing_mark);
            // 3. Skip DNS port 53 (handled by dns_prerouting / dnsmasq)
            let _ = writeln!(out, "    meta l4proto {{ udp, tcp }} th dport 53 return");
            // 4. Device / port ACL bypasses
            if !bypass_macs.is_empty() {
                let _ = writeln!(out, "    ether saddr @bypass_macs return");
            }
            if !config.acl.bypass_ipv4.is_empty() {
                let _ = writeln!(out, "    ip saddr @bypass_ipv4 return");
            }
            if config.ipv6_enabled && !config.acl.bypass_ipv6.is_empty() {
                let _ = writeln!(out, "    ip6 saddr @bypass_ipv6 return");
            }
            if !config.acl.allow_ipv4.is_empty() {
                let _ = writeln!(out, "    meta nfproto ipv4 ip saddr != @allow_ipv4 return");
            }
            if !config.acl.bypass_dst_ports.is_empty() {
                let _ = writeln!(out, "    th dport @bypass_dst_ports return");
            }
            // 5. Fake-IP interception MUST precede reserved-address bypass
            let _ = writeln!(
                out,
                "    ip daddr {} meta l4proto {{ tcp, udp }} tproxy ip to :{} meta mark set (meta mark & 0x{:x}) | 0x{:x} accept",
                config.fake_ip_v4.trunc(),
                config.tproxy_port,
                !config.fwmask,
                config.fwmark
            );
            if config.ipv6_enabled {
                let _ = writeln!(
                    out,
                    "    ip6 daddr {} meta l4proto {{ tcp, udp }} tproxy ip6 to :{} meta mark set (meta mark & 0x{:x}) | 0x{:x} accept",
                    config.fake_ip_v6.trunc(),
                    config.tproxy_port,
                    !config.fwmask,
                    config.fwmark
                );
            }
            // 6. Local & reserved address bypass (placed AFTER Fake-IP interception)
            let _ = writeln!(
                out,
                "    fib daddr type {{ local, broadcast, multicast, anycast }} return"
            );
            let _ = writeln!(out, "    ip daddr @reserved_v4 return");
            if config.ipv6_enabled {
                let _ = writeln!(out, "    ip6 daddr @reserved_v6 return");
            }
            // 7. Capture remaining LAN TCP/UDP via TProxy
            let _ = writeln!(
                out,
                "    meta nfproto ipv4 meta l4proto {{ tcp, udp }} tproxy ip to :{} meta mark set (meta mark & 0x{:x}) | 0x{:x} accept",
                config.tproxy_port, !config.fwmask, config.fwmark
            );
            if config.ipv6_enabled {
                let _ = writeln!(
                    out,
                    "    meta nfproto ipv6 meta l4proto {{ tcp, udp }} tproxy ip6 to :{} meta mark set (meta mark & 0x{:x}) | 0x{:x} accept",
                    config.tproxy_port, !config.fwmask, config.fwmark
                );
            }
            let _ = writeln!(out, "  }}");
        }
        TransparentMode::Redirect => {
            let _ = writeln!(out);
            let _ = writeln!(out, "  chain prerouting_redirect {{");
            let _ = writeln!(
                out,
                "    type nat hook prerouting priority dstnat; policy accept;"
            );
            let _ = writeln!(out, "    iifname != @lan_ifs return");
            let _ = writeln!(out, "    fib daddr type local tcp dport @mgmt_ports return");
            let _ = writeln!(out, "    meta l4proto {{ udp, tcp }} th dport 53 return");
            if !bypass_macs.is_empty() {
                let _ = writeln!(out, "    ether saddr @bypass_macs return");
            }
            if !config.acl.bypass_ipv4.is_empty() {
                let _ = writeln!(out, "    ip saddr @bypass_ipv4 return");
            }
            if !config.acl.allow_ipv4.is_empty() {
                let _ = writeln!(out, "    meta nfproto ipv4 ip saddr != @allow_ipv4 return");
            }
            if !config.acl.bypass_dst_ports.is_empty() {
                let _ = writeln!(out, "    th dport @bypass_dst_ports return");
            }
            // Fake-IP BEFORE reserved bypass
            let _ = writeln!(
                out,
                "    ip daddr {} meta l4proto tcp redirect to :{}",
                config.fake_ip_v4.trunc(),
                config.redir_port
            );
            let _ = writeln!(
                out,
                "    fib daddr type {{ local, broadcast, multicast, anycast }} return"
            );
            let _ = writeln!(out, "    ip daddr @reserved_v4 return");
            let _ = writeln!(
                out,
                "    meta nfproto ipv4 meta l4proto tcp redirect to :{}",
                config.redir_port
            );
            let _ = writeln!(out, "  }}");
        }
        TransparentMode::Tun => {
            // TUN routing is owned by Mihomo's auto-route; only management exemption / DNS chains
            // live in `table inet nyanpasu`.
        }
    }

    let _ = writeln!(out, "}}");
    out
}

/// Returns `ip` CLI argument vectors needed to install TProxy policy routing (`lo` delivery).
#[must_use]
pub fn policy_routing_apply_cmds(config: &OpenWrtTransparentConfig) -> Vec<Vec<String>> {
    if config.mode != TransparentMode::TProxy {
        return Vec::new();
    }
    let mark = format!("0x{:x}/0x{:x}", config.fwmark, config.fwmask);
    let table = config.routing_table.to_string();
    let pref = config.rule_priority.to_string();
    let mut cmds = vec![
        vec![
            "-4".into(),
            "rule".into(),
            "add".into(),
            "fwmark".into(),
            mark.clone(),
            "lookup".into(),
            table.clone(),
            "pref".into(),
            pref.clone(),
        ],
        vec![
            "-4".into(),
            "route".into(),
            "replace".into(),
            "local".into(),
            "0.0.0.0/0".into(),
            "dev".into(),
            "lo".into(),
            "table".into(),
            table.clone(),
        ],
    ];
    if config.ipv6_enabled {
        cmds.push(vec![
            "-6".into(),
            "rule".into(),
            "add".into(),
            "fwmark".into(),
            mark,
            "lookup".into(),
            table.clone(),
            "pref".into(),
            pref,
        ]);
        cmds.push(vec![
            "-6".into(),
            "route".into(),
            "replace".into(),
            "local".into(),
            "::/0".into(),
            "dev".into(),
            "lo".into(),
            "table".into(),
            table,
        ]);
    }
    cmds
}

/// Returns `ip` CLI argument vectors needed to unconditionally clean up policy routing (v4 + v6).
#[must_use]
pub fn policy_routing_cleanup_cmds(config: &OpenWrtTransparentConfig) -> Vec<Vec<String>> {
    let table = config.routing_table.to_string();
    let pref = config.rule_priority.to_string();
    vec![
        vec![
            "-4".into(),
            "rule".into(),
            "del".into(),
            "pref".into(),
            pref.clone(),
        ],
        vec![
            "-4".into(),
            "route".into(),
            "flush".into(),
            "table".into(),
            table.clone(),
        ],
        vec![
            "-6".into(),
            "rule".into(),
            "del".into(),
            "pref".into(),
            pref,
        ],
        vec![
            "-6".into(),
            "route".into(),
            "flush".into(),
            "table".into(),
            table,
        ],
    ]
}

/// Returns targeted `conntrack -D` argument vectors that flush established LAN flows on
/// activation without dropping local router management sessions.
#[must_use]
pub fn targeted_lan_conntrack_flush_cmds(config: &OpenWrtTransparentConfig) -> Vec<Vec<String>> {
    let mut cmds = Vec::new();
    for subnet in &config.lan_ipv4_subnets {
        cmds.push(vec![
            "-D".into(),
            "-f".into(),
            "ipv4".into(),
            "--src".into(),
            subnet.trunc().to_string(),
        ]);
    }
    if config.ipv6_enabled {
        for subnet in &config.lan_ipv6_subnets {
            cmds.push(vec![
                "-D".into(),
                "-f".into(),
                "ipv6".into(),
                "--src".into(),
                subnet.trunc().to_string(),
            ]);
        }
    }
    cmds
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tproxy_nft_places_mgmt_exemption_and_fake_ip_before_reserved_bypass() {
        let mut cfg = OpenWrtTransparentConfig {
            enabled: true,
            ipv6_enabled: true,
            block_dot_853: true,
            ..OpenWrtTransparentConfig::default()
        };
        cfg.acl.bypass_macs = vec!["AA:BB:CC:DD:EE:FF".into()];
        let script = render_apply_nft(&cfg);

        assert!(script.contains("table inet nyanpasu"));
        assert!(script.contains("delete table inet nyanpasu"));
        assert!(script.contains("redirect to :1053"));
        assert!(script.contains("aa:bb:cc:dd:ee:ff"));
        assert!(script.contains("tcp dport 853 reject"));

        let mgmt_pos = script.find("tcp dport @mgmt_ports return").unwrap();
        let fake_ip_pos = script.find("ip daddr 198.18.0.0/15").unwrap();
        let reserved_pos = script.find("ip daddr @reserved_v4 return").unwrap();
        assert!(
            mgmt_pos < fake_ip_pos,
            "management exemption must precede Fake-IP"
        );
        assert!(
            fake_ip_pos < reserved_pos,
            "Fake-IP interception must precede reserved bypass"
        );
    }

    #[test]
    fn policy_routing_and_conntrack_commands_cover_ipv4_and_ipv6() {
        let cfg = OpenWrtTransparentConfig {
            ipv6_enabled: true,
            lan_ipv4_subnets: vec!["192.168.1.1/24".parse().unwrap()],
            lan_ipv6_subnets: vec!["fd00:1::1/64".parse().unwrap()],
            ..OpenWrtTransparentConfig::default()
        };

        assert_eq!(policy_routing_apply_cmds(&cfg).len(), 4);
        assert_eq!(policy_routing_cleanup_cmds(&cfg).len(), 4);
        let ct = targeted_lan_conntrack_flush_cmds(&cfg);
        assert_eq!(ct.len(), 2);
        assert_eq!(ct[0], vec!["-D", "-f", "ipv4", "--src", "192.168.1.0/24"]);
        assert_eq!(ct[1], vec!["-D", "-f", "ipv6", "--src", "fd00:1::/64"]);
    }
}
