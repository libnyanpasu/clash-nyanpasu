//! Strict OpenWrt runtime final-artifact and outbound destination policies.

use nyanpasu_config::runtime::policy::FinalArtifactPolicy;
use nyanpasu_contracts::net::OutboundPolicy;

/// Returns the strict final-artifact policy enforced on OpenWrt hosts after full transform +
/// `keep_inherited` merges.
#[must_use]
pub fn openwrt_final_artifact_policy() -> FinalArtifactPolicy {
    FinalArtifactPolicy::openwrt_strict()
}

/// Returns the outbound SSRF policy enforced on OpenWrt hosts for host-initiated HTTP fetches
/// (subscriptions, icons, delay probes).
#[must_use]
pub const fn openwrt_outbound_policy() -> OutboundPolicy {
    OutboundPolicy::PublicOnly
}
