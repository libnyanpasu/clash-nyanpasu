//! Strict OpenWrt runtime final-artifact, remote-access, and outbound destination policies.

use nyanpasu_config::runtime::policy::FinalArtifactPolicy;
use nyanpasu_contracts::{
    auth::{RemoteAccessConfigPolicy, RemoteAuthPolicy},
    net::OutboundPolicy,
};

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

/// Returns the strict OpenWrt remote-access config policy enforced server-side on
/// `set_remote_access` and startup reconciliation.
#[must_use]
pub const fn openwrt_remote_access_config_policy() -> RemoteAccessConfigPolicy {
    RemoteAccessConfigPolicy::openwrt()
}

/// Returns the strict OpenWrt authentication and remote-access policy injected into
/// `nyanpasu-server` under `HostProfile::OpenWrt`.
#[must_use]
pub fn openwrt_remote_auth_policy(min_tls_clock_unix_ms: Option<i64>) -> RemoteAuthPolicy {
    RemoteAuthPolicy::openwrt(min_tls_clock_unix_ms)
}
