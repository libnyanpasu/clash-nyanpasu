//! Sandboxed `defineTransform` manifest extraction and frozen option/meta JS
//! object construction for Boa JavaScript transforms.

use std::{collections::BTreeMap, path::Path, rc::Rc};

use boa_engine::{
    Context, JsError, JsObject, JsResult, JsSymbol, JsValue, Source,
    builtins::promise::PromiseState,
    job::SimpleJobExecutor,
    js_string,
    module::Module,
    object::{IntegrityLevel, ObjectInitializer, builtins::JsArray},
    property::{Attribute, PropertyKey},
    value::JsVariant,
};
use boa_utils::module::builtin::{BuiltinModuleLoader, define_transform_brand_symbol};
use nyanpasu_config::{
    runtime::executor::PortError,
    script_transform::{
        MAX_CONDITION_VALUES, MAX_MANIFEST_FIELDS, MAX_SELECT_CHOICES, ScriptManifest,
        ScriptManifestValidationError, ScriptOptionChoice, ScriptOptionCondition,
        ScriptOptionField, ScriptOptionFieldSpec, ScriptTransformMeta,
    },
};

use crate::{js::register_web_apis, runner::ConsoleSink};

/// Maximum loop iterations allowed at module top-level during manifest extraction.
const MANIFEST_LOOP_ITERATION_LIMIT: u64 = 100_000;

/// Maximum call recursion depth allowed during manifest extraction.
const MANIFEST_RECURSION_LIMIT: usize = 128;

/// Maximum VM value-stack slots allowed during manifest extraction.
const MANIFEST_STACK_SIZE_LIMIT: usize = 16 * 1024;

/// Classified default export of an evaluated JavaScript transform module.
pub(crate) enum DefaultExportKind {
    /// Legacy `function main(config, ctx)` or `export default (config, ctx) => config`.
    LegacyFunction(JsObject),
    /// Declarative `export default defineTransform({ meta?, options?, transform })`.
    DeclarativeTransform {
        manifest: ScriptManifest,
        transform_fn: JsObject,
    },
}

/// Evaluates `source` top-level code inside an isolated, side-effect-free Boa
/// [`Context`] with [`boa_engine::vm::RuntimeLimits`], built-in modules only
/// (no network/filesystem loaders, no `ctx.storage`), and without invoking
/// `transform()`.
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
        DefaultExportKind::DeclarativeTransform { manifest, .. } => Ok(Some(manifest)),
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

    let meta_val = descriptor
        .get(js_string!("meta"), ctx)
        .map_err(|e| e.to_string())?;
    let meta = if meta_val.is_undefined() {
        None
    } else {
        Some(parse_meta_object(&meta_val, ctx)?)
    };

    let options_val = descriptor
        .get(js_string!("options"), ctx)
        .map_err(|e| e.to_string())?;
    let options = if options_val.is_undefined() {
        Vec::new()
    } else {
        parse_options_record(&options_val, ctx)?
    };

    let manifest = ScriptManifest { meta, options };
    manifest.validate().map_err(|e| e.to_string())?;

    Ok((manifest, transform_fn))
}

fn require_plain_object(val: &JsValue, path: &str, ctx: &mut Context) -> Result<JsObject, String> {
    let Some(obj) = val.as_object() else {
        return Err(format!("{path}: expected a plain object"));
    };
    if obj.is_array() || obj.is_callable() {
        return Err(format!("{path}: expected a plain object"));
    }
    let proto = obj.prototype();
    let object_proto = ctx.intrinsics().constructors().object().prototype();
    let is_plain = proto.is_none() || proto.is_some_and(|p| JsObject::equals(&p, &object_proto));
    if !is_plain {
        return Err(format!("{path}: expected a plain object"));
    }
    Ok(obj)
}

fn enumerable_own_entries(
    obj: &JsObject,
    path: &str,
    ctx: &mut Context,
) -> Result<Vec<(String, JsValue)>, String> {
    let keys = obj.own_property_keys(ctx).map_err(|e| e.to_string())?;
    let mut entries = Vec::with_capacity(keys.len());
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
                return Err(format!("{path}: Symbol property keys are not supported"));
            }
            PropertyKey::String(s) => s
                .to_std_string()
                .map_err(|_| format!("{path}: property key must be valid UTF-8"))?,
            PropertyKey::Index(idx) => idx.get().to_string(),
        };
        let value = obj.get(key, ctx).map_err(|e| e.to_string())?;
        entries.push((key_name, value));
    }
    Ok(entries)
}

fn require_string(val: &JsValue, path: &str) -> Result<String, String> {
    let Some(js_str) = val.as_string() else {
        return Err(format!("{path}: expected a string"));
    };
    js_str
        .to_std_string()
        .map_err(|_| format!("{path}: string must be valid UTF-8"))
}

fn optional_string(val: &JsValue, path: &str) -> Result<Option<String>, String> {
    if val.is_undefined() {
        Ok(None)
    } else {
        require_string(val, path).map(Some)
    }
}

fn optional_bool(val: &JsValue, path: &str) -> Result<Option<bool>, String> {
    if val.is_undefined() {
        return Ok(None);
    }
    match val.variant() {
        JsVariant::Boolean(b) => Ok(Some(b)),
        _ => Err(format!("{path}: expected a boolean")),
    }
}

fn optional_f64(val: &JsValue, path: &str) -> Result<Option<f64>, String> {
    if val.is_undefined() {
        return Ok(None);
    }
    let num = match val.variant() {
        JsVariant::Integer32(i) => f64::from(i),
        JsVariant::Float64(f) => f,
        _ => return Err(format!("{path}: expected a finite number")),
    };
    if !num.is_finite() {
        return Err(format!("{path}: expected a finite number"));
    }
    Ok(Some(if num == 0.0 { 0.0 } else { num }))
}

fn optional_u32(val: &JsValue, path: &str) -> Result<Option<u32>, String> {
    let Some(num) = optional_f64(val, path)? else {
        return Ok(None);
    };
    if num < 0.0 || num.fract() != 0.0 || num > f64::from(u32::MAX) {
        return Err(format!(
            "{path}: expected a non-negative 32-bit integer (0..={})",
            u32::MAX
        ));
    }
    Ok(Some(num as u32))
}

fn require_string_array(
    val: &JsValue,
    path: &str,
    ctx: &mut Context,
) -> Result<Vec<String>, String> {
    let Some(obj) = val.as_object() else {
        return Err(format!("{path}: expected an array of strings"));
    };
    let Ok(array) = JsArray::from_object(obj) else {
        return Err(format!("{path}: expected an array of strings"));
    };
    let len = array.length(ctx).map_err(|e| e.to_string())?;
    if len > 4096 {
        return Err(format!(
            "{path}: array length {len} exceeds schema safety cap"
        ));
    }
    let mut items = Vec::with_capacity(len as usize);
    for idx in 0..len {
        let elem = array.get(idx, ctx).map_err(|e| e.to_string())?;
        items.push(require_string(&elem, &format!("{path}[{idx}]"))?);
    }
    Ok(items)
}

fn optional_string_array(
    val: &JsValue,
    path: &str,
    ctx: &mut Context,
) -> Result<Option<Vec<String>>, String> {
    if val.is_undefined() {
        Ok(None)
    } else {
        require_string_array(val, path, ctx).map(Some)
    }
}

fn js_value_to_condition_json(
    val: &JsValue,
    path: &str,
    depth: usize,
    ctx: &mut Context,
) -> Result<serde_json::Value, String> {
    if depth > 8 {
        return Err(format!("{path}: condition literal nesting is too deep"));
    }
    match val.variant() {
        JsVariant::Null => Ok(serde_json::Value::Null),
        JsVariant::Boolean(b) => Ok(serde_json::Value::Bool(b)),
        JsVariant::Integer32(i) => Ok(serde_json::Value::Number(i.into())),
        JsVariant::Float64(f) => {
            if !f.is_finite() {
                return Err(format!(
                    "{path}: NaN and Infinity are not valid JSON values"
                ));
            }
            let normalized = if f == 0.0 { 0.0 } else { f };
            let number = serde_json::Number::from_f64(normalized)
                .ok_or_else(|| format!("{path}: invalid JSON number"))?;
            Ok(serde_json::Value::Number(number))
        }
        JsVariant::String(s) => {
            let text = s
                .to_std_string()
                .map_err(|_| format!("{path}: string must be valid UTF-8"))?;
            Ok(serde_json::Value::String(text))
        }
        JsVariant::Object(obj) => {
            if obj.is_callable() {
                return Err(format!(
                    "{path}: functions are not allowed in declarative conditions"
                ));
            }
            if let Ok(array) = JsArray::from_object(obj) {
                let len = array.length(ctx).map_err(|e| e.to_string())?;
                if len as usize > MAX_CONDITION_VALUES {
                    return Err(format!(
                        "{path}: array length {len} exceeds maximum of {MAX_CONDITION_VALUES}"
                    ));
                }
                let mut out = Vec::with_capacity(len as usize);
                for idx in 0..len {
                    let elem = array.get(idx, ctx).map_err(|e| e.to_string())?;
                    out.push(js_value_to_condition_json(
                        &elem,
                        &format!("{path}[{idx}]"),
                        depth + 1,
                        ctx,
                    )?);
                }
                return Ok(serde_json::Value::Array(out));
            }
            let plain = require_plain_object(val, path, ctx)?;
            let entries = enumerable_own_entries(&plain, path, ctx)?;
            let mut map = serde_json::Map::with_capacity(entries.len());
            for (k, v) in entries {
                map.insert(
                    k.clone(),
                    js_value_to_condition_json(&v, &format!("{path}.{k}"), depth + 1, ctx)?,
                );
            }
            Ok(serde_json::Value::Object(map))
        }
        _ => Err(format!(
            "{path}: expected a JSON literal value (functions, undefined, Symbol, and BigInt are not allowed)"
        )),
    }
}

fn parse_meta_object(val: &JsValue, ctx: &mut Context) -> Result<ScriptTransformMeta, String> {
    let obj = require_plain_object(val, "meta", ctx)?;
    let entries = enumerable_own_entries(&obj, "meta", ctx)?;
    let mut meta = ScriptTransformMeta::default();
    for (key, value) in entries {
        let field_path = format!("meta.{key}");
        match key.as_str() {
            "name" => meta.name = optional_string(&value, &field_path)?,
            "version" => meta.version = optional_string(&value, &field_path)?,
            "description" => meta.description = optional_string(&value, &field_path)?,
            "author" => meta.author = optional_string(&value, &field_path)?,
            other => {
                return Err(format!(
                    "meta.{other}: unknown metadata field (expected name, version, description, or author)"
                ));
            }
        }
    }
    Ok(meta)
}

fn parse_options_record(
    val: &JsValue,
    ctx: &mut Context,
) -> Result<Vec<ScriptOptionField>, String> {
    let obj = require_plain_object(val, "options", ctx)?;
    let entries = enumerable_own_entries(&obj, "options", ctx)?;
    if entries.len() > MAX_MANIFEST_FIELDS {
        return Err(ScriptManifestValidationError::TooManyFields {
            count: u32::try_from(entries.len()).unwrap_or(u32::MAX),
            max: MAX_MANIFEST_FIELDS as u32,
        }
        .to_string());
    }
    let mut fields = Vec::with_capacity(entries.len());
    for (key, field_val) in entries {
        fields.push(parse_option_field(key, &field_val, ctx)?);
    }
    Ok(fields)
}

fn parse_visible_when(
    val: &JsValue,
    path: &str,
    ctx: &mut Context,
) -> Result<Option<ScriptOptionCondition>, String> {
    if val.is_undefined() {
        return Ok(None);
    }
    if val.as_object().is_some_and(|o| o.is_callable()) {
        return Err(format!(
            "{path}: callback functions are not allowed; use a declarative object ({{ field, equals }} or {{ field, one_of }})"
        ));
    }
    let obj = require_plain_object(val, path, ctx)?;
    let entries = enumerable_own_entries(&obj, path, ctx)?;

    let mut field: Option<String> = None;
    let mut equals: Option<serde_json::Value> = None;
    let mut one_of: Option<Vec<serde_json::Value>> = None;
    let mut saw_one_of_snake = false;
    let mut saw_one_of_camel = false;

    for (k, v) in entries {
        if v.is_undefined() {
            continue;
        }
        let sub_path = format!("{path}.{k}");
        match k.as_str() {
            "field" => field = Some(require_string(&v, &sub_path)?),
            "equals" => equals = Some(js_value_to_condition_json(&v, &sub_path, 0, ctx)?),
            "one_of" | "oneOf" => {
                if k == "one_of" {
                    saw_one_of_snake = true;
                } else {
                    saw_one_of_camel = true;
                }
                if saw_one_of_snake && saw_one_of_camel {
                    return Err(format!(
                        "{path}: specify either `one_of` or `oneOf`, not both"
                    ));
                }
                let Some(arr_obj) = v.as_object() else {
                    return Err(format!("{sub_path}: expected an array of values"));
                };
                let Ok(array) = JsArray::from_object(arr_obj) else {
                    return Err(format!("{sub_path}: expected an array of values"));
                };
                let len = array.length(ctx).map_err(|e| e.to_string())?;
                if len as usize > MAX_CONDITION_VALUES {
                    return Err(format!(
                        "{sub_path}: array length {len} exceeds maximum of {MAX_CONDITION_VALUES}"
                    ));
                }
                let mut values = Vec::with_capacity(len as usize);
                for idx in 0..len {
                    let elem = array.get(idx, ctx).map_err(|e| e.to_string())?;
                    values.push(js_value_to_condition_json(
                        &elem,
                        &format!("{sub_path}[{idx}]"),
                        0,
                        ctx,
                    )?);
                }
                one_of = Some(values);
            }
            other => {
                return Err(format!(
                    "{path}.{other}: unknown condition attribute (expected field, equals, or one_of)"
                ));
            }
        }
    }

    let field = field.ok_or_else(|| format!("{path}.field: missing required string field"))?;
    match (equals, one_of) {
        (Some(equals), None) => Ok(Some(ScriptOptionCondition::Equals { field, equals })),
        (None, Some(one_of)) => Ok(Some(ScriptOptionCondition::OneOf { field, one_of })),
        (Some(_), Some(_)) => Err(format!("{path}: cannot specify both `equals` and `one_of`")),
        (None, None) => Err(format!("{path}: must specify either `equals` or `one_of`")),
    }
}

fn parse_choices(
    val: &JsValue,
    path: &str,
    ctx: &mut Context,
) -> Result<Vec<ScriptOptionChoice>, String> {
    let Some(obj) = val.as_object() else {
        return Err(format!(
            "{path}: expected an array of {{ label, value }} choices"
        ));
    };
    let Ok(array) = JsArray::from_object(obj) else {
        return Err(format!(
            "{path}: expected an array of {{ label, value }} choices"
        ));
    };
    let len = array.length(ctx).map_err(|e| e.to_string())?;
    if len == 0 || len as usize > MAX_SELECT_CHOICES {
        return Err(format!(
            "{path}: must declare between 1 and {MAX_SELECT_CHOICES} choices (found {len})"
        ));
    }
    let mut choices = Vec::with_capacity(len as usize);
    for idx in 0..len {
        let item = array.get(idx, ctx).map_err(|e| e.to_string())?;
        let item_path = format!("{path}[{idx}]");
        let item_obj = require_plain_object(&item, &item_path, ctx)?;
        let entries = enumerable_own_entries(&item_obj, &item_path, ctx)?;
        let mut label: Option<String> = None;
        let mut value: Option<String> = None;
        let mut description: Option<String> = None;
        for (k, v) in entries {
            if v.is_undefined() {
                continue;
            }
            let attr_path = format!("{item_path}.{k}");
            match k.as_str() {
                "label" => label = Some(require_string(&v, &attr_path)?),
                "value" => value = Some(require_string(&v, &attr_path)?),
                "description" => description = optional_string(&v, &attr_path)?,
                other => {
                    return Err(format!(
                        "{item_path}.{other}: unknown choice attribute (expected label, value, or description)"
                    ));
                }
            }
        }
        choices.push(ScriptOptionChoice {
            label: label.ok_or_else(|| format!("{item_path}.label: missing required string"))?,
            value: value.ok_or_else(|| format!("{item_path}.value: missing required string"))?,
            description,
        });
    }
    Ok(choices)
}

fn parse_option_field(
    key: String,
    val: &JsValue,
    ctx: &mut Context,
) -> Result<ScriptOptionField, String> {
    let field_path = format!("options.{key}");
    let obj = require_plain_object(val, &field_path, ctx)?;
    let entries = enumerable_own_entries(&obj, &field_path, ctx)?;

    let mut entry_map: BTreeMap<String, JsValue> = BTreeMap::new();
    for (k, v) in entries {
        if !v.is_undefined() {
            entry_map.insert(k, v);
        }
    }

    let type_val = entry_map
        .remove("type")
        .ok_or_else(|| format!("{field_path}.type: missing required option type"))?;
    let type_name = require_string(&type_val, &format!("{field_path}.type"))?;

    let label_val = entry_map
        .remove("label")
        .ok_or_else(|| format!("{field_path}.label: missing required option label"))?;
    let label = require_string(&label_val, &format!("{field_path}.label"))?;

    let description = entry_map
        .remove("description")
        .map(|v| require_string(&v, &format!("{field_path}.description")))
        .transpose()?;

    let group = entry_map
        .remove("group")
        .map(|v| require_string(&v, &format!("{field_path}.group")))
        .transpose()?;

    let required = entry_map
        .remove("required")
        .map(|v| optional_bool(&v, &format!("{field_path}.required")))
        .transpose()?
        .flatten()
        .unwrap_or(false);

    let visible_snake = entry_map.remove("visible_when");
    let visible_camel = entry_map.remove("visibleWhen");
    if visible_snake.is_some() && visible_camel.is_some() {
        return Err(format!(
            "{field_path}: specify either `visible_when` or `visibleWhen`, not both"
        ));
    }
    let visible_when = match visible_snake.or(visible_camel) {
        Some(cond_val) => {
            parse_visible_when(&cond_val, &format!("{field_path}.visible_when"), ctx)?
        }
        None => None,
    };

    let spec = match type_name.as_str() {
        "boolean" => {
            let default = entry_map
                .remove("default")
                .map(|v| optional_bool(&v, &format!("{field_path}.default")))
                .transpose()?
                .flatten();
            ensure_no_unknown_attrs(&entry_map, &field_path, &type_name)?;
            ScriptOptionFieldSpec::Boolean { default }
        }
        "string" => {
            let default = entry_map
                .remove("default")
                .map(|v| require_string(&v, &format!("{field_path}.default")))
                .transpose()?;
            let placeholder = entry_map
                .remove("placeholder")
                .map(|v| require_string(&v, &format!("{field_path}.placeholder")))
                .transpose()?;
            let multiline = entry_map
                .remove("multiline")
                .map(|v| optional_bool(&v, &format!("{field_path}.multiline")))
                .transpose()?
                .flatten()
                .unwrap_or(false);
            let secret = entry_map
                .remove("secret")
                .map(|v| optional_bool(&v, &format!("{field_path}.secret")))
                .transpose()?
                .flatten()
                .unwrap_or(false);
            let pattern = entry_map
                .remove("pattern")
                .map(|v| require_string(&v, &format!("{field_path}.pattern")))
                .transpose()?;
            let min_length =
                take_u32_alias(&mut entry_map, "min_length", "minLength", &field_path)?;
            let max_length =
                take_u32_alias(&mut entry_map, "max_length", "maxLength", &field_path)?;
            ensure_no_unknown_attrs(&entry_map, &field_path, &type_name)?;
            ScriptOptionFieldSpec::String {
                default,
                placeholder,
                multiline,
                secret,
                pattern,
                min_length,
                max_length,
            }
        }
        "number" => {
            let default = entry_map
                .remove("default")
                .map(|v| optional_f64(&v, &format!("{field_path}.default")))
                .transpose()?
                .flatten();
            let min = entry_map
                .remove("min")
                .map(|v| optional_f64(&v, &format!("{field_path}.min")))
                .transpose()?
                .flatten();
            let max = entry_map
                .remove("max")
                .map(|v| optional_f64(&v, &format!("{field_path}.max")))
                .transpose()?
                .flatten();
            let step = entry_map
                .remove("step")
                .map(|v| optional_f64(&v, &format!("{field_path}.step")))
                .transpose()?
                .flatten();
            let integer = entry_map
                .remove("integer")
                .map(|v| optional_bool(&v, &format!("{field_path}.integer")))
                .transpose()?
                .flatten()
                .unwrap_or(false);
            ensure_no_unknown_attrs(&entry_map, &field_path, &type_name)?;
            ScriptOptionFieldSpec::Number {
                default,
                min,
                max,
                step,
                integer,
            }
        }
        "select" => {
            let default = entry_map
                .remove("default")
                .map(|v| require_string(&v, &format!("{field_path}.default")))
                .transpose()?;
            let options_val = entry_map
                .remove("options")
                .ok_or_else(|| format!("{field_path}.options: missing required choices array"))?;
            let options = parse_choices(&options_val, &format!("{field_path}.options"), ctx)?;
            ensure_no_unknown_attrs(&entry_map, &field_path, &type_name)?;
            ScriptOptionFieldSpec::Select { default, options }
        }
        "multiselect" => {
            let default = entry_map
                .remove("default")
                .map(|v| optional_string_array(&v, &format!("{field_path}.default"), ctx))
                .transpose()?
                .flatten();
            let options_val = entry_map
                .remove("options")
                .ok_or_else(|| format!("{field_path}.options: missing required choices array"))?;
            let options = parse_choices(&options_val, &format!("{field_path}.options"), ctx)?;
            ensure_no_unknown_attrs(&entry_map, &field_path, &type_name)?;
            ScriptOptionFieldSpec::MultiSelect { default, options }
        }
        "string_list" => {
            let default = entry_map
                .remove("default")
                .map(|v| optional_string_array(&v, &format!("{field_path}.default"), ctx))
                .transpose()?
                .flatten();
            let placeholder = entry_map
                .remove("placeholder")
                .map(|v| require_string(&v, &format!("{field_path}.placeholder")))
                .transpose()?;
            let max_items = take_u32_alias(&mut entry_map, "max_items", "maxItems", &field_path)?;
            ensure_no_unknown_attrs(&entry_map, &field_path, &type_name)?;
            ScriptOptionFieldSpec::StringList {
                default,
                placeholder,
                max_items,
            }
        }
        other => {
            return Err(format!(
                "{field_path}.type: unsupported option type '{other}' (expected 'boolean', 'string', 'number', 'select', 'multiselect', or 'string_list')"
            ));
        }
    };

    Ok(ScriptOptionField {
        key,
        label,
        description,
        group,
        required,
        visible_when,
        spec,
    })
}

fn take_u32_alias(
    map: &mut BTreeMap<String, JsValue>,
    snake: &str,
    camel: &str,
    field_path: &str,
) -> Result<Option<u32>, String> {
    let s = map.remove(snake);
    let c = map.remove(camel);
    if s.is_some() && c.is_some() {
        return Err(format!(
            "{field_path}: specify either `{snake}` or `{camel}`, not both"
        ));
    }
    match s {
        Some(v) => optional_u32(&v, &format!("{field_path}.{snake}")),
        None => match c {
            Some(v) => optional_u32(&v, &format!("{field_path}.{camel}")),
            None => Ok(None),
        },
    }
}

fn ensure_no_unknown_attrs(
    remaining: &BTreeMap<String, JsValue>,
    field_path: &str,
    type_name: &str,
) -> Result<(), String> {
    if let Some(unknown) = remaining.keys().next() {
        return Err(format!(
            "{field_path}.{unknown}: unknown attribute for '{type_name}' option"
        ));
    }
    Ok(())
}

/// Builds a frozen empty plain JS object (`Object.freeze({})`) for legacy
/// scripts' `ctx.options`.
pub(crate) fn build_empty_frozen_object(ctx: &mut Context) -> JsResult<JsObject> {
    let obj = ObjectInitializer::new(ctx).build();
    obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;
    Ok(obj)
}

/// Builds a deeply frozen plain JS object containing resolved `ctx.options`
/// in the exact field declaration order of `manifest`.
pub(crate) fn build_frozen_options_object(
    manifest: &ScriptManifest,
    resolved: &BTreeMap<String, serde_json::Value>,
    ctx: &mut Context,
) -> JsResult<JsObject> {
    let mut entries = Vec::with_capacity(manifest.options.len());
    for field in &manifest.options {
        if let Some(json_val) = resolved.get(&field.key) {
            let js_val = json_to_frozen_js_value(json_val, ctx)?;
            entries.push((field.key.clone(), js_val));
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
