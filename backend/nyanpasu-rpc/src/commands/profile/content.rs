//! Profile files: reading and saving them. A profile file can hold subscription URLs and
//! credentials, so reading one is sensitive.

use nyanpasu_config::profile::{ProfileId, RemoteProfileOptionsPatch};
use nyanpasu_core::client::{NyanpasuClient, profiles::ProfileUrlProbe};
use nyanpasu_rpc_protocol::types::RpcUnitMutationOutcome;
use nyanpasu_runtime_values::profiles::InvalidSubscriptionUrlSnafu;

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc(operation = nyanpasu_rpc_protocol::operations::ReadProfileFile, query, sensitive)]
#[specta::specta]
pub async fn read_profile_file(
    client: RpcState<'_, NyanpasuClient>,
    uid: ProfileId,
) -> Result<String> {
    Ok(client.read_profile_file(uid).await?)
}

#[nyanpasu_rpc::rpc(
    privacy,
    optional_capabilities(elevation, os_integration, presentation)
)]
#[specta::specta]
pub async fn save_profile_file(
    client: RpcState<'_, NyanpasuClient>,
    uid: ProfileId,
    file_data: String,
) -> Result<RpcUnitMutationOutcome> {
    Ok(client.save_profile_file(uid, file_data).await?.into())
}

/// Downloads a profile URL and suggests how to import it, for the user to
/// confirm. Not on HTTP: it sends a request to any URL the caller names.
#[nyanpasu_rpc::rpc(query, expose = [], sensitive)]
#[specta::specta]
pub async fn probe_profile_url(
    client: RpcState<'_, NyanpasuClient>,
    url: String,
    option: Option<RemoteProfileOptionsPatch>,
) -> Result<ProfileUrlProbe> {
    let url = snafu::ResultExt::context(
        url::Url::parse(&url),
        InvalidSubscriptionUrlSnafu { url: &url },
    )?;
    Ok(client.probe_profile_url(url, option).await?)
}
