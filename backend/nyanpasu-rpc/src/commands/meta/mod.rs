//! Capability discovery and the GUI entry-gate signal.
//!
//! Every resolved caller holds `meta:read`; these queries reveal no business data.

nyanpasu_rpc::namespace!(expose = [http, local]);

use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_rpc_protocol::RpcDescribeResponse;

use crate::registry::{RpcDescribeContext, RpcState};

/// Returns protocol, server, transport, own principal/scopes, and per-target
/// command availability for the resolved caller.
///
/// Any resolved caller may invoke `rpc_describe`: it requires `meta:read`, which every resolved
/// caller holds (enforced by [`crate::permission::Authority::admit`]); it returns own
/// discovery metadata only and never discloses another principal or grants
/// business data access.
#[nyanpasu_rpc::rpc(query, operation = nyanpasu_rpc_protocol::operations::RpcDescribe)]
#[specta::specta]
pub fn rpc_describe(context: RpcDescribeContext) -> RpcDescribeResponse {
    context.into_response()
}

/// Whether this host requires desktop first-run setup before mounting its GUI.
/// The separate server has no such gate; this reveals no acceptance metadata.
#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub fn get_usage_notice_required(client: RpcState<'_, NyanpasuClient>) -> bool {
    client.usage_notice_required_for_gui()
}
