//! Static closed allowlist of RPC commands exposed to the LuCI-embedded frontend through
//! `/usr/libexec/rpcd/nyanpasu` (`rpc_call` and `rpc_chunk_begin`).
//!
//! Exact set = every `RpcTarget::Local` command (127) MINUS:
//! - all 12 `remote.*` commands (handled by dedicated validated `rpcd` wrappers & LuCI Access)
//! - the 3 stateful log-session commands (`open_log_session`, `query_logs`, `close_log_session`)
//!   which cannot survive short-lived exec plugin disconnects
//! - `status_service` (OpenWrt runs under `ServiceHostManagement::Absent`; excluding it avoids
//!   rendering desktop systemd service controls while keeping `get_service_status_summary`)
//!
//! Total = 111 commands, sorted lexicographically for binary search.

/// Every RPC command allowed through `nyanpasu-rpcd`'s `rpc_call` / `rpc_chunk_begin` methods.
pub const OPENWRT_LUCI_RPC_COMMANDS: &[&str] = &[
    "activate_profile",
    "change_clash_core",
    "clash_api_delete_connections",
    "clash_api_flush_dns_cache",
    "clash_api_flush_fake_ip_cache",
    "clash_api_get_configs",
    "clash_api_get_group_delay",
    "clash_api_get_providers_proxies",
    "clash_api_get_providers_rules",
    "clash_api_get_proxy_delay",
    "clash_api_get_rule_provider_content",
    "clash_api_get_rules",
    "clash_api_get_settings",
    "clash_api_get_version",
    "clash_api_healthcheck_proxy_provider",
    "clash_api_query_dns",
    "clash_api_update_providers_rules",
    "clear_clash_ws_history",
    "clear_core_logs",
    "clear_proxy_fixed",
    "clear_storage",
    "create_profile",
    "create_profile_folder",
    "create_proxy_group_folder",
    "delete_profile",
    "enhance_profiles",
    "get_all_storage_items",
    "get_app_config",
    "get_app_settings",
    "get_clash_config",
    "get_clash_info",
    "get_clash_settings",
    "get_clash_ws_snapshot",
    "get_config_features",
    "get_configuration_status",
    "get_configuration_status_summary",
    "get_core_log",
    "get_core_log_status",
    "get_core_log_status_summary",
    "get_core_status",
    "get_core_status_summary",
    "get_first_run_status",
    "get_http_server_status",
    "get_ip_lookup_providers",
    "get_postprocessing_output",
    "get_profile_sync_logs",
    "get_profile_sync_runs",
    "get_profile_sync_runs_summary",
    "get_profile_sync_status",
    "get_profile_sync_status_summary",
    "get_profiles",
    "get_profiles_listing",
    "get_proxies",
    "get_proxy_group_icons",
    "get_runtime_config",
    "get_runtime_exists",
    "get_runtime_yaml",
    "get_service_status_summary",
    "get_storage_item",
    "get_sys_proxy",
    "get_traffic_summary",
    "get_transparent_proxy_diagnostics",
    "get_transparent_proxy_status",
    "get_transparent_proxy_status_summary",
    "get_usage_notice_required",
    "import_profile",
    "inspect_applied_runtime",
    "inspect_runtime",
    "inspect_runtime_node",
    "is_appimage",
    "is_portable",
    "list_log_files",
    "mutate_proxies",
    "patch_app_config",
    "patch_clash_config",
    "patch_clash_system_config",
    "patch_profile_metadata",
    "patch_remote_profile_options",
    "patch_runtime_access",
    "patch_runtime_overrides",
    "patch_system_settings",
    "probe_direct_egress",
    "query_core_logs",
    "query_core_logs_summary",
    "query_logs_summary",
    "query_traffic_active_connection_ids",
    "query_traffic_closed_connections",
    "query_traffic_report",
    "query_traffic_usage",
    "query_traffic_usage_by_keys",
    "read_profile_file",
    "remove_storage_item",
    "reorder_profile",
    "reorder_profiles_by_list",
    "replace_profile_definition",
    "restart_sidecar",
    "retry_configuration_effect",
    "retry_configuration_runtime",
    "rpc_describe",
    "save_profile_file",
    "select_proxy",
    "set_clash_ws_recording",
    "set_global_transforms",
    "set_profile_layout",
    "set_profile_valid_fields",
    "set_proxy_group_layout",
    "set_proxy_mode",
    "set_storage_item",
    "stop_core",
    "update_profile",
    "update_proxy_provider",
];

/// Returns `true` if `method` is permitted through `nyanpasu-rpcd`'s LuCI RPC bridge.
#[must_use]
pub fn is_luci_rpc_command_allowed(method: &str) -> bool {
    OPENWRT_LUCI_RPC_COMMANDS.binary_search(&method).is_ok()
}

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::Resource;
    use nyanpasu_rpc_protocol::{RpcTarget, permission::RESOURCES};

    use super::*;

    const EXCLUDED_STATEFUL_AND_DESKTOP: &[&str] = &[
        "open_log_session",
        "query_logs",
        "close_log_session",
        "status_service",
    ];

    #[test]
    fn luci_rpc_commands_are_strictly_sorted_and_unique() {
        for pair in OPENWRT_LUCI_RPC_COMMANDS.windows(2) {
            assert!(
                pair[0] < pair[1],
                "OPENWRT_LUCI_RPC_COMMANDS must be strictly sorted: {:?} >= {:?}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn luci_rpc_commands_match_exact_derived_local_set() {
        let mut expected: Vec<&'static str> = RESOURCES
            .iter()
            .filter(|res| {
                res.is_command()
                    && res.targets.contains(&RpcTarget::Local)
                    && res.permission.resource != Resource::Remote
                    && !EXCLUDED_STATEFUL_AND_DESKTOP.contains(&res.name)
            })
            .map(|res| res.name)
            .collect();
        expected.sort_unstable();
        expected.dedup();

        assert_eq!(expected.len(), 111);
        assert_eq!(OPENWRT_LUCI_RPC_COMMANDS, expected.as_slice());
    }

    #[test]
    fn luci_rpc_commands_include_rpc_describe_and_core_embedded_capabilities() {
        for required in [
            "rpc_describe",
            "patch_clash_system_config",
            "patch_system_settings",
            "patch_runtime_access",
            "restart_sidecar",
            "stop_core",
            "change_clash_core",
            "retry_configuration_runtime",
            "retry_configuration_effect",
            "get_core_status",
            "get_configuration_status",
            "get_transparent_proxy_status",
            "get_transparent_proxy_diagnostics",
            "get_app_config",
            "get_clash_config",
            "get_clash_info",
            "clash_api_get_configs",
            "clear_core_logs",
        ] {
            assert!(
                is_luci_rpc_command_allowed(required),
                "OPENWRT_LUCI_RPC_COMMANDS must include {required}"
            );
        }
    }

    #[test]
    fn luci_rpc_commands_exclude_remote_log_sessions_and_status_service() {
        for res in RESOURCES.iter().filter(|res| res.is_command()) {
            if res.permission.resource == Resource::Remote {
                assert!(
                    !is_luci_rpc_command_allowed(res.name),
                    "remote command `{}` must NOT appear in OPENWRT_LUCI_RPC_COMMANDS",
                    res.name
                );
            }
        }
        for forbidden in EXCLUDED_STATEFUL_AND_DESKTOP {
            assert!(
                !is_luci_rpc_command_allowed(forbidden),
                "`{forbidden}` must NOT appear in OPENWRT_LUCI_RPC_COMMANDS"
            );
        }
    }
}
