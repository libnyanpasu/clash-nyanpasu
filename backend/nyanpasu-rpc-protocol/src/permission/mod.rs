//! Authorization metadata of every protected resource, generated from the declarations.
//!
//! A resource is anything a caller is admitted to: a command, an event, an HTTP route or a
//! stream. The table in [`RESOURCES`] is the only source of a resource's requirement, exposure
//! and capabilities: the `rpc` attribute registers implementations and carries none of it.

use nyanpasu_config::application::Permission;

use crate::{CommandEffect, CommandKind, RpcTarget, ShellCapability};

mod generated;

pub use generated::RESOURCES;

/// What kind of object a resource is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResourceKind {
    /// An RPC command, dispatched natively on the desktop or through a shared handler.
    Command(CommandKind),
    /// A shared event, admitted when subscribed and filtered on every delivery.
    Event,
    /// A direct HTTP route outside `/bridge/rpc`.
    Route,
    /// A long-lived stream outside the event bus.
    Stream,
}

/// Where a resource's requirement comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PermissionSource {
    /// Derived from the namespace tree: the top-level module is the resource, the effect the level.
    Derived,
    /// Derived, with the level the command names in `access = ...`; a budgeted exception.
    Override,
}

/// The authorization facts of one resource, known whether or not its handler is linked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ResourceMetadata {
    /// Stable wire name.
    pub name: &'static str,
    /// The logical module path of the declaration below its declaration root, dot-separated.
    pub namespace: &'static str,
    pub kind: ResourceKind,
    /// Whether the resource only reads.
    pub effect: CommandEffect,
    /// The one permission a caller must hold.
    pub permission: Permission,
    pub source: PermissionSource,
    /// Responses may carry credentials, subscription URLs, configuration text or diagnostics.
    /// It never takes part in admission.
    pub sensitive: bool,
    /// Explicit transport exposure.
    pub targets: &'static [RpcTarget],
    /// Facilities required to execute the resource.
    pub capabilities: &'static [ShellCapability],
    /// Reachable conditional effects, never a blanket admission requirement.
    pub optional_capabilities: &'static [ShellCapability],
}

/// The resource of `kind` named `name`.
pub fn find(kind: ResourceKind, name: &str) -> Option<&'static ResourceMetadata> {
    RESOURCES
        .iter()
        .find(|resource| resource.kind == kind && resource.name == name)
}

impl ResourceMetadata {
    /// Whether this resource is a command of either kind.
    pub fn is_command(&self) -> bool {
        matches!(self.kind, ResourceKind::Command(_))
    }

    /// Whether this is a command that needs a linked native wrapper on the desktop.
    pub fn is_native_command(&self) -> bool {
        self.kind == ResourceKind::Command(CommandKind::Native)
    }
}

/// Static allowlist of HTTP-exposed resources by kind.
///
/// Anything not listed here is refused as `unsupported` on HTTP regardless of caller role or
/// permissions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HttpResourceAllowlist {
    pub commands: &'static [&'static str],
    pub events: &'static [&'static str],
    pub routes: &'static [&'static str],
    pub streams: &'static [&'static str],
}

impl HttpResourceAllowlist {
    /// Whether `resource` is explicitly permitted by this HTTP allowlist.
    #[must_use]
    pub fn allows(&self, resource: &ResourceMetadata) -> bool {
        let allowed = match resource.kind {
            ResourceKind::Command(_) => self.commands,
            ResourceKind::Event => self.events,
            ResourceKind::Route => self.routes,
            ResourceKind::Stream => self.streams,
        };
        allowed.contains(&resource.name)
    }
}

/// Per-transport static resource exposure policy enforced uniformly inside `Authority::offers()`.
///
/// Desktop hosts use [`Self::AllowAll`], where every resource's declared `targets` apply as-is.
/// Hardened remote hosts (such as OpenWrt) use [`Self::HttpAllowlist`], denying every HTTP
/// command, event, route, and stream outside the allowlist across dispatch, discovery, direct
/// routes, and SSE delivery.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum HostTransportPolicy {
    #[default]
    AllowAll,
    HttpAllowlist(HttpResourceAllowlist),
}

impl HostTransportPolicy {
    /// Whether this host policy allows offering `resource` on `target`.
    #[must_use]
    pub fn allows(&self, resource: &ResourceMetadata, target: RpcTarget) -> bool {
        match (self, target) {
            (Self::AllowAll, _) => true,
            (Self::HttpAllowlist(list), RpcTarget::Http) => list.allows(resource),
            (Self::HttpAllowlist(_), RpcTarget::Desktop | RpcTarget::Local | RpcTarget::Ubus) => {
                true
            }
        }
    }
}

#[cfg(test)]
mod model_tests;

#[cfg(test)]
mod tests {
    use nyanpasu_config::application::{Access, Permission, Resource};

    use super::{PermissionSource, RESOURCES, ResourceKind, ResourceMetadata};
    use crate::{CommandEffect, CommandKind, RpcTarget, ShellCapability};

    /// Commands whose level differs from the one their effect derives (design section 3.3): the
    /// latency tests and the log and connection-detail subscriptions. Raising it is reviewed.
    const MAX_OVERRIDES: usize = 9;

    #[test]
    fn overrides_stay_within_their_budget() {
        let overrides: Vec<_> = RESOURCES
            .iter()
            .filter(|resource| resource.source == PermissionSource::Override)
            .map(|resource| resource.name)
            .collect();
        assert!(overrides.len() <= MAX_OVERRIDES, "{overrides:?}");
    }

    fn names(filter: impl Fn(&ResourceMetadata) -> bool) -> Vec<&'static str> {
        let mut names: Vec<_> = RESOURCES
            .iter()
            .filter(|command| command.is_command() && filter(command))
            .map(|command| command.name)
            .collect();
        names.sort_unstable();
        names.dedup();
        names
    }

    #[test]
    fn latency_measurements_require_proxy_write() {
        for name in [
            "clash_api_get_proxy_delay",
            "clash_api_get_group_delay",
            "url_delay_test",
        ] {
            let command = RESOURCES.iter().find(|item| item.name == name).unwrap();
            assert_eq!(command.effect, CommandEffect::Query, "{name}");
            assert_eq!(
                command.permission,
                Permission::new(Resource::Proxy, Access::Write),
                "{name}"
            );
        }
    }

    /// Marking a command sensitive, or removing the marking, is a reviewed change to this list.
    #[test]
    fn sensitive_commands_are_pinned() {
        assert_eq!(
            names(|command| command.sensitive),
            [
                "check_storage_relocation",
                "clash_api_get_configs",
                "clash_api_get_rule_provider_content",
                "detach_profile",
                "get_activity",
                "get_all_storage_items",
                "get_app_config",
                "get_app_update_state",
                "get_clash_config",
                "get_clash_info",
                "get_cli_integration",
                "get_configuration_status",
                "get_core_agent_skills",
                "get_core_dir",
                "get_core_log",
                "get_core_log_status",
                "get_core_process_log_info",
                "get_core_status",
                "get_meow_statistics",
                "get_network_automation_status",
                "get_postprocessing_output",
                "get_profile_sync_logs",
                "get_profile_sync_runs",
                "get_profile_sync_status",
                "get_profiles",
                "get_proxy_group_icons",
                "get_runtime_config",
                "get_runtime_yaml",
                "get_script_transform_options",
                "get_service_install_prompt",
                "get_storage_item",
                "get_storage_locations",
                "get_storage_relocation",
                "get_sync_settings",
                "get_transparent_proxy_diagnostics",
                "get_transparent_proxy_status",
                "inspect_applied_runtime",
                "inspect_candidate_node",
                "inspect_candidate_runtime",
                "inspect_core_catalog",
                "inspect_proxy_node",
                "inspect_runtime",
                "inspect_runtime_node",
                "inspect_updater",
                "list_config_backups",
                "list_core_slots",
                "list_script_storage_items",
                "list_sync_conflicts",
                "list_sync_devices",
                "measure_storage_usage",
                "probe_profile_url",
                "query_core_logs",
                "query_logs",
                "query_meow_logbook",
                "query_meow_traffic_ledger",
                "read_clipboard_text",
                "read_profile_file",
                "status_service",
                "take_over_profile",
            ]
        );
    }

    /// `remote` belongs to the desktop shell and the same-user local socket. HTTP never offers it,
    /// because no bearer token or browser session can hold it.
    #[test]
    fn remote_administration_is_never_an_http_command() {
        for command in RESOURCES.iter().filter(|resource| resource.is_command()) {
            if command.permission.resource == Resource::Remote {
                assert!(
                    command.targets.contains(&RpcTarget::Desktop),
                    "{}",
                    command.name
                );
                assert!(
                    !command.targets.contains(&RpcTarget::Http),
                    "{} must not expose HTTP",
                    command.name
                );
            }
        }
        assert_eq!(
            names(|command| command.permission.resource == Resource::Remote),
            [
                "create_http_launch_url",
                "create_remote_access_token",
                "export_remote_access_authority",
                "get_local_socket_status",
                "get_remote_access_authority_pem",
                "get_remote_access_certificate",
                "issue_http_launch_code",
                "list_local_networks",
                "list_remote_access_tokens",
                "list_remote_browser_sessions",
                "open_remote_access_certificate",
                "reset_remote_access_tls",
                "revoke_remote_access_token",
                "revoke_remote_browser_session",
                "set_remote_access",
            ]
        );
        // The launch URL is a credential for a browser, so it stays with the desktop that opens it,
        // and the certificate viewer and its export serve only the desktop settings page. The
        // local socket also reads the certificate fields and the network list, and mints launch
        // codes for local management tools such as LuCI/CLI.
        assert_eq!(
            names(|command| command.permission.resource == Resource::Remote
                && command.targets.contains(&RpcTarget::Local)),
            [
                "create_remote_access_token",
                "get_local_socket_status",
                "get_remote_access_authority_pem",
                "get_remote_access_certificate",
                "issue_http_launch_code",
                "list_local_networks",
                "list_remote_access_tokens",
                "list_remote_browser_sessions",
                "reset_remote_access_tls",
                "revoke_remote_access_token",
                "revoke_remote_browser_session",
                "set_remote_access",
            ]
        );
    }

    /// A shell or OS facility is never reachable without `system:write` or `remote:write`.
    #[test]
    fn shell_capabilities_need_system_write() {
        for command in RESOURCES.iter().filter(|resource| resource.is_command()) {
            let shell = command.capabilities.iter().any(|capability| {
                !matches!(
                    capability,
                    ShellCapability::CallerWebview | ShellCapability::HttpServer
                )
            });
            if shell && command.effect == CommandEffect::Mutation {
                assert!(
                    command.permission.access == Access::Write
                        && matches!(
                            command.permission.resource,
                            Resource::System | Resource::Remote
                        ),
                    "{} needs a shell facility but requires {}",
                    command.name,
                    command.permission
                );
            }
        }
    }

    /// The permission is independent of the target: a `system:write` command is HTTP-reachable
    /// only where it already was. This pins that set, so a new one is a reviewed change.
    #[test]
    fn http_exposed_system_writes_are_pinned() {
        assert_eq!(
            names(
                |command| command.permission == Permission::new(Resource::System, Access::Write)
                    && command.targets.contains(&RpcTarget::Http)
            ),
            [
                "change_clash_core",
                "patch_clash_system_config",
                "patch_runtime_access",
                "patch_system_settings",
                "restart_sidecar",
                "retry_configuration_effect",
                "retry_configuration_runtime",
                "set_tray_icon_from_bytes",
                "set_widget_icon_from_bytes",
            ]
        );
    }

    #[test]
    fn required_privileged_commands_are_not_http_targets() {
        for command in RESOURCES.iter().filter(|resource| resource.is_command()) {
            if command.capabilities.iter().any(|capability| {
                matches!(
                    capability,
                    ShellCapability::Elevation
                        | ShellCapability::Lifecycle
                        | ShellCapability::AppUpdate
                )
            }) {
                assert!(
                    !command.targets.contains(&RpcTarget::Http),
                    "{} must not expose HTTP",
                    command.name
                );
            }
        }
    }

    /// The ubus target is every shared command except the reviewed `no_ubus` declarations. A new
    /// shared command joins it without an edit here; a new exclusion does not.
    #[test]
    fn ubus_offers_every_shared_command_but_the_reviewed_exclusions() {
        let mut excluded: Vec<_> = RESOURCES
            .iter()
            .filter(|resource| {
                matches!(resource.kind, ResourceKind::Command(CommandKind::Shared))
                    && !resource.targets.contains(&RpcTarget::Ubus)
            })
            .map(|resource| resource.name)
            .collect();
        excluded.sort_unstable();
        assert_eq!(
            excluded,
            [
                "apply_network_automation",
                "configure_sync",
                "create_http_launch_url",
                "detach_profile",
                "disable_sync",
                "enable_sync",
                "get_core_dir",
                "get_hotkey_functions",
                "get_hotkeys",
                "get_local_socket_status",
                "get_network_automation_status",
                "get_service_install_prompt",
                "get_sync_provider_kinds",
                "get_sync_settings",
                "get_sync_status",
                "is_appimage",
                "is_portable",
                "is_tray_icon_set",
                "is_widget_icon_set",
                "list_sync_conflicts",
                "list_sync_devices",
                "list_sync_snapshots",
                "mirror_sync_replica",
                "patch_system_settings",
                "promote_sync_replica",
                "remove_sync_replica",
                "request_wifi_name_access",
                "resolve_sync_conflicts",
                "restore_sync_snapshot",
                "save_sync_replica",
                "set_hotkeys",
                "set_service_mode",
                "status_service",
                "sync_now",
                "take_over_profile",
                "test_sync_connection",
                "test_sync_replica",
            ]
        );
        for resource in RESOURCES {
            if !matches!(resource.kind, ResourceKind::Command(CommandKind::Shared)) {
                assert!(
                    !resource.targets.contains(&RpcTarget::Ubus),
                    "{} is not a shared command",
                    resource.name
                );
            }
        }
    }

    #[test]
    fn dedicated_settings_commands_are_desktop_only() {
        for name in ["accept_usage_notice", "set_hotkeys", "set_service_mode"] {
            let command = RESOURCES
                .iter()
                .find(|command| command.name == name)
                .unwrap();
            assert_eq!(command.targets, &[RpcTarget::Desktop]);
        }
        for name in [
            "retry_configuration_effect",
            "create_profile",
            "update_profile",
            "delete_profile",
        ] {
            let command = RESOURCES
                .iter()
                .find(|command| command.name == name)
                .unwrap();
            assert!(command.targets.contains(&RpcTarget::Http), "{name}");
        }
        let mut local: Vec<_> = RESOURCES
            .iter()
            .filter(|command| command.is_command() && command.targets.contains(&RpcTarget::Local))
            .map(|command| command.name)
            .collect();
        local.sort_unstable();
        assert_eq!(local.len(), 127);
        assert_eq!(
            local,
            [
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
                "close_log_session",
                "create_profile",
                "create_profile_folder",
                "create_proxy_group_folder",
                "create_remote_access_token",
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
                "get_local_socket_status",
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
                "get_remote_access_authority_pem",
                "get_remote_access_certificate",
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
                "issue_http_launch_code",
                "list_local_networks",
                "list_log_files",
                "list_remote_access_tokens",
                "list_remote_browser_sessions",
                "mutate_proxies",
                "open_log_session",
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
                "query_logs",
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
                "reset_remote_access_tls",
                "restart_sidecar",
                "retry_configuration_effect",
                "retry_configuration_runtime",
                "revoke_remote_access_token",
                "revoke_remote_browser_session",
                "rpc_describe",
                "save_profile_file",
                "select_proxy",
                "set_clash_ws_recording",
                "set_global_transforms",
                "set_profile_layout",
                "set_profile_valid_fields",
                "set_proxy_group_layout",
                "set_proxy_mode",
                "set_remote_access",
                "set_storage_item",
                "status_service",
                "stop_core",
                "update_profile",
                "update_proxy_provider",
            ]
        );
        let patch = RESOURCES
            .iter()
            .find(|command| command.name == "patch_app_config")
            .unwrap();
        assert!(patch.targets.contains(&RpcTarget::Local));
        assert!(
            !patch
                .optional_capabilities
                .contains(&ShellCapability::Hotkey)
        );
        assert!(
            patch
                .optional_capabilities
                .contains(&ShellCapability::Elevation)
        );
    }
}
