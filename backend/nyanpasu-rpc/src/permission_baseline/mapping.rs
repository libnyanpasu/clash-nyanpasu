//! The P0-2 mapping: the requirement, namespace, sensitive marking and exposure every protected
//! resource takes in the permission model, checked against the scope baseline it replaced.
//!
//! The mapping is a committed text table. Its requirement column must equal the reference
//! derivation of design section 3.2 applied to the namespace, and every admission difference
//! between the frozen scope baseline and the mapping (permissions, with callers converted by
//! design section 7) must fall in one of the allowed change categories. The resulting change list
//! and the sensitive resources each role reaches are a committed report, kept fresh by a test.
//! The resource table must hold exactly the mapping: that is what the switch put in force.

use std::{
    collections::{BTreeMap, BTreeSet},
    fmt::Write as _,
    fs,
    path::Path,
};

use nyanpasu_config::application::{Access, Permission, Permissions, Resource, Role};
use nyanpasu_rpc_protocol::{RpcTarget, permission::PermissionSource};

use super::{Kind, TRANSPORTS, current, kind_name, list, parse_name, parse_permission, snake};

const MAPPING: &str = "tests/fixtures/permission-mapping.txt";

/// Reviewed additions since the switch have no equivalent in the frozen scope model.
/// Keep their complete admission rows independent of both generated tables.
fn activity_resources() -> super::Table {
    super::parse(
        "command | get_activity | system:read | sensitive | query | desktop | |
command | get_activity_summary | system:read | | query | desktop,http | |
command | mark_activity_read | system:write | | mutation | desktop | |
command | dismiss_notice | system:write | | mutation | desktop | |
command | clear_activity_history | system:write | | mutation | desktop | |
command | restore_activity_history | system:write | | mutation | desktop | |
command | cancel_task | system:write | | mutation | desktop | app_update |
command | retry_task | system:write | | mutation | desktop | app_update |
command | set_activity_notifications | system:write | | mutation | desktop | notification |
event | activity-changed | system:read | sensitive | read | desktop | |
event | activity-summary-changed | system:read | | read | desktop,http | |",
    )
}

/// Reviewed traffic.connections addition: the connection list of a transport without a stream.
fn connection_resources() -> super::Table {
    super::parse("command | get_clash_connection_details | traffic:read | | query | desktop | |")
}

/// Reviewed system.window additions: pages that move to a window of their own, and windows
/// that ask before they close.
fn section_window_resources() -> super::Table {
    super::parse(
        "command | get_detached_sections | system:read | | query | desktop | window |
command | open_section_window | system:write | | mutation | desktop | window |
command | open_section_in_main_window | system:write | | mutation | desktop | window |
event | detached-sections-changed-event | system:read | | read | desktop | window |
command | set_window_close_guard | system:write | | mutation | desktop | caller_webview |
command | close_guarded_window | system:write | | mutation | desktop | caller_webview |",
    )
}

fn core_resources() -> super::Table {
    super::parse(
        "command | list_core_slots | system:read | sensitive | query | desktop,http | |
command | list_core_slots_summary | system:read | | query | desktop,http | |
command | inspect_core_catalog | system:read | sensitive | query | desktop,http | |
command | inspect_core_catalog_summary | system:read | | query | desktop,http | |
command | refresh_core_catalog | system:write | | mutation | desktop | |
command | set_core_variant | system:write | | mutation | desktop | |",
    )
}

/// Every reviewed addition to the frozen model, by the namespace it belongs to.
fn additions() -> [(&'static str, super::Table); 8] {
    [
        (
            "logs.app",
            super::parse(
                "command | get_core_process_log_info | logs:read | sensitive | query | desktop,http | |",
            ),
        ),
        (
            "profile.binding",
            super::parse(
                "command | detach_profile | profile:write | sensitive | mutation | desktop | | elevation,os_integration,presentation
command | take_over_profile | profile:write | sensitive | mutation | desktop | | elevation,os_integration,presentation",
            ),
        ),
        (
            "settings.sync",
            super::parse(
                "command | save_sync_replica | settings:write | | mutation | desktop | |
command | remove_sync_replica | settings:write | | mutation | desktop | |
command | test_sync_replica | settings:write | | mutation | desktop | |
command | mirror_sync_replica | settings:write | | mutation | desktop | |
command | promote_sync_replica | settings:write | | mutation | desktop | |",
            ),
        ),
        (
            "system.os",
            super::parse(
                "command | open_core_logs_dir | system:write | | mutation | desktop | opener |",
            ),
        ),
        ("system.activity", activity_resources()),
        ("system.core", core_resources()),
        ("system.window", section_window_resources()),
        ("traffic.connections", connection_resources()),
    ]
}

const REPORT: &str = "tests/fixtures/permission-mapping-report.txt";
/// The scope table in force before the switch, frozen.
const SCOPE_BASELINE: &str = "tests/fixtures/permission-scope-baseline.txt";
/// Every scope of the replaced model, in its declaration order.
const SCOPES: [&str; 7] = [
    "read",
    "sensitive_read",
    "proxy",
    "profile",
    "settings",
    "system",
    "remote_admin",
];
/// Initial budget of command-level `access =` exceptions (design section 3.3).
const MAX_OVERRIDES: usize = 9;
const ROLES: [Role; 5] = [
    Role::Anonymous,
    Role::Viewer,
    Role::Operator,
    Role::Admin,
    Role::Owner,
];

#[derive(Debug, Clone)]
struct Mapped {
    permission: Permission,
    namespace: String,
    sensitive: bool,
    override_access: Option<Access>,
    targets: Vec<String>,
    origin: String,
}

/// One resource as the scope model authorized it.
#[derive(Debug, Clone)]
struct ScopeRow {
    scope: &'static str,
    effect: String,
    targets: Vec<String>,
}

fn scope_baseline() -> BTreeMap<(Kind, String), ScopeRow> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(SCOPE_BASELINE);
    let text = fs::read_to_string(path).expect("the scope baseline must be readable");
    let mut table = BTreeMap::new();
    for line in text.lines().filter(|line| !line.starts_with('#')) {
        let columns: Vec<_> = line.split('|').map(str::trim).collect();
        assert_eq!(columns.len(), 7, "malformed row: {line}");
        let scope = SCOPES
            .into_iter()
            .find(|scope| *scope == columns[2])
            .unwrap_or_else(|| panic!("unknown scope: {line}"));
        let row = ScopeRow {
            scope,
            effect: columns[3].to_owned(),
            targets: list(columns[4]),
        };
        let previous = table.insert((kind_name(columns[0]), columns[1].to_owned()), row);
        assert!(previous.is_none(), "duplicate row: {line}");
    }
    table
}

/// A caller of the scope model: unresolved, or resolved with these scopes.
type ScopeCaller = Option<BTreeSet<&'static str>>;

/// The unresolved caller and every subset of the scopes.
fn scope_callers() -> Vec<ScopeCaller> {
    let mut callers = vec![None];
    for mask in 0..1_u32 << SCOPES.len() {
        let scopes = SCOPES
            .iter()
            .enumerate()
            .filter(|(bit, _)| mask & (1 << bit) != 0)
            .map(|(_, scope)| *scope)
            .collect();
        callers.push(Some(scopes));
    }
    callers
}

/// How the scope model admitted: authentication, exposure, then the scope, with the
/// self-inspection exception.
fn scope_admits(
    kind: Kind,
    name: &str,
    row: &ScopeRow,
    transport: RpcTarget,
    caller: &ScopeCaller,
) -> bool {
    let Some(scopes) = caller else { return false };
    row.targets.contains(&snake(transport))
        && ((kind == Kind::Command && name == "rpc_describe") || scopes.contains(row.scope))
}

fn mapping() -> BTreeMap<(Kind, String), Mapped> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(MAPPING);
    let text = fs::read_to_string(path).expect("the permission mapping must be readable");
    let mut table = BTreeMap::new();
    for line in text.lines().filter(|line| !line.starts_with('#')) {
        let columns: Vec<_> = line.split('|').map(str::trim).collect();
        assert_eq!(columns.len(), 8, "malformed row: {line}");
        let kind = kind_name(columns[0]);
        let mapped = Mapped {
            permission: parse_permission(columns[2]),
            namespace: columns[3].to_owned(),
            sensitive: match columns[4] {
                "sensitive" => true,
                "" => false,
                other => panic!("unknown marking {other}"),
            },
            override_access: (!columns[5].is_empty()).then(|| parse_name(columns[5])),
            targets: columns[6].split(',').map(str::to_owned).collect(),
            origin: columns[7].to_owned(),
        };
        let previous = table.insert((kind, columns[1].to_owned()), mapped);
        assert!(previous.is_none(), "duplicate row: {line}");
    }
    table
}

/// The reference derivation of design section 3.2: the resource is the top-level module, the
/// level is the effect unless the command overrides it, and events, routes and streams read.
fn derive(kind: Kind, effect: &str, mapped: &Mapped) -> Permission {
    let top = mapped.namespace.split('.').next().unwrap();
    let access = match (kind, mapped.override_access) {
        (Kind::Command, Some(access)) => access,
        (Kind::Command, None) if effect == "mutation" => Access::Write,
        _ => Access::Read,
    };
    Permission::new(parse_name(top), access)
}

/// Design section 7: the permissions an old scope converts to. Only comparisons and tests use
/// it; nothing persisted needs converting.
fn convert(scope: &str) -> Vec<Permission> {
    use Access::{Read, Write};
    use Resource::{Logs, Profile, Proxy, Remote, Settings, System, Traffic};
    let pairs: &[(Resource, Access)] = match scope {
        "read" => &[
            (Proxy, Read),
            (Profile, Read),
            (Settings, Read),
            (System, Read),
            (Logs, Read),
            (Traffic, Read),
        ],
        "sensitive_read" => &[],
        "proxy" => &[(Proxy, Write)],
        "profile" => &[(Profile, Write)],
        "settings" => &[(Settings, Write), (Logs, Write), (Traffic, Write)],
        "system" => &[(System, Write)],
        "remote_admin" => &[(Remote, Write)],
        other => panic!("unknown scope {other}"),
    };
    pairs
        .iter()
        .map(|(resource, access)| Permission::new(*resource, *access))
        .collect()
}

/// The permissions a resolved caller holding `scopes` has in the new model.
fn converted(scopes: &BTreeSet<&'static str>) -> Permissions {
    scopes.iter().flat_map(|scope| convert(scope)).fold(
        Permissions::NONE,
        |permissions, permission| {
            let access = permissions
                .get(permission.resource)
                .map_or(permission.access, |held| held.max(permission.access));
            permissions.with(permission.resource, access)
        },
    )
}

/// The allowed change categories of design section 7 that a mapping can produce.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Change {
    /// Category 1: the resource required `sensitive_read` and now requires its domain's read.
    SensitiveRead,
    /// Category 2: a caller holding only the domain's write may now read.
    WriteIncludesRead,
    /// D-19 allows resolved callers to read the new notice gate boolean.
    NoticeGateMetaRead,
}

impl Change {
    fn label(self) -> &'static str {
        match self {
            Self::SensitiveRead => "1 sensitive read no longer guarded",
            Self::WriteIncludesRead => "2 write includes read",
            Self::NoticeGateMetaRead => "D-19 usage notice gate meta:read",
        }
    }
}

/// The category an admission difference belongs to, or `None` when no category explains it.
fn classify(
    old_scope: &str,
    permission: Permission,
    scopes: &BTreeSet<&'static str>,
    now_admitted: bool,
) -> Option<Change> {
    if old_scope == "sensitive_read" {
        return Some(Change::SensitiveRead);
    }
    let held_write = converted(scopes).get(permission.resource) == Some(Access::Write);
    (now_admitted && permission.access == Access::Read && held_write)
        .then_some(Change::WriteIncludesRead)
}

struct Comparison {
    /// Per resource, the categories its admission differences fall in.
    changes: BTreeMap<(Kind, String), BTreeSet<Change>>,
    /// Admission differences no category explains.
    unexplained: Vec<String>,
}

fn compare() -> Comparison {
    let before = scope_baseline();
    let after = mapping();
    let callers = scope_callers();
    let mut changes = BTreeMap::<_, BTreeSet<_>>::new();
    let mut unexplained = Vec::new();
    for (key @ (kind, name), row) in &before {
        let mapped = &after[key];
        for transport in TRANSPORTS {
            let exposed = row.targets.contains(&snake(transport));
            for caller in &callers {
                let old = scope_admits(*kind, name, row, transport, caller);
                let new = caller
                    .as_ref()
                    .is_some_and(|scopes| exposed && converted(scopes).permits(mapped.permission));
                if old == new {
                    continue;
                }
                let scopes = caller.as_ref().expect("unresolved callers never differ");
                let change = if *kind == Kind::Command
                    && name == "get_usage_notice_required"
                    && row.scope == "read"
                    && mapped.permission == Permission::new(Resource::Meta, Access::Read)
                    && new
                {
                    Some(Change::NoticeGateMetaRead)
                } else {
                    classify(row.scope, mapped.permission, scopes, new)
                };
                match change {
                    Some(change) => {
                        changes.entry(key.clone()).or_default().insert(change);
                    }
                    None => unexplained.push(format!(
                        "{} {name} on {}: {:?} {}",
                        snake(kind),
                        snake(transport),
                        scopes,
                        if new { "now admitted" } else { "now refused" }
                    )),
                }
            }
        }
    }
    Comparison {
        changes,
        unexplained,
    }
}

/// The committed report: the change list and, per role, the sensitive resources it reaches.
fn report() -> String {
    let mapped = mapping();
    let additions = additions();
    let comparison = compare();
    let mut output = String::from(
        "# Generated by export_permission_mapping_report; do not edit.\n\
         ## Change list: kind | name | old scope | new permission | categories\n",
    );
    let old = scope_baseline();
    for (key @ (kind, name), changes) in &comparison.changes {
        let categories: Vec<_> = changes.iter().map(|change| change.label()).collect();
        writeln!(
            output,
            "{} | {name} | {} | {} | {}",
            snake(kind),
            old[key].scope,
            mapped[key].permission,
            categories.join("; ")
        )
        .unwrap();
    }
    for role in ROLES {
        let permissions = role.permissions();
        let reached: Vec<_> = mapped
            .iter()
            .map(|(key, row)| (key, row.sensitive, row.permission))
            .chain(
                additions
                    .iter()
                    .flat_map(|(_, table)| table)
                    .map(|(key, row)| (key, row.sensitive, row.permission)),
            )
            .filter(|(_, sensitive, permission)| *sensitive && permissions.permits(*permission))
            .map(|((kind, name), _, _)| format!("{} {name}", snake(kind)))
            .collect();
        writeln!(
            output,
            "## Sensitive resources {role} reaches ({}): {}",
            reached.len(),
            reached.join(", ")
        )
        .unwrap();
    }
    output
}

fn path(relative: &str) -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(relative)
}

#[test]
#[ignore = "explicit generator; the freshness test never writes"]
fn export_permission_mapping_report() {
    fs::write(path(REPORT), report()).expect("the mapping report must be writable");
}

#[test]
fn mapping_report_is_fresh() {
    let committed = fs::read_to_string(path(REPORT)).unwrap_or_default();
    assert!(
        committed == report(),
        "the mapping report is stale; run export_permission_mapping_report explicitly"
    );
}

/// The switch put the mapping in force: every resource requires, marks and exposes exactly what
/// the reviewed mapping gives it.
#[test]
fn the_resource_table_holds_the_mapping() {
    let mut mapped = mapping();
    // Retired queries remain in the frozen historical mapping.
    for name in ["fetch_latest_core_versions", "get_core_version"] {
        assert!(mapped.remove(&(Kind::Command, name.into())).is_some());
    }
    let mut table = current();
    // The frozen mapping predates the ubus target, which the current baseline covers.
    for row in table.values_mut() {
        row.targets.retain(|target| target != "ubus");
    }
    let additions = additions();
    for (namespace, resources) in &additions {
        for (key, expected) in resources {
            assert!(
                !mapped.contains_key(key),
                "post-migration row shadows a frozen row"
            );
            assert_eq!(table.remove(key).as_ref(), Some(expected), "{key:?}");
            let resource = nyanpasu_rpc_protocol::permission::RESOURCES
                .iter()
                .find(|r| r.name == key.1)
                .unwrap();
            assert_eq!(resource.namespace, *namespace);
            assert_eq!(resource.source, PermissionSource::Derived);
        }
    }
    assert_eq!(
        table.keys().collect::<BTreeSet<_>>(),
        mapped.keys().collect::<BTreeSet<_>>()
    );
    for (key, row) in &table {
        let expected = &mapped[key];
        assert_eq!(row.permission, expected.permission, "{key:?}");
        assert_eq!(row.sensitive, expected.sensitive, "{key:?}");
        assert_eq!(row.targets, expected.targets, "{key:?}");
    }
    // Every resource sits in the namespace tree where the mapping placed it.
    for resource in nyanpasu_rpc_protocol::permission::RESOURCES {
        if additions
            .iter()
            .any(|(_, table)| table.keys().any(|(_, name)| name == resource.name))
        {
            continue;
        }
        let expected = mapped
            .iter()
            .find(|((_, name), _)| name == resource.name)
            .map(|(_, mapped)| mapped.namespace.as_str());
        assert_eq!(Some(resource.namespace), expected, "{}", resource.name);
    }
}

#[test]
fn mapping_covers_the_baseline_with_its_exposure() {
    let before = scope_baseline();
    let after = mapping();
    let mapped: BTreeSet<_> = after.keys().collect();
    assert_eq!(mapped, before.keys().collect());
    for (key, row) in &before {
        assert_eq!(after[key].targets, row.targets, "{key:?}");
    }
}

#[test]
fn requirements_follow_the_reference_derivation() {
    let before = scope_baseline();
    let mut overrides = 0;
    for ((kind, name), mapped) in mapping() {
        let effect = &before[&(kind, name.clone())].effect;
        assert_eq!(derive(kind, effect, &mapped), mapped.permission, "{name}");
        if let Some(access) = mapped.override_access {
            overrides += 1;
            assert_eq!(kind, Kind::Command, "{name}: only commands override");
            let natural = if effect == "mutation" {
                Access::Write
            } else {
                Access::Read
            };
            assert_ne!(access, natural, "{name}: an override must change the level");
        }
    }
    assert!(overrides <= MAX_OVERRIDES, "{overrides} overrides");
}

#[test]
fn meta_and_remote_keep_their_boundaries() {
    let mapping = mapping();
    let meta: Vec<_> = mapping
        .iter()
        .filter(|(_, mapped)| mapped.permission.resource == Resource::Meta)
        .map(|((_, name), _)| name.as_str())
        .collect();
    assert_eq!(meta, ["get_usage_notice_required", "rpc_describe"]);
    for ((_, name), mapped) in &mapping {
        if mapped.permission.resource == Resource::Remote {
            assert!(!mapped.targets.contains(&snake(RpcTarget::Http)), "{name}");
        }
    }
}

#[test]
fn sensitive_markings_carry_over_every_sensitive_read() {
    let before = scope_baseline();
    for (key, mapped) in mapping() {
        let name = &key.1;
        let was_sensitive = before[&key].scope == "sensitive_read";
        assert_eq!(mapped.sensitive, was_sensitive, "{name}");
        if mapped.sensitive {
            assert_eq!(mapped.permission.access, Access::Read, "{name}");
        }
    }
}

#[test]
fn every_admission_difference_has_a_category() {
    let comparison = compare();
    assert!(
        comparison.unexplained.is_empty(),
        "{}",
        comparison.unexplained.join("\n")
    );
}

#[test]
fn d19_is_reported_as_a_new_meta_read_admission() {
    let comparison = compare();
    assert_eq!(
        comparison
            .changes
            .get(&(Kind::Command, "get_usage_notice_required".to_owned())),
        Some(&BTreeSet::from([Change::NoticeGateMetaRead]))
    );
}

#[test]
fn comparison_flags_a_requirement_outside_the_categories() {
    let changed = classify(
        "system",
        Permission::new(Resource::Settings, Access::Write),
        &BTreeSet::from(["settings"]),
        true,
    );
    assert_eq!(changed, None);
}

/// The test-only conversion of design section 7, on the permission model's own types.
#[test]
fn legacy_scopes_convert_to_the_design_permissions() {
    use Access::Write;
    assert_eq!(
        converted(&BTreeSet::from(["read"])),
        Role::Viewer.permissions()
    );
    assert_eq!(
        converted(&BTreeSet::from(["sensitive_read"])),
        Permissions::NONE
    );
    assert_eq!(
        converted(&BTreeSet::from(["read", "settings"])),
        Role::Viewer
            .permissions()
            .with(Resource::Settings, Write)
            .with(Resource::Logs, Write)
            .with(Resource::Traffic, Write)
    );
    assert_eq!(
        converted(&SCOPES.into_iter().collect()),
        Role::Owner.permissions()
    );
    assert_eq!(
        converted(&BTreeSet::from(["proxy"])).get(Resource::Proxy),
        Some(Write)
    );
}
