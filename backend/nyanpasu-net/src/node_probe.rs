//! Direct DoH adapter implementing [`nyanpasu_contracts::node_probe::NodeEntryResolver`].
//!
//! Bypasses system and self proxies so proxy server hostnames resolve to real
//! entry IP addresses instead of Fake-IPs (`198.18.0.0/15`).

use std::{net::IpAddr, sync::Arc, time::Duration};

use nyanpasu_contracts::node_probe::{NodeEntryResolveError, NodeEntryResolver};
use tokio::time::Instant;

use crate::direct_egress::{Family, doh};

/// Outer deadline for concurrent IPv4/IPv6 DoH entry resolution.
const ENTRY_RESOLVE_DEADLINE: Duration = Duration::from_secs(3);

/// Accepts usable entry IP addresses, including private/LAN addresses for
/// self-hosted proxy servers, while rejecting unspecified, multicast, and
/// broadcast addresses.
fn is_usable_entry_ip(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => !(v4.is_unspecified() || v4.is_multicast() || v4.is_broadcast()),
        IpAddr::V6(v6) => !(v6.is_unspecified() || v6.is_multicast()),
    }
}

/// Resolves proxy node server hostnames directly via DoH JSON endpoints,
/// bypassing system and self proxies and filtering out Fake-IP answers.
#[derive(Debug, Clone)]
pub struct NetworkNodeEntryResolver {
    http: Option<reqwest::Client>,
    doh_endpoints: Arc<[String]>,
}

impl Default for NetworkNodeEntryResolver {
    fn default() -> Self {
        Self {
            http: doh::build_direct_http_client(),
            doh_endpoints: Arc::from(doh::DEFAULT_DOH_ENDPOINTS.map(str::to_owned)),
        }
    }
}

impl NetworkNodeEntryResolver {
    #[cfg(test)]
    pub(crate) fn with_endpoints(endpoints: Vec<String>) -> Self {
        Self {
            http: doh::build_direct_http_client(),
            doh_endpoints: Arc::from(endpoints),
        }
    }
}

#[async_trait::async_trait]
impl NodeEntryResolver for NetworkNodeEntryResolver {
    async fn resolve_doh(&self, host: &str) -> Result<Vec<IpAddr>, NodeEntryResolveError> {
        let Some(client) = self.http.as_ref() else {
            return Err(NodeEntryResolveError::ClientUnavailable);
        };

        let deadline = Instant::now() + ENTRY_RESOLVE_DEADLINE;
        let (ipv4, ipv6) = tokio::join!(
            doh::resolve_doh_ips(
                client,
                &self.doh_endpoints,
                host,
                Family::Ipv4,
                is_usable_entry_ip,
                deadline,
            ),
            doh::resolve_doh_ips(
                client,
                &self.doh_endpoints,
                host,
                Family::Ipv6,
                is_usable_entry_ip,
                deadline,
            ),
        );

        let mut addresses = Vec::with_capacity(ipv4.len() + ipv6.len());
        for ip in ipv4.into_iter().chain(ipv6) {
            if !addresses.contains(&ip) {
                addresses.push(ip);
            }
        }

        if addresses.is_empty() {
            return Err(NodeEntryResolveError::NoAnswer {
                host: host.to_owned(),
            });
        }

        Ok(addresses)
    }
}

#[cfg(test)]
mod tests {
    use std::{
        collections::HashMap,
        net::{IpAddr, Ipv4Addr, Ipv6Addr},
        sync::Arc,
    };

    use axum::{Router, extract::Query, routing::get};
    use nyanpasu_contracts::node_probe::{NodeEntryResolveError, NodeEntryResolver as _};
    use tokio::net::TcpListener;

    use super::{NetworkNodeEntryResolver, is_usable_entry_ip};

    async fn serve_doh(
        a_answers: Vec<serde_json::Value>,
        aaaa_answers: Vec<serde_json::Value>,
    ) -> String {
        let a_answers = Arc::new(a_answers);
        let aaaa_answers = Arc::new(aaaa_answers);
        let router = Router::new().route(
            "/resolve",
            get(move |Query(params): Query<HashMap<String, String>>| {
                let a = Arc::clone(&a_answers);
                let aaaa = Arc::clone(&aaaa_answers);
                async move {
                    let answer = match params.get("type").map(String::as_str) {
                        Some("A") => (*a).clone(),
                        Some("AAAA") => (*aaaa).clone(),
                        _ => Vec::new(),
                    };
                    axum::Json(serde_json::json!({
                        "Status": 0,
                        "Answer": answer,
                    }))
                }
            }),
        );

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/resolve", listener.local_addr().unwrap());
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        endpoint
    }

    #[test]
    fn destination_filter_accepts_public_and_private_and_rejects_unusable() {
        // Accepted: public and private/LAN addresses (both IPv4 and IPv6).
        assert!(is_usable_entry_ip(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1))));
        assert!(is_usable_entry_ip(IpAddr::V4(Ipv4Addr::new(10, 0, 0, 1))));
        assert!(is_usable_entry_ip(IpAddr::V4(Ipv4Addr::new(172, 16, 0, 1))));
        assert!(is_usable_entry_ip(IpAddr::V4(Ipv4Addr::new(
            192, 168, 1, 10
        ))));
        assert!(is_usable_entry_ip(IpAddr::V4(Ipv4Addr::new(100, 64, 0, 1))));
        assert!(is_usable_entry_ip(IpAddr::V4(Ipv4Addr::LOCALHOST)));
        assert!(is_usable_entry_ip("2606:4700:4700::1111".parse().unwrap()));
        assert!(is_usable_entry_ip("fd00::1".parse().unwrap()));
        assert!(is_usable_entry_ip(IpAddr::V6(Ipv6Addr::LOCALHOST)));

        // Rejected: unspecified, multicast, broadcast (including IPv4-mapped IPv6).
        assert!(!is_usable_entry_ip(IpAddr::V4(Ipv4Addr::UNSPECIFIED)));
        assert!(!is_usable_entry_ip(IpAddr::V6(Ipv6Addr::UNSPECIFIED)));
        assert!(!is_usable_entry_ip(IpAddr::V4(Ipv4Addr::BROADCAST)));
        assert!(!is_usable_entry_ip(IpAddr::V4(Ipv4Addr::new(224, 0, 0, 1))));
        assert!(!is_usable_entry_ip("ff02::1".parse().unwrap()));
        assert!(!is_usable_entry_ip("::ffff:0.0.0.0".parse().unwrap()));
        assert!(!is_usable_entry_ip("::ffff:224.0.0.1".parse().unwrap()));
        assert!(!is_usable_entry_ip(
            "::ffff:255.255.255.255".parse().unwrap()
        ));
    }

    #[tokio::test]
    async fn resolves_ipv4_and_ipv6_and_deduplicates_preserving_order() {
        let endpoint = serve_doh(
            vec![
                serde_json::json!({ "type": 1, "data": "93.184.216.34" }),
                serde_json::json!({ "type": 1, "data": "93.184.216.34" }),
                serde_json::json!({ "type": 1, "data": "192.168.1.50" }),
            ],
            vec![
                serde_json::json!({ "type": 28, "data": "2606:2800:220:1:248:1893:25c8:1946" }),
                serde_json::json!({ "type": 28, "data": "2606:2800:220:1:248:1893:25c8:1946" }),
                serde_json::json!({ "type": 28, "data": "fd00::42" }),
            ],
        )
        .await;

        let resolver = NetworkNodeEntryResolver::with_endpoints(vec![endpoint]);
        let addresses = resolver.resolve_doh("node.example.com").await.unwrap();

        assert_eq!(
            addresses,
            vec![
                "93.184.216.34".parse::<IpAddr>().unwrap(),
                "192.168.1.50".parse::<IpAddr>().unwrap(),
                "2606:2800:220:1:248:1893:25c8:1946"
                    .parse::<IpAddr>()
                    .unwrap(),
                "fd00::42".parse::<IpAddr>().unwrap(),
            ]
        );
    }

    #[tokio::test]
    async fn filters_out_fake_ips_while_keeping_real_ips() {
        let endpoint = serve_doh(
            vec![
                serde_json::json!({ "type": 1, "data": "198.18.0.5" }),
                serde_json::json!({ "type": 1, "data": "203.0.113.10" }),
            ],
            vec![
                serde_json::json!({ "type": 28, "data": "::ffff:198.18.0.5" }),
                serde_json::json!({ "type": 28, "data": "2001:db8::1" }),
            ],
        )
        .await;

        let resolver = NetworkNodeEntryResolver::with_endpoints(vec![endpoint]);
        let addresses = resolver.resolve_doh("proxy.example.com").await.unwrap();

        assert_eq!(
            addresses,
            vec![
                "203.0.113.10".parse::<IpAddr>().unwrap(),
                "2001:db8::1".parse::<IpAddr>().unwrap(),
            ]
        );
    }

    #[tokio::test]
    async fn returns_no_answer_when_only_fake_ips_or_empty_answers_are_returned() {
        let fake_only_endpoint = serve_doh(
            vec![serde_json::json!({ "type": 1, "data": "198.18.0.5" })],
            vec![serde_json::json!({ "type": 28, "data": "::ffff:198.18.0.5" })],
        )
        .await;
        let fake_only_resolver = NetworkNodeEntryResolver::with_endpoints(vec![fake_only_endpoint]);
        let fake_err = fake_only_resolver
            .resolve_doh("fake.example.com")
            .await
            .unwrap_err();
        assert_eq!(
            fake_err,
            NodeEntryResolveError::NoAnswer {
                host: "fake.example.com".to_owned(),
            }
        );

        let empty_endpoint = serve_doh(Vec::new(), Vec::new()).await;
        let empty_resolver = NetworkNodeEntryResolver::with_endpoints(vec![empty_endpoint]);
        let empty_err = empty_resolver
            .resolve_doh("empty.example.com")
            .await
            .unwrap_err();
        assert_eq!(
            empty_err,
            NodeEntryResolveError::NoAnswer {
                host: "empty.example.com".to_owned(),
            }
        );
    }

    #[tokio::test]
    async fn returns_client_unavailable_when_http_client_is_missing() {
        let resolver = NetworkNodeEntryResolver {
            http: None,
            doh_endpoints: Arc::from([]),
        };
        let err = resolver.resolve_doh("node.example.com").await.unwrap_err();
        assert_eq!(err, NodeEntryResolveError::ClientUnavailable);
    }
}
