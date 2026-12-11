//! OpenWrt transparent proxy and DNS capture domain logic (M4a + M4b).
//!
//! Pure configuration, conflict detection, `table inet nyanpasu` nftables rendering,
//! Mode B (`nftables` 53 hijack + Mihomo managed DNS) and optional Mode A (`dnsmasq`
//! RAM fragments), plus the lean privileged `nyanpasu-netd` execution helper (M4-A2).

pub mod config;
pub mod conflicts;
pub mod dns;
pub mod netd;
pub mod nft;
