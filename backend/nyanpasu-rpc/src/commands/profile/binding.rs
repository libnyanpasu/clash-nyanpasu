//! Local consent for changing the ownership of an external profile.

nyanpasu_rpc::namespace!(expose = []);

use nyanpasu_config::profile::{BindingReview, ExternalProfilePath};
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_rpc_protocol::types::RpcUnitMutationOutcome;

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc(
    privacy,
    sensitive,
    no_ubus = "requires desktop confirmation",
    optional_capabilities(elevation, os_integration, presentation)
)]
#[specta::specta]
pub async fn take_over_profile(
    client: RpcState<'_, NyanpasuClient>,
    review: BindingReview,
    target: ExternalProfilePath,
) -> Result<RpcUnitMutationOutcome> {
    Ok(client.take_over_profile(review, target).await?.into())
}

#[nyanpasu_rpc::rpc(
    privacy,
    sensitive,
    no_ubus = "requires desktop confirmation",
    optional_capabilities(elevation, os_integration, presentation)
)]
#[specta::specta]
pub async fn detach_profile(
    client: RpcState<'_, NyanpasuClient>,
    review: BindingReview,
) -> Result<RpcUnitMutationOutcome> {
    Ok(client.detach_profile(review).await?.into())
}
