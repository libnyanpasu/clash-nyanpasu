//! Actor-owned proxy node probe scheduler and revision-keyed result cache.
//!
//! `NodeProbeActor` owns mutable probe results, coalesces concurrent requests
//! for the same `(node, probe)` pair, invalidates stale results when the active
//! runtime revision changes, and tracks in-flight probe tasks through the
//! injected `TaskTracker` and `CancellationToken`.

use std::{
    collections::{HashMap, HashSet},
    net::IpAddr,
    sync::Arc,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use clash_api::{DnsQuery, DnsRecordType, DnsResponse};
use nyanpasu_contracts::node_probe::{
    EntryAddressResolutionSource, EntryIpScope, IpAddressFamily, NodeEntryResolveError,
    NodeEntryResolver, NodeProbeData, NodeProbeEntry, NodeProbeFailureCode, NodeProbeKind,
    NodeProbeOutcome, NodeProbeSnapshot, NodeProbeUnsupportedReason, ResolvedEntryAddress,
};
use nyanpasu_geodata::IpIndex;
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use tokio::sync::watch;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::{actor_v2::CoreClient, client::traffic_frames::geo::CountryLookup};

type ProbeKey = (String, NodeProbeKind);

/// Entry-endpoint metadata supplied by the facade before invoking `EntryAddress`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum EntryProbeTarget {
    Endpoint { host: String, port: Option<u16> },
    NotApplicable,
    MissingConfig,
}

#[derive(Debug, snafu::Snafu)]
pub enum NodeProbeError {
    #[snafu(display("failed to spawn node probe actor"))]
    SpawnActor { source: ractor::SpawnErr },
    #[snafu(display("node probe owner is unavailable"))]
    Unavailable,
    #[snafu(display("node probe owner is shutting down"))]
    ShuttingDown,
}

pub(super) enum Message {
    GetSnapshot {
        revision: String,
        names: Option<Vec<String>>,
        reply: RpcReplyPort<NodeProbeSnapshot>,
    },
    Run {
        revision: String,
        node: String,
        probe: NodeProbeKind,
        force: bool,
        target: EntryProbeTarget,
        reply: RpcReplyPort<Result<NodeProbeEntry, NodeProbeError>>,
    },
    Completed {
        revision: String,
        key: ProbeKey,
        entry: NodeProbeEntry,
    },
}

pub(super) struct Args {
    pub(super) core_api: CoreClient,
    pub(super) entry_resolver: Arc<dyn NodeEntryResolver>,
    pub(super) geo_index: watch::Receiver<Option<Arc<IpIndex>>>,
    pub(super) shutdown: CancellationToken,
    pub(super) tasks: TaskTracker,
}

pub(super) struct State {
    core_api: CoreClient,
    entry_resolver: Arc<dyn NodeEntryResolver>,
    geo_index: watch::Receiver<Option<Arc<IpIndex>>>,
    revision: String,
    entries: HashMap<ProbeKey, NodeProbeEntry>,
    in_flight: HashMap<ProbeKey, Vec<RpcReplyPort<Result<NodeProbeEntry, NodeProbeError>>>>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
}

pub(super) struct NodeProbeActor;

impl Actor for NodeProbeActor {
    type Msg = Message;
    type State = State;
    type Arguments = Args;

    async fn pre_start(
        &self,
        _myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        Ok(State {
            core_api: args.core_api,
            entry_resolver: args.entry_resolver,
            geo_index: args.geo_index,
            revision: String::new(),
            entries: HashMap::new(),
            in_flight: HashMap::new(),
            shutdown: args.shutdown,
            tasks: args.tasks,
        })
    }

    async fn handle(
        &self,
        myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            Message::GetSnapshot {
                revision,
                names,
                reply,
            } => {
                if state.revision != revision {
                    state.entries.clear();
                    state.revision.clone_from(&revision);
                }
                let filter: Option<HashSet<&str>> = names
                    .as_ref()
                    .map(|list| list.iter().map(String::as_str).collect());
                let mut entries: Vec<NodeProbeEntry> = state
                    .entries
                    .values()
                    .filter(|entry| {
                        filter
                            .as_ref()
                            .is_none_or(|allowed| allowed.contains(entry.node.as_str()))
                    })
                    .cloned()
                    .collect();
                entries.sort_by(|a, b| {
                    a.node
                        .cmp(&b.node)
                        .then_with(|| probe_sort_key(&a.probe).cmp(&probe_sort_key(&b.probe)))
                });
                let _ = reply.send(NodeProbeSnapshot { revision, entries });
            }
            Message::Run {
                revision,
                node,
                probe,
                force,
                target,
                reply,
            } => {
                if state.shutdown.is_cancelled() {
                    let _ = reply.send(Err(NodeProbeError::ShuttingDown));
                    return Ok(());
                }
                if state.revision != revision {
                    state.entries.clear();
                    state.revision.clone_from(&revision);
                }

                // Reserved future probe kinds answer deterministically without polluting cache.
                if !matches!(probe, NodeProbeKind::EntryAddress) {
                    let _ = reply.send(Ok(NodeProbeEntry {
                        node,
                        probe,
                        checked_at_ms: now_unix_ms(),
                        outcome: NodeProbeOutcome::Unsupported {
                            reason: NodeProbeUnsupportedReason::NotImplementedYet,
                        },
                    }));
                    return Ok(());
                }

                let key = (node.clone(), probe.clone());
                if !force && let Some(cached) = state.entries.get(&key) {
                    let _ = reply.send(Ok(cached.clone()));
                    return Ok(());
                }

                if let Some(waiters) = state.in_flight.get_mut(&key) {
                    waiters.push(reply);
                    return Ok(());
                }

                match target {
                    EntryProbeTarget::NotApplicable => {
                        let entry = NodeProbeEntry {
                            node,
                            probe,
                            checked_at_ms: now_unix_ms(),
                            outcome: NodeProbeOutcome::Unsupported {
                                reason: NodeProbeUnsupportedReason::NotApplicableToNode,
                            },
                        };
                        state.entries.insert(key, entry.clone());
                        let _ = reply.send(Ok(entry));
                    }
                    EntryProbeTarget::MissingConfig => {
                        // Do not cache missing config: provider files may become readable later.
                        let entry = NodeProbeEntry {
                            node,
                            probe,
                            checked_at_ms: now_unix_ms(),
                            outcome: NodeProbeOutcome::Unsupported {
                                reason: NodeProbeUnsupportedReason::MissingNodeConfig,
                            },
                        };
                        let _ = reply.send(Ok(entry));
                    }
                    EntryProbeTarget::Endpoint { host, port } => {
                        state.in_flight.insert(key.clone(), vec![reply]);
                        let core_api = state.core_api.clone();
                        let entry_resolver = Arc::clone(&state.entry_resolver);
                        let geo_index = state.geo_index.clone();
                        let actor = myself.clone();
                        state.tasks.spawn(async move {
                            let outcome = probe_entry_address(
                                &core_api,
                                entry_resolver.as_ref(),
                                &geo_index,
                                host,
                                port,
                            )
                            .await;
                            let entry = NodeProbeEntry {
                                node: key.0.clone(),
                                probe: key.1.clone(),
                                checked_at_ms: now_unix_ms(),
                                outcome,
                            };
                            let _ = actor.cast(Message::Completed {
                                revision,
                                key,
                                entry,
                            });
                        });
                    }
                }
            }
            Message::Completed {
                revision,
                key,
                entry,
            } => {
                if revision == state.revision {
                    state.entries.insert(key.clone(), entry.clone());
                }
                if let Some(waiters) = state.in_flight.remove(&key) {
                    for waiter in waiters {
                        let _ = waiter.send(Ok(entry.clone()));
                    }
                }
            }
        }
        Ok(())
    }

    async fn post_stop(
        &self,
        _myself: ActorRef<Self::Msg>,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        for (_, waiters) in state.in_flight.drain() {
            for waiter in waiters {
                let _ = waiter.send(Err(NodeProbeError::ShuttingDown));
            }
        }
        Ok(())
    }
}

async fn probe_entry_address(
    core_api: &CoreClient,
    entry_resolver: &dyn NodeEntryResolver,
    geo_index: &watch::Receiver<Option<Arc<IpIndex>>>,
    host: String,
    port: Option<u16>,
) -> NodeProbeOutcome {
    let started = Instant::now();

    if let Ok(ip) = host.parse::<IpAddr>() {
        let addresses = annotate_addresses(vec![ip], geo_index);
        return NodeProbeOutcome::Ready {
            data: NodeProbeData::EntryAddress {
                host,
                port,
                source: EntryAddressResolutionSource::Literal,
                addresses,
            },
            duration_ms: started.elapsed().as_millis() as u64,
        };
    }

    let core_ips = resolve_via_core_dns(core_api, &host).await;
    if !core_ips.is_empty() {
        let addresses = annotate_addresses(core_ips, geo_index);
        return NodeProbeOutcome::Ready {
            data: NodeProbeData::EntryAddress {
                host,
                port,
                source: EntryAddressResolutionSource::CoreDns,
                addresses,
            },
            duration_ms: started.elapsed().as_millis() as u64,
        };
    }

    match entry_resolver.resolve_doh(&host).await {
        Ok(ips) => {
            let usable = filter_usable_ips(ips);
            if usable.is_empty() {
                NodeProbeOutcome::Failed {
                    code: NodeProbeFailureCode::NoAddress,
                    message: format!("no usable IP address resolved for {host}"),
                }
            } else {
                let addresses = annotate_addresses(usable, geo_index);
                NodeProbeOutcome::Ready {
                    data: NodeProbeData::EntryAddress {
                        host,
                        port,
                        source: EntryAddressResolutionSource::DirectDoh,
                        addresses,
                    },
                    duration_ms: started.elapsed().as_millis() as u64,
                }
            }
        }
        Err(NodeEntryResolveError::NoAnswer { .. }) => NodeProbeOutcome::Failed {
            code: NodeProbeFailureCode::NoAddress,
            message: format!("no usable DNS answer was returned for {host}"),
        },
        Err(NodeEntryResolveError::ClientUnavailable) => NodeProbeOutcome::Failed {
            code: NodeProbeFailureCode::DnsFailed,
            message: "direct DoH fallback client is unavailable".to_owned(),
        },
    }
}

async fn resolve_via_core_dns(core_api: &CoreClient, host: &str) -> Vec<IpAddr> {
    let Ok(api) = core_api.api_client().await else {
        return Vec::new();
    };
    let (Ok(q_a), Ok(q_aaaa)) = (
        DnsQuery::new(host, DnsRecordType::a()),
        DnsQuery::new(host, DnsRecordType::aaaa()),
    ) else {
        return Vec::new();
    };

    let (res_a, res_aaaa) = tokio::join!(api.dns_query(&q_a), api.dns_query(&q_aaaa));

    let mut ips = Vec::new();
    if let Ok(response) = res_a {
        collect_dns_response_ips(&response, 1, &mut ips);
    }
    if let Ok(response) = res_aaaa {
        collect_dns_response_ips(&response, 28, &mut ips);
    }
    filter_usable_ips(ips)
}

fn collect_dns_response_ips(response: &DnsResponse, expected_rr_type: u16, out: &mut Vec<IpAddr>) {
    if response.status != 0 {
        return;
    }
    let Some(answers) = response.answer.as_ref() else {
        return;
    };
    for record in answers {
        if record.record_type != expected_rr_type {
            continue;
        }
        if let Ok(ip) = record.data.trim().parse::<IpAddr>() {
            out.push(ip);
        }
    }
}

fn is_fake_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            a == 198 && (b & 0xfe) == 18
        }
        IpAddr::V6(v6) => v6.to_ipv4_mapped().is_some_and(|v4| is_fake_ip(v4.into())),
    }
}

fn is_usable_entry_ip(ip: IpAddr) -> bool {
    if is_fake_ip(ip) {
        return false;
    }
    match ip.to_canonical() {
        IpAddr::V4(v4) => !(v4.is_unspecified() || v4.is_multicast() || v4.is_broadcast()),
        IpAddr::V6(v6) => !(v6.is_unspecified() || v6.is_multicast()),
    }
}

fn filter_usable_ips(ips: Vec<IpAddr>) -> Vec<IpAddr> {
    let mut out = Vec::new();
    for ip in ips {
        if is_usable_entry_ip(ip) && !out.contains(&ip) {
            out.push(ip);
        }
    }
    out
}

fn annotate_addresses(
    ips: Vec<IpAddr>,
    geo_index: &watch::Receiver<Option<Arc<IpIndex>>>,
) -> Vec<ResolvedEntryAddress> {
    let index = geo_index.borrow().clone();
    ips.into_iter()
        .map(|address| {
            let scope = EntryIpScope::classify(address);
            let country = (scope == EntryIpScope::Public)
                .then(|| index.as_deref().and_then(|db| db.country(address)))
                .flatten();
            ResolvedEntryAddress {
                address,
                family: IpAddressFamily::of(address),
                scope,
                country,
            }
        })
        .collect()
}

fn probe_sort_key(probe: &NodeProbeKind) -> (u8, &str) {
    match probe {
        NodeProbeKind::EntryAddress => (0, ""),
        NodeProbeKind::ExitAddress => (1, ""),
        NodeProbeKind::IpPurity => (2, ""),
        NodeProbeKind::ServiceConnectivity { service_id } => (3, service_id.as_str()),
    }
}

fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}
