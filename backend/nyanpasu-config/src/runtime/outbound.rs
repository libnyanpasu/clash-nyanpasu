//! Shared outbound URL and resolved-IP policy used across profile providers,
//! HTTP fetchers, and Mihomo delay-test dispatch.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use snafu::Snafu;
use url::{Host, Url};

/// Host outbound access policy for user-influenced URLs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum OutboundPolicy {
    /// Desktop default: allow any HTTP(S) host while still enforcing scheme and size caps.
    #[default]
    Unrestricted,
    /// Hardened / router mode: require public HTTP(S) destinations only and reject
    /// loopback, private, CGNAT, link-local, ULA, unspecified, multicast, broadcast,
    /// and local-only hostnames.
    PublicOnly,
}

#[derive(Debug, Clone, PartialEq, Eq, Snafu)]
#[snafu(visibility(pub))]
pub enum OutboundUrlError {
    #[snafu(display(
        "unsupported outbound URL scheme `{scheme}`; only http and https are allowed"
    ))]
    UnsupportedScheme { scheme: String },
    #[snafu(display("outbound URL must include a host"))]
    MissingHost,
    #[snafu(display("outbound URL host `{host}` is forbidden by public-only policy"))]
    ForbiddenHost { host: String },
    #[snafu(display("outbound URL IP `{ip}` is forbidden by public-only policy"))]
    ForbiddenIp { ip: IpAddr },
}

/// Returns `true` when `ip` is non-global / non-routable on the public Internet
/// (loopback, RFC1918 private, RFC6598 CGNAT, link-local, ULA, unspecified,
/// broadcast, multicast, benchmark, documentation, or IPv4-mapped private IPv6).
#[must_use]
pub fn is_forbidden_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_public_ipv4(v4),
        IpAddr::V6(v6) => is_forbidden_public_ipv6(v6),
    }
}

fn is_forbidden_public_ipv4(v4: Ipv4Addr) -> bool {
    let [a, b, c, _] = v4.octets();
    v4.is_private()
        || v4.is_loopback()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_documentation()
        || v4.is_unspecified()
        || v4.is_multicast()
        // 0.0.0.0/8 ("this network")
        || a == 0
        // 100.64.0.0/10 (RFC 6598 CGNAT / Tailscale)
        || (a == 100 && (64..=127).contains(&b))
        // 192.0.0.0/24 (IETF protocol assignments)
        || (a == 192 && b == 0 && c == 0)
        // 198.18.0.0/15 (benchmarking)
        || (a == 198 && (b == 18 || b == 19))
        // 240.0.0.0/4 (reserved / future use)
        || a >= 240
}

fn is_forbidden_public_ipv6(v6: Ipv6Addr) -> bool {
    if let Some(mapped) = v6.to_ipv4_mapped() {
        return is_forbidden_public_ipv4(mapped);
    }
    let segments = v6.segments();
    v6.is_loopback()
        || v6.is_unspecified()
        || v6.is_multicast()
        // fc00::/7 (Unique Local Addresses)
        || (segments[0] & 0xfe00) == 0xfc00
        // fe80::/10 (Link-local unicast)
        || (segments[0] & 0xffc0) == 0xfe80
        // fec0::/10 (Deprecated site-local)
        || (segments[0] & 0xffc0) == 0xfec0
        // 2001:db8::/32 (Documentation)
        || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64 well-known / local-use)
        || (segments[0] == 0x0064 && segments[1] == 0xff9b)
}

/// Returns `true` when `host` is a local-only name or literal non-public IP.
#[must_use]
pub fn is_forbidden_public_hostname(host: &str) -> bool {
    let trimmed = host.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        return true;
    }
    let unbracketed = trimmed
        .strip_prefix('[')
        .and_then(|inner| inner.strip_suffix(']'))
        .unwrap_or(trimmed);
    if let Ok(ip) = unbracketed.parse::<IpAddr>() {
        return is_forbidden_public_ip(ip);
    }
    let lower = unbracketed.to_ascii_lowercase();
    lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".lan")
        || lower.ends_with(".internal")
        || lower.ends_with(".home.arpa")
        || !lower.contains('.')
}

/// Validates a URL statically against `policy` before connecting or delegating to a core.
///
/// For `OutboundPolicy::PublicOnly`, callers performing direct network connections MUST
/// also validate every DNS-resolved IP address via [`is_forbidden_public_ip`].
pub fn validate_outbound_url(url: &Url, policy: OutboundPolicy) -> Result<(), OutboundUrlError> {
    let scheme = url.scheme();
    if scheme != "http" && scheme != "https" {
        return Err(OutboundUrlError::UnsupportedScheme {
            scheme: scheme.to_owned(),
        });
    }
    let Some(host) = url.host() else {
        return Err(OutboundUrlError::MissingHost);
    };
    if policy == OutboundPolicy::Unrestricted {
        return Ok(());
    }
    match host {
        Host::Ipv4(v4) => {
            let ip = IpAddr::V4(v4);
            if is_forbidden_public_ip(ip) {
                return Err(OutboundUrlError::ForbiddenIp { ip });
            }
        }
        Host::Ipv6(v6) => {
            let ip = IpAddr::V6(v6);
            if is_forbidden_public_ip(ip) {
                return Err(OutboundUrlError::ForbiddenIp { ip });
            }
        }
        Host::Domain(domain) => {
            if is_forbidden_public_hostname(domain) {
                return Err(OutboundUrlError::ForbiddenHost {
                    host: domain.to_owned(),
                });
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_only_rejects_private_loopback_cgnat_link_local_and_mapped_ips() {
        let forbidden = [
            "http://127.0.0.1/test",
            "http://127.0.0.2:8080/a",
            "http://10.0.0.1/sub",
            "http://172.16.0.1/sub",
            "http://192.168.1.1/sub",
            "http://100.64.0.1/sub",
            "http://169.254.169.254/latest/meta-data",
            "http://0.0.0.0/",
            "http://[::1]/",
            "http://[fc00::1]/",
            "http://[fd12:3456::1]/",
            "http://[fe80::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:192.168.1.1]/",
            "http://localhost/sub",
            "http://router.lan/sub",
            "http://nas.local/sub",
            "http://intranet/sub",
            "file:///etc/passwd",
        ];
        for raw in forbidden {
            let url = Url::parse(raw).unwrap();
            assert!(
                validate_outbound_url(&url, OutboundPolicy::PublicOnly).is_err(),
                "expected {raw} to be rejected"
            );
        }
    }

    #[test]
    fn public_only_allows_public_http_and_https_targets() {
        let allowed = [
            "https://example.com/sub.yaml",
            "http://www.gstatic.com/generate_204",
            "https://1.1.1.1/dns-query",
            "https://[2606:4700:4700::1111]/",
        ];
        for raw in allowed {
            let url = Url::parse(raw).unwrap();
            assert!(
                validate_outbound_url(&url, OutboundPolicy::PublicOnly).is_ok(),
                "expected {raw} to be allowed"
            );
        }
    }

    #[test]
    fn unrestricted_still_rejects_non_http_schemes() {
        let file_url = Url::parse("file:///etc/shadow").unwrap();
        assert!(matches!(
            validate_outbound_url(&file_url, OutboundPolicy::Unrestricted),
            Err(OutboundUrlError::UnsupportedScheme { .. })
        ));
        let local_url = Url::parse("http://127.0.0.1:8080/sub").unwrap();
        assert!(validate_outbound_url(&local_url, OutboundPolicy::Unrestricted).is_ok());
    }
}
