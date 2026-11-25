//! OpenWrt DNS capture helpers: Mode B (Mihomo managed DNS + `.lan`/PTR local fallback) and
//! optional Mode A (multi-instance `/tmp/dnsmasq.<cfgid>.d` RAM fragments, zero Flash/UCI edits).

use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};

use super::config::OpenWrtTransparentConfig;

/// Filename written inside each active `/tmp/dnsmasq.<cfgid>.d/` directory in optional Mode A.
pub const DNSMASQ_RAM_FRAGMENT_NAME: &str = "99-nyanpasu.conf";

/// Builds the managed Mihomo `dns` configuration fragment for Mode B (`nftables` port-53 hijack).
///
/// Key invariants (design §6.2):
/// - `listen` is `0.0.0.0:<port>` (or `[::]:<port>` when IPv6 is enabled) because `nftables`
///   `prerouting redirect` rewrites dst to the ingress interface's primary address (e.g. `br-lan`),
///   NOT `127.0.0.1`.
/// - `fake-ip-filter` includes `"*"`, `"+.lan"`, and `"+.<dhcp_domain>"` so local hostnames never
///   receive Fake-IPs.
/// - `nameserver-policy` forwards `.lan`, `<dhcp_domain>`, `in-addr.arpa`, and `ip6.arpa` to local
///   `dnsmasq` (`127.0.0.1:53`) without routing loops (router output bypasses `prerouting`).
#[must_use]
pub fn build_mode_b_mihomo_dns_patch(config: &OpenWrtTransparentConfig) -> Value {
    let listen = if config.ipv6_enabled {
        format!("[::]:{}", config.dns_listen_port)
    } else {
        format!("0.0.0.0:{}", config.dns_listen_port)
    };

    let mut fake_ip_filter = vec!["*".to_owned(), "+.lan".to_owned(), "+.local".to_owned()];
    let mut policy = Map::new();
    let local_dns = json!(["127.0.0.1:53"]);
    policy.insert("+.lan".to_owned(), local_dns.clone());
    policy.insert("+.in-addr.arpa".to_owned(), local_dns.clone());
    policy.insert("+.ip6.arpa".to_owned(), local_dns.clone());

    if let Some(domain) = config.dhcp_domain.as_deref().map(str::trim) {
        let normalized = domain.trim_matches('.').to_ascii_lowercase();
        if !normalized.is_empty() && normalized != "lan" {
            let suffix = format!("+.{normalized}");
            if !fake_ip_filter.contains(&suffix) {
                fake_ip_filter.push(suffix.clone());
            }
            policy.insert(suffix, local_dns);
        }
    }

    json!({
        "enable": true,
        "ipv6": config.ipv6_enabled,
        "listen": listen,
        "enhanced-mode": "fake-ip",
        "fake-ip-range": config.fake_ip_v4.trunc().to_string(),
        "fake-ip-filter": fake_ip_filter,
        "nameserver-policy": Value::Object(policy),
    })
}

/// Renders the Mode A (`dnsmasq` RAM fragment) configuration contents.
///
/// Never modifies `/etc/config/dhcp` or sets `localuse=1` (prevents router self-DNS deadlock).
#[must_use]
pub fn render_mode_a_dnsmasq_fragment(dns_listen_port: u16, fake_ip_mode: bool) -> String {
    let mut out = format!(
        "# Managed dynamically by nyanpasu-netd in RAM; never commit to UCI/Flash.\n\
         no-resolv\n\
         server=127.0.0.1#{dns_listen_port}\n"
    );
    if fake_ip_mode {
        out.push_str("cache-size=0\n");
    }
    out
}

/// Discovers active OpenWrt multi-instance dnsmasq confdir paths (`/tmp/dnsmasq.<cfgid>.d`).
#[must_use]
pub fn discover_dnsmasq_ram_dirs(tmp_root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(tmp_root) else {
        return Vec::new();
    };
    let mut dirs = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name.starts_with("dnsmasq.") && name.ends_with(".d") && entry.path().is_dir() {
            dirs.push(entry.path());
        }
    }
    dirs.sort();
    dirs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_b_dns_patch_binds_wildcard_and_routes_local_and_ptr_to_local_dnsmasq() {
        let mut cfg = OpenWrtTransparentConfig {
            dhcp_domain: Some("home.arpa".into()),
            ..OpenWrtTransparentConfig::default()
        };
        let v4 = build_mode_b_mihomo_dns_patch(&cfg);
        assert_eq!(v4["listen"], "0.0.0.0:1053");
        assert_eq!(v4["nameserver-policy"]["+.lan"], json!(["127.0.0.1:53"]));
        assert_eq!(
            v4["nameserver-policy"]["+.home.arpa"],
            json!(["127.0.0.1:53"])
        );
        assert_eq!(
            v4["nameserver-policy"]["+.in-addr.arpa"],
            json!(["127.0.0.1:53"])
        );

        cfg.ipv6_enabled = true;
        let v6 = build_mode_b_mihomo_dns_patch(&cfg);
        assert_eq!(v6["listen"], "[::]:1053");
    }

    #[test]
    fn mode_a_fragment_and_multi_instance_discovery_stay_in_ram() {
        let frag = render_mode_a_dnsmasq_fragment(1053, true);
        assert!(frag.contains("server=127.0.0.1#1053"));
        assert!(frag.contains("cache-size=0"));
        assert!(!frag.contains("localuse"));

        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("dnsmasq.cfg01411c.d")).unwrap();
        std::fs::create_dir(dir.path().join("dnsmasq.guest.d")).unwrap();
        std::fs::create_dir(dir.path().join("other")).unwrap();
        let found = discover_dnsmasq_ram_dirs(dir.path());
        assert_eq!(found.len(), 2);
    }
}
