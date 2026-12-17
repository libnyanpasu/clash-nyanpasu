use serde_json::json;

use super::support::pid;
use crate::{
    profile::DuplicateNamePolicy,
    runtime::{
        executor::{StepLogLevel, compose::append_proxies},
        value::ConfigValue,
    },
};

fn value(json: serde_json::Value) -> ConfigValue {
    ConfigValue::try_from(json).unwrap()
}

#[test]
fn append_extracts_only_proxies_in_order_and_drops_identical_duplicates() {
    // 规则 5/7/8/9/10：按序追加、只取 proxies、不并其他字段；完全相同的重名被丢弃。
    let mut logs = Vec::new();
    let working = value(json!({ "proxies": [{ "name": "a" }], "rules": ["r1"] }));
    let member = value(json!({ "proxies": [{ "name": "a" }, { "name": "b" }], "rules": ["r2"] }));
    let result = append_proxies(
        &working,
        &member,
        &pid("m"),
        None,
        DuplicateNamePolicy::Rename,
        &mut logs,
    )
    .to_json();
    assert_eq!(
        result,
        json!({ "proxies": [{ "name": "a" }, { "name": "b" }], "rules": ["r1"] })
    );
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].level, StepLogLevel::Warn);
    assert!(
        logs[0]
            .message
            .contains("member m: dropped 1 duplicate proxies")
    );
}

fn append(
    working: serde_json::Value,
    member: serde_json::Value,
    prefix: Option<&str>,
    policy: DuplicateNamePolicy,
) -> (
    serde_json::Value,
    Vec<crate::runtime::executor::StepLogEntry>,
) {
    let mut logs = Vec::new();
    let result = append_proxies(
        &value(working),
        &value(member),
        &pid("m"),
        prefix,
        policy,
        &mut logs,
    );
    (result.to_json(), logs)
}

#[test]
fn prefix_applies_to_contributed_proxies_only() {
    let (result, logs) = append(
        json!({ "proxies": [{ "name": "base-node" }] }),
        json!({ "proxies": [{ "name": "x", "type": "ss" }, { "type": "no-name" }] }),
        Some("HK "),
        DuplicateNamePolicy::Rename,
    );
    assert_eq!(
        result["proxies"],
        json!([{ "name": "base-node" }, { "name": "HK x", "type": "ss" }, { "type": "no-name" }])
    );
    assert!(logs.is_empty());
}

#[test]
fn prefix_applies_when_working_has_no_proxies_key() {
    let (result, _) = append(
        json!({}),
        json!({ "proxies": [{ "name": "x" }] }),
        Some("P-"),
        DuplicateNamePolicy::Rename,
    );
    assert_eq!(result["proxies"], json!([{ "name": "P-x" }]));
}

#[test]
fn different_proxies_with_the_same_name_are_numbered() {
    let (result, logs) = append(
        json!({ "proxies": [{ "name": "a", "server": "1" }] }),
        json!({ "proxies": [
            { "name": "a", "server": "2" },
            { "name": "a", "server": "3" },
            { "name": "a 2", "server": "4" }
        ] }),
        None,
        DuplicateNamePolicy::Rename,
    );
    assert_eq!(
        result["proxies"],
        json!([
            { "name": "a", "server": "1" },
            { "name": "a 2", "server": "2" },
            { "name": "a 3", "server": "3" },
            { "name": "a 2 2", "server": "4" }
        ])
    );
    assert_eq!(logs.len(), 1);
    assert!(logs[0].message.contains("renamed 3"));
    assert!(!logs[0].message.contains("dropped"));
}

#[test]
fn drop_policy_drops_every_collision() {
    let (result, logs) = append(
        json!({ "proxies": [{ "name": "a", "server": "1" }] }),
        json!({ "proxies": [{ "name": "a", "server": "2" }, { "name": "b" }, { "name": "b" }] }),
        None,
        DuplicateNamePolicy::Drop,
    );
    assert_eq!(
        result["proxies"],
        json!([{ "name": "a", "server": "1" }, { "name": "b" }])
    );
    assert_eq!(logs.len(), 1);
    assert!(logs[0].message.contains("dropped 2 duplicate proxies"));
}

#[test]
fn a_proxy_group_name_is_taken_even_for_an_identical_looking_proxy() {
    let (result, logs) = append(
        json!({ "proxies": [], "proxy-groups": [{ "name": "Auto", "type": "select" }] }),
        json!({ "proxies": [{ "name": "Auto", "type": "select" }] }),
        None,
        DuplicateNamePolicy::Rename,
    );
    assert_eq!(
        result["proxies"],
        json!([{ "name": "Auto 2", "type": "select" }])
    );
    assert!(logs[0].message.contains("renamed 1"));
}

#[test]
fn a_prefixed_collision_is_judged_after_prefixing() {
    let (result, logs) = append(
        json!({ "proxies": [{ "name": "HK a" }] }),
        json!({ "proxies": [{ "name": "a" }] }),
        Some("HK "),
        DuplicateNamePolicy::Rename,
    );
    assert_eq!(result["proxies"], json!([{ "name": "HK a" }]));
    assert!(logs[0].message.contains("dropped 1"));
}

#[test]
fn a_clean_merge_logs_nothing() {
    let (_, logs) = append(
        json!({ "proxies": [{ "name": "a" }] }),
        json!({ "proxies": [{ "name": "b" }] }),
        None,
        DuplicateNamePolicy::Drop,
    );
    assert!(logs.is_empty());
}

#[test]
fn member_without_proxies_warns_and_contributes_nothing() {
    // D11（旧 merge_profiles 此处 panic，差异 #3）。
    let mut logs = Vec::new();
    let working = value(json!({ "proxies": [] }));
    let member = value(json!({ "rules": [] }));
    let result = append_proxies(
        &working,
        &member,
        &pid("m"),
        None,
        DuplicateNamePolicy::Rename,
        &mut logs,
    )
    .to_json();
    assert_eq!(result, json!({ "proxies": [] }));
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].level, StepLogLevel::Warn);
}

#[test]
fn working_without_proxies_creates_list_then_appends() {
    let mut logs = Vec::new();
    let working = value(json!({ "rules": [] }));
    let member = value(json!({ "proxies": [{ "name": "m" }] }));
    let result = append_proxies(
        &working,
        &member,
        &pid("m"),
        None,
        DuplicateNamePolicy::Rename,
        &mut logs,
    )
    .to_json();
    assert_eq!(result, json!({ "rules": [], "proxies": [{ "name": "m" }] }));
}

#[test]
fn non_sequence_working_proxies_warns_and_skips() {
    let mut logs = Vec::new();
    let working = value(json!({ "proxies": 3 }));
    let member = value(json!({ "proxies": [{ "name": "m" }] }));
    let result = append_proxies(
        &working,
        &member,
        &pid("m"),
        None,
        DuplicateNamePolicy::Rename,
        &mut logs,
    )
    .to_json();
    assert_eq!(result, json!({ "proxies": 3 }));
    assert_eq!(logs.len(), 1);
}

#[test]
fn disabled_transform_engine_is_a_structured_pipeline_failure() {
    use super::{
        orders::base_inputs,
        support::{
            FakeScriptRunner, MapContentSource, RunReply, composition_item, config_file_item,
            profiles_with, script_item,
        },
    };
    use crate::{
        profile::ScriptRuntime,
        runtime::executor::{
            ExecutionTarget, RuntimePipelineError, ScriptExecutionError, ScriptOperation, execute,
        },
    };

    for runtime in [ScriptRuntime::JavaScript, ScriptRuntime::Lua] {
        for host in ["composition", "base", "first", "second"] {
            let transforms = |id| if host == id { vec!["script"] } else { vec![] };
            let profiles = profiles_with(
                Some("composition"),
                &[],
                &[],
                vec![
                    composition_item(
                        "composition",
                        Some("base"),
                        &["first", "second"],
                        &transforms("composition"),
                    ),
                    config_file_item("base", "base.yaml", &transforms("base")),
                    config_file_item("first", "first.yaml", &transforms("first")),
                    config_file_item("second", "second.yaml", &transforms("second")),
                    script_item("script", "script.txt", runtime),
                ],
            );
            profiles.validate().unwrap();
            let content = MapContentSource::from_pairs(&[
                ("base.yaml", "proxies: []"),
                ("first.yaml", "proxies: []"),
                ("second.yaml", "proxies: []"),
                ("script.txt", "disabled"),
            ]);
            let mut runner = FakeScriptRunner::default();
            runner.runs.insert("disabled".into(), RunReply::Unavailable);
            let overrides = super::builtin::fixed_overrides();
            let inputs = base_inputs(
                &profiles,
                ExecutionTarget::Selected(pid("composition")),
                &overrides,
                &[],
            );
            let failure = execute(&inputs, &content, &runner).unwrap_err();
            // The stopped build names the transform it could not run.
            assert_eq!(
                failure
                    .partial
                    .as_ref()
                    .and_then(|partial| partial.failed_step.clone()),
                Some(crate::runtime::executor::HaltedStep::Transform {
                    profile_id: pid("script")
                }),
                "{host}"
            );
            let error = failure.error;
            assert!(
                matches!(
                    error,
                    RuntimePipelineError::ExecuteScript {
                        source: ScriptExecutionError::StartEngine {
                            runtime: actual,
                            operation: ScriptOperation::Transform,
                        }
                    } if actual == runtime
                ),
                "{host}: {error:?}"
            );
        }
    }
}

#[test]
fn a_member_that_cannot_be_read_keeps_the_members_before_it() {
    use super::{
        orders::base_inputs,
        support::{
            FakeScriptRunner, MapContentSource, composition_item, config_file_item, profiles_with,
        },
    };
    use crate::runtime::{
        executor::{ExecutionTarget, RuntimePipelineError, execute},
        snapshot::OperatorTag,
    };

    let profiles = profiles_with(
        Some("composition"),
        &[],
        &[],
        vec![
            composition_item("composition", Some("base"), &["first", "second"], &[]),
            config_file_item("base", "base.yaml", &[]),
            config_file_item("first", "first.yaml", &[]),
            config_file_item("second", "second.yaml", &[]),
        ],
    );
    let content = MapContentSource::from_pairs(&[
        ("base.yaml", "proxies: []"),
        ("first.yaml", "proxies: [{name: a}]"),
    ]);
    let overrides = super::builtin::fixed_overrides();
    let inputs = base_inputs(
        &profiles,
        ExecutionTarget::Selected(pid("composition")),
        &overrides,
        &[],
    );
    let failure = execute(&inputs, &content, &FakeScriptRunner::default()).unwrap_err();
    assert!(
        matches!(&failure.error, RuntimePipelineError::ContentSource { profile, .. } if *profile == pid("second")),
        "{:?}",
        failure.error
    );
    let partial = failure.partial.expect("the first member completed");
    assert_eq!(
        partial.failed_step,
        Some(crate::runtime::executor::HaltedStep::Profile {
            profile_id: pid("second")
        })
    );
    let tags: Vec<_> = partial.graph.nodes.iter().map(|node| &node.tag).collect();
    assert!(matches!(
        tags[partial.graph.root_id as usize],
        OperatorTag::CompositionRoot { .. }
    ));
    assert!(matches!(
        tags[partial.last_node as usize],
        OperatorTag::ExtendProxiesStep { contributor_profile_id, .. } if *contributor_profile_id == pid("first")
    ));
    for id in ["base", "first"] {
        assert!(tags.iter().any(
            |tag| matches!(tag, OperatorTag::FileConfigRoot { profile_id, .. } if *profile_id == pid(id))
        ));
    }
    // The failed member produced no output, so it has no node.
    assert!(!tags.iter().any(|tag| matches!(
        tag,
        OperatorTag::FileConfigRoot { profile_id, .. } if *profile_id == pid("second")
    )));
    assert_eq!(
        partial.graph.restore(partial.last_node).unwrap()["proxies"],
        json!([{ "name": "a" }])
    );
}

#[test]
fn a_selected_file_that_cannot_be_read_has_no_completed_steps() {
    use super::{
        orders::base_inputs,
        support::{FakeScriptRunner, MapContentSource, config_file_item, profiles_with},
    };
    use crate::runtime::executor::{ExecutionTarget, execute};

    let profiles = profiles_with(
        Some("selected"),
        &[],
        &[],
        vec![config_file_item("selected", "selected.yaml", &[])],
    );
    let overrides = super::builtin::fixed_overrides();
    let inputs = base_inputs(
        &profiles,
        ExecutionTarget::Selected(pid("selected")),
        &overrides,
        &[],
    );
    let failure = execute(
        &inputs,
        &MapContentSource::from_pairs(&[]),
        &FakeScriptRunner::default(),
    )
    .unwrap_err();
    assert!(failure.partial.is_none());
}
