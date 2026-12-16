//! First-run notice status for the desktop and remote settings views.

use nyanpasu_core::client::{NyanpasuClient, first_run::FirstRunStatus};

use crate::registry::RpcState;

#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub fn get_first_run_status(client: RpcState<'_, NyanpasuClient>) -> FirstRunStatus {
    client.first_run_status()
}
