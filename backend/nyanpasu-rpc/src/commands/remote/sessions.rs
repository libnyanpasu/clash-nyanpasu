//! Browser sessions: opening one from the desktop, listing and closing them.

use nyanpasu_contracts::auth::{BrowserSessionSummary, Grant, SessionId};
use nyanpasu_core::client::NyanpasuClient;
use serde::Serialize;

use crate::{error::Result, registry::RpcState};

/// Single-use HTTP launch code returned once when minted over desktop or local socket.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct IssuedHttpLaunchCode {
    pub code: String,
    pub issued_at_ms: i64,
    pub expires_at_ms: i64,
}

#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub async fn list_remote_browser_sessions(
    client: RpcState<'_, NyanpasuClient>,
) -> Result<Vec<BrowserSessionSummary>> {
    Ok(client.list_remote_browser_sessions().await?)
}

#[nyanpasu_rpc::rpc]
#[specta::specta]
pub async fn revoke_remote_browser_session(
    client: RpcState<'_, NyanpasuClient>,
    id: SessionId,
) -> Result<()> {
    Ok(client.revoke_remote_browser_session(id).await?)
}

/// A URL that logs the caller into the running HTTP server. It is a credential, so it is a
/// desktop-only mutation: a query would keep it in a client cache, and no remote transport may
/// return it.
#[nyanpasu_rpc::rpc(capabilities(http_server), expose = [], no_ubus = "LuCI opens the application itself")]
#[specta::specta]
pub async fn create_http_launch_url(
    client: RpcState<'_, NyanpasuClient>,
) -> Result<Option<String>> {
    Ok(client.http_launch_url().await?)
}

/// Mint a single-use launch code bound to `grant` and the current HTTP listener generation.
///
/// Exposed on the desktop and local socket only; never over HTTP. Rejects `owner`, `anonymous`,
/// `meta`, and `remote` grants. Returns `None` while the HTTP server is off.
#[nyanpasu_rpc::rpc(capabilities(http_server), expose = [local])]
#[specta::specta]
pub async fn issue_http_launch_code(
    client: RpcState<'_, NyanpasuClient>,
    grant: Grant,
) -> Result<Option<IssuedHttpLaunchCode>> {
    let Some(issued) = client.issue_http_launch_code(grant).await? else {
        return Ok(None);
    };
    Ok(Some(IssuedHttpLaunchCode {
        code: issued.code.expose_secret().to_owned(),
        issued_at_ms: issued.issued_at_ms,
        expires_at_ms: issued.expires_at_ms,
    }))
}
