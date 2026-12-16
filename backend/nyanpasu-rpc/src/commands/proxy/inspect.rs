//! Proxy node inspection and extensible diagnostic probing.
//!
//! `inspect_proxy_node` reads redacted protocol configuration from the active
//! runtime profile or provider files, so it is marked `sensitive`. Probe
//! execution is a mutation deriving `proxy:write` and only accepts typed
//! [`nyanpasu_contracts::node_probe::NodeProbeKind`] variants.

use nyanpasu_contracts::node_probe::{NodeProbeEntry, NodeProbeSnapshot, RunProxyNodeProbeRequest};
use nyanpasu_core::{clash::node_inspect::ProxyNodeInspection, client::NyanpasuClient};

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc(query, expose = [http], sensitive)]
#[specta::specta]
pub async fn inspect_proxy_node(
    client: RpcState<'_, NyanpasuClient>,
    name: String,
) -> Result<ProxyNodeInspection> {
    Ok(client.inspect_proxy_node(name).await?)
}

#[nyanpasu_rpc::rpc(query, expose = [http])]
#[specta::specta]
pub async fn get_proxy_node_probes(
    client: RpcState<'_, NyanpasuClient>,
    names: Option<Vec<String>>,
) -> Result<NodeProbeSnapshot> {
    Ok(client.get_proxy_node_probes(names).await?)
}

#[nyanpasu_rpc::rpc(expose = [http])]
#[specta::specta]
pub async fn run_proxy_node_probe(
    client: RpcState<'_, NyanpasuClient>,
    request: RunProxyNodeProbeRequest,
) -> Result<NodeProbeEntry> {
    Ok(client.run_proxy_node_probe(request).await?)
}
