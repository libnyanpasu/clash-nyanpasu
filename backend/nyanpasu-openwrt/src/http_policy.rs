//! Static deny-by-default HTTP allowlist for OpenWrt / ImmortalWrt hosts.
//!
//! Enforced inside `Authority::offers()` across ALL HTTP credentials (including tokens and
//! browser sessions). Sensitive config reads (`get_app_config`, `get_clash_config`,
//! `get_clash_info`, `clash_api_get_configs`), system/service controls, `clear_storage`,
//! `set_profile_valid_fields`, `clear_core_logs`, `report_frontend_events`, and `logs_archive`
//! are unconditionally excluded from HTTP and remain available only via local Unix socket / LuCI.

use nyanpasu_rpc_protocol::permission::{HostTransportPolicy, HttpResourceAllowlist};

/// Every RPC command explicitly allowed over OpenWrt HTTP.
pub const OPENWRT_HTTP_COMMANDS: &[&str] = &[
    // Meta
    "rpc_describe",
    // Proxy operations & observations
    "clash_api_delete_connections",
    "clash_api_flush_dns_cache",
    "clash_api_flush_fake_ip_cache",
    "clash_api_get_group_delay",
    "clash_api_get_providers_proxies",
    "clash_api_get_providers_rules",
    "clash_api_get_proxy_delay",
    "clash_api_get_rules",
    "clash_api_healthcheck_proxy_provider",
    "clash_api_query_dns",
    "clear_proxy_fixed",
    "get_proxies",
    "get_proxy_group_icons",
    "mutate_proxies",
    "select_proxy",
    "set_proxy_mode",
    // Profile & subscription management (External profiles independently banned host-wide)
    "activate_profile",
    "clash_api_update_providers_rules",
    "create_profile",
    "create_profile_folder",
    "create_proxy_group_folder",
    "delete_profile",
    "enhance_profiles",
    "get_postprocessing_output",
    "get_profile_sync_logs",
    "get_profile_sync_runs",
    "get_profile_sync_runs_summary",
    "get_profile_sync_status",
    "get_profile_sync_status_summary",
    "get_profiles",
    "get_profiles_listing",
    "get_runtime_config",
    "get_runtime_exists",
    "get_runtime_yaml",
    "import_profile",
    "inspect_applied_runtime",
    "inspect_runtime",
    "inspect_runtime_node",
    "patch_profile_metadata",
    "patch_remote_profile_options",
    "read_profile_file",
    "reorder_profile",
    "reorder_profiles_by_list",
    "replace_profile_definition",
    "save_profile_file",
    "set_global_transforms",
    "set_profile_layout",
    "set_proxy_group_layout",
    "update_profile",
    "update_proxy_provider",
    // Safe settings & UI KV storage (excludes sensitive full reads and `clear_storage`)
    "clash_api_get_settings",
    "get_all_storage_items",
    "get_app_settings",
    "get_clash_settings",
    "get_storage_item",
    "patch_app_config",
    "patch_clash_config",
    "patch_runtime_overrides",
    "probe_direct_egress",
    "remove_storage_item",
    "set_storage_item",
    // Non-sensitive system summaries
    "clash_api_get_version",
    "get_config_features",
    "get_configuration_status_summary",
    "get_core_agent_skills_summary",
    "get_core_status_summary",
    "get_http_server_status",
    "get_ip_lookup_providers",
    "get_service_status_summary",
    "get_transparent_proxy_status_summary",
    "inspect_updater_summary",
    "is_appimage",
    "is_portable",
    "is_tray_icon_set",
    "is_widget_icon_set",
    // Read-only logs (excludes `clear_core_logs` and `report_frontend_events`)
    "close_log_session",
    "get_core_log",
    "get_core_log_status",
    "get_core_log_status_summary",
    "get_core_process_log_info",
    "list_log_files",
    "open_log_session",
    "query_core_logs",
    "query_core_logs_summary",
    "query_logs",
    "query_logs_summary",
    // Traffic observations & WS history controls
    "clear_clash_ws_history",
    "get_clash_ws_snapshot",
    "get_traffic_summary",
    "query_traffic_active_connection_ids",
    "query_traffic_closed_connections",
    "query_traffic_report",
    "query_traffic_usage",
    "query_traffic_usage_by_keys",
    "set_clash_ws_recording",
];

/// Every SSE event explicitly allowed over OpenWrt HTTP.
pub const OPENWRT_HTTP_EVENTS: &[&str] = &[
    "clash-ws-event",
    "configuration-status-summary-changed",
    "core-logs-changed",
    "core-logs-summary-changed",
    "core-status-summary-changed-event",
    "service-status-summary-changed-event",
    "state-changed-event",
    "storage-resync-event",
    "storage-value-changed-event",
];

/// Every direct HTTP route explicitly allowed over OpenWrt HTTP.
pub const OPENWRT_HTTP_ROUTES: &[&str] = &["icon_fetch"];

/// Every stream explicitly allowed over OpenWrt HTTP.
pub const OPENWRT_HTTP_STREAMS: &[&str] = &["connection_details"];

/// Complete OpenWrt HTTP resource allowlist.
pub const OPENWRT_HTTP_ALLOWLIST: HttpResourceAllowlist = HttpResourceAllowlist {
    commands: OPENWRT_HTTP_COMMANDS,
    events: OPENWRT_HTTP_EVENTS,
    routes: OPENWRT_HTTP_ROUTES,
    streams: OPENWRT_HTTP_STREAMS,
};

/// Returns the [`HostTransportPolicy`] enforced by `nyanpasu-server --host-profile=openwrt`.
#[must_use]
pub const fn openwrt_transport_policy() -> HostTransportPolicy {
    HostTransportPolicy::HttpAllowlist(OPENWRT_HTTP_ALLOWLIST)
}

#[cfg(test)]
mod tests {
    use nyanpasu_rpc_protocol::{
        RpcTarget,
        permission::{RESOURCES, ResourceKind},
    };

    use super::*;

    fn render_allowlist_fixture() -> String {
        let mut lines = vec![
            "# OpenWrt HTTP transport allowlist (locked; review before editing).".to_owned(),
            "# kind | name".to_owned(),
        ];
        let mut entries: Vec<(&'static str, &'static str)> = Vec::new();
        for &name in OPENWRT_HTTP_COMMANDS {
            entries.push(("command", name));
        }
        for &name in OPENWRT_HTTP_EVENTS {
            entries.push(("event", name));
        }
        for &name in OPENWRT_HTTP_ROUTES {
            entries.push(("route", name));
        }
        for &name in OPENWRT_HTTP_STREAMS {
            entries.push(("stream", name));
        }
        entries.sort_unstable();
        for (kind, name) in entries {
            lines.push(format!("{kind} | {name}"));
        }
        lines.push(String::new());
        lines.join("\n")
    }

    #[test]
    fn every_allowlisted_resource_exists_and_declares_http_exposure() {
        for &name in OPENWRT_HTTP_COMMANDS {
            let meta = RESOURCES
                .iter()
                .find(|r| r.is_command() && r.name == name)
                .unwrap_or_else(|| panic!("unknown command in OPENWRT_HTTP_COMMANDS: {name}"));
            assert!(
                meta.targets.contains(&RpcTarget::Http),
                "command {name} does not declare HTTP target"
            );
        }
        for &name in OPENWRT_HTTP_EVENTS {
            let meta = RESOURCES
                .iter()
                .find(|r| r.kind == ResourceKind::Event && r.name == name)
                .unwrap_or_else(|| panic!("unknown event in OPENWRT_HTTP_EVENTS: {name}"));
            assert!(
                meta.targets.contains(&RpcTarget::Http),
                "event {name} does not declare HTTP target"
            );
        }
        for &name in OPENWRT_HTTP_ROUTES {
            let meta = RESOURCES
                .iter()
                .find(|r| r.kind == ResourceKind::Route && r.name == name)
                .unwrap_or_else(|| panic!("unknown route in OPENWRT_HTTP_ROUTES: {name}"));
            assert!(meta.targets.contains(&RpcTarget::Http));
        }
        for &name in OPENWRT_HTTP_STREAMS {
            let meta = RESOURCES
                .iter()
                .find(|r| r.kind == ResourceKind::Stream && r.name == name)
                .unwrap_or_else(|| panic!("unknown stream in OPENWRT_HTTP_STREAMS: {name}"));
            assert!(meta.targets.contains(&RpcTarget::Http));
        }
    }

    #[test]
    fn high_risk_and_sensitive_resources_are_denied_over_openwrt_http() {
        let policy = openwrt_transport_policy();
        let forbidden = [
            "get_app_config",
            "get_clash_config",
            "get_clash_info",
            "clash_api_get_configs",
            "set_profile_valid_fields",
            "clear_storage",
            "clear_core_logs",
            "report_frontend_events",
            "restart_sidecar",
            "change_clash_core",
            "patch_clash_system_config",
            "patch_system_settings",
            "patch_runtime_access",
            "retry_configuration_runtime",
            "retry_configuration_effect",
            "status_service",
            "get_configuration_status",
            "get_core_status",
            "get_sys_proxy",
            "inspect_core_catalog",
            "inspect_core_catalog_summary",
            "list_core_slots",
            "list_core_slots_summary",
            "logs_archive",
            "configuration-status-changed",
            "core-status-changed-event",
            "service-status-changed-event",
        ];
        for name in forbidden {
            let meta = RESOURCES
                .iter()
                .find(|r| r.name == name)
                .unwrap_or_else(|| panic!("missing resource in RESOURCES: {name}"));
            assert!(
                !policy.allows(meta, RpcTarget::Http),
                "{name} must be denied over OpenWrt HTTP"
            );
            assert!(
                policy.allows(meta, RpcTarget::Local),
                "{name} policy must not block local socket administration"
            );
        }
    }

    #[test]
    fn openwrt_http_allowlist_matches_locked_fixture() {
        let actual = render_allowlist_fixture();
        let expected = include_str!("../tests/fixtures/openwrt-http-allowlist.txt");
        assert_eq!(
            actual, expected,
            "OPENWRT_HTTP_ALLOWLIST drifted from tests/fixtures/openwrt-http-allowlist.txt"
        );
    }
}
