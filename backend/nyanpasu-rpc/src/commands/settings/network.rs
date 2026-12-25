//! Network preferences and their probes.

use nyanpasu_contracts::net::{DirectEgress, StunServerTest};
use nyanpasu_core::client::NyanpasuClient;

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc]
#[specta::specta]
pub async fn probe_direct_egress(client: RpcState<'_, NyanpasuClient>) -> Result<DirectEgress> {
    Ok(client.probe_direct_egress().await?)
}

/// Not on HTTP: the host is whatever the caller types, like a URL probe.
#[nyanpasu_rpc::rpc(expose = [])]
#[specta::specta]
pub async fn test_stun_server(
    client: RpcState<'_, NyanpasuClient>,
    host: String,
    port: u16,
) -> Result<StunServerTest> {
    Ok(client.test_stun_server(&host, port).await)
}
