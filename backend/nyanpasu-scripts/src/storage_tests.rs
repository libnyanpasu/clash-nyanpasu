//! End-to-end JavaScript (Boa) and Lua (mlua) scoped storage integration tests.

use std::{path::Path, rc::Rc, sync::Arc};

use boa_engine::{JsResult, module::SimpleModuleLoader};
use boa_utils::module::{
    builtin::BuiltinModuleLoader,
    combine::CombineModuleLoader,
    http::{CachedItem, HttpModuleError, HttpModuleLoader, HttpModuleSource},
};
use nyanpasu_config::{
    clash::config::ClashConfig,
    profile::{
        ConfigDefinition, FileConfig, LocalBinding, ManagedProfilePath, MaterializedFile,
        ProfileDefinition, ProfileId, ProfileItem, ProfileMetadata, ProfileSource, Profiles,
        ScriptRuntime, ScriptTransform, TransformDefinition,
    },
    runtime::{
        executor::{
            BuiltinTransform, ExecutionTarget, GuardInputs, PortError, ProfileContentSource,
            RuntimePipelineInputs, ScriptExecutionContext, ScriptRunner as _, StepLogLevel,
            TunFlavor, TunParams, TunStackWrite, execute,
        },
        value::ConfigValue,
    },
    script_storage::{
        MAX_WRITES_PER_RUN, MemoryScriptStorage, ScriptStoragePort, ScriptStorageScope,
        StorageAccessMode,
    },
};
use serde_json::json;

use crate::{
    ConsoleSink, EnhanceScriptRunner, ScriptDirs,
    extensions::{JavaScriptExtensions, LuaExtensions, ScriptExtensionFactory},
};

struct StorageTestExtensions {
    storage: Arc<dyn ScriptStoragePort>,
}

struct NoHttpSource;

#[async_trait::async_trait]
impl HttpModuleSource for NoHttpSource {
    async fn load(&self, url: &url::Url) -> Result<CachedItem, HttpModuleError> {
        Err(HttpModuleError::LoadModule {
            source: std::io::Error::other(format!("unexpected HTTP module load: {url}")).into(),
        })
    }
}

impl ScriptExtensionFactory for StorageTestExtensions {
    fn javascript(&self, scripts_dir: &Path) -> JsResult<Option<JavaScriptExtensions>> {
        let loader = Rc::new(CombineModuleLoader::new(
            SimpleModuleLoader::new(scripts_dir)?,
            HttpModuleLoader::new(Arc::new(NoHttpSource)),
            BuiltinModuleLoader,
        ));
        Ok(Some(JavaScriptExtensions::new(
            loader,
            ConsoleSink::register_javascript,
        )))
    }

    fn lua(&self) -> Option<LuaExtensions> {
        Some(LuaExtensions::new(
            mlua::StdLib::ALL_SAFE,
            ConsoleSink::register_lua,
        ))
    }

    fn script_storage(&self) -> Option<Arc<dyn ScriptStoragePort>> {
        Some(self.storage.clone())
    }
}

fn pid(raw: &str) -> ProfileId {
    ProfileId(raw.to_owned())
}

fn cfg_val(yaml: &str) -> ConfigValue {
    let val: yaml_serde::Value = yaml_serde::from_str(yaml).unwrap();
    ConfigValue::try_from(val).unwrap()
}

fn runner_with_storage() -> (
    tempfile::TempDir,
    Arc<MemoryScriptStorage>,
    EnhanceScriptRunner,
) {
    let dir = tempfile::tempdir().unwrap();
    let storage = Arc::new(MemoryScriptStorage::new());
    let runner = EnhanceScriptRunner::new(
        ScriptDirs::under(dir.path()),
        Arc::new(StorageTestExtensions {
            storage: storage.clone(),
        }),
    )
    .unwrap();
    (dir, storage, runner)
}

#[test]
fn javascript_backward_compatible_and_supports_scoped_storage_read_write() {
    let (_dir, storage, runner) = runner_with_storage();

    // 1. Legacy single-arg `function main(config)` and ESM `export default` remain 100% compatible.
    let legacy = runner
        .run(
            ScriptRuntime::JavaScript,
            "function main(config) { config.legacy = true; return config; }",
            &cfg_val("mixed-port: 7890\n"),
            &ScriptExecutionContext::transform_readonly(pid("tx-js"), Some(pid("cfg-a"))),
            &mut Vec::new(),
        )
        .unwrap();
    assert_eq!(legacy.to_json()["legacy"], json!(true));

    // 2. ReadWrite context exercises set/get/has/keys/delete/clear across script & profile scopes.
    let rw_script = r#"
export default function main(config, ctx) {
  ctx.storage.set("script.pref", { region: "hk", retries: 2 });
  ctx.storage.set("script.extra", [1, 2, 3]);
  ctx.storage.set("profile.node", "hk-01", { scope: "profile" });
  ctx.storage.set("profile.temp", "drop-me", { scope: "profile" });
  ctx.storage.delete("profile.temp", { scope: "profile" });

  config.has_pref = ctx.storage.has("script.pref");
  config.missing = ctx.storage.get("does-not-exist") === undefined;
  config.script_keys = ctx.storage.keys({ prefix: "script." });
  config.profile_keys = ctx.storage.keys({ scope: "profile" });
  config.node = ctx.storage.get("profile.node", { scope: "profile" });
  return config;
}
"#;
    let out = runner
        .run(
            ScriptRuntime::JavaScript,
            rw_script,
            &cfg_val("mixed-port: 7890\n"),
            &ScriptExecutionContext::transform_readwrite(pid("tx-js"), Some(pid("cfg-a"))),
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(out["has_pref"], json!(true));
    assert_eq!(out["missing"], json!(true));
    assert_eq!(out["script_keys"], json!(["script.extra", "script.pref"]));
    assert_eq!(out["profile_keys"], json!(["profile.node"]));
    assert_eq!(out["node"], json!("hk-01"));

    // 3. Another profile (`cfg-b`) sees the same `script` scope but isolated `profile` scope.
    let ro_other_profile = runner
        .run(
            ScriptRuntime::JavaScript,
            r#"
function main(config, ctx) {
  config.pref = ctx.storage.get("script.pref");
  config.has_node = ctx.storage.has("profile.node", { scope: "profile" });
  return config;
}
"#,
            &cfg_val("mixed-port: 7890\n"),
            &ScriptExecutionContext::transform_readonly(pid("tx-js"), Some(pid("cfg-b"))),
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(
        ro_other_profile["pref"],
        json!({ "region": "hk", "retries": 2 })
    );
    assert_eq!(ro_other_profile["has_node"], json!(false));

    // 4. Another transform (`tx-other`) cannot read `tx-js`'s script or profile entries.
    let ro_other_tx = runner
        .run(
            ScriptRuntime::JavaScript,
            r#"
function main(config, ctx) {
  config.has_pref = ctx.storage.has("script.pref");
  config.has_node = ctx.storage.has("profile.node", { scope: "profile" });
  return config;
}
"#,
            &cfg_val("mixed-port: 7890\n"),
            &ScriptExecutionContext::transform_readonly(pid("tx-other"), Some(pid("cfg-a"))),
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(ro_other_tx["has_pref"], json!(false));
    assert_eq!(ro_other_tx["has_node"], json!(false));

    // Confirm underlying store content matches.
    assert_eq!(
        storage
            .get(&pid("tx-js"), &ScriptStorageScope::Script, "script.extra")
            .unwrap(),
        Some(json!([1, 2, 3]))
    );
}

#[test]
fn lua_supports_scoped_storage_and_interoperates_with_javascript_via_ordered_map() {
    let (_dir, storage, runner) = runner_with_storage();

    // Seed an insertion-ordered object from Rust/JS side to verify ordered_map::to_lua order.
    storage
        .set(
            &pid("tx-shared"),
            &ScriptStorageScope::Script,
            "policy",
            &serde_json::from_str(r#"{"zeta":1,"alpha":2,"middle":3}"#).unwrap(),
            StorageAccessMode::ReadWrite,
        )
        .unwrap();

    let lua_rw = r#"
        storage.set("lua.greeting", { msg = "hi", items = { "a", "b" } })
        nyan.storage.set("profile.tag", "p1-tag", { scope = "profile" })

        local policy = storage.get("policy")
        config.policy_keys = OrderedMap.keys(policy)
        config.greeting = nyan.storage.get("lua.greeting")
        config.tag = storage.get("profile.tag", { scope = "profile" })
        config.has_policy = storage.has("policy")
        config.keys = storage.keys({ prefix = "lua." })
        return config
    "#;

    let out = runner
        .run(
            ScriptRuntime::Lua,
            lua_rw,
            &cfg_val("mixed-port: 7890\n"),
            &ScriptExecutionContext::transform_readwrite(pid("tx-shared"), Some(pid("p1"))),
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();

    assert_eq!(out["policy_keys"], json!(["zeta", "alpha", "middle"]));
    assert_eq!(out["greeting"], json!({ "msg": "hi", "items": ["a", "b"] }));
    assert_eq!(out["tag"], json!("p1-tag"));
    assert_eq!(out["has_policy"], json!(true));
    assert_eq!(out["keys"], json!(["lua.greeting"]));
}

#[test]
fn javascript_and_lua_reject_non_json_values_and_enforce_write_budget() {
    let (_dir, _storage, runner) = runner_with_storage();
    let ctx = ScriptExecutionContext::transform_readwrite(pid("tx-validate"), Some(pid("p1")));

    for bad_js in [
        r#"function main(c, ctx) { ctx.storage.set("k", () => {}); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", { fn: function() {} }); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", Symbol("s")); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", { [Symbol("s")]: 1 }); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", undefined); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", { u: undefined }); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", BigInt(42)); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", NaN); return c; }"#,
        r#"function main(c, ctx) { ctx.storage.set("k", Infinity); return c; }"#,
        r#"function main(c, ctx) { const a = {}; a.self = a; ctx.storage.set("k", a); return c; }"#,
    ] {
        let err = runner
            .run(
                ScriptRuntime::JavaScript,
                bad_js,
                &cfg_val("{}"),
                &ctx,
                &mut Vec::new(),
            )
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("script storage"),
            "expected clear storage error for {bad_js}, got: {err}"
        );
    }

    for bad_lua in [
        r#"storage.set("k", nil); return config"#,
        r#"storage.set("k", function() end); return config"#,
        r#"storage.set("k", math.huge); return config"#,
        r#"storage.set("k", 0/0); return config"#,
        r#"local a = {}; a.self = a; storage.set("k", a); return config"#,
        r#"storage.set("k", { [true] = "bad" }); return config"#,
    ] {
        let err = runner
            .run(
                ScriptRuntime::Lua,
                bad_lua,
                &cfg_val("{}"),
                &ctx,
                &mut Vec::new(),
            )
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("script storage"),
            "expected clear storage error for {bad_lua}, got: {err}"
        );
    }

    // Per-run 64-write budget caps looping writes in both JS and Lua.
    let loop_js = format!(
        "function main(c, ctx) {{ for (let i = 0; i <= {}; i++) {{ ctx.storage.set('n', i); }} return c; }}",
        MAX_WRITES_PER_RUN
    );
    let err = runner
        .run(
            ScriptRuntime::JavaScript,
            &loop_js,
            &cfg_val("{}"),
            &ctx,
            &mut Vec::new(),
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("per-run limit"), "{err}");
}

#[test]
fn runtime_pipeline_enforces_readonly_bare_and_builtin_rules_with_step_logs() {
    struct MapSource(std::collections::HashMap<String, String>);
    impl ProfileContentSource for MapSource {
        fn read(&self, path: &ManagedProfilePath) -> Result<String, PortError> {
            self.0
                .get(path.as_str())
                .cloned()
                .ok_or_else(|| format!("missing {path}").into())
        }
    }

    let (_dir, storage, runner) = runner_with_storage();
    storage
        .set(
            &pid("tx-ro-js"),
            &ScriptStorageScope::Script,
            "seed",
            &json!("clean"),
            StorageAccessMode::ReadWrite,
        )
        .unwrap();
    let rev_before = storage.revision();

    let mut profiles = Profiles::default();
    profiles.current = Some(pid("cfg-main"));
    profiles.global_transforms = vec![pid("tx-ro-js"), pid("tx-ro-lua")];
    profiles.items.insert(
        pid("cfg-main"),
        ProfileItem {
            uid: pid("cfg-main"),
            metadata: ProfileMetadata {
                name: "cfg-main".into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Config {
                config: ConfigDefinition::File(FileConfig {
                    source: ProfileSource::Local {
                        binding: LocalBinding::Managed {
                            materialized: MaterializedFile {
                                file: ManagedProfilePath::new("cfg.yaml").unwrap(),
                                updated_at: None,
                            },
                        },
                    },
                    transforms: vec![],
                }),
            },
        },
    );
    profiles.items.insert(
        pid("tx-ro-js"),
        ProfileItem {
            uid: pid("tx-ro-js"),
            metadata: ProfileMetadata {
                name: "tx-ro-js".into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Transform {
                transform: TransformDefinition::Script(ScriptTransform {
                    source: ProfileSource::Local {
                        binding: LocalBinding::Managed {
                            materialized: MaterializedFile {
                                file: ManagedProfilePath::new("ro.js").unwrap(),
                                updated_at: None,
                            },
                        },
                    },
                    runtime: ScriptRuntime::JavaScript,
                    options: Default::default(),
                }),
            },
        },
    );
    profiles.items.insert(
        pid("tx-ro-lua"),
        ProfileItem {
            uid: pid("tx-ro-lua"),
            metadata: ProfileMetadata {
                name: "tx-ro-lua".into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Transform {
                transform: TransformDefinition::Script(ScriptTransform {
                    source: ProfileSource::Local {
                        binding: LocalBinding::Managed {
                            materialized: MaterializedFile {
                                file: ManagedProfilePath::new("ro.lua").unwrap(),
                                updated_at: None,
                            },
                        },
                    },
                    runtime: ScriptRuntime::Lua,
                    options: Default::default(),
                }),
            },
        },
    );

    let source = MapSource(
        [
            ("cfg.yaml".into(), "proxies: []\n".into()),
            (
                "ro.js".into(),
                r#"
function main(config, ctx) {
  console.info("seed=" + ctx.storage.get("seed"));
  ctx.storage.set("seed", "dirty");
  return config;
}
"#
                .into(),
            ),
            (
                "ro.lua".into(),
                r#"
storage.set("lua_dirty", true)
return config
"#
                .into(),
            ),
        ]
        .into_iter()
        .collect(),
    );

    let builtins = [BuiltinTransform {
        name: "builtin-attempt".into(),
        runtime: ScriptRuntime::JavaScript,
        source: r#"function main(config, ctx) { ctx.storage.get("seed"); return config; }"#.into(),
    }];

    let clash = ClashConfig::default();
    let inputs = RuntimePipelineInputs {
        profiles: &profiles,
        target: ExecutionTarget::Selected(pid("cfg-main")),
        guard: GuardInputs {
            overrides: &clash.overrides,
            ports: Default::default(),
            routing_mark: None,
        },
        whitelist_enabled: false,
        expand_include_all: false,
        tun: TunParams {
            enable: false,
            overrides: Default::default(),
            flavor: TunFlavor::Standard {
                stack: TunStackWrite::Omitted,
                congestion_controller: None,
            },
            windows_fake_ip_filter: false,
        },
        dns: Default::default(),
        builtin_transforms: &builtins,
    };

    let artifact = execute(&inputs, &source, &runner).unwrap();
    // All 3 attempted unauthorized operations failed cleanly into StepLogs with
    // zero storage mutation.
    assert_eq!(artifact.transform_failures.len(), 3);
    assert_eq!(storage.revision(), rev_before);
    assert_eq!(
        storage
            .get(&pid("tx-ro-js"), &ScriptStorageScope::Script, "seed")
            .unwrap(),
        Some(json!("clean"))
    );
    let all_errors: Vec<&str> = artifact
        .step_logs
        .iter()
        .flat_map(|log| &log.entries)
        .filter(|entry| entry.level == StepLogLevel::Error)
        .map(|entry| entry.message.as_str())
        .collect();
    assert!(
        all_errors
            .iter()
            .any(|msg| msg.contains("read-only during profile transform execution")),
        "{all_errors:?}"
    );
    assert!(
        all_errors
            .iter()
            .any(|msg| msg.contains("not available for builtin transforms")),
        "{all_errors:?}"
    );

    // Under ExecutionTarget::Bare, profile scope fails explicitly in both JS and Lua.
    let bare_ctx = ScriptExecutionContext::transform_readonly(pid("tx-ro-js"), None);
    let bare_js_err = runner
        .run(
            ScriptRuntime::JavaScript,
            r#"function main(c, ctx) { ctx.storage.get("k", { scope: "profile" }); return c; }"#,
            &cfg_val("{}"),
            &bare_ctx,
            &mut Vec::new(),
        )
        .unwrap_err()
        .to_string();
    assert!(
        bare_js_err.contains("unavailable without a selected target profile"),
        "{bare_js_err}"
    );
    let bare_lua_err = runner
        .run(
            ScriptRuntime::Lua,
            r#"storage.get("k", { scope = "profile" }); return config"#,
            &cfg_val("{}"),
            &bare_ctx,
            &mut Vec::new(),
        )
        .unwrap_err()
        .to_string();
    assert!(
        bare_lua_err.contains("unavailable without a selected target profile"),
        "{bare_lua_err}"
    );
}
