//! UCI hostname / DHCP domain DNS SAN collector for OpenWrt TLS certificates.
//!
//! Reads `/etc/config/system` (`option hostname`) and `/etc/config/dhcp` (`option domain`) directly
//! without spawning `/sbin/uci`, combining them with an optional `announced_host` so renewed TLS
//! certificates and `HttpEndpoint::lan` automatically cover `<hostname>` and
//! `<hostname>.<dhcp_domain>`.

use std::net::IpAddr;

/// Parses an OpenWrt UCI file for the first `option <option_name> <value>` inside a section of
/// type `section_type` (e.g., `config system` + `option hostname 'OpenWrt'`).
#[must_use]
pub fn parse_uci_option(content: &str, section_type: &str, option_name: &str) -> Option<String> {
    let mut in_section = false;
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut tokens = line.split_whitespace();
        let Some(keyword) = tokens.next() else {
            continue;
        };
        match keyword {
            "config" => {
                let kind = tokens.next().unwrap_or_default().trim_matches(['\'', '"']);
                in_section = kind == section_type;
            }
            "option" if in_section => {
                let name = tokens.next().unwrap_or_default().trim_matches(['\'', '"']);
                if name == option_name {
                    let rest = line
                        .split_once(name)
                        .map(|(_, after)| after.trim())
                        .unwrap_or_default();
                    let val = strip_uci_quotes_and_comment(rest);
                    if !val.is_empty() {
                        return Some(val);
                    }
                }
            }
            _ => {}
        }
    }
    None
}

fn strip_uci_quotes_and_comment(raw: &str) -> String {
    let raw = raw.trim();
    if let Some(stripped) = raw.strip_prefix('\'')
        && let Some((inner, _)) = stripped.split_once('\'')
    {
        return inner.trim().to_owned();
    }
    if let Some(stripped) = raw.strip_prefix('"')
        && let Some((inner, _)) = stripped.split_once('"')
    {
        return inner.trim().to_owned();
    }
    raw.split('#').next().unwrap_or_default().trim().to_owned()
}

/// Validates a DNS name suitable for a TLS SAN (rejecting IP literals and invalid characters).
fn normalize_dns_name(raw: &str) -> Option<String> {
    let name = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if name.is_empty() || name.len() > 253 || name.parse::<IpAddr>().is_ok() {
        return None;
    }
    for label in name.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return None;
        }
    }
    Some(name)
}

/// Computes normalized DNS SANs from parsed UCI `hostname`, `dhcp_domain`, and optional
/// `announced_host`.
#[must_use]
pub fn build_openwrt_dns_names(
    hostname: Option<&str>,
    dhcp_domain: Option<&str>,
    announced_host: Option<&str>,
) -> Vec<String> {
    let mut names = Vec::new();
    let mut push_unique = |candidate: Option<String>| {
        if let Some(name) = candidate
            && !names.contains(&name)
        {
            names.push(name);
        }
    };

    if let Some(host) = hostname.and_then(normalize_dns_name) {
        push_unique(Some(host.clone()));
        if !host.contains('.') {
            if let Some(domain) = dhcp_domain.and_then(normalize_dns_name) {
                push_unique(normalize_dns_name(&format!("{host}.{domain}")));
            }
            push_unique(normalize_dns_name(&format!("{host}.local")));
        }
    }
    if let Some(announced) = announced_host.and_then(normalize_dns_name) {
        push_unique(Some(announced));
    }
    names
}

/// Reads `/etc/config/system` and `/etc/config/dhcp` on an OpenWrt host and returns extra DNS SANs.
#[must_use]
pub fn collect_openwrt_dns_names(announced_host: Option<&str>) -> Vec<String> {
    let hostname = std::fs::read_to_string("/etc/config/system")
        .ok()
        .and_then(|text| parse_uci_option(&text, "system", "hostname"));
    let domain = std::fs::read_to_string("/etc/config/dhcp")
        .ok()
        .and_then(|text| parse_uci_option(&text, "dnsmasq", "domain"));
    build_openwrt_dns_names(hostname.as_deref(), domain.as_deref(), announced_host)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_uci_hostname_and_dhcp_domain_into_dns_sans() {
        let system_uci = r#"
config system
	option hostname 'ImmortalWrt'
	option timezone 'UTC'
"#;
        let dhcp_uci = r#"
config dnsmasq
	option domainneeded '1'
	option local '/lan/'
	option domain 'lan'
"#;
        let hostname = parse_uci_option(system_uci, "system", "hostname");
        let domain = parse_uci_option(dhcp_uci, "dnsmasq", "domain");
        assert_eq!(hostname.as_deref(), Some("ImmortalWrt"));
        assert_eq!(domain.as_deref(), Some("lan"));

        let sans = build_openwrt_dns_names(
            hostname.as_deref(),
            domain.as_deref(),
            Some("router.home.arpa"),
        );
        assert_eq!(
            sans,
            vec![
                "immortalwrt",
                "immortalwrt.lan",
                "immortalwrt.local",
                "router.home.arpa",
            ]
        );
    }

    #[test]
    fn rejects_ip_literals_and_malformed_dns_names() {
        let sans = build_openwrt_dns_names(
            Some("192.168.1.1"),
            Some("bad..domain"),
            Some("valid-router.lan."),
        );
        assert_eq!(sans, vec!["valid-router.lan"]);
    }
}
