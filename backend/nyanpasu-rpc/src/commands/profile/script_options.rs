//! Declarative script transform manifest inspection and user-configured options.
//! Saved options can contain credentials (`secret: true`), so reading them is sensitive.

use std::collections::BTreeMap;

use nyanpasu_config::{profile::ProfileId, script_transform::ScriptTransformOptionsSnapshot};
use nyanpasu_core::client::NyanpasuClient;

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc(query, expose = [http], sensitive)]
#[specta::specta]
pub async fn get_script_transform_options(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
) -> Result<ScriptTransformOptionsSnapshot> {
    Ok(client.get_script_transform_options(&transform_id).await?)
}

#[nyanpasu_rpc::rpc(expose = [http])]
#[specta::specta]
pub async fn set_script_transform_options(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
    options: BTreeMap<String, serde_json::Value>,
) -> Result<ScriptTransformOptionsSnapshot> {
    Ok(client
        .set_script_transform_options(&transform_id, options)
        .await?)
}

#[nyanpasu_rpc::rpc(expose = [http])]
#[specta::specta]
pub async fn reset_script_transform_options(
    client: RpcState<'_, NyanpasuClient>,
    transform_id: ProfileId,
) -> Result<ScriptTransformOptionsSnapshot> {
    Ok(client.reset_script_transform_options(&transform_id).await?)
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{Access, Permission, Resource};
    use nyanpasu_rpc_protocol::{CommandEffect, RpcTarget, permission::RESOURCES};

    #[test]
    fn script_options_rpc_resources_enforce_permissions_sensitivity_and_targets() {
        let get = RESOURCES
            .iter()
            .find(|resource| resource.name == "get_script_transform_options")
            .expect("get_script_transform_options resource metadata");
        assert_eq!(get.namespace, "profile.script_options");
        assert_eq!(get.effect, CommandEffect::Query);
        assert_eq!(
            get.permission,
            Permission::new(Resource::Profile, Access::Read)
        );
        assert!(get.sensitive);
        assert_eq!(
            get.targets,
            &[RpcTarget::Desktop, RpcTarget::Http, RpcTarget::Ubus]
        );

        for name in [
            "set_script_transform_options",
            "reset_script_transform_options",
        ] {
            let resource = RESOURCES
                .iter()
                .find(|item| item.name == name)
                .unwrap_or_else(|| panic!("{name} resource metadata"));
            assert_eq!(resource.namespace, "profile.script_options");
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
