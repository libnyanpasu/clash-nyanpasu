//! Persistent key-value storage scoped to transform scripts. Stored values can carry
//! user-specific parameters or credentials, so listing them is sensitive.

use nyanpasu_config::{
    profile::ProfileId,
    script_storage::{ScriptStorageList, ScriptStorageScope, ScriptStorageUsage},
};
use nyanpasu_core::client::NyanpasuClient;

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc(query, expose = [http], sensitive)]
#[specta::specta]
pub async fn list_script_storage_items(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
    scope: Option<ScriptStorageScope>,
) -> Result<ScriptStorageList> {
    Ok(client.list_script_storage_items(&transform_id, scope.as_ref())?)
}

#[nyanpasu_rpc::rpc(expose = [http])]
#[specta::specta]
pub async fn set_script_storage_item(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
    key: String,
    value: serde_json::Value,
    scope: Option<ScriptStorageScope>,
) -> Result<ScriptStorageUsage> {
    Ok(client
        .set_script_storage_item(&transform_id, &key, &value, scope)
        .await?)
}

#[nyanpasu_rpc::rpc(expose = [http])]
#[specta::specta]
pub async fn delete_script_storage_item(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
    key: String,
    scope: Option<ScriptStorageScope>,
) -> Result<ScriptStorageUsage> {
    Ok(client
        .delete_script_storage_item(&transform_id, &key, scope)
        .await?)
}

#[nyanpasu_rpc::rpc(expose = [http])]
#[specta::specta]
pub async fn clear_script_storage(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
    scope: Option<ScriptStorageScope>,
) -> Result<ScriptStorageUsage> {
    Ok(client.clear_script_storage(&transform_id, scope).await?)
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{Access, Permission, Resource};
    use nyanpasu_rpc_protocol::{CommandEffect, RpcTarget, permission::RESOURCES};

    #[test]
    fn script_storage_rpc_resources_enforce_permissions_sensitivity_and_targets() {
        let list = RESOURCES
            .iter()
            .find(|resource| resource.name == "list_script_storage_items")
            .expect("list_script_storage_items resource metadata");
        assert_eq!(list.namespace, "profile.script_storage");
        assert_eq!(list.effect, CommandEffect::Query);
        assert_eq!(
            list.permission,
            Permission::new(Resource::Profile, Access::Read)
        );
        assert!(list.sensitive);
        assert_eq!(
            list.targets,
            &[RpcTarget::Desktop, RpcTarget::Http, RpcTarget::Ubus]
        );

        for name in [
            "set_script_storage_item",
            "delete_script_storage_item",
            "clear_script_storage",
        ] {
            let resource = RESOURCES
                .iter()
                .find(|item| item.name == name)
                .unwrap_or_else(|| panic!("{name} resource metadata"));
            assert_eq!(resource.namespace, "profile.script_storage");
            assert_eq!(resource.effect, CommandEffect::Mutation);
            assert_eq!(
                resource.permission,
                Permission::new(Resource::Profile, Access::Write)
            );
            assert!(!resource.sensitive);
            assert_eq!(
                resource.targets,
                &[RpcTarget::Desktop, RpcTarget::Http, RpcTarget::Ubus]
            );
        }
    }
}
