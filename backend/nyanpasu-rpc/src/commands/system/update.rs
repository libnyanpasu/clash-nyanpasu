//! Application updates.

use nyanpasu_core::client::{NyanpasuClient, app_update::changelog::AppUpdateChangelog};

use crate::{error::Result, registry::RpcState};

nyanpasu_rpc::resource!(event "app-update-summary-changed", targets = [desktop, http], capabilities(app_update));

nyanpasu_rpc::resource!(event "app-update-state-changed", targets = [desktop, http, local], capabilities(app_update), sensitive);

#[nyanpasu_rpc::rpc(query, expose = [])]
#[specta::specta]
pub async fn get_app_update_changelog(
    client: RpcState<'_, NyanpasuClient>,
    from: String,
    to: String,
) -> Result<AppUpdateChangelog> {
    Ok(client.get_app_update_changelog(&from, &to).await?)
}
