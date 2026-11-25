//! Host conflict detection for OpenWrt transparent proxy activation (design §6.1).
//!
//! Pure detector over an observed [`HostNetworkSnapshot`]:
//! - Competing proxy plugins (`OpenClash`, `OpenWrt-nikki`)
//! - `fwmark` bitmask overlaps with `pbr` (`0x00ff0000`), `mwan3` (`0x3f00`), and `qosify`
//! - `ip rule` priority / routing table collisions
//! - `firewall.@defaults[0].flow_offloading_hw = '1'` incompatibility with TUN mode

use serde::{Deserialize, Serialize};

use super::config::{OpenWrtTransparentConfig, TransparentMode};

/// Well-known OpenWrt `pbr` fwmark mask.
pub const PBR_FWMARK_MASK: u32 = 0x00ff_0000;
/// Well-known OpenWrt `mwan3` fwmark mask.
pub const MWAN3_FWMARK_MASK: u32 = 0x0000_3f00;

/// Severity of a detected network conflict.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictSeverity {
    /// Refuses activation until resolved or reconfigured.
    Blocking,
    /// Advisory warning; activation may proceed with mitigation (e.g. conntrack flush).
    Warning,
}

/// One detected host conflict.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConflictIssue {
    pub code: String,
    pub severity: ConflictSeverity,
    pub message: String,
}

/// Pure snapshot of relevant router network state sampled before activation.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostNetworkSnapshot {
    /// Active nftables table names (e.g. `["inet fw4", "inet openclash"]`).
    pub nft_tables: Vec<String>,
    /// Active competing service names detected running (e.g. `["openclash", "nikki"]`).
    pub active_competing_services: Vec<String>,
    /// Whether `pbr` is active on this host.
    pub pbr_active: bool,
    /// Whether `mwan3` is active on this host.
    pub mwan3_active: bool,
    /// Whether `qosify` / SQM mark rules are active.
    pub qosify_active: bool,
    /// Existing `ip rule` priorities (excluding nyanpasu's own managed rule).
    pub existing_rule_priorities: Vec<u32>,
    /// Existing custom routing table IDs referenced by foreign `ip rule` entries.
    pub existing_routing_tables: Vec<u32>,
    /// `firewall.@defaults[0].flow_offloading == '1'`.
    pub flow_offloading_sw: bool,
    /// `firewall.@defaults[0].flow_offloading_hw == '1'`.
    pub flow_offloading_hw: bool,
}

/// Evaluates all OpenWrt transparent proxy conflict rules without performing I/O.
#[must_use]
pub fn detect_conflicts(
    config: &OpenWrtTransparentConfig,
    host: &HostNetworkSnapshot,
) -> Vec<ConflictIssue> {
    let mut issues = Vec::new();

    // 1. Competing transparent proxy plugins (OpenClash / nikki).
    let competing_tables = ["openclash", "nikki", "passwall", "homeproxy"];
    for table in &host.nft_tables {
        let lower = table.to_ascii_lowercase();
        for name in competing_tables {
            if lower.contains(name) {
                issues.push(ConflictIssue {
                    code: format!("competing_nft_table_{name}"),
                    severity: ConflictSeverity::Blocking,
                    message: format!(
                        "competing nftables table `{table}` detected; stop and disable `{name}` before enabling Nyanpasu transparent proxy"
                    ),
                });
            }
        }
    }
    for svc in &host.active_competing_services {
        let lower = svc.to_ascii_lowercase();
        if competing_tables.iter().any(|name| lower.contains(name)) {
            issues.push(ConflictIssue {
                code: format!("competing_service_{lower}"),
                severity: ConflictSeverity::Blocking,
                message: format!(
                    "competing transparent proxy service `{svc}` is running; stop it before activating Nyanpasu transparent proxy"
                ),
            });
        }
    }

    // 2. fwmark bitmask overlap checks against pbr & mwan3.
    let used_bits = config.fwmark | config.fwmask | config.core_routing_mark;
    if host.pbr_active && (used_bits & PBR_FWMARK_MASK) != 0 {
        issues.push(ConflictIssue {
            code: "fwmark_overlap_pbr".to_owned(),
            severity: ConflictSeverity::Blocking,
            message: format!(
                "configured fwmark/mask (0x{:x}/0x{:x}) overlaps with OpenWrt pbr (0x{:x}); pick a non-overlapping mark",
                config.fwmark, config.fwmask, PBR_FWMARK_MASK
            ),
        });
    }
    if host.mwan3_active && (used_bits & MWAN3_FWMARK_MASK) != 0 {
        issues.push(ConflictIssue {
            code: "fwmark_overlap_mwan3".to_owned(),
            severity: ConflictSeverity::Blocking,
            message: format!(
                "configured fwmark/mask (0x{:x}/0x{:x}) overlaps with OpenWrt mwan3 (0x{:x}); pick a non-overlapping mark",
                config.fwmark, config.fwmask, MWAN3_FWMARK_MASK
            ),
        });
    }
    if host.qosify_active {
        issues.push(ConflictIssue {
            code: "qosify_coexistence".to_owned(),
            severity: ConflictSeverity::Warning,
            message:
                "qosify/SQM is active; verify DSCP/mark rules do not conflict with Nyanpasu fwmark"
                    .to_owned(),
        });
    }

    // 3. Routing table / ip rule priority collisions (TProxy / Redirect).
    if config.mode != TransparentMode::Tun {
        if host
            .existing_rule_priorities
            .contains(&config.rule_priority)
        {
            issues.push(ConflictIssue {
                code: "ip_rule_priority_collision".to_owned(),
                severity: ConflictSeverity::Blocking,
                message: format!(
                    "ip rule priority {} is already used by another policy rule; configure a free rule_priority",
                    config.rule_priority
                ),
            });
        }
        if host.existing_routing_tables.contains(&config.routing_table) {
            issues.push(ConflictIssue {
                code: "routing_table_collision".to_owned(),
                severity: ConflictSeverity::Blocking,
                message: format!(
                    "routing table {} is already referenced by another policy rule; configure a free routing_table",
                    config.routing_table
                ),
            });
        }
    }

    // 4. Hardware / software flow offloading checks.
    if config.mode == TransparentMode::Tun && host.flow_offloading_hw {
        issues.push(ConflictIssue {
            code: "tun_hw_flow_offloading".to_owned(),
            severity: ConflictSeverity::Blocking,
            message: "firewall.@defaults[0].flow_offloading_hw='1' conflicts with TUN mode (forwarded packets bypass TUN via hardware PPE); disable hardware flow offloading or use TProxy mode"
                .to_owned(),
        });
    } else if host.flow_offloading_sw || host.flow_offloading_hw {
        issues.push(ConflictIssue {
            code: "flow_offloading_conntrack_flush".to_owned(),
            severity: ConflictSeverity::Warning,
            message: "flow offloading is enabled; established LAN conntrack entries will be flushed on activation so existing flows enter TProxy prerouting"
                .to_owned(),
        });
    }

    issues
}

/// Returns `true` if any issue has [`ConflictSeverity::Blocking`].
#[must_use]
pub fn has_blocking_conflicts(issues: &[ConflictIssue]) -> bool {
    issues
        .iter()
        .any(|issue| issue.severity == ConflictSeverity::Blocking)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_fwmark_avoids_mwan3_and_pbr_masks() {
        let cfg = OpenWrtTransparentConfig::default();
        let host = HostNetworkSnapshot {
            pbr_active: true,
            mwan3_active: true,
            ..HostNetworkSnapshot::default()
        };
        let issues = detect_conflicts(&cfg, &host);
        assert!(
            !has_blocking_conflicts(&issues),
            "default fwmark must not collide with pbr/mwan3: {issues:?}"
        );
    }

    #[test]
    fn blocks_openclash_nikki_fwmark_overlap_and_tun_hw_offload() {
        let cfg = OpenWrtTransparentConfig {
            fwmark: 0x0100,
            fwmask: 0x3f00,
            mode: TransparentMode::Tun,
            ..OpenWrtTransparentConfig::default()
        };
        let host = HostNetworkSnapshot {
            nft_tables: vec!["inet fw4".into(), "inet openclash".into()],
            active_competing_services: vec!["nikki".into()],
            mwan3_active: true,
            flow_offloading_hw: true,
            ..HostNetworkSnapshot::default()
        };
        let issues = detect_conflicts(&cfg, &host);
        assert!(has_blocking_conflicts(&issues));
        assert!(
            issues
                .iter()
                .any(|i| i.code == "competing_nft_table_openclash")
        );
        assert!(issues.iter().any(|i| i.code == "competing_service_nikki"));
        assert!(issues.iter().any(|i| i.code == "fwmark_overlap_mwan3"));
        assert!(issues.iter().any(|i| i.code == "tun_hw_flow_offloading"));
    }
}
