//! Composition seed + extend_proxies_from (clean-design §7.3–7.5, 11 rules).

use std::{collections::HashMap, sync::Arc};

use crate::{
    profile::{CompositionConfig, DuplicateNamePolicy, ProfileId, Profiles},
    runtime::{
        snapshot::{ConfigExecutionRole, ConfigSnapshotsBuilder, OperatorTag},
        value::ConfigValue,
    },
};

use super::{
    Halted, HaltedStep, LogSink, apply_transform,
    artifact::StepLogEntry,
    or_halt,
    ports::{ProfileContentSource, ScriptRunner},
    scoped::build_scoped_file,
    value_util::{clean_seed, obj_get, obj_insert},
};

pub(super) fn run_composition(
    profiles: &Profiles,
    content: &dyn ProfileContentSource,
    runner: &dyn ScriptRunner,
    logs: &mut LogSink,
    composition_id: &ProfileId,
    composition: &CompositionConfig,
) -> Result<(ConfigSnapshotsBuilder, Arc<ConfigValue>), Halted> {
    // 规则 1/2：Some(base) → scoped base 起步；None → clean seed。
    let (mut builder, mut working) = match &composition.base {
        Some(base_id) => {
            let base = build_scoped_file(
                profiles,
                content,
                runner,
                logs,
                base_id,
                ConfigExecutionRole::CompositionBase {
                    composition_id: composition_id.clone(),
                },
            )?;
            let working = base.value.clone();
            let mut builder = ConfigSnapshotsBuilder::new_root(
                working.clone(),
                OperatorTag::CompositionRoot {
                    profile_id: composition_id.clone(),
                    base: Some(base_id.clone()),
                },
            );
            or_halt!(
                builder.attach_independent_branch(builder.root_node_id(), base.builder),
                builder
            );
            (builder, working)
        }
        None => {
            let seed = Arc::new(clean_seed());
            let builder = ConfigSnapshotsBuilder::new_root(
                seed.clone(),
                OperatorTag::CompositionRoot {
                    profile_id: composition_id.clone(),
                    base: None,
                },
            );
            (builder, seed)
        }
    };

    // 规则 5/6：按声明序；成员先完成 scoped 解析与自身 transforms。
    for (index, composition_member) in composition.extend_proxies_from.iter().enumerate() {
        let member_id = &composition_member.profile;
        let contributor_index = index as u32;
        let member = match build_scoped_file(
            profiles,
            content,
            runner,
            logs,
            member_id,
            ConfigExecutionRole::CompositionContributor {
                composition_id: composition_id.clone(),
                contributor_index,
            },
        ) {
            Ok(member) => member,
            Err(Halted {
                error,
                builder: member,
                step,
            }) => {
                // The members before it stay; the failed member's own steps
                // join them when it recorded any.
                if let Some(member) = member {
                    let at = builder.current_node_id();
                    // A branch that does not attach leaves the earlier members.
                    let _ = builder.attach_independent_branch(at, *member);
                }
                return Err(Halted {
                    error,
                    builder: Some(Box::new(builder)),
                    step,
                });
            }
        };
        or_halt!(
            builder.attach_independent_branch(builder.current_node_id(), member.builder),
            builder
        );

        let tag = OperatorTag::ExtendProxiesStep {
            composition_id: composition_id.clone(),
            contributor_profile_id: member_id.clone(),
            contributor_index,
        };
        let mut entries = Vec::new();
        working = Arc::new(append_proxies(
            &working,
            &member.value,
            member_id,
            composition_member.effective_prefix(),
            composition.duplicate_names,
            &mut entries,
        ));
        logs.extend(tag.node_key(), entries);
        or_halt!(builder.push(tag, working.clone()), builder);
    }

    // composition 自身 transforms：host=composition、role=Selected（composition
    // 只能被选中，不能作为成员——validate 保证）。
    for (index, transform_id) in composition.transforms.iter().enumerate() {
        let (next, kind, entries, failed) = or_halt!(
            apply_transform(
                profiles,
                content,
                runner,
                transform_id,
                Some(composition_id),
                &working,
            ),
            builder,
            HaltedStep::Transform {
                profile_id: transform_id.clone()
            }
        );
        let tag = OperatorTag::ScopedTransform {
            host_profile_id: composition_id.clone(),
            role: ConfigExecutionRole::Selected,
            transform_profile_id: transform_id.clone(),
            transform_kind: kind,
            step_index: index as u32,
        };
        logs.failed_profile(transform_id, failed);
        logs.extend(tag.node_key(), entries);
        or_halt!(builder.push(tag, next.clone()), builder);
        working = next;
    }

    Ok((builder, working))
}

/// 规则 3/4/7/8/9/10 + D11 宽容化（缺 proxies → WARN + 空；工作配置缺键 →
/// 建列表；非序列 → WARN + 跳过，保留用户数据）。
///
/// Each contributed proxy gets `prefix` in front of its name, then a name that
/// is already a proxy or a proxy group in the working config (or was added
/// earlier in this call) is resolved by `policy`. Proxies without a string
/// `name` are appended unchanged.
pub(super) fn append_proxies(
    working: &ConfigValue,
    member: &ConfigValue,
    member_id: &ProfileId,
    prefix: Option<&str>,
    policy: DuplicateNamePolicy,
    logs: &mut Vec<StepLogEntry>,
) -> ConfigValue {
    let extracted: Vec<ConfigValue> = match obj_get(member, "proxies") {
        Some(value) => match value.as_array_arc() {
            Some(items) => items.to_vec(),
            None => {
                logs.push(StepLogEntry::warn(format!(
                    "member {member_id} `proxies` is not a sequence, contributed nothing"
                )));
                Vec::new()
            }
        },
        None => {
            logs.push(StepLogEntry::warn(format!(
                "member {member_id} has no `proxies`, contributed nothing"
            )));
            Vec::new()
        }
    };

    let mut next = match obj_get(working, "proxies") {
        Some(value) => match value.as_array_arc() {
            Some(items) => items.to_vec(),
            None => {
                logs.push(StepLogEntry::warn(
                    "working config `proxies` is not a sequence, append skipped",
                ));
                return working.clone();
            }
        },
        None => Vec::new(),
    };
    let mut taken = taken_names(working, &next);
    let mut dropped = 0usize;
    let mut renamed = 0usize;
    for proxy in extracted {
        let proxy = prefix_name(proxy, prefix);
        match resolve_name(proxy, policy, &mut taken) {
            Resolved::Keep(proxy) => next.push(proxy),
            Resolved::Renamed(proxy) => {
                renamed += 1;
                next.push(proxy);
            }
            Resolved::Dropped => dropped += 1,
        }
    }
    let mut parts = Vec::new();
    if dropped > 0 {
        parts.push(format!("dropped {dropped} duplicate proxies"));
    }
    if renamed > 0 {
        parts.push(format!("renamed {renamed} colliding proxies"));
    }
    if !parts.is_empty() {
        logs.push(StepLogEntry::warn(format!(
            "member {member_id}: {}",
            parts.join(", ")
        )));
    }
    obj_insert(working, "proxies", ConfigValue::Array(Arc::from(next)))
}

/// Name -> the proxy that owns it. A proxy group owns its name without a
/// proxy value, so nothing is ever "identical" to it.
type TakenNames = HashMap<String, Option<ConfigValue>>;

fn taken_names(working: &ConfigValue, proxies: &[ConfigValue]) -> TakenNames {
    let mut taken = TakenNames::new();
    for proxy in proxies {
        if let Some(name) = proxy_name(proxy) {
            taken.insert(name.to_owned(), Some(proxy.clone()));
        }
    }
    let groups = obj_get(working, "proxy-groups").and_then(ConfigValue::as_array_arc);
    for group in groups.into_iter().flat_map(|groups| groups.iter()) {
        if let Some(name) = proxy_name(group) {
            taken.insert(name.to_owned(), None);
        }
    }
    taken
}

fn proxy_name(proxy: &ConfigValue) -> Option<&str> {
    match obj_get(proxy, "name")? {
        ConfigValue::String(name) => Some(name),
        _ => None,
    }
}

fn prefix_name(proxy: ConfigValue, prefix: Option<&str>) -> ConfigValue {
    match (prefix, proxy_name(&proxy)) {
        (Some(prefix), Some(name)) => {
            let prefixed = ConfigValue::String(Arc::from(format!("{prefix}{name}")));
            obj_insert(&proxy, "name", prefixed)
        }
        _ => proxy,
    }
}

enum Resolved {
    Keep(ConfigValue),
    Renamed(ConfigValue),
    Dropped,
}

fn resolve_name(
    proxy: ConfigValue,
    policy: DuplicateNamePolicy,
    taken: &mut TakenNames,
) -> Resolved {
    let Some(name) = proxy_name(&proxy).map(str::to_owned) else {
        return Resolved::Keep(proxy);
    };
    let Some(owner) = taken.get(&name) else {
        taken.insert(name, Some(proxy.clone()));
        return Resolved::Keep(proxy);
    };
    if policy == DuplicateNamePolicy::Drop || owner.as_ref() == Some(&proxy) {
        return Resolved::Dropped;
    }
    let free = (2..)
        .map(|n| format!("{name} {n}"))
        .find(|candidate| !taken.contains_key(candidate))
        .expect("an unbounded range always yields a free name");
    let renamed = obj_insert(
        &proxy,
        "name",
        ConfigValue::String(Arc::from(free.as_str())),
    );
    taken.insert(free, Some(renamed.clone()));
    Resolved::Renamed(renamed)
}
