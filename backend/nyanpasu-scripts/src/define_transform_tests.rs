//! Unit and integration tests for `defineTransform`, sandboxed JSON Schema +
//! JSON Forms `uiSchema` extraction, `RuntimeLimits` protection, single-argument
//! `transform(ctx)` execution, and Lua global `ctx` alignment.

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
    script_transform::{ScriptPropertySchema, ScriptTransformMeta, UiRuleEffect, UiSchemaElement},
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
fn legacy_javascript_and_lua_scripts_preserve_compatibility_and_expose_unified_ctx() {
    let (_dir, storage, runner) = build_runner();

    for legacy_js in [
        "function main(config, ctx) { config.sameRef = (ctx.config === config); config.frozen = Object.isFrozen(ctx) && Object.isFrozen(ctx.options); config.keys = Object.keys(ctx.options); return config; }",
        "export default (config, ctx) => ({ ...config, sameRef: ctx.config === config, frozen: Object.isFrozen(ctx) && Object.isFrozen(ctx.options), keys: Object.keys(ctx.options) });",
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
        assert_eq!(out["sameRef"], json!(true));
        assert_eq!(out["frozen"], json!(true));
        assert_eq!(out["keys"], json!([]));
    }

    assert_eq!(
        runner
            .extract_manifest(
                ScriptRuntime::Lua,
                "ctx.config.ok = true; return ctx.config"
            )
            .unwrap(),
        None
    );

    storage
        .set(
            &pid("tx-lua"),
            &ScriptStorageScope::Profile {
                target_profile_id: pid("cfg-lua"),
            },
            "prefix",
            &json!("[SubA] "),
            StorageAccessMode::ReadWrite,
        )
        .unwrap();

    let lua_script = r#"
        assert(rawequal(ctx.config, config), "ctx.config must alias global config")
        assert(rawequal(ctx.storage, storage), "ctx.storage must alias global storage")
        local pfx = ctx.storage.get("prefix", { scope = "profile" }) or ctx.options.fallbackPrefix
        ctx.config["mixed-port"] = ctx.options.port or ctx.config["mixed-port"]
        ctx.config.tag = pfx .. "Node-01"
        return ctx.config
    "#;
    let lua_out = runner
        .run(
            ScriptRuntime::Lua,
            lua_script,
            &cfg_val("mixed-port: 7890\n"),
            &ScriptExecutionContext::transform_readonly(pid("tx-lua"), Some(pid("cfg-lua")))
                .with_options(BTreeMap::from([
                    ("port".to_owned(), json!(7895)),
                    ("fallbackPrefix".to_owned(), json!("[Default] ")),
                ])),
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(lua_out["mixed-port"], json!(7895));
    assert_eq!(lua_out["tag"], json!("[SubA] Node-01"));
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
            schema: {
                $schema: 'https://json-schema.org/draft/2020-12/schema',
                type: 'object',
                required: ['apiKey'],
                properties: {
                    zetaEnable: {
                        type: 'boolean',
                        title: 'Enable Smart Routing',
                        default: true,
                    },
                    alphaMode: {
                        type: 'string',
                        title: 'Routing Mode',
                        default: 'balanced',
                        oneOf: [
                            { const: 'balanced', title: 'Balanced', description: 'Recommended' },
                            { const: 'strict', title: 'Strict' },
                        ],
                    },
                    apiKey: {
                        type: 'string',
                        title: 'Endpoint Token',
                        format: 'password',
                        minLength: 4,
                        maxLength: 64,
                        pattern: '^sk-[a-zA-Z0-9_-]+$',
                    },
                    timeoutSec: {
                        type: 'integer',
                        title: 'Timeout (s)',
                        default: 10,
                        minimum: 1,
                        maximum: 60,
                        multipleOf: 1,
                    },
                    regions: {
                        type: 'array',
                        title: 'Preferred Regions',
                        uniqueItems: true,
                        default: ['hk', 'jp'],
                        items: {
                            type: 'string',
                            oneOf: [
                                { const: 'hk', title: 'Hong Kong' },
                                { const: 'jp', title: 'Japan' },
                                { const: 'sg', title: 'Singapore' },
                            ],
                        },
                    },
                    bypassDomains: {
                        type: 'array',
                        title: 'Bypass Domains',
                        default: ['+.lan'],
                        maxItems: 16,
                        items: {
                            type: 'string',
                        },
                    },
                },
            },
            uiSchema: {
                type: 'VerticalLayout',
                elements: [
                    {
                        type: 'Group',
                        label: 'General',
                        elements: [
                            { type: 'Control', scope: '#/properties/zetaEnable' },
                            {
                                type: 'Control',
                                scope: '#/properties/alphaMode',
                                rule: {
                                    effect: 'SHOW',
                                    condition: {
                                        scope: '#/properties/zetaEnable',
                                        schema: { const: true },
                                    },
                                },
                            },
                            {
                                type: 'Control',
                                scope: '#/properties/apiKey',
                                options: { placeholder: 'sk-...', format: 'password' },
                                rule: {
                                    effect: 'SHOW',
                                    condition: {
                                        scope: '#/properties/alphaMode',
                                        schema: { enum: ['strict'] },
                                    },
                                },
                            },
                        ],
                    },
                ],
            },
            transform(ctx) {
                throw new Error(`transform(ctx) MUST NEVER execute during extract_manifest: ${ctx}`);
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

    let keys: Vec<&str> = manifest
        .schema
        .properties
        .keys()
        .map(String::as_str)
        .collect();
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
    assert!(manifest.secret_property_keys().contains("apiKey"));
    assert!(matches!(
        manifest.schema.properties.get("bypassDomains"),
        Some(ScriptPropertySchema::Array {
            max_items: Some(16),
            ..
        })
    ));
    assert!(matches!(
        manifest.ui_schema,
        Some(UiSchemaElement::VerticalLayout { ref elements, .. })
            if matches!(elements.first(), Some(UiSchemaElement::Group { elements, .. })
                if matches!(elements.get(1), Some(UiSchemaElement::Control { rule: Some(r), .. })
                    if r.effect == UiRuleEffect::Show))
    ));

    // Manifest extraction allows ONLY built-in `nyan:*` modules (no local disk or HTTP loads).
    for disallowed_import in [
        "import { x } from './local.mjs'; import { defineTransform } from 'nyan:sdk'; export default defineTransform({ transform: (ctx) => ctx.config });",
        "import 'https://esm.run/yaml@2.3.4'; import { defineTransform } from 'nyan:sdk'; export default defineTransform({ transform: (ctx) => ctx.config });",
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
        export default defineTransform({ transform: (ctx) => ctx.config });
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
        export default defineTransform({ transform: (ctx) => ctx.config });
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
fn extract_manifest_reports_field_paths_for_invalid_schemas_and_signatures() {
    let (_dir, _storage, runner) = build_runner();

    let bad_cases: &[(&str, &str)] = &[
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                schema: {
                    type: 'object',
                    properties: {
                        badField: { type: 'unknown_kind', title: 'Bad' },
                    },
                },
                transform: (ctx) => ctx.config,
            });
            "#,
            "schema.properties.badField.type",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                schema: {
                    type: 'object',
                    properties: {
                        '123-invalid': { type: 'boolean', title: 'Bad Key' },
                    },
                },
                transform: (ctx) => ctx.config,
            });
            "#,
            "123-invalid",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                schema: {
                    type: 'object',
                    properties: {
                        token: { type: 'string', title: 'Token', pattern: '[unclosed' },
                    },
                },
                transform: (ctx) => ctx.config,
            });
            "#,
            "token",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                schema: {
                    type: 'object',
                    properties: {
                        a: { type: 'boolean', title: 'Self Ref' },
                    },
                },
                uiSchema: {
                    type: 'Control',
                    scope: '#/properties/a',
                    rule: {
                        effect: 'SHOW',
                        condition: { scope: '#/properties/a', schema: { const: true } },
                    },
                },
                transform: (ctx) => ctx.config,
            });
            "#,
            "cannot reference itself",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                schema: {
                    type: 'object',
                    properties: {
                        a: { type: 'boolean', title: 'Callback' },
                    },
                },
                uiSchema: {
                    type: 'Control',
                    scope: '#/properties/a',
                    rule: () => true,
                },
                transform: (ctx) => ctx.config,
            });
            "#,
            "uiSchema.rule",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                schema: {
                    type: 'object',
                    properties: {
                        port: { type: 'integer', title: 'Port', minimum: 1000, maximum: 2000, default: 80 },
                    },
                },
                transform: (ctx) => ctx.config,
            });
            "#,
            "port",
        ),
        (
            r#"
            import { defineTransform } from 'nyan:sdk';
            export default defineTransform({
                transform(config, ctx) {
                    return config;
                },
            });
            "#,
            "single ctx parameter",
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
fn define_transform_single_ctx_resolves_defaults_overrides_fallbacks_async_and_requires_return() {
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
            schema: {
                type: 'object',
                properties: {
                    enabled: { type: 'boolean', title: 'Enabled', default: true },
                    mode: {
                        type: 'string',
                        title: 'Mode',
                        default: 'rule',
                        enum: ['rule', 'global'],
                    },
                    retries: {
                        type: 'integer',
                        title: 'Retries',
                        default: 3,
                        minimum: 1,
                        maximum: 10,
                    },
                    tags: {
                        type: 'array',
                        title: 'Tags',
                        default: ['default-tag'],
                        maxItems: 5,
                        items: { type: 'string' },
                    },
                    optionalNote: {
                        type: 'string',
                        title: 'Optional Note',
                    },
                },
            },
            async transform(ctx) {
                await Promise.resolve();
                const { config, options, storage, meta } = ctx;
                const prefix = storage.get('cached_prefix');
                config.mutatedInPlace = true;
                return {
                    ...config,
                    argCount: arguments.length,
                    configMutable: !Object.isFrozen(config),
                    metaName: meta.name,
                    metaFrozen: Object.isFrozen(meta),
                    ctxFrozen: Object.isFrozen(ctx),
                    optionsFrozen: Object.isFrozen(options),
                    tagsFrozen: Object.isFrozen(options.tags),
                    optionKeys: Object.keys(options),
                    resolved: options,
                    prefixedMode: `${prefix}:${options.mode}`,
                };
            },
        });
    "#;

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

    assert_eq!(default_out["argCount"], json!(1));
    assert_eq!(default_out["mutatedInPlace"], json!(true));
    assert_eq!(default_out["configMutable"], json!(true));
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

    let mixed_saved = BTreeMap::from([
        ("enabled".to_owned(), json!(false)),
        ("mode".to_owned(), json!("global")),
        ("retries".to_owned(), json!(999)), // out of maximum=10 -> falls back to default 3
        ("tags".to_owned(), json!(["hk", "sg"])),
        ("optionalNote".to_owned(), json!("custom note")),
        ("removedAfterUpgrade".to_owned(), json!("stale")), // unknown -> ignored
    ]);
    let override_out = runner
        .run(
            ScriptRuntime::JavaScript,
            script,
            &cfg_val("mixed-port: 7890\n"),
            &base_ctx.clone().with_options(mixed_saved),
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

    // Omitting `return ctx.config` (returning undefined) fails with an explicit message.
    let missing_return = r#"
        import { defineTransform } from 'nyan:sdk';
        export default defineTransform({
            transform(ctx) {
                ctx.config.ipv6 = true;
            },
        });
    "#;
    let missing_err = runner
        .run(
            ScriptRuntime::JavaScript,
            missing_return,
            &cfg_val("mixed-port: 7890\n"),
            &base_ctx,
            &mut Vec::new(),
        )
        .unwrap_err()
        .to_string();
    assert!(
        missing_err.contains("explicitly return"),
        "expected missing return guidance, got: {missing_err}"
    );
}

#[test]
fn javascript_supports_global_ctx_and_define_transform_function_shorthand() {
    let (_dir, storage, runner) = build_runner();
    storage
        .set(
            &pid("tx-js-ctx"),
            &ScriptStorageScope::Script,
            "tag",
            &json!("[GlobalCtx]"),
            StorageAccessMode::ReadWrite,
        )
        .unwrap();

    // 1. Plain zero-arg ESM arrow function reading and mutating `globalThis.ctx` directly (aligned with Lua `ctx`).
    let global_ctx_arrow = r#"
        export default () => {
            const tag = ctx.storage.get('tag');
            ctx.config.applied = `${tag}:${ctx.config['mixed-port']}`;
            ctx.config.globalFrozen = Object.isFrozen(ctx) && Object.isFrozen(ctx.options);
            return ctx.config;
        };
    "#;
    assert_eq!(
        runner
            .extract_manifest(ScriptRuntime::JavaScript, global_ctx_arrow)
            .unwrap(),
        None
    );
    let exec_ctx = ScriptExecutionContext::transform_readonly(pid("tx-js-ctx"), Some(pid("cfg-1")));
    let arrow_out = runner
        .run(
            ScriptRuntime::JavaScript,
            global_ctx_arrow,
            &cfg_val("mixed-port: 7890\n"),
            &exec_ctx,
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(arrow_out["applied"], json!("[GlobalCtx]:7890"));
    assert_eq!(arrow_out["globalFrozen"], json!(true));

    // 2. Legacy `function main(profile, argCtx)` observes `globalThis.ctx === argCtx` and `ctx.config === profile`.
    let legacy_eq = r#"
        function main(profile, argCtx) {
            profile.sameCtx = (globalThis.ctx === argCtx);
            profile.sameConfig = (ctx.config === profile);
            return profile;
        }
    "#;
    let eq_out = runner
        .run(
            ScriptRuntime::JavaScript,
            legacy_eq,
            &cfg_val("mixed-port: 7890\n"),
            &exec_ctx,
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(eq_out["sameCtx"], json!(true));
    assert_eq!(eq_out["sameConfig"], json!(true));

    // 3. `defineTransform((ctx) => ctx.config)` function shorthand overload:
    //    - `extract_manifest` returns `Ok(None)` (no empty options form);
    //    - runtime invokes single-arg `(ctx)` with `globalThis.ctx === ctx`.
    let fn_shorthand = r#"
        import { defineTransform } from 'nyan:sdk';
        export default defineTransform(async (argCtx) => {
            await Promise.resolve();
            argCtx.config.argCount = 1;
            argCtx.config.globalAligned = (globalThis.ctx === argCtx);
            argCtx.config.tag = ctx.storage.get('tag');
            return argCtx.config;
        });
    "#;
    assert_eq!(
        runner
            .extract_manifest(ScriptRuntime::JavaScript, fn_shorthand)
            .unwrap(),
        None
    );
    let fn_out = runner
        .run(
            ScriptRuntime::JavaScript,
            fn_shorthand,
            &cfg_val("mixed-port: 7890\n"),
            &exec_ctx,
            &mut Vec::new(),
        )
        .unwrap()
        .to_json();
    assert_eq!(fn_out["globalAligned"], json!(true));
    assert_eq!(fn_out["tag"], json!("[GlobalCtx]"));

    // 4. Attempting to reassign `globalThis.ctx = ...` fails in strict ESM mode.
    let overwrite_global = "export default () => { ctx = {}; return {}; };";
    assert!(
        runner
            .run(
                ScriptRuntime::JavaScript,
                overwrite_global,
                &cfg_val("mixed-port: 7890\n"),
                &exec_ctx,
                &mut Vec::new(),
            )
            .is_err()
    );
}
