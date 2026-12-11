use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

use axum::{Json, Router, extract::Query, routing::get};
use nyanpasu_contracts::node_probe::{
    EntryAddressResolutionSource, EntryIpScope, IpAddressFamily, MockNodeEntryResolver,
    NodeEntryResolveError, NodeEntryResolver, NodeProbeData, NodeProbeFailureCode, NodeProbeKind,
    NodeProbeOutcome, NodeProbeUnsupportedReason,
};
use serde::Deserialize;
use tokio::sync::{Notify, watch};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::actor_v2::{
    CoreClient,
    test_support::{endpoint, server},
};

use super::{EntryProbeTarget, NodeProbeClient};

#[derive(Deserialize)]
struct DnsParams {
    name: String,
    #[serde(rename = "type")]
    record_type: String,
}

async fn spawn_test_probe_client(
    core_api: CoreClient,
    resolver: Arc<dyn NodeEntryResolver>,
) -> (NodeProbeClient, CancellationToken, TaskTracker) {
    let (_, geo_rx) = watch::channel(None);
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let client = NodeProbeClient::spawn(core_api, resolver, geo_rx, shutdown.clone(), &tasks)
        .await
        .expect("node probe client should spawn");
    (client, shutdown, tasks)
}

#[tokio::test]
async fn resolves_ip_literal_without_dns_or_doh() {
    let (core_api, _) = crate::actor_v2::test_support::test_v2_clients().await;
    let mut resolver = MockNodeEntryResolver::new();
    resolver.expect_resolve_doh().times(0);
    let (client, _shutdown, _tasks) = spawn_test_probe_client(core_api, Arc::new(resolver)).await;

    let entry = client
        .run_probe(
            "rev-1".into(),
            "SG-01".into(),
            NodeProbeKind::EntryAddress,
            false,
            EntryProbeTarget::Endpoint {
                host: "1.1.1.1".into(),
                port: Some(443),
            },
        )
        .await
        .unwrap();

    match entry.outcome {
        NodeProbeOutcome::Ready {
            data:
                NodeProbeData::EntryAddress {
                    host,
                    port,
                    source,
                    addresses,
                },
            ..
        } => {
            assert_eq!(host, "1.1.1.1");
            assert_eq!(port, Some(443));
            assert_eq!(source, EntryAddressResolutionSource::Literal);
            assert_eq!(addresses.len(), 1);
            assert_eq!(addresses[0].address, IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1)));
            assert_eq!(addresses[0].family, IpAddressFamily::Ipv4);
            assert_eq!(addresses[0].scope, EntryIpScope::Public);
        }
        other => panic!("unexpected outcome: {other:?}"),
    }
}

#[tokio::test]
async fn prefers_core_dns_and_filters_fake_ips() {
    let router = Router::new().route(
        "/dns/query",
        get(|Query(params): Query<DnsParams>| async move {
            let answer = match params.record_type.as_str() {
                "A" => serde_json::json!([
                    {"name": params.name, "type": 1, "TTL": 60, "data": "198.18.0.10"},
                    {"name": params.name, "type": 1, "TTL": 60, "data": "203.0.113.5"},
                ]),
                "AAAA" => serde_json::json!([
                    {"name": params.name, "type": 28, "TTL": 60, "data": "2001:db8::5"},
                ]),
                _ => serde_json::json!([]),
            };
            Json(serde_json::json!({
                "Status": 0,
                "Question": [],
                "TC": false,
                "RD": true,
                "RA": true,
                "AD": false,
                "CD": false,
                "Answer": answer,
            }))
        }),
    );
    let (url, server_handle) = server(router).await;
    let core_api = CoreClient::spawn(endpoint(url)).await.unwrap();
    let mut resolver = MockNodeEntryResolver::new();
    resolver.expect_resolve_doh().times(0);

    let (client, _shutdown, _tasks) = spawn_test_probe_client(core_api, Arc::new(resolver)).await;
    let entry = client
        .run_probe(
            "rev-1".into(),
            "JP-01".into(),
            NodeProbeKind::EntryAddress,
            false,
            EntryProbeTarget::Endpoint {
                host: "jp.example.com".into(),
                port: Some(443),
            },
        )
        .await
        .unwrap();

    match entry.outcome {
        NodeProbeOutcome::Ready {
            data: NodeProbeData::EntryAddress {
                source, addresses, ..
            },
            ..
        } => {
            assert_eq!(source, EntryAddressResolutionSource::CoreDns);
            let ips: Vec<IpAddr> = addresses.iter().map(|a| a.address).collect();
            assert_eq!(
                ips,
                vec![
                    IpAddr::V4(Ipv4Addr::new(203, 0, 113, 5)),
                    "2001:db8::5".parse::<IpAddr>().unwrap(),
                ]
            );
        }
        other => panic!("unexpected outcome: {other:?}"),
    }
    server_handle.abort();
}

#[tokio::test]
async fn falls_back_to_doh_when_core_dns_returns_only_fake_ip() {
    let router = Router::new().route(
        "/dns/query",
        get(|Query(params): Query<DnsParams>| async move {
            Json(serde_json::json!({
                "Status": 0,
                "Question": [],
                "TC": false,
                "RD": true,
                "RA": true,
                "AD": false,
                "CD": false,
                "Answer": [{"name": params.name, "type": 1, "TTL": 60, "data": "198.18.0.42"}],
            }))
        }),
    );
    let (url, server_handle) = server(router).await;
    let core_api = CoreClient::spawn(endpoint(url)).await.unwrap();
    let mut resolver = MockNodeEntryResolver::new();
    resolver
        .expect_resolve_doh()
        .times(1)
        .returning(|_| Ok(vec![IpAddr::V4(Ipv4Addr::new(198, 51, 100, 9))]));

    let (client, _shutdown, _tasks) = spawn_test_probe_client(core_api, Arc::new(resolver)).await;
    let entry = client
        .run_probe(
            "rev-1".into(),
            "HK-01".into(),
            NodeProbeKind::EntryAddress,
            false,
            EntryProbeTarget::Endpoint {
                host: "hk.example.com".into(),
                port: Some(8443),
            },
        )
        .await
        .unwrap();

    match entry.outcome {
        NodeProbeOutcome::Ready {
            data: NodeProbeData::EntryAddress {
                source, addresses, ..
            },
            ..
        } => {
            assert_eq!(source, EntryAddressResolutionSource::DirectDoh);
            assert_eq!(addresses.len(), 1);
            assert_eq!(
                addresses[0].address,
                IpAddr::V4(Ipv4Addr::new(198, 51, 100, 9))
            );
        }
        other => panic!("unexpected outcome: {other:?}"),
    }
    server_handle.abort();
}

struct BlockingResolver {
    calls: AtomicUsize,
    entered: Notify,
    release: Notify,
}

#[async_trait::async_trait]
impl NodeEntryResolver for BlockingResolver {
    async fn resolve_doh(&self, _host: &str) -> Result<Vec<IpAddr>, NodeEntryResolveError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        self.entered.notify_one();
        self.release.notified().await;
        Ok(vec![IpAddr::V6(Ipv6Addr::new(
            0x2606, 0x4700, 0x4700, 0, 0, 0, 0, 0x1111,
        ))])
    }
}

#[tokio::test]
async fn deduplicates_concurrent_probes_and_invalidates_on_revision_change() {
    let (core_api, _) = crate::actor_v2::test_support::test_v2_clients().await;
    let resolver = Arc::new(BlockingResolver {
        calls: AtomicUsize::new(0),
        entered: Notify::new(),
        release: Notify::new(),
    });
    let (client, _shutdown, _tasks) = spawn_test_probe_client(core_api, resolver.clone()).await;

    let first = {
        let client = client.clone();
        tokio::spawn(async move {
            client
                .run_probe(
                    "rev-1".into(),
                    "US-01".into(),
                    NodeProbeKind::EntryAddress,
                    false,
                    EntryProbeTarget::Endpoint {
                        host: "us.example.com".into(),
                        port: Some(443),
                    },
                )
                .await
                .unwrap()
        })
    };

    resolver.entered.notified().await;

    let second = {
        let client = client.clone();
        tokio::spawn(async move {
            client
                .run_probe(
                    "rev-1".into(),
                    "US-01".into(),
                    NodeProbeKind::EntryAddress,
                    false,
                    EntryProbeTarget::Endpoint {
                        host: "us.example.com".into(),
                        port: Some(443),
                    },
                )
                .await
                .unwrap()
        })
    };

    tokio::task::yield_now().await;
    resolver.release.notify_one();

    let (a, b) = tokio::join!(first, second);
    assert_eq!(a.unwrap().outcome, b.unwrap().outcome);
    assert_eq!(resolver.calls.load(Ordering::SeqCst), 1);

    // Snapshot returns the cached entry for rev-1 and clears on rev-2.
    let snap1 = client.snapshot("rev-1".into(), None).await.unwrap();
    assert_eq!(snap1.entries.len(), 1);
    let snap2 = client.snapshot("rev-2".into(), None).await.unwrap();
    assert!(snap2.entries.is_empty());
}

#[tokio::test]
async fn reports_unsupported_for_reserved_probes_and_builtin_nodes() {
    let (core_api, _) = crate::actor_v2::test_support::test_v2_clients().await;
    let mut resolver = MockNodeEntryResolver::new();
    resolver.expect_resolve_doh().times(0);
    let (client, _shutdown, _tasks) = spawn_test_probe_client(core_api, Arc::new(resolver)).await;

    for kind in [
        NodeProbeKind::ExitAddress,
        NodeProbeKind::IpPurity,
        NodeProbeKind::ServiceConnectivity {
            service_id: "openai".into(),
        },
    ] {
        let entry = client
            .run_probe(
                "rev-1".into(),
                "SG-01".into(),
                kind,
                false,
                EntryProbeTarget::NotApplicable,
            )
            .await
            .unwrap();
        assert_eq!(
            entry.outcome,
            NodeProbeOutcome::Unsupported {
                reason: NodeProbeUnsupportedReason::NotImplementedYet
            }
        );
    }

    let builtin = client
        .run_probe(
            "rev-1".into(),
            "DIRECT".into(),
            NodeProbeKind::EntryAddress,
            false,
            EntryProbeTarget::NotApplicable,
        )
        .await
        .unwrap();
    assert_eq!(
        builtin.outcome,
        NodeProbeOutcome::Unsupported {
            reason: NodeProbeUnsupportedReason::NotApplicableToNode
        }
    );

    let failed_resolver = {
        let mut r = MockNodeEntryResolver::new();
        r.expect_resolve_doh()
            .returning(|host| Err(NodeEntryResolveError::NoAnswer { host: host.into() }));
        r
    };
    let (core_api2, _) = crate::actor_v2::test_support::test_v2_clients().await;
    let (client2, _, _) = spawn_test_probe_client(core_api2, Arc::new(failed_resolver)).await;
    let failed = client2
        .run_probe(
            "rev-1".into(),
            "DEAD-01".into(),
            NodeProbeKind::EntryAddress,
            false,
            EntryProbeTarget::Endpoint {
                host: "nonexistent.invalid".into(),
                port: Some(443),
            },
        )
        .await
        .unwrap();
    assert!(matches!(
        failed.outcome,
        NodeProbeOutcome::Failed {
            code: NodeProbeFailureCode::NoAddress,
            ..
        }
    ));
}
