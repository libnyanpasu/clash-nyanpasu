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

use super::config::{DnsHijackMode, OpenWrtTransparentConfig, PortSpec, TransparentMode};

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

pub(super) fn sanitize_mac(raw: &str) -> Option<String> {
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

/// Sorts and merges overlapping or adjacent ranges; `nft` rejects overlapping interval elements.
fn merge_port_ranges(specs: &[PortSpec]) -> Vec<String> {
    let mut ranges: Vec<(u16, u16)> = specs.iter().map(|s| (s.start(), s.end())).collect();
    ranges.sort_unstable();
    let mut merged: Vec<(u16, u16)> = Vec::new();
    for (start, end) in ranges {
        match merged.last_mut() {
            Some(last) if u32::from(start) <= u32::from(last.1) + 1 => last.1 = last.1.max(end),
            _ => merged.push((start, end)),
        }
    }
    merged
        .into_iter()
        .map(|(a, b)| {
            if a == b {
                a.to_string()
            } else {
                format!("{a}-{b}")
            }
        })
        .collect()
}

/// Allow-list returns: when any allow list is configured, a source in none of them is returned
/// (not intercepted). One rule per intercepted family; within a rule the `!=` conditions AND
/// together, so a source is kept when it matches the family's CIDR set OR the MAC set.
fn allow_list_rules(config: &OpenWrtTransparentConfig, allow_macs: &[String]) -> Vec<String> {
    let acl = &config.acl;
    if acl.allow_ipv4.is_empty() && acl.allow_ipv6.is_empty() && acl.allow_macs.is_empty() {
        return Vec::new();
    }
    let mac_cond = (!allow_macs.is_empty()).then_some("ether saddr != @allow_macs");
    let family_rule = |nfproto: &str, cidr_cond: Option<&str>| {
        let conds: Vec<&str> = cidr_cond.into_iter().chain(mac_cond).collect();
        if conds.is_empty() {
            format!("meta nfproto {nfproto} return")
        } else {
            format!("meta nfproto {nfproto} {} return", conds.join(" "))
        }
    };
    let mut rules = vec![family_rule(
        "ipv4",
        (!acl.allow_ipv4.is_empty()).then_some("ip saddr != @allow_ipv4"),
    )];
    if config.ipv6_enabled {
        rules.push(family_rule(
            "ipv6",
            (!acl.allow_ipv6.is_empty()).then_some("ip6 saddr != @allow_ipv6"),
        ));
    }
    rules
}

/// Reject UDP/443 so QUIC clients fall back to TCP; IPv6 only when it is intercepted.
fn quic_reject_rule(config: &OpenWrtTransparentConfig) -> &'static str {
    if config.ipv6_enabled {
        "udp dport 443 reject"
    } else {
        "meta nfproto ipv4 udp dport 443 reject"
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

    if config.ipv6_enabled && !config.acl.allow_ipv6.is_empty() {
        let _ = writeln!(out, "  set allow_ipv6 {{");
        let _ = writeln!(out, "    type ipv6_addr");
        let _ = writeln!(out, "    flags interval");
        let _ = writeln!(
            out,
            "    elements = {{ {} }}",
            config
                .acl
                .allow_ipv6
                .iter()
                .map(|n| n.trunc().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        );
        let _ = writeln!(out, "  }}");
    }

    let allow_macs: Vec<String> = config
        .acl
        .allow_macs
        .iter()
        .filter_map(|m| sanitize_mac(m))
        .collect();
    if !allow_macs.is_empty() {
        let _ = writeln!(out, "  set allow_macs {{");
        let _ = writeln!(out, "    type ether_addr");
        let _ = writeln!(out, "    elements = {{ {} }}", allow_macs.join(", "));
        let _ = writeln!(out, "  }}");
    }
    let allow_rules = allow_list_rules(config, &allow_macs);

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

    if !config.acl.proxy_dst_ports.is_empty() {
        let _ = writeln!(out, "  set proxy_dst_ports {{");
        let _ = writeln!(out, "    type inet_service");
        let _ = writeln!(out, "    flags interval");
        let _ = writeln!(
            out,
            "    elements = {{ {} }}",
            merge_port_ranges(&config.acl.proxy_dst_ports).join(", ")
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
        for rule in &allow_rules {
            let _ = writeln!(out, "    {rule}");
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
            for rule in &allow_rules {
                let _ = writeln!(out, "    {rule}");
            }
            if !config.acl.bypass_dst_ports.is_empty() {
                let _ = writeln!(out, "    th dport @bypass_dst_ports return");
            }
            // 5. Fake-IP interception MUST precede reserved-address bypass; QUIC to a Fake-IP is
            // rejected first so the client falls back to TCP.
            if config.block_quic {
                let _ = writeln!(
                    out,
                    "    ip daddr {} udp dport 443 reject",
                    config.fake_ip_v4.trunc()
                );
                if config.ipv6_enabled {
                    let _ = writeln!(
                        out,
                        "    ip6 daddr {} udp dport 443 reject",
                        config.fake_ip_v6.trunc()
                    );
                }
            }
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
            // 5b. Proxy-only destination ports. After Fake-IP interception: a Fake-IP has no
            // meaning outside the core, so returning one would only break the connection.
            if !config.acl.proxy_dst_ports.is_empty() {
                let _ = writeln!(
                    out,
                    "    meta l4proto {{ tcp, udp }} th dport != @proxy_dst_ports return"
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
            // 6b. Block QUIC for everything that would otherwise be proxied
            if config.block_quic {
                let _ = writeln!(out, "    {}", quic_reject_rule(config));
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
            for rule in &allow_rules {
                let _ = writeln!(out, "    {rule}");
            }
            if !config.acl.bypass_dst_ports.is_empty() {
                let _ = writeln!(out, "    th dport @bypass_dst_ports return");
            }
            // Fake-IP BEFORE reserved bypass; QUIC to a Fake-IP is rejected first.
            if config.block_quic {
                let _ = writeln!(
                    out,
                    "    ip daddr {} udp dport 443 reject",
                    config.fake_ip_v4.trunc()
                );
            }
            let _ = writeln!(
                out,
                "    ip daddr {} meta l4proto tcp redirect to :{}",
                config.fake_ip_v4.trunc(),
                config.redir_port
            );
            if !config.acl.proxy_dst_ports.is_empty() {
                let _ = writeln!(
                    out,
                    "    meta l4proto {{ tcp, udp }} th dport != @proxy_dst_ports return"
                );
            }
            let _ = writeln!(
                out,
                "    fib daddr type {{ local, broadcast, multicast, anycast }} return"
            );
            let _ = writeln!(out, "    ip daddr @reserved_v4 return");
            if config.block_quic {
                let _ = writeln!(out, "    meta nfproto ipv4 udp dport 443 reject");
            }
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

    fn enabled() -> OpenWrtTransparentConfig {
        OpenWrtTransparentConfig {
            enabled: true,
            ..Default::default()
        }
    }

    fn pos(script: &str, needle: &str) -> usize {
        script
            .find(needle)
            .unwrap_or_else(|| panic!("missing `{needle}` in:\n{script}"))
    }

    #[test]
    fn unset_new_options_render_no_new_state() {
        let script = render_apply_nft(&enabled());
        for needle in ["allow_", "proxy_dst_ports", "443 reject", "saddr !="] {
            assert!(!script.contains(needle), "unexpected `{needle}`");
        }
    }

    #[test]
    fn allow_list_matches_any_family_set_or_mac_and_bypass_comes_first() {
        let mut cfg = enabled();
        cfg.ipv6_enabled = true;
        cfg.acl.allow_ipv4 = vec!["192.168.1.0/24".parse().unwrap()];
        cfg.acl.allow_ipv6 = vec!["fd00:1::/64".parse().unwrap()];
        cfg.acl.allow_macs = vec!["AA:BB:CC:DD:EE:01".into()];
        cfg.acl.bypass_ipv4 = vec!["192.168.1.50/32".parse().unwrap()];
        let script = render_apply_nft(&cfg);

        assert!(script.contains("set allow_ipv6 {"));
        assert!(script.contains("elements = { aa:bb:cc:dd:ee:01 }"));
        let v4 = "meta nfproto ipv4 ip saddr != @allow_ipv4 ether saddr != @allow_macs return";
        let v6 = "meta nfproto ipv6 ip6 saddr != @allow_ipv6 ether saddr != @allow_macs return";
        let prerouting = &script[pos(&script, "chain prerouting {")..];
        assert!(prerouting.contains(v4) && prerouting.contains(v6));
        assert!(pos(prerouting, "ip saddr @bypass_ipv4 return") < pos(prerouting, v4));
        assert!(pos(prerouting, v4) < pos(prerouting, "ip daddr 198.18.0.0/15"));
        // The DNS hijack honors the same allow list.
        let dns = &script[pos(&script, "chain dns_prerouting")..pos(&script, "chain prerouting {")];
        assert!(dns.contains(v4) && dns.contains(v6));
    }

    #[test]
    fn allow_list_is_fail_closed_for_families_without_entries() {
        let mut cfg = enabled();
        cfg.ipv6_enabled = true;
        cfg.acl.allow_ipv4 = vec!["192.168.1.0/24".parse().unwrap()];
        let script = render_apply_nft(&cfg);
        assert!(script.contains("    meta nfproto ipv6 return\n"));
        assert!(!script.contains("set allow_ipv6"));

        // MAC-only list: both families match on the MAC alone.
        let mut cfg = enabled();
        cfg.acl.allow_macs = vec!["aa:bb:cc:dd:ee:01".into()];
        let script = render_apply_nft(&cfg);
        assert!(script.contains("meta nfproto ipv4 ether saddr != @allow_macs return"));
        assert!(!script.contains("nfproto ipv6"));

        // Only unusable MACs: nothing matches, so nothing is intercepted.
        let mut cfg = enabled();
        cfg.acl.allow_macs = vec!["not-a-mac".into()];
        let script = render_apply_nft(&cfg);
        assert!(script.contains("    meta nfproto ipv4 return\n"));
        assert!(!script.contains("set allow_macs"));
    }

    #[test]
    fn proxy_ports_merge_ranges_and_sit_after_mgmt_bypass_and_fake_ip() {
        let mut cfg = enabled();
        cfg.acl.proxy_dst_ports = ["80", "443", "8080", "1000-2000", "1500-2500", "2501"]
            .iter()
            .map(|p| p.parse().unwrap())
            .collect();
        cfg.acl.bypass_dst_ports = vec![8080];
        let script = render_apply_nft(&cfg);

        assert!(script.contains("elements = { 80, 443, 1000-2501, 8080 }"));
        let prerouting = &script[pos(&script, "chain prerouting {")..];
        let mgmt = pos(prerouting, "tcp dport @mgmt_ports return");
        let bypass = pos(prerouting, "th dport @bypass_dst_ports return");
        let fake = pos(prerouting, "ip daddr 198.18.0.0/15");
        let filter = pos(prerouting, "th dport != @proxy_dst_ports return");
        let catch_all = pos(
            prerouting,
            "meta nfproto ipv4 meta l4proto { tcp, udp } tproxy",
        );
        assert!(mgmt < bypass && bypass < fake && fake < filter && filter < catch_all);
    }

    #[test]
    fn proxy_ports_never_expose_management_ports() {
        let mut cfg = enabled();
        cfg.acl.proxy_dst_ports = vec!["22".parse().unwrap(), "1-65535".parse().unwrap()];
        cfg.management_ports = vec![8443];
        let script = render_apply_nft(&cfg);
        assert!(script.contains("elements = { 22, 80, 443, 7899, 8443 }"));
        let prerouting = &script[pos(&script, "chain prerouting {")..];
        assert!(
            pos(
                prerouting,
                "fib daddr type local tcp dport @mgmt_ports return"
            ) < pos(prerouting, "@proxy_dst_ports")
        );
    }

    #[test]
    fn quic_block_covers_both_families_only_when_ipv6_is_intercepted() {
        let mut cfg = enabled();
        cfg.block_quic = true;
        let v4 = render_apply_nft(&cfg);
        assert!(v4.contains("meta nfproto ipv4 udp dport 443 reject"));
        assert!(!v4.contains("ip6 daddr fc00::/18 udp dport 443 reject"));

        cfg.ipv6_enabled = true;
        let v6 = render_apply_nft(&cfg);
        assert!(v6.contains("    udp dport 443 reject\n"));
        assert!(v6.contains("ip6 daddr fc00::/18 udp dport 443 reject"));
    }

    #[test]
    fn quic_block_only_hits_sources_and_destinations_that_would_be_proxied() {
        let mut cfg = enabled();
        cfg.block_quic = true;
        cfg.acl.bypass_macs = vec!["aa:bb:cc:dd:ee:ff".into()];
        cfg.acl.allow_ipv4 = vec!["192.168.1.0/24".parse().unwrap()];
        cfg.acl.proxy_dst_ports = vec!["443".parse().unwrap()];
        let script = render_apply_nft(&cfg);
        let prerouting = &script[pos(&script, "chain prerouting {")..];
        let quic = pos(prerouting, "meta nfproto ipv4 udp dport 443 reject");
        for earlier in [
            "iifname != @lan_ifs return",
            "tcp dport @mgmt_ports return",
            "ether saddr @bypass_macs return",
            "ip saddr != @allow_ipv4 return",
            "th dport != @proxy_dst_ports return",
            "ip daddr @reserved_v4 return",
        ] {
            assert!(
                pos(prerouting, earlier) < quic,
                "`{earlier}` must precede QUIC reject"
            );
        }
        assert!(
            quic < pos(
                prerouting,
                "meta nfproto ipv4 meta l4proto { tcp, udp } tproxy"
            )
        );
    }

    #[test]
    fn redirect_mode_honors_allow_ports_and_quic() {
        let mut cfg = enabled();
        cfg.mode = TransparentMode::Redirect;
        cfg.block_quic = true;
        cfg.acl.allow_macs = vec!["aa:bb:cc:dd:ee:01".into()];
        cfg.acl.proxy_dst_ports = vec!["443".parse().unwrap()];
        let script = render_apply_nft(&cfg);
        let chain = &script[pos(&script, "chain prerouting_redirect")..];
        assert!(chain.contains("ether saddr != @allow_macs return"));
        assert!(chain.contains("th dport != @proxy_dst_ports return"));
        assert!(chain.contains("meta nfproto ipv4 udp dport 443 reject"));
    }
}
