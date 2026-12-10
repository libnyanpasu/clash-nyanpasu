//! Unit and integration tests for `defineTransform`, sandboxed manifest
//! extraction, `RuntimeLimits` protection, option resolution, and combined
//! `ctx.options` + `ctx.storage` execution.

use std::{collections::BTreeMap, path::Path, rc::Rc, sync::Arc};

use boa_engine::{JsResult, module::SimpleModuleLoader};
use boa_utils::module::{
    builtin::BuiltinModuleLoader,
    combine::CombineModuleLoader,
    http::{CachedItem, HttpModuleError, HttpModuleLoader, HttpModuleSource},
};
use nyanpasu_config::{
    profile::{ProfileId, ScriptRuntime},
    runtime::{
        executor::{ScriptExecutionContext, ScriptRunner as _},
        value::ConfigValue,
    },
    script_storage::{
        MemoryScriptStorage, ScriptStoragePort, ScriptStorageScope, StorageAccessMode,
    },
    script_transform::{ScriptOptionCondition, ScriptOptionFieldSpec, ScriptTransformMeta},
};
use serde_json::json;

use crate::{
    ConsoleSink, EnhanceScriptRunner, ScriptDirs,
    extensions::{JavaScriptExtensions, LuaExtensions, ScriptExtensionFactory},
};

struct NoHttpSource;

#[async_trait::async_trait]
impl HttpModuleSource for NoHttpSource {
    async fn load(&self, url: &url::Url) -> Result<CachedItem, HttpModuleError> {
        Err(HttpModuleError::LoadModule {
            source: std::io::Error::other(format!("unexpected HTTP module load: {url}")).into(),
        })
    }
}

struct TestHost {
    storage: Arc<dyn ScriptStoragePort>,
}

impl ScriptExtensionFactory for TestHost {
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

    #[cfg(feature = "lua")]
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

fn build_runner() -> (
    tempfile::TempDir,
    Arc<MemoryScriptStorage>,
    EnhanceScriptRunner,
) {
    let dir = tempfile::tempdir().unwrap();
    let storage = Arc::new(MemoryScriptStorage::new());
    let runner = EnhanceScriptRunner::new(
        ScriptDirs::under(dir.path()),
        Arc::new(TestHost {
            storage: storage.clone(),
        }),
    )
    .unwrap();
    (dir, storage, runner)
}

fn cfg_val(yaml: &str) -> ConfigValue {
    let val: yaml_serde::Value = yaml_serde::from_str(yaml).unwrap();
    ConfigValue::try_from(val).unwrap()
}

fn pid(raw: &str) -> ProfileId {
    ProfileId(raw.to_owned())
}

#[test]
fn legacy_javascript_and_lua_scripts_return_none_manifest_and_frozen_empty_options() {
    let (_dir, _storage, runner) = build_runner();

    for legacy_js in [
        "function main(config, ctx) { config.frozen = Object.isFrozen(ctx) && Object.isFrozen(ctx.options); config.keys = Object.keys(ctx.options); return config; }",
        "export default (config, ctx) => ({ ...config, frozen: Object.isFrozen(ctx) && Object.isFrozen(ctx.options), keys: Object.keys(ctx.options) });",
    ] {
        assert_eq!(
            runner
                .extract_manifest(ScriptRuntime::JavaScript, legacy_js)
                .unwrap(),
            None
        );

        let out = runner
            .run(
                ScriptRuntime::JavaScript,
                legacy_js,
                &cfg_val("mixed-port: 7890\n"),
                &ScriptExecutionContext::transform_readonly(pid("tx-legacy"), Some(pid("cfg-1")))
                    .with_options(BTreeMap::from([("ignored".to_owned(), json!(true))])),
                &mut Vec::new(),
            )
            .unwrap()
            .to_json();
        assert_eq!(out["frozen"], json!(true));
        assert_eq!(out["keys"], json!([]));
    }

    assert_eq!(
        runner
            .extract_manifest(ScriptRuntime::Lua, "config.ok = true; return config")
            .unwrap(),
        None
    );
}

#[test]
fn extract_manifest_preserves_insertion_order_and_never_runs_transform_or_io() {
    let (dir, _storage, runner) = build_runner();
    std::fs::create_dir_all(dir.path().join("scripts")).unwrap();
    std::fs::write(dir.path().join("scripts/local.mjs"), "export const x = 1;").unwrap();

    let script = r#"
        import { defineTransform } from 'nyan:sdk';
        import { yaml } from 'nyan:utils';

        const sample = yaml`tag: v2`;

        export default defineTransform({
            meta: {
                name: 'Smart Routing',
                version: `1.2.0-${sample.tag}`,
                description: 'Declarative policy generator',
                author: 'Nyanpasu Team',
            },
            options: {
                zetaEnable: {
                    type: 'boolean',
                    label: 'Enable Smart Routing',
                    group: 'General',
                    default: true,
                },
                alphaMode: {
                    type: 'select',
                    label: 'Routing Mode',
                    group: 'General',
                    default: 'balanced',
                    visibleWhen: { field: 'zetaEnable', equals: true },
                    options: [
                        { label: 'Balanced', value: 'balanced', description: 'Recommended' },
                        { label: 'Strict', value: 'strict' },
                    ],
                },
                apiKey: {
                    type: 'string',
                    label: 'Endpoint Token',
                    secret: true,
                    placeholder: 'sk-...',
                    minLength: 4,
                    maxLength: 64,
                    pattern: '^sk-[a-zA-Z0-9_-]+$',
                    visible_when: { field: 'alphaMode', oneOf: ['strict'] },
                },
                timeoutSec: {
                    type: 'number',
                    label: 'Timeout (s)',
                    default: 10,
                    min: 1,
                    max: 60,
                    step: 1,
                    integer: true,
                },
                regions: {
                    type: 'multiselect',
                    label: 'Preferred Regions',
                    default: ['hk', 'jp'],
                    options: [
                        { label: 'Hong Kong', value: 'hk' },
                        { label: 'Japan', value: 'jp' },
                        { label: 'Singapore', value: 'sg' },
                    ],
                },
                bypassDomains: {
                    type: 'string_list',
                    label: 'Bypass Domains',
                    default: ['+.lan'],
                    placeholder: 'example.com',
                    maxItems: 16,
                },
            },
            transform() {
                throw new Error('transform() MUST NEVER execute during extract_manifest');
            },
        });
    "#;

    let manifest = runner
        .extract_manifest(ScriptRuntime::JavaScript, script)
        .expect("manifest should parse cleanly")
        .expect("defineTransform script must yield Some(manifest)");

    assert_eq!(
        manifest.meta,
        Some(ScriptTransformMeta {
            name: Some("Smart Routing".into()),
            version: Some("1.2.0-v2".into()),
            description: Some("Declarative policy generator".into()),
            author: Some("Nyanpasu Team".into()),
        })
    );

    let keys: Vec<&str> = manifest.options.iter().map(|f| f.key.as_str()).collect();
    assert_eq!(
        keys,
        vec![
            "zetaEnable",
            "alphaMode",
            "apiKey",
            "timeoutSec",
            "regions",
            "bypassDomains",
        ]
    );
    assert!(manifest.options[2].is_secret());
    assert_eq!(
        manifest.options[1].visible_when,
        Some(ScriptOptionCondition::Equals {
            field: "zetaEnable".into(),
            equals: json!(true),
        })
    );
    assert_eq!(
        manifest.options[2].visible_when,
        Some(ScriptOptionCondition::OneOf {
            field: "alphaMode".into(),
            one_of: vec![json!("strict")],
        })
    );
    assert!(matches!(
        manifest.options[5].spec,
        ScriptOptionFieldSpec::StringList {
            max_items: Some(16),
            ..
        }
    ));

    // Manifest extraction allows ONLY built-in `nyan:*` modules (no local disk or HTTP loads).
    for disallowed_import in [
        "import { x } from './local.mjs'; import { defineTransform } from 'nyan:sdk'; export default defineTransform({ transform: (c) => c });",
        "import 'https://esm.run/yaml@2.3.4'; import { defineTransform } from 'nyan:sdk'; export default defineTransform({ transform: (c) => c });",
    ] {
        assert!(
            runner
                .extract_manifest(ScriptRuntime::JavaScript, disallowed_import)
                .is_err(),
            "non-builtin import must be rejected during manifest extraction"
        );
    }
}

#[test]
fn extract_manifest_aborts_infinite_loops_and_recursion_via_runtime_limits() {
    let (_dir, _storage, runner) = build_runner();

    let infinite_loop = r#"
        import { defineTransform } from 'nyan:sdk';
        while (true) {}
        export default defineTransform({ transform: (c) => c });
    "#;
    let err = runner
        .extract_manifest(ScriptRuntime::JavaScript, infinite_loop)
        .unwrap_err()
        .to_string();
    assert!(
        err.to_lowercase().contains("loop") || err.to_lowercase().contains("limit"),
        "expected RuntimeLimits loop error, got: {err}"
    );

    let infinite_recursion = r#"
        import { defineTransform } from 'nyan:sdk';
        function recurse() { return recurse(); }
        recurse();
        export default defineTransform({ transform: (c) => c });
    "#;
    let rec_err = runner
        .extract_manifest(ScriptRuntime::JavaScript, infinite_recursion)
        .unwrap_err()
        .to_string();
    assert!(
        rec_err.to_lowercase().contains("recursion")
            || rec_err.to_lowercase().contains("stack")
            || rec_err.to_lowercase().contains("limit"),
        "expected RuntimeLimits recursion error, got: {rec_err}"
    );
}

#[test]
fn extract_manifest_reports_field_paths_for_invalid_schemas() {
    let (_dir, _storage, runner) = build_runner();

    let bad_cases: &[(&str, &str)] = &[
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                options: {
                    badField: { type: 'unknown_kind', label: 'Bad' },
                },
                transform: (c) => c,
            });
            "#,
            "options.badField.type",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                options: {
                    '123-invalid': { type: 'boolean', label: 'Bad Key' },
                },
                transform: (c) => c,
            });
            "#,
            "123-invalid",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                options: {
                    token: { type: 'string', label: 'Token', pattern: '[unclosed' },
                },
                transform: (c) => c,
            });
            "#,
            "token",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                options: {
                    a: {
                        type: 'boolean',
                        label: 'Self Ref',
                        visible_when: { field: 'a', equals: true },
                    },
                },
                transform: (c) => c,
            });
            "#,
            "visible_when cannot reference itself",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                options: {
                    a: {
                        type: 'boolean',
                        label: 'Callback',
                        visible_when: () => true,
                    },
                },
                transform: (c) => c,
            });
            "#,
            "options.a.visible_when",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                options: {
                    port: { type: 'number', label: 'Port', min: 1000, max: 2000, default: 80 },
                },
                transform: (c) => c,
            });
            "#,
            "port",
        ),
        ("export default { notBranded: true };", "default export"),
    ];

    for (source, expected_fragment) in bad_cases {
        let err = runner
            .extract_manifest(ScriptRuntime::JavaScript, source)
            .unwrap_err()
            .to_string();
        assert!(
            err.contains(expected_fragment),
            "expected '{expected_fragment}' in error '{err}' for script:\n{source}"
        );
    }
}

#[test]
fn define_transform_resolves_defaults_overrides_fallbacks_async_and_storage() {
    let (_dir, storage, runner) = build_runner();

    storage
        .set(
            &pid("tx-decl"),
            &ScriptStorageScope::Script,
            "cached_prefix",
            &json!("NYAN"),
            StorageAccessMode::ReadWrite,
        )
        .unwrap();

    let script = r#"
        import { defineTransform } from 'nyan:sdk';

        export default defineTransform({
            meta: { name: 'Declarative Suite', version: '2.0.0' },
            options: {
                enabled: { type: 'boolean', label: 'Enabled', default: true },
                mode: {
                    type: 'select',
                    label: 'Mode',
                    default: 'rule',
                    options: [
                        { label: 'Rule', value: 'rule' },
                        { label: 'Global', value: 'global' },
                    ],
                },
                retries: {
                    type: 'number',
                    label: 'Retries',
                    default: 3,
                    min: 1,
                    max: 10,
                    integer: true,
                },
                tags: {
                    type: 'string_list',
                    label: 'Tags',
                    default: ['default-tag'],
                    maxItems: 5,
                },
                optionalNote: {
                    type: 'string',
                    label: 'Optional Note',
                },
            },
            async transform(config, ctx) {
                await Promise.resolve();
                const prefix = ctx.storage.get('cached_prefix');
                return {
                    ...config,
                    metaName: ctx.meta.name,
                    metaFrozen: Object.isFrozen(ctx.meta),
                    ctxFrozen: Object.isFrozen(ctx),
                    optionsFrozen: Object.isFrozen(ctx.options),
                    tagsFrozen: Object.isFrozen(ctx.options.tags),
                    optionKeys: Object.keys(ctx.options),
                    resolved: ctx.options,
                    prefixedMode: `${prefix}:${ctx.options.mode}`,
                };
            },
        });
    "#;

    // 1. Empty saved options -> resolves all declared defaults cleanly.
    let base_ctx = ScriptExecutionContext::transform_readonly(pid("tx-decl"), Some(pid("cfg-1")));
    let default_out = runner
        .run(
            ScriptRuntime::JavaScript,
            script,
            &cfg_val("mixed-port: 7890\n"),
            &base_ctx,
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();

    assert_eq!(default_out["metaName"], json!("Declarative Suite"));
    assert_eq!(default_out["metaFrozen"], json!(true));
    assert_eq!(default_out["ctxFrozen"], json!(true));
    assert_eq!(default_out["optionsFrozen"], json!(true));
    assert_eq!(default_out["tagsFrozen"], json!(true));
    assert_eq!(
        default_out["optionKeys"],
        json!(["enabled", "mode", "retries", "tags"])
    );
    assert_eq!(
        default_out["resolved"],
        json!({
            "enabled": true,
            "mode": "rule",
            "retries": 3,
            "tags": ["default-tag"],
        })
    );
    assert_eq!(default_out["prefixedMode"], json!("NYAN:rule"));

    // 2. Valid saved overrides replace defaults, while stale/invalid saved values
    //    (e.g. removed choice, out-of-range integer, deleted option key) fall back
    //    safely to defaults without crashing the runtime build.
    let mixed_saved = BTreeMap::from([
        ("enabled".to_owned(), json!(false)),
        ("mode".to_owned(), json!("global")),
        ("retries".to_owned(), json!(999)), // out of max=10 -> falls back to default 3
        ("tags".to_owned(), json!(["hk", "sg"])),
        ("optionalNote".to_owned(), json!("custom note")),
        ("removedAfterUpgrade".to_owned(), json!("stale")), // unknown -> ignored
    ]);
    let override_out = runner
        .run(
            ScriptRuntime::JavaScript,
            script,
            &cfg_val("mixed-port: 7890\n"),
            &base_ctx.with_options(mixed_saved),
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();

    assert_eq!(
        override_out["resolved"],
        json!({
            "enabled": false,
            "mode": "global",
            "retries": 3,
            "tags": ["hk", "sg"],
            "optionalNote": "custom note",
        })
    );
    assert_eq!(override_out["prefixedMode"], json!("NYAN:global"));
}
