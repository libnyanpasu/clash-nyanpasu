//! Desktop-only acceptance of the usage notice.

use nyanpasu_config::application::{I18nLanguage, NoticeRevision};
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_rpc::error::Result;
use nyanpasu_rpc_protocol::types::RpcUnitMutationOutcome;
use tauri::State;

#[nyanpasu_rpc::rpc(privacy, expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn accept_usage_notice(
    client: State<'_, NyanpasuClient>,
    revision: NoticeRevision,
    language: I18nLanguage,
) -> Result<RpcUnitMutationOutcome> {
    Ok(client.accept_usage_notice(revision, language).await?.into())
}
