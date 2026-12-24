//! Process-scoped activity. HTTP receives the read-only system projection only.

use nyanpasu_core::client::{NyanpasuClient, activity::ActivityError};
use nyanpasu_runtime_values::activity::{
    ActionReceipt, ActionRequest, ActivityReceipt, ActivitySnapshot, ActivitySummary, ClearReceipt,
    ClearRequest, NoticeVersion, ReadThrough, RestoreReceipt, RestoreRequest,
};

use crate::registry::{RpcCaller, RpcState};

nyanpasu_rpc::namespace!(expose = [http]);
nyanpasu_rpc::resource!(event "activity-changed", targets = [desktop], sensitive);
nyanpasu_rpc::resource!(event "activity-summary-changed", targets = [desktop,http]);

/// Reads the complete desktop projection.
#[nyanpasu_rpc::rpc(query,sensitive,expose = [])]
#[specta::specta]
pub async fn get_activity(
    client: RpcState<'_, NyanpasuClient>,
) -> Result<ActivitySnapshot, ActivityError> {
    client.get_activity().await
}

/// Reads only the system subset.
#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub async fn get_activity_summary(
    client: RpcState<'_, NyanpasuClient>,
) -> Result<ActivitySummary, ActivityError> {
    client.get_activity_summary().await
}

/// Advances the shared desktop read cursor.
#[nyanpasu_rpc::rpc(expose = [])]
#[specta::specta]
pub async fn mark_activity_read(
    client: RpcState<'_, NyanpasuClient>,
    request: ReadThrough,
) -> Result<ActivityReceipt, ActivityError> {
    client.mark_activity_read(request).await
}

/// Suppresses one occurrence without resolving it.
#[nyanpasu_rpc::rpc(expose = [])]
#[specta::specta]
pub async fn dismiss_notice(
    client: RpcState<'_, NyanpasuClient>,
    request: NoticeVersion,
) -> Result<ActivityReceipt, ActivityError> {
    client.dismiss_notice(request).await
}

/// Freezes an undo copy for the trusted caller.
#[nyanpasu_rpc::rpc(owner, expose = [])]
#[specta::specta]
pub async fn clear_activity_history(
    window: RpcCaller,
    client: RpcState<'_, NyanpasuClient>,
    request: ClearRequest,
) -> Result<ClearReceipt, ActivityError> {
    client
        .clear_activity_history(window.label().to_owned(), request)
        .await
}

/// Merges a single-use undo copy into current history.
#[nyanpasu_rpc::rpc(owner, expose = [])]
#[specta::specta]
pub async fn restore_activity_history(
    window: RpcCaller,
    client: RpcState<'_, NyanpasuClient>,
    request: RestoreRequest,
) -> Result<RestoreReceipt, ActivityError> {
    client
        .restore_activity_history(window.label().to_owned(), request)
        .await
}

/// Cancel only a matching active application download.
#[nyanpasu_rpc::rpc(expose = [], capabilities(app_update))]
#[specta::specta]
pub async fn cancel_task(
    client: RpcState<'_, NyanpasuClient>,
    request: ActionRequest,
) -> Result<ActionReceipt, ActivityError> {
    client.cancel_task(request).await
}

/// Retry the selected download without installing it.
#[nyanpasu_rpc::rpc(expose = [], capabilities(app_update))]
#[specta::specta]
pub async fn retry_task(
    client: RpcState<'_, NyanpasuClient>,
    request: ActionRequest,
) -> Result<ActionReceipt, ActivityError> {
    client.retry_task(request).await
}

/// Commit the host preference through its dedicated desktop command.
#[nyanpasu_rpc::rpc(privacy, expose = [], capabilities(notification))]
#[specta::specta]
pub async fn set_activity_notifications(
    client: RpcState<'_, NyanpasuClient>,
    enabled: bool,
) -> crate::error::Result<nyanpasu_rpc_protocol::types::RpcUnitMutationOutcome> {
    Ok(client.set_activity_notifications(enabled).await?.into())
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{Access, Permissions, Resource, Role};
    use nyanpasu_rpc_protocol::{
        RpcTarget,
        permission::{HostTransportPolicy, HttpResourceAllowlist, RESOURCES},
    };

    use crate::permission::Authority;

    #[test]
    fn activity_admission_matches_discovery_and_stream_filtering() {
        let owner = Role::Owner.permissions();
        let admin = Role::Admin.permissions();
        let read = Permissions::NONE.with(Resource::System, Access::Read);
        let profile = Permissions::NONE.with(Resource::Profile, Access::Read);
        let write = Permissions::NONE.with(Resource::System, Access::Write);
        let restricted = Authority::with_policy(
            &[],
            HostTransportPolicy::HttpAllowlist(HttpResourceAllowlist {
                commands: &[],
                events: &[],
                routes: &[],
                streams: &[],
            }),
        );
        let mut visible = vec![];
        for row in RESOURCES
            .iter()
            .filter(|row| row.namespace == "system.activity")
        {
            let host = Authority::new(row.capabilities);
            assert_eq!(
                host.admit(row, RpcTarget::Http, None).unwrap_err().kind,
                "unauthorized"
            );
            assert!(host.admit(row, RpcTarget::Desktop, Some(&owner)).is_ok());
            assert!(!host.visible(row, RpcTarget::Local, &owner));
            assert!(!restricted.visible(row, RpcTarget::Http, &admin));
            let public = matches!(
                row.name,
                "get_activity_summary" | "activity-summary-changed"
            );
            if public {
                visible.push(row.name)
            }
            for caller in [&admin, &owner, &read, &write, &profile, &Permissions::NONE] {
                let expected = public && caller.permits(row.permission);
                assert_eq!(
                    host.visible(row, RpcTarget::Http, caller),
                    expected,
                    "{}",
                    row.name
                );
                let result = host.admit(row, RpcTarget::Http, Some(caller));
                assert_eq!(result.is_ok(), expected);
                if let Err(error) = result {
                    assert_eq!(error.kind, if public { "forbidden" } else { "unsupported" });
                }
            }
            if !row.capabilities.is_empty() {
                assert!(!Authority::new(&[]).visible(row, RpcTarget::Desktop, &owner));
            }
        }
        visible.sort_unstable();
        assert_eq!(
            visible,
            ["activity-summary-changed", "get_activity_summary"]
        );
    }
}
