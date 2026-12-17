//! Verifies that `RuntimePipeline` threads the exact `ScriptExecutionContext`
//! (`transform_id`, `target_profile_id`, and `StorageAccessMode::ReadOnly`) into
//! scoped, composition, global, and builtin script steps.

use std::sync::Mutex;

use crate::{
    clash::config::overrides::{ClashGuardOverrides, TunOverrides},
    profile::ScriptRuntime,
    runtime::{
        executor::{
            BuiltinTransform, DnsParams, ExecutionTarget, GuardInputs, PortError,
            ResolvedPortBindings, RuntimePipelineInputs, ScriptExecutionContext, ScriptRunner,
            StepLogEntry, TunFlavor, TunParams, TunStackWrite, execute,
        },
        value::ConfigValue,
    },
    script_storage::StorageAccessMode,
};

use super::support::{
    MapContentSource, composition_item, config_file_item, pid, profiles_with, script_item,
};

#[derive(Default)]
struct RecordingRunner {
    seen: Mutex<Vec<(String, ScriptExecutionContext)>>,
}

impl ScriptRunner for RecordingRunner {
    fn run(
        &self,
        _runtime: ScriptRuntime,
        source: &str,
        config: &ConfigValue,
        context: &ScriptExecutionContext,
        _logs: &mut Vec<StepLogEntry>,
    ) -> Result<ConfigValue, PortError> {
        self.seen
            .lock()
            .expect("recording runner")
            .push((source.to_owned(), context.clone()));
        Ok(config.clone())
    }

    fn eval_item_predicate(&self, _expr: &str, _item: &ConfigValue) -> Result<bool, PortError> {
        Ok(true)
    }

    fn eval_item_expr(&self, _expr: &str, item: &ConfigValue) -> Result<ConfigValue, PortError> {
        Ok(item.clone())
    }
}

fn run_with(
    profiles: &crate::profile::Profiles,
    target: ExecutionTarget,
    content: &MapContentSource,
    builtins: &[BuiltinTransform],
) -> Vec<(String, ScriptExecutionContext)> {
    let overrides = ClashGuardOverrides::default();
    let inputs = RuntimePipelineInputs {
        profiles,
        target,
        guard: GuardInputs {
            overrides: &overrides,
            ports: ResolvedPortBindings {
                mixed_port: 7890,
                ..Default::default()
            },
            routing_mark: None,
        },
        whitelist_enabled: false,
        tun: TunParams {
            enable: false,
            overrides: TunOverrides::default(),
            flavor: TunFlavor::Standard {
                stack: TunStackWrite::Omitted,
                congestion_controller: None,
            },
            windows_fake_ip_filter: false,
        },
        dns: DnsParams::default(),
        expand_include_all: false,
        builtin_transforms: builtins,
    };
    let runner = RecordingRunner::default();
    execute(&inputs, content, &runner).expect("pipeline execution should succeed");
    runner.seen.into_inner().expect("recording runner")
}

#[test]
fn pipeline_passes_readonly_context_with_exact_host_and_selected_targets() {
    let profiles = profiles_with(
        Some("comp"),
        &["tx-global"],
        &[],
        vec![
            config_file_item("base-cfg", "base.yaml", &["tx-base"]),
            config_file_item("member-cfg", "member.yaml", &["tx-member"]),
            composition_item("comp", Some("base-cfg"), &["member-cfg"], &["tx-comp"]),
            script_item("tx-base", "tx-base.js", ScriptRuntime::JavaScript),
            script_item("tx-member", "tx-member.js", ScriptRuntime::JavaScript),
            script_item("tx-comp", "tx-comp.js", ScriptRuntime::JavaScript),
            script_item("tx-global", "tx-global.js", ScriptRuntime::Lua),
        ],
    );
    let content = MapContentSource::from_pairs(&[
        ("base.yaml", "proxies: []\n"),
        ("member.yaml", "proxies: []\n"),
        ("tx-base.js", "src:tx-base"),
        ("tx-member.js", "src:tx-member"),
        ("tx-comp.js", "src:tx-comp"),
        ("tx-global.js", "src:tx-global"),
    ]);
    let builtins = [BuiltinTransform {
        name: "builtin-hy".to_owned(),
        runtime: ScriptRuntime::JavaScript,
        source: "src:builtin".to_owned(),
    }];

    let seen = run_with(
        &profiles,
        ExecutionTarget::Selected(pid("comp")),
        &content,
        &builtins,
    );

    assert_eq!(
        seen,
        vec![
            (
                "src:tx-base".to_owned(),
                ScriptExecutionContext {
                    transform_id: Some(pid("tx-base")),
                    target_profile_id: Some(pid("base-cfg")),
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
            (
                "src:tx-member".to_owned(),
                ScriptExecutionContext {
                    transform_id: Some(pid("tx-member")),
                    target_profile_id: Some(pid("member-cfg")),
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
            (
                "src:tx-comp".to_owned(),
                ScriptExecutionContext {
                    transform_id: Some(pid("tx-comp")),
                    target_profile_id: Some(pid("comp")),
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
            (
                "src:tx-global".to_owned(),
                ScriptExecutionContext {
                    transform_id: Some(pid("tx-global")),
                    target_profile_id: Some(pid("comp")),
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
            (
                "src:builtin".to_owned(),
                ScriptExecutionContext {
                    transform_id: None,
                    target_profile_id: Some(pid("comp")),
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
        ]
    );
}

#[test]
fn bare_execution_passes_none_target_profile_to_global_and_builtin_transforms() {
    let profiles = profiles_with(
        None,
        &["tx-global"],
        &[],
        vec![script_item(
            "tx-global",
            "tx-global.js",
            ScriptRuntime::JavaScript,
        )],
    );
    let content = MapContentSource::from_pairs(&[("tx-global.js", "src:tx-global")]);
    let builtins = [BuiltinTransform {
        name: "builtin-bare".to_owned(),
        runtime: ScriptRuntime::Lua,
        source: "src:builtin".to_owned(),
    }];

    let seen = run_with(&profiles, ExecutionTarget::Bare, &content, &builtins);

    assert_eq!(
        seen,
        vec![
            (
                "src:tx-global".to_owned(),
                ScriptExecutionContext {
                    transform_id: Some(pid("tx-global")),
                    target_profile_id: None,
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
            (
                "src:builtin".to_owned(),
                ScriptExecutionContext {
                    transform_id: None,
                    target_profile_id: None,
                    storage_mode: StorageAccessMode::ReadOnly,
                    options: Default::default(),
                },
            ),
        ]
    );
}

#[test]
fn pipeline_forwards_persisted_script_transform_options_into_execution_context() {
    let mut tx = script_item("tx-opts", "tx-opts.js", ScriptRuntime::JavaScript);
    if let crate::profile::ProfileDefinition::Transform {
        transform: crate::profile::TransformDefinition::Script(script),
    } = &mut tx.definition
    {
        script
            .options
            .insert("region".to_owned(), serde_json::json!("jp"));
        script
            .options
            .insert("port".to_owned(), serde_json::json!(8443));
    }
    let profiles = profiles_with(
        Some("cfg"),
        &[],
        &[],
        vec![config_file_item("cfg", "cfg.yaml", &["tx-opts"]), tx],
    );
    let content = MapContentSource::from_pairs(&[
        ("cfg.yaml", "proxies: []\n"),
        ("tx-opts.js", "src:tx-opts"),
    ]);

    let seen = run_with(
        &profiles,
        ExecutionTarget::Selected(pid("cfg")),
        &content,
        &[],
    );
    assert_eq!(seen.len(), 1);
    assert_eq!(
        seen[0].1.options,
        std::collections::BTreeMap::from([
            ("port".to_owned(), serde_json::json!(8443)),
            ("region".to_owned(), serde_json::json!("jp")),
        ])
    );
}
