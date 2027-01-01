//! The runtime config keys post-processing decides, derived from the
//! settings. Every key Nyanpasu writes, removes or fills in is listed here;
//! the steps only walk these trees.

use std::sync::Arc;

use indexmap::IndexMap;

use crate::{
    clash::{config::tun_stack::TunStack, features::TunKey},
    runtime::{
        post_process::{OwnedFields, Ownership, OwnershipEntries},
        value::{ConfigObject, ConfigValue},
    },
};

use super::{
    DnsParams, GuardInputs, OverriddenField, StepLogEntry, TunFlavor, TunParams, TunStackWrite,
};

/// The `dns` keys a profile uses to send lookups to its own resolvers. They
/// are reported when Nyanpasu's `dns` replaces them.
const PROFILE_RESOLVER_KEYS: [&str; 3] = [
    "nameserver-policy",
    "proxy-server-nameserver",
    "proxy-server-nameserver-policy",
];

/// Where the core listens for the system resolver. A system resolver address
/// has no port, so it has to be 53.
const SYSTEM_DNS_LISTEN: &str = "127.0.0.1:53";

/// Every key post-processing decides: the guard's, then `tun`, then `dns`
/// with what TUN needs of it, then `hosts`, then the `profile` cache. `config`
/// is the profiles' result.
pub(super) fn ownership(
    guard: &GuardInputs<'_>,
    tun: &TunParams,
    dns: &DnsParams,
    config: &ConfigValue,
) -> OwnershipEntries {
    let mut entries = guard_ownership(guard);
    entries.extend(tun_ownership(tun));
    entries.extend(dns_ownership(tun, dns, config));
    entries.extend(hosts_ownership(dns));
    entries.push(cache_ownership());
    entries
}

/// The top-level keys the guard owns: the typed overrides, then the resolved
/// ports. Nyanpasu owns `port` and `socks-port` like `mixed-port`: an unset
/// one is removed, so a profile cannot open a listener the user turned off or
/// take the `mixed-port` before the mixed listener binds (#5678).
pub(super) fn guard_ownership(guard: &GuardInputs<'_>) -> OwnershipEntries {
    let mut entries = guard.overrides.ownership_entries();
    entries.push((
        "mixed-port",
        Ownership::Forced(number(guard.ports.mixed_port)),
    ));
    for (key, port) in [
        ("port", guard.ports.port),
        ("socks-port", guard.ports.socks_port),
    ] {
        entries.push((
            key,
            port.map_or(Ownership::Removed, |port| Ownership::Forced(number(port))),
        ));
    }
    for (key, port) in [
        ("redir-port", guard.ports.redir_port),
        ("tproxy-port", guard.ports.tproxy_port),
    ] {
        if let Some(port) = port {
            entries.push((key, Ownership::Forced(number(port))));
        }
    }
    if let Some(mark) = guard.routing_mark {
        entries.push((
            "routing-mark",
            Ownership::Forced(ConfigValue::Number(mark.into())),
        ));
    }
    if let Some(controller) = &guard.ports.external_controller {
        entries.push(("external-controller", Ownership::Forced(string(controller))));
    }
    entries
}

/// `tun`. While TUN is off, a `tun` the profiles wrote is turned off and none
/// is created; its `stack` and `congestion-controller` are still decided by
/// Nyanpasu so a value the selected core does not accept cannot fail validation.
pub(super) fn tun_ownership(tun: &TunParams) -> OwnershipEntries {
    let entries = if tun.enable {
        tun_entries(tun)
    } else {
        let mut entries = vec![("enable", Ownership::Forced(ConfigValue::Bool(false)))];
        extend_tun_stack_entries(&mut entries, tun);
        entries
    };
    vec![(
        "tun",
        Ownership::Table {
            entries,
            create: tun.enable,
        },
    )]
}

/// `dns`, the one place that decides it. Nyanpasu's table replaces the
/// profiles' whole. TUN answers lookups through the core, so it turns DNS on
/// whichever source decides the table, and fills in a fake-IP setup only
/// where the profiles left keys out. Where the host points the system DNS at
/// the core, an unset `listen` is filled in from either source.
pub(super) fn dns_ownership(
    tun: &TunParams,
    dns: &DnsParams,
    config: &ConfigValue,
) -> OwnershipEntries {
    match (&dns.dns, tun.enable) {
        (Some(table), true) => vec![("dns", Ownership::Forced(with_tun_needs(table, dns)))],
        (Some(table), false) => vec![("dns", Ownership::Forced(table.clone()))],
        (None, true) => vec![(
            "dns",
            Ownership::Table {
                entries: dns_entries(tun, dns, config),
                create: true,
            },
        )],
        (None, false) => Vec::new(),
    }
}

/// `hosts`: Nyanpasu's table replaces the profiles' whole, and an empty one
/// removes theirs.
pub(super) fn hosts_ownership(dns: &DnsParams) -> OwnershipEntries {
    match &dns.hosts {
        Some(table) if table.as_object_arc().is_some_and(|map| map.is_empty()) => {
            vec![("hosts", Ownership::Removed)]
        }
        Some(table) => vec![("hosts", Ownership::Forced(table.clone()))],
        None => Vec::new(),
    }
}

fn with_tun_needs(table: &ConfigValue, dns: &DnsParams) -> ConfigValue {
    let mut map = table
        .as_object_arc()
        .map(|map| (**map).clone())
        .unwrap_or_default();
    map.insert(Arc::from("enable"), ConfigValue::Bool(true));
    if dns.system_dns_takeover && map.get("listen").is_none_or(is_unset) {
        map.insert(Arc::from("listen"), string(SYSTEM_DNS_LISTEN));
    }
    ConfigValue::Object(Arc::new(map))
}

/// The `profile` cache. An existing `profile` is kept whole; its keys are not
/// filled in.
pub(super) fn cache_ownership() -> (&'static str, Ownership) {
    (
        "profile",
        Ownership::Default(object([
            ("store-selected", ConfigValue::Bool(true)),
            ("store-fake-ip", ConfigValue::Bool(false)),
        ])),
    )
}

fn tun_entries(tun: &TunParams) -> OwnershipEntries {
    let mut entries = vec![("enable", Ownership::Forced(ConfigValue::Bool(true)))];
    entries.extend(tun.overrides.ownership_entries());
    match tun.flavor {
        TunFlavor::ClashRs => {
            entries.push(("device-id", Ownership::Default(string("dev://utun1989"))));
        }
        TunFlavor::Standard { .. } => {
            extend_tun_stack_entries(&mut entries, tun);
            entries.extend([
                ("dns-hijack", Ownership::Default(strings(&["any:53"]))),
                (
                    "auto-detect-interface",
                    Ownership::Default(ConfigValue::Bool(true)),
                ),
            ]);
        }
    }
    entries
}

fn extend_tun_stack_entries(entries: &mut OwnershipEntries, tun: &TunParams) {
    let TunFlavor::Standard {
        stack,
        congestion_controller,
    } = tun.flavor
    else {
        return;
    };
    // The stack is Nyanpasu's: providers write their configs for
    // mihomo, so a profile's stack may not suit the selected core.
    match stack {
        TunStackWrite::Omitted => {}
        TunStackWrite::Selected(stack) | TunStackWrite::Downgraded { written: stack, .. } => {
            entries.push((
                TunKey::Stack.as_str(),
                Ownership::Forced(string(stack.as_ref())),
            ))
        }
    }
    match (stack, congestion_controller) {
        (_, Some(controller)) => entries.push((
            TunKey::CongestionController.as_str(),
            Ownership::Forced(string(controller.as_ref())),
        )),
        (TunStackWrite::Selected(TunStack::Mips), None) => {
            entries.push((TunKey::CongestionController.as_str(), Ownership::Removed));
        }
        _ => {}
    }
}

/// The boolean guard fields Nyanpasu forces to the other value than `config`,
/// the profiles' result, sets. A key the profiles left out is filled in, not
/// overridden, and the secret and the host bindings are not booleans.
pub(super) fn overridden_guard_fields(
    guard: &GuardInputs<'_>,
    config: &ConfigValue,
) -> Vec<OverriddenField> {
    let Some(root) = config.as_object_arc() else {
        return Vec::new();
    };
    guard
        .overrides
        .ownership_entries()
        .into_iter()
        .filter_map(|(key, ownership)| match (ownership, root.get(key)) {
            (Ownership::Forced(ConfigValue::Bool(forced)), Some(ConfigValue::Bool(profile)))
                if *profile != forced =>
            {
                Some(OverriddenField {
                    key: key.to_owned(),
                    profile: *profile,
                    forced,
                })
            }
            _ => None,
        })
        .collect()
}

/// What the managed settings step reports about the settings it applies to
/// `config`, the profiles' result.
pub(super) fn managed_settings_logs(
    tun: &TunParams,
    dns: &DnsParams,
    config: &ConfigValue,
) -> Vec<StepLogEntry> {
    let mut logs = Vec::new();
    let has_tun = tun.enable
        || config
            .as_object_arc()
            .and_then(|map| map.get(TunKey::TABLE))
            .and_then(ConfigValue::as_object_arc)
            .is_some();
    if let TunFlavor::Standard {
        stack: TunStackWrite::Downgraded { selected, written },
        ..
    } = tun.flavor
        && has_tun
    {
        logs.push(StepLogEntry::warn(format!(
            "the selected core does not support the TUN stack `{}`; `{}` is used instead",
            selected.as_ref(),
            written.as_ref(),
        )));
    }
    logs.extend(dns.warnings.iter().map(StepLogEntry::warn));
    let Some(table) = &dns.dns else {
        return logs;
    };
    let disabled = table
        .as_object_arc()
        .and_then(|map| map.get("enable"))
        .is_some_and(|enable| *enable == ConfigValue::Bool(false));
    if tun.enable && disabled {
        logs.push(StepLogEntry::warn(
            "TUN mode answers DNS through the core, so `dns.enable` is written as true",
        ));
    }
    let replaced: Vec<String> = profile_dns(config)
        .map(|profile_dns| {
            PROFILE_RESOLVER_KEYS
                .into_iter()
                .filter(|key| profile_dns.get(*key).is_some_and(|value| !is_empty(value)))
                .map(|key| format!("`{key}`"))
                .collect()
        })
        .unwrap_or_default();
    if !replaced.is_empty() {
        logs.push(StepLogEntry::warn(format!(
            "Nyanpasu's DNS settings replace the profile's `dns`, including its {}",
            replaced.join(", "),
        )));
    }
    logs
}

fn profile_dns(config: &ConfigValue) -> Option<&Arc<ConfigObject>> {
    config
        .as_object_arc()
        .and_then(|root| root.get("dns"))
        .and_then(ConfigValue::as_object_arc)
}

fn is_empty(value: &ConfigValue) -> bool {
    match value {
        ConfigValue::Null => true,
        ConfigValue::Array(items) => items.is_empty(),
        ConfigValue::Object(map) => map.is_empty(),
        _ => false,
    }
}

/// A null or empty scalar, which the cores read as a missing key.
fn is_unset(value: &ConfigValue) -> bool {
    match value {
        ConfigValue::Null => true,
        ConfigValue::String(text) => text.is_empty(),
        _ => false,
    }
}

fn dns_entries(tun: &TunParams, dns: &DnsParams, config: &ConfigValue) -> OwnershipEntries {
    let mut entries = vec![
        ("enable", Ownership::Forced(ConfigValue::Bool(true))),
        ("enhanced-mode", Ownership::Default(string("fake-ip"))),
        ("fake-ip-range", Ownership::Default(string("198.18.0.1/16"))),
        (
            "nameserver",
            Ownership::Default(strings(&["114.114.114.114", "223.5.5.5", "8.8.8.8"])),
        ),
        ("fallback", Ownership::Default(strings(&[]))),
    ];
    if dns.system_dns_takeover {
        // A default keeps a null the profiles wrote.
        let own = if profile_dns(config)
            .and_then(|dns| dns.get("listen"))
            .is_some_and(is_unset)
        {
            Ownership::Forced
        } else {
            Ownership::Default
        };
        entries.push(("listen", own(string(SYSTEM_DNS_LISTEN))));
    }
    if tun.windows_fake_ip_filter {
        entries.push((
            "fake-ip-filter",
            Ownership::Default(strings(&[
                "dns.msftncsi.com",
                "www.msftncsi.com",
                "www.msftconnecttest.com",
            ])),
        ));
    }
    entries
}

fn number(value: u16) -> ConfigValue {
    ConfigValue::Number(serde_json::Number::from(value))
}

fn string(text: &str) -> ConfigValue {
    ConfigValue::String(Arc::from(text))
}

fn strings(items: &[&str]) -> ConfigValue {
    ConfigValue::Array(items.iter().map(|item| string(item)).collect())
}

fn object<const N: usize>(entries: [(&str, ConfigValue); N]) -> ConfigValue {
    let map: ConfigObject = entries
        .into_iter()
        .map(|(key, value)| (Arc::from(key), value))
        .collect::<IndexMap<_, _>>();
    ConfigValue::Object(Arc::new(map))
}
