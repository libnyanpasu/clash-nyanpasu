//! Sandboxed `defineTransform` JSON Schema + JSON Forms `uiSchema` manifest
//! extraction and frozen option/meta JS object construction for Boa transforms.

use std::{collections::BTreeMap, path::Path, rc::Rc};

use boa_engine::{
    Context, JsError, JsObject, JsResult, JsSymbol, JsValue, Source,
    builtins::promise::PromiseState,
    job::SimpleJobExecutor,
    js_string,
    module::Module,
    object::{
        IntegrityLevel, ObjectInitializer,
        builtins::{JsArray, JsPromise},
    },
    property::{Attribute, PropertyKey},
    value::JsVariant,
};
use boa_utils::module::builtin::{BuiltinModuleLoader, define_transform_brand_symbol};
use nyanpasu_config::{
    runtime::executor::PortError,
    script_transform::{ScriptJsonSchema, ScriptManifest, ScriptTransformMeta, UiSchemaElement},
};

use crate::{js::register_web_apis, runner::ConsoleSink};

/// Maximum loop iterations allowed at module top-level during manifest extraction.
const MANIFEST_LOOP_ITERATION_LIMIT: u64 = 100_000;

/// Maximum call recursion depth allowed during manifest extraction.
const MANIFEST_RECURSION_LIMIT: usize = 128;

/// Maximum VM value-stack slots allowed during manifest extraction.
const MANIFEST_STACK_SIZE_LIMIT: usize = 16 * 1024;

/// Allowed JSON Schema property `type` keywords in the strict safe subset.
const ALLOWED_PROPERTY_TYPES: &[&str] = &["boolean", "string", "number", "integer", "array"];

/// Classified default export of an evaluated JavaScript transform module.
pub(crate) enum DefaultExportKind {
    /// Legacy `function main(config, ctx)` or `export default (config, ctx) => config`.
    LegacyFunction(JsObject),
    /// Declarative `export default defineTransform({ meta?, schema?, uiSchema?, transform(ctx) })`.
    DeclarativeTransform {
        manifest: ScriptManifest,
        transform_fn: JsObject,
    },
}

/// Evaluates `source` top-level code inside an isolated, side-effect-free Boa
/// [`Context`] with [`boa_engine::vm::RuntimeLimits`], built-in modules only
/// (no network/filesystem loaders, no `ctx.storage`), and without invoking
/// `transform(ctx)`.
pub(crate) fn extract_js_manifest(source: &str) -> Result<Option<ScriptManifest>, PortError> {
    let wrapped = crate::js::wrap_script_if_not_esm(source).map_err(|e| e.to_string())?;

    let mut context = Context::builder()
        .job_executor(Rc::new(SimpleJobExecutor::new()))
        .module_loader(Rc::new(BuiltinModuleLoader))
        .build()
        .map_err(|e| e.to_string())?;

    register_web_apis(&mut context).map_err(|e| e.to_string())?;
    ConsoleSink::default()
        .register_javascript(&mut context)
        .map_err(|e| e.to_string())?;

    {
        let limits = context.runtime_limits_mut();
        limits.set_loop_iteration_limit(MANIFEST_LOOP_ITERATION_LIMIT);
        limits.set_recursion_limit(MANIFEST_RECURSION_LIMIT);
        limits.set_stack_size_limit(MANIFEST_STACK_SIZE_LIMIT);
    }

    let brand_symbol = define_transform_brand_symbol(&mut context).map_err(|e| e.to_string())?;

    let module_source = Source::from_reader(wrapped.as_bytes(), Some(Path::new("./main.mjs")));
    let module = Module::parse(module_source, None, &mut context).map_err(|e| e.to_string())?;
    let promise = module.load_link_evaluate(&mut context);
    context.run_jobs().map_err(|e| e.to_string())?;

    match promise.state() {
        PromiseState::Fulfilled(_) => {}
        PromiseState::Rejected(err) => {
            return Err(JsError::from_opaque(err).to_string().into());
        }
        PromiseState::Pending => {
            return Err(
                "top-level unsettled Promise is not allowed during manifest extraction".into(),
            );
        }
    }

    let default_export = module
        .namespace(&mut context)
        .get(js_string!("default"), &mut context)
        .map_err(|e| e.to_string())?;

    match classify_default_export(&default_export, &brand_symbol, &mut context)? {
        DefaultExportKind::LegacyFunction(_) => Ok(None),
        DefaultExportKind::DeclarativeTransform { manifest, .. } => {
            if !manifest.schema.properties.is_empty() || manifest.meta.is_some() {
                Ok(Some(manifest))
            } else {
                Ok(None)
            }
        }
    }
}

/// Inspects a module's `default` export, distinguishing legacy functions from
/// branded `defineTransform(...)` descriptors and validating any declared
/// [`ScriptManifest`].
pub(crate) fn classify_default_export(
    default_val: &JsValue,
    brand_symbol: &JsSymbol,
    ctx: &mut Context,
) -> Result<DefaultExportKind, String> {
    if let Some(obj) = default_val.as_object() {
        let brand_val = obj
            .get(brand_symbol.clone(), ctx)
            .map_err(|e| e.to_string())?;
        if brand_val == JsValue::new(true) {
            let (manifest, transform_fn) = parse_define_transform_descriptor(&obj, ctx)?;
            return Ok(DefaultExportKind::DeclarativeTransform {
                manifest,
                transform_fn,
            });
        }
    }

    if let Some(callable) = default_val.as_callable() {
        return Ok(DefaultExportKind::LegacyFunction(callable));
    }

    Err("the default export is not a function or defineTransform(...) descriptor".to_owned())
}

fn parse_define_transform_descriptor(
    descriptor: &JsObject,
    ctx: &mut Context,
) -> Result<(ScriptManifest, JsObject), String> {
    let transform_val = descriptor
        .get(js_string!("transform"), ctx)
        .map_err(|e| e.to_string())?;
    let transform_fn = transform_val
        .as_callable()
        .ok_or_else(|| "defineTransform.transform: expected a function".to_owned())?;

    let fn_length = transform_fn
        .get(js_string!("length"), ctx)
        .ok()
        .and_then(|v| v.as_number())
        .unwrap_or(0.0);
    if fn_length > 1.0 {
        return Err(
            "defineTransform.transform: expected a single ctx parameter ({ config, options, storage, meta })"
                .to_owned(),
        );
    }

    let meta_val = descriptor
        .get(js_string!("meta"), ctx)
        .map_err(|e| e.to_string())?;
    let meta = if meta_val.is_undefined() {
        None
    } else {
        let _ = require_plain_object(&meta_val, "meta", ctx)?;
        let meta_json = js_manifest_value_to_strict_json(&meta_val, "meta", &mut Vec::new(), ctx)?;
        Some(
            serde_json::from_value::<ScriptTransformMeta>(meta_json)
                .map_err(|e| format!("meta: {e}"))?,
        )
    };

    let schema_val = descriptor
        .get(js_string!("schema"), ctx)
        .map_err(|e| e.to_string())?;
    let schema = if schema_val.is_undefined() {
        ScriptJsonSchema::default()
    } else {
        let _ = require_plain_object(&schema_val, "schema", ctx)?;
        let schema_json =
            js_manifest_value_to_strict_json(&schema_val, "schema", &mut Vec::new(), ctx)?;
        precheck_schema_json(&schema_json)?;
        serde_json::from_value::<ScriptJsonSchema>(schema_json)
            .map_err(|e| format!("schema: {e}"))?
    };

    let ui_schema_val = descriptor
        .get(js_string!("uiSchema"), ctx)
        .map_err(|e| e.to_string())?;
    let ui_schema = if ui_schema_val.is_undefined() {
        None
    } else {
        let _ = require_plain_object(&ui_schema_val, "uiSchema", ctx)?;
        let ui_json =
            js_manifest_value_to_strict_json(&ui_schema_val, "uiSchema", &mut Vec::new(), ctx)?;
        Some(
            serde_json::from_value::<UiSchemaElement>(ui_json)
                .map_err(|e| format!("uiSchema: {e}"))?,
        )
    };

    let manifest = ScriptManifest {
        meta,
        schema,
        ui_schema,
    };
    manifest.validate().map_err(|e| e.to_string())?;

    Ok((manifest, transform_fn))
}

/// Provides fine-grained field-path error messages on common JSON Schema mistakes
/// before serde deserialization.
fn precheck_schema_json(schema_json: &serde_json::Value) -> Result<(), String> {
    let Some(root_obj) = schema_json.as_object() else {
        return Err("schema: expected a plain JSON Schema object".to_owned());
    };
    for key in root_obj.keys() {
        if !matches!(
            key.as_str(),
            "$schema"
                | "type"
                | "title"
                | "description"
                | "properties"
                | "required"
                | "additionalProperties"
        ) {
            return Err(format!(
                "schema.{key}: unsupported root JSON Schema keyword"
            ));
        }
    }

    if let Some(props_val) = root_obj.get("properties") {
        let Some(props_obj) = props_val.as_object() else {
            return Err("schema.properties: expected a plain object".to_owned());
        };
        for (prop_key, prop_val) in props_obj {
            let prop_path = format!("schema.properties.{prop_key}");
            let Some(prop_obj) = prop_val.as_object() else {
                return Err(format!("{prop_path}: expected a property schema object"));
            };
            let Some(type_val) = prop_obj.get("type") else {
                return Err(format!(
                    "{prop_path}.type: missing required JSON Schema `type`"
                ));
            };
            let Some(type_str) = type_val.as_str() else {
                return Err(format!("{prop_path}.type: expected a string"));
            };
            if !ALLOWED_PROPERTY_TYPES.contains(&type_str) {
                return Err(format!(
                    "{prop_path}.type: unsupported property type '{type_str}' (expected one of: boolean, string, number, integer, array)"
                ));
            }
            check_allowed_property_keywords(&prop_path, type_str, prop_obj)?;
        }
    }

    Ok(())
}

fn check_allowed_property_keywords(
    prop_path: &str,
    type_str: &str,
    prop_obj: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
    let allowed: &[&str] = match type_str {
        "boolean" => &["type", "title", "description", "default"],
        "string" => &[
            "type",
            "title",
            "description",
            "default",
            "format",
            "writeOnly",
            "pattern",
            "minLength",
            "maxLength",
            "enum",
            "oneOf",
        ],
        "number" | "integer" => &[
            "type",
            "title",
            "description",
            "default",
            "minimum",
            "maximum",
            "multipleOf",
        ],
        "array" => &[
            "type",
            "title",
            "description",
            "default",
            "items",
            "minItems",
            "maxItems",
            "uniqueItems",
        ],
        _ => &["type"],
    };

    for key in prop_obj.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(format!(
                "{prop_path}.{key}: unsupported keyword for '{type_str}' JSON Schema property"
            ));
        }
    }
    Ok(())
}

fn require_plain_object(val: &JsValue, path: &str, ctx: &mut Context) -> Result<JsObject, String> {
    let Some(obj) = val.as_object() else {
        return Err(format!("{path}: expected a plain object"));
    };
    if obj.is_array() || obj.is_callable() {
        return Err(format!("{path}: expected a plain object"));
    };
    let proto = obj.prototype();
    let object_proto = ctx.intrinsics().constructors().object().prototype();
    let is_plain = proto.is_none() || proto.is_some_and(|p| JsObject::equals(&p, &object_proto));
    if !is_plain {
        return Err(format!("{path}: expected a plain object"));
    }
    Ok(obj)
}

/// Recursively converts a declarative JS manifest value into strict JSON while
/// preserving exact ECMAScript property insertion order and rejecting functions,
/// callbacks, non-plain objects, Symbols, BigInts, `NaN`/`Infinity`, and cycles.
fn js_manifest_value_to_strict_json(
    val: &JsValue,
    path: &str,
    visiting: &mut Vec<JsObject>,
    ctx: &mut Context,
) -> Result<serde_json::Value, String> {
    match val.variant() {
        JsVariant::Null => Ok(serde_json::Value::Null),
        JsVariant::Boolean(b) => Ok(serde_json::Value::Bool(b)),
        JsVariant::Integer32(i) => Ok(serde_json::Value::Number(i.into())),
        JsVariant::Float64(f) => {
            if !f.is_finite() {
                return Err(format!("{path}: number must be finite"));
            }
            if f.fract() == 0.0 && f >= (i64::MIN as f64) && f <= (i64::MAX as f64) {
                return Ok(serde_json::Value::Number((f as i64).into()));
            }
            let normalized = if f == 0.0 { 0.0 } else { f };
            let num = serde_json::Number::from_f64(normalized)
                .ok_or_else(|| format!("{path}: number cannot be represented in JSON"))?;
            Ok(serde_json::Value::Number(num))
        }
        JsVariant::String(s) => {
            let text = s
                .to_std_string()
                .map_err(|_| format!("{path}: string must be valid UTF-8"))?;
            Ok(serde_json::Value::String(text))
        }
        JsVariant::Undefined => Err(format!("{path}: undefined is not valid in JSON Schema")),
        JsVariant::Symbol(_) => Err(format!(
            "{path}: Symbol values are not allowed in JSON Schema"
        )),
        JsVariant::BigInt(_) => Err(format!(
            "{path}: BigInt values are not allowed in JSON Schema"
        )),
        JsVariant::Object(obj) => {
            if obj.is_callable() {
                return Err(format!(
                    "{path}: functions and callbacks are not allowed in declarative schema"
                ));
            }
            if JsPromise::from_object(obj.clone()).is_ok() {
                return Err(format!(
                    "{path}: Promises are not allowed in declarative schema"
                ));
            }
            if visiting.iter().any(|prev| JsObject::equals(prev, &obj)) {
                return Err(format!("{path}: circular reference in declarative schema"));
            }

            if let Ok(array) = JsArray::from_object(obj.clone()) {
                visiting.push(obj.clone());
                let len = array.length(ctx).map_err(|e| e.to_string())?;
                let mut out = Vec::with_capacity(len as usize);
                for idx in 0..len {
                    let elem = array.get(idx, ctx).map_err(|e| e.to_string())?;
                    let elem_path = format!("{path}[{idx}]");
                    out.push(js_manifest_value_to_strict_json(
                        &elem, &elem_path, visiting, ctx,
                    )?);
                }
                visiting.pop();
                return Ok(serde_json::Value::Array(out));
            }

            let _ = require_plain_object(val, path, ctx)?;
            visiting.push(obj.clone());
            let keys = obj.own_property_keys(ctx).map_err(|e| e.to_string())?;
            let mut map = serde_json::Map::with_capacity(keys.len());
            for key in keys {
                let is_enumerable = obj
                    .borrow()
                    .properties()
                    .get(&key)
                    .is_some_and(|desc| desc.enumerable() == Some(true));
                if !is_enumerable {
                    continue;
                }
                let key_name = match &key {
                    PropertyKey::Symbol(_) => {
                        visiting.pop();
                        return Err(format!("{path}: Symbol property keys are not supported"));
                    }
                    PropertyKey::String(s) => s
                        .to_std_string()
                        .map_err(|_| format!("{path}: property key must be valid UTF-8"))?,
                    PropertyKey::Index(idx) => idx.get().to_string(),
                };
                let prop_val = obj.get(key, ctx).map_err(|e| e.to_string())?;
                if prop_val.is_undefined() {
                    continue;
                }
                let child_path = format!("{path}.{key_name}");
                let json_child =
                    js_manifest_value_to_strict_json(&prop_val, &child_path, visiting, ctx)?;
                map.insert(key_name, json_child);
            }
            visiting.pop();
            Ok(serde_json::Value::Object(map))
        }
    }
}

/// Builds a frozen empty plain JS object (`Object.freeze({})`) for legacy
/// scripts' `ctx.options`.
pub(crate) fn build_empty_frozen_object(ctx: &mut Context) -> JsResult<JsObject> {
    let obj = ObjectInitializer::new(ctx).build();
    obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;
    Ok(obj)
}

/// Builds a deeply frozen plain JS object containing resolved `ctx.options`
/// in the exact property declaration order of `manifest.schema.properties`.
pub(crate) fn build_frozen_options_object(
    manifest: &ScriptManifest,
    resolved: &BTreeMap<String, serde_json::Value>,
    ctx: &mut Context,
) -> JsResult<JsObject> {
    let mut entries = Vec::with_capacity(manifest.schema.properties.len());
    for key in manifest.schema.properties.keys() {
        if let Some(json_val) = resolved.get(key) {
            let js_val = json_to_frozen_js_value(json_val, ctx)?;
            entries.push((key.clone(), js_val));
        }
    }

    let mut init = ObjectInitializer::new(ctx);
    for (key, js_val) in entries {
        init.property(
            js_string!(key),
            js_val,
            Attribute::READONLY | Attribute::ENUMERABLE,
        );
    }
    let obj = init.build();
    obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;
    Ok(obj)
}

/// Builds a frozen read-only `ctx.meta` JS object from [`ScriptTransformMeta`].
pub(crate) fn build_frozen_meta_object(
    meta: &ScriptTransformMeta,
    ctx: &mut Context,
) -> JsResult<JsObject> {
    let mut init = ObjectInitializer::new(ctx);
    let ro_enum = Attribute::READONLY | Attribute::ENUMERABLE;
    if let Some(name) = &meta.name {
        init.property(js_string!("name"), js_string!(name.as_str()), ro_enum);
    }
    if let Some(version) = &meta.version {
        init.property(js_string!("version"), js_string!(version.as_str()), ro_enum);
    }
    if let Some(description) = &meta.description {
        init.property(
            js_string!("description"),
            js_string!(description.as_str()),
            ro_enum,
        );
    }
    if let Some(author) = &meta.author {
        init.property(js_string!("author"), js_string!(author.as_str()), ro_enum);
    }
    let obj = init.build();
    obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;
    Ok(obj)
}

fn json_to_frozen_js_value(val: &serde_json::Value, ctx: &mut Context) -> JsResult<JsValue> {
    let js_val = JsValue::from_json(val, ctx)?;
    if let Some(obj) = js_val.as_object() {
        freeze_js_tree(&obj, ctx)?;
    }
    Ok(js_val)
}

fn freeze_js_tree(obj: &JsObject, ctx: &mut Context) -> JsResult<()> {
    let keys = obj.own_property_keys(ctx)?;
    for key in keys {
        let child = obj.get(key, ctx)?;
        if let Some(child_obj) = child.as_object() {
            freeze_js_tree(&child_obj, ctx)?;
        }
    }
    obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;
    Ok(())
}
