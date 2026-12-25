//! The rules and rule providers of the running configuration.

use nyanpasu_core::client::NyanpasuClient;

use crate::{error::Result, registry::RpcState};

#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub async fn clash_api_get_providers_rules(
    client: RpcState<'_, NyanpasuClient>,
) -> Result<nyanpasu_core::clash::api::ProvidersRulesRes> {
    Ok(client.clash_rule_providers().await?)
}

#[nyanpasu_rpc::rpc(query, sensitive)]
#[specta::specta]
pub async fn clash_api_get_rule_provider_content(
    client: RpcState<'_, NyanpasuClient>,
    query: nyanpasu_core::clash::api::RuleProviderContentQuery,
) -> Result<nyanpasu_core::clash::api::RuleProviderContentPage> {
    Ok(client.clash_rule_provider_content(query).await?)
}

#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub async fn clash_api_get_rules(
    client: RpcState<'_, NyanpasuClient>,
) -> Result<nyanpasu_core::clash::api::RulesRes> {
    Ok(client.clash_rules().await?)
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{Access, Permission, Resource};
    use nyanpasu_rpc_protocol::{CommandEffect, RpcTarget, permission::RESOURCES};

    #[test]
    fn rule_provider_content_resource_enforces_proxy_read_sensitivity_and_targets() {
        let resource = RESOURCES
            .iter()
            .find(|item| item.name == "clash_api_get_rule_provider_content")
            .expect("clash_api_get_rule_provider_content resource metadata");
        assert_eq!(resource.namespace, "proxy.rules");
        assert_eq!(resource.effect, CommandEffect::Query);
        assert_eq!(
            resource.permission,
            Permission::new(Resource::Proxy, Access::Read)
        );
        assert!(resource.sensitive);
        assert_eq!(
            resource.targets,
            &[
                RpcTarget::Desktop,
                RpcTarget::Http,
                RpcTarget::Local,
                RpcTarget::Ubus
            ]
        );
    }
}
