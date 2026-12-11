//! OpenWrt / ImmortalWrt target host integration.
//!
//! This crate depends only on the foundation layer, `nyanpasu-paths`, and `nyanpasu-rpc-protocol`
//! (verified by `pnpm run lint:backend-boundaries`). It supplies:
//! - Redacted diagnostics bundle assembly (`diagnostics`)
//! - Static deny-by-default HTTP transport allowlist (`http_policy`)
//! - Rust typed `application.yaml` (rev 4) cold-boot seeder (`bootstrap`)
//! - No-`/etc/machine-id` persistent device identity (`device_identity`)
//! - UCI hostname/domain SAN collector (`san`)
//! - Strict final-artifact & outbound SSRF runtime policies (`runtime_policy`)

pub mod bootstrap;
pub mod device_identity;
pub mod diagnostics;
pub mod http_policy;
pub mod luci_policy;
pub mod rpcd;
pub mod rpcd_client;
pub mod runtime_policy;
pub mod san;
pub mod tproxy;
