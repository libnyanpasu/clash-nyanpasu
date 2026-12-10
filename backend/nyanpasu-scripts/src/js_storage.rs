//! Boa JavaScript bindings for `ctx` (`{ config, storage, options, meta? }`)
//! passed as the single argument to `defineTransform({ transform(ctx) })` and as
//! the second argument to legacy `main(config, ctx)`.

use std::sync::Arc;

use boa_engine::{
    Context, JsNativeError, JsObject, JsResult, JsValue, NativeFunction,
    gc::{Finalize, Trace},
    js_string,
    object::{
        IntegrityLevel, ObjectInitializer,
        builtins::{JsArray, JsPromise},
    },
    property::{Attribute, PropertyKey},
    value::JsVariant,
};
use nyanpasu_config::script_storage::{
    ScopedScriptStorage, ScriptExecutionContext, ScriptScopeSelector, ScriptStorageError,
    ScriptStoragePort,
};

#[derive(Clone)]
struct JsStorageCapture {
    session: Option<Arc<ScopedScriptStorage>>,
    builtin_without_id: bool,
}

impl Finalize for JsStorageCapture {}

// SAFETY: `JsStorageCapture` contains only pure Rust `Arc` and `bool` values
// and holds zero Boa `Gc` pointers.
unsafe impl Trace for JsStorageCapture {
    boa_engine::gc::empty_trace!();
}

impl JsStorageCapture {
    fn from_parts(
        port: Option<Arc<dyn ScriptStoragePort>>,
        exec_context: &ScriptExecutionContext,
    ) -> Self {
        let builtin_without_id = exec_context.transform_id.is_none();
        let session = port.map(|p| Arc::new(ScopedScriptStorage::new(p, exec_context.clone())));
        Self {
            session,
            builtin_without_id,
        }
    }

    fn require_session(&self) -> JsResult<&ScopedScriptStorage> {
        if self.builtin_without_id {
            return Err(storage_error_to_js(
                ScriptStorageError::BuiltinTransformForbidden,
            ));
        }
        self.session.as_deref().ok_or_else(|| {
            JsNativeError::error()
                .with_message("script storage is not configured in this host")
                .into()
        })
    }
}

fn storage_error_to_js(error: ScriptStorageError) -> boa_engine::JsError {
    match error {
        ScriptStorageError::InvalidKey { .. }
        | ScriptStorageError::KeyTooLong { .. }
        | ScriptStorageError::InvalidValue { .. }
        | ScriptStorageError::InvalidScope { .. }
        | ScriptStorageError::InvalidProfileId { .. } => {
            JsNativeError::typ().with_message(error.to_string()).into()
        }
        ScriptStorageError::ValueTooLarge { .. }
        | ScriptStorageError::ScriptKeyLimitExceeded { .. }
        | ScriptStorageError::ScriptByteQuotaExceeded { .. }
        | ScriptStorageError::GlobalByteQuotaExceeded { .. }
        | ScriptStorageError::WriteBudgetExceeded { .. } => JsNativeError::range()
            .with_message(error.to_string())
            .into(),
        ScriptStorageError::BuiltinTransformForbidden
        | ScriptStorageError::ProfileScopeUnavailable
        | ScriptStorageError::ReadOnlyInTransform
        | ScriptStorageError::Backend { .. } => JsNativeError::error()
            .with_message(error.to_string())
            .into(),
    }
}

fn require_string_key(arg: Option<&JsValue>) -> JsResult<String> {
    let Some(value) = arg else {
        return Err(JsNativeError::typ()
            .with_message("script storage key must be a string")
            .into());
    };
    let Some(js_str) = value.as_string() else {
        return Err(JsNativeError::typ()
            .with_message("script storage key must be a string")
            .into());
    };
    js_str.to_std_string().map_err(|_| {
        JsNativeError::typ()
            .with_message("script storage key must be valid UTF-8")
            .into()
    })
}

fn parse_options(
    arg: Option<&JsValue>,
    allow_prefix: bool,
    ctx: &mut Context,
) -> JsResult<(ScriptScopeSelector, Option<String>)> {
    let Some(raw) = arg else {
        return Ok((ScriptScopeSelector::Script, None));
    };
    if raw.is_null_or_undefined() {
        return Ok((ScriptScopeSelector::Script, None));
    };
    let Some(obj) = raw.as_object() else {
        return Err(JsNativeError::typ()
            .with_message("script storage options must be an object")
            .into());
    };
    if obj.is_array() || obj.is_callable() {
        return Err(JsNativeError::typ()
            .with_message("script storage options must be a plain object")
            .into());
    }

    let scope_val = obj.get(js_string!("scope"), ctx)?;
    let selector = if scope_val.is_undefined() {
        ScriptScopeSelector::Script
    } else if let Some(s) = scope_val.as_string() {
        let std_str = s
            .to_std_string()
            .map_err(|_| JsNativeError::typ().with_message("options.scope must be valid UTF-8"))?;
        ScriptScopeSelector::parse(&std_str).map_err(storage_error_to_js)?
    } else {
        return Err(JsNativeError::typ()
            .with_message("options.scope must be 'script' or 'profile'")
            .into());
    };

    let prefix = if allow_prefix {
        let prefix_val = obj.get(js_string!("prefix"), ctx)?;
        if prefix_val.is_undefined() {
            None
        } else if let Some(s) = prefix_val.as_string() {
            Some(s.to_std_string().map_err(|_| {
                JsNativeError::typ().with_message("options.prefix must be valid UTF-8")
            })?)
        } else {
            return Err(JsNativeError::typ()
                .with_message("options.prefix must be a string")
                .into());
        }
    } else {
        None
    };

    Ok((selector, prefix))
}

/// Converts a JavaScript value into strict JSON, rejecting functions, Symbols,
/// `undefined`, `BigInt`, `NaN`/`Infinity`, Promises, and circular references
/// at every depth rather than silently coercing or dropping them.
fn js_value_to_strict_json(
    value: &JsValue,
    visiting: &mut Vec<JsObject>,
    ctx: &mut Context,
) -> JsResult<serde_json::Value> {
    match value.variant() {
        JsVariant::Null => Ok(serde_json::Value::Null),
        JsVariant::Boolean(b) => Ok(serde_json::Value::Bool(b)),
        JsVariant::Integer32(i) => Ok(serde_json::Value::Number(i.into())),
        JsVariant::Float64(f) => {
            if !f.is_finite() {
                return Err(JsNativeError::typ()
                    .with_message(
                        "script storage value must be valid JSON (NaN and Infinity are not allowed)",
                    )
                    .into());
            }
            let normalized = if f == 0.0 { 0.0 } else { f };
            let number = serde_json::Number::from_f64(normalized).ok_or_else(|| {
                JsNativeError::typ()
                    .with_message("script storage number cannot be represented in JSON")
            })?;
            Ok(serde_json::Value::Number(number))
        }
        JsVariant::String(s) => {
            let text = s.to_std_string().map_err(|_| {
                JsNativeError::typ()
                    .with_message("script storage string contains unpaired UTF-16 surrogates")
            })?;
            Ok(serde_json::Value::String(text))
        }
        JsVariant::Undefined => Err(JsNativeError::typ()
            .with_message("script storage does not accept undefined values")
            .into()),
        JsVariant::Symbol(_) => Err(JsNativeError::typ()
            .with_message("script storage does not accept Symbol values")
            .into()),
        JsVariant::BigInt(_) => Err(JsNativeError::typ()
            .with_message("script storage does not accept BigInt values")
            .into()),
        JsVariant::Object(obj) => {
            if obj.is_callable() {
                return Err(JsNativeError::typ()
                    .with_message("script storage does not accept function values")
                    .into());
            }
            if JsPromise::from_object(obj.clone()).is_ok() {
                return Err(JsNativeError::typ()
                    .with_message("script storage does not accept Promise values")
                    .into());
            }
            if visiting.iter().any(|prev| JsObject::equals(prev, &obj)) {
                return Err(JsNativeError::typ()
                    .with_message("script storage does not accept circular references")
                    .into());
            }
            visiting.push(obj.clone());
            let converted = convert_object_or_array(&obj, visiting, ctx);
            visiting.pop();
            converted
        }
    }
}

fn convert_object_or_array(
    obj: &JsObject,
    visiting: &mut Vec<JsObject>,
    ctx: &mut Context,
) -> JsResult<serde_json::Value> {
    if let Ok(array) = JsArray::from_object(obj.clone()) {
        let len = array.length(ctx)?;
        let mut items = Vec::with_capacity(len as usize);
        for index in 0..len {
            let elem = array.get(index, ctx)?;
            items.push(js_value_to_strict_json(&elem, visiting, ctx)?);
        }
        return Ok(serde_json::Value::Array(items));
    }

    let keys = obj.own_property_keys(ctx)?;
    let mut map = serde_json::Map::with_capacity(keys.len());
    for key in keys {
        let key_string = match &key {
            PropertyKey::Symbol(_) => {
                return Err(JsNativeError::typ()
                    .with_message("script storage objects cannot contain Symbol property keys")
                    .into());
            }
            PropertyKey::String(s) => s.to_std_string().map_err(|_| {
                JsNativeError::typ().with_message("script storage property key must be valid UTF-8")
            })?,
            PropertyKey::Index(idx) => idx.get().to_string(),
        };
        let is_enumerable = obj
            .borrow()
            .properties()
            .get(&key)
            .is_some_and(|desc| desc.enumerable() == Some(true));
        if !is_enumerable {
            continue;
        }
        let prop_val = obj.get(key, ctx)?;
        let json_val = js_value_to_strict_json(&prop_val, visiting, ctx)?;
        map.insert(key_string, json_val);
    }
    Ok(serde_json::Value::Object(map))
}

/// Builds the frozen `ctx` object (`{ config, storage, options, meta? }`)
/// passed to JavaScript transform entrypoints.
pub(crate) fn build_js_execution_context(
    port: Option<Arc<dyn ScriptStoragePort>>,
    exec_context: &ScriptExecutionContext,
    config_val: JsValue,
    options_obj: JsObject,
    meta_obj: Option<JsObject>,
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let capture = JsStorageCapture::from_parts(port, exec_context);

    let get_fn = NativeFunction::from_copy_closure_with_captures(
        |_this, args, cap, ctx| {
            let session = cap.require_session()?;
            let key = require_string_key(args.first())?;
            let (selector, _) = parse_options(args.get(1), false, ctx)?;
            match session.get(&key, selector).map_err(storage_error_to_js)? {
                Some(val) => JsValue::from_json(&val, ctx),
                None => Ok(JsValue::undefined()),
            }
        },
        capture.clone(),
    );

    let has_fn = NativeFunction::from_copy_closure_with_captures(
        |_this, args, cap, ctx| {
            let session = cap.require_session()?;
            let key = require_string_key(args.first())?;
            let (selector, _) = parse_options(args.get(1), false, ctx)?;
            let exists = session.has(&key, selector).map_err(storage_error_to_js)?;
            Ok(JsValue::from(exists))
        },
        capture.clone(),
    );

    let keys_fn = NativeFunction::from_copy_closure_with_captures(
        |_this, args, cap, ctx| {
            let session = cap.require_session()?;
            let (selector, prefix) = parse_options(args.first(), true, ctx)?;
            let keys = session
                .keys(selector, prefix.as_deref())
                .map_err(storage_error_to_js)?;
            let array =
                JsArray::from_iter(keys.into_iter().map(|k| JsValue::from(js_string!(k))), ctx);
            Ok(array.into())
        },
        capture.clone(),
    );

    let set_fn = NativeFunction::from_copy_closure_with_captures(
        |_this, args, cap, ctx| {
            let session = cap.require_session()?;
            let key = require_string_key(args.first())?;
            if args.len() < 2 {
                return Err(JsNativeError::typ()
                    .with_message("storage.set requires both key and value arguments")
                    .into());
            }
            let value = js_value_to_strict_json(&args[1], &mut Vec::new(), ctx)?;
            let (selector, _) = parse_options(args.get(2), false, ctx)?;
            session
                .set(&key, &value, selector)
                .map_err(storage_error_to_js)?;
            Ok(JsValue::undefined())
        },
        capture.clone(),
    );

    let delete_fn = NativeFunction::from_copy_closure_with_captures(
        |_this, args, cap, ctx| {
            let session = cap.require_session()?;
            let key = require_string_key(args.first())?;
            let (selector, _) = parse_options(args.get(1), false, ctx)?;
            let existed = session
                .delete(&key, selector)
                .map_err(storage_error_to_js)?;
            Ok(JsValue::from(existed))
        },
        capture.clone(),
    );

    let clear_fn = NativeFunction::from_copy_closure_with_captures(
        |_this, args, cap, ctx| {
            let session = cap.require_session()?;
            let (selector, _) = parse_options(args.first(), false, ctx)?;
            let removed = session.clear(selector).map_err(storage_error_to_js)?;
            Ok(JsValue::from(removed))
        },
        capture,
    );

    let storage_obj = ObjectInitializer::new(ctx)
        .function(get_fn, js_string!("get"), 1)
        .function(has_fn, js_string!("has"), 1)
        .function(keys_fn, js_string!("keys"), 0)
        .function(set_fn, js_string!("set"), 2)
        .function(delete_fn, js_string!("delete"), 1)
        .function(clear_fn, js_string!("clear"), 0)
        .build();
    storage_obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;

    let ro_enum = Attribute::READONLY | Attribute::ENUMERABLE;
    let mut ctx_init = ObjectInitializer::new(ctx);
    ctx_init.property(js_string!("config"), config_val, ro_enum);
    ctx_init.property(js_string!("storage"), storage_obj, ro_enum);
    ctx_init.property(js_string!("options"), options_obj, ro_enum);
    if let Some(meta) = meta_obj {
        ctx_init.property(js_string!("meta"), meta, ro_enum);
    }
    let ctx_obj = ctx_init.build();
    ctx_obj.set_integrity_level(IntegrityLevel::Frozen, ctx)?;

    Ok(ctx_obj.into())
}
