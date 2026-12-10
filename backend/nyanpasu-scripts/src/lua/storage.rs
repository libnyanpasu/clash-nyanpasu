//! Controlled `storage` (and `nyan.storage`) global for Lua transform scripts.
//!
//! Shares the exact [`ScopedScriptStorage`] domain rules with JavaScript and
//! converts retrieved JSON documents through [`super::ordered_map::to_lua`] so
//! stored mappings enter Lua as insertion-ordered `OrderedMap` tables.

use std::{ffi::c_void, sync::Arc};

use mlua::prelude::*;
use nyanpasu_config::script_storage::{
    ScopedScriptStorage, ScriptExecutionContext, ScriptScopeSelector, ScriptStorageError,
    ScriptStoragePort,
};

use super::ordered_map;

#[derive(Clone)]
struct LuaStorageHandle {
    session: Option<Arc<ScopedScriptStorage>>,
    builtin_without_id: bool,
}

impl LuaStorageHandle {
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

    fn require_session(&self) -> LuaResult<&ScopedScriptStorage> {
        if self.builtin_without_id {
            return Err(LuaError::runtime(
                ScriptStorageError::BuiltinTransformForbidden.to_string(),
            ));
        }
        self.session
            .as_deref()
            .ok_or_else(|| LuaError::runtime("script storage is not configured in this host"))
    }
}

fn to_lua_err(error: ScriptStorageError) -> LuaError {
    LuaError::runtime(error.to_string())
}

fn require_lua_key(value: Option<LuaValue>) -> LuaResult<String> {
    match value {
        Some(LuaValue::String(s)) => Ok(s
            .to_str()
            .map_err(|_| LuaError::runtime("script storage key must be valid UTF-8"))?
            .to_owned()),
        _ => Err(LuaError::runtime("script storage key must be a string")),
    }
}

fn parse_lua_options(
    arg: Option<LuaValue>,
    allow_prefix: bool,
) -> LuaResult<(ScriptScopeSelector, Option<String>)> {
    let Some(raw) = arg else {
        return Ok((ScriptScopeSelector::Script, None));
    };
    if raw.is_nil() {
        return Ok((ScriptScopeSelector::Script, None));
    }
    let LuaValue::Table(table) = raw else {
        return Err(LuaError::runtime("script storage options must be a table"));
    };

    let scope_val: LuaValue = table.get("scope")?;
    let selector = match scope_val {
        LuaValue::Nil => ScriptScopeSelector::Script,
        LuaValue::String(s) => {
            let text = s
                .to_str()
                .map_err(|_| LuaError::runtime("options.scope must be valid UTF-8"))?;
            ScriptScopeSelector::parse(&text).map_err(to_lua_err)?
        }
        _ => {
            return Err(LuaError::runtime(
                "options.scope must be 'script' or 'profile'",
            ));
        }
    };

    let prefix = if allow_prefix {
        let prefix_val: LuaValue = table.get("prefix")?;
        match prefix_val {
            LuaValue::Nil => None,
            LuaValue::String(s) => Some(
                s.to_str()
                    .map_err(|_| LuaError::runtime("options.prefix must be valid UTF-8"))?
                    .to_owned(),
            ),
            _ => return Err(LuaError::runtime("options.prefix must be a string")),
        }
    } else {
        None
    };

    Ok((selector, prefix))
}

pub(super) fn json_to_yaml(value: &serde_json::Value) -> yaml_serde::Value {
    match value {
        serde_json::Value::Null => yaml_serde::Value::Null,
        serde_json::Value::Bool(b) => yaml_serde::Value::Bool(*b),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                yaml_serde::Value::Number(i.into())
            } else if let Some(u) = n.as_u64() {
                yaml_serde::Value::Number(u.into())
            } else if let Some(f) = n.as_f64() {
                yaml_serde::Value::Number(f.into())
            } else {
                yaml_serde::Value::Null
            }
        }
        serde_json::Value::String(s) => yaml_serde::Value::String(s.clone()),
        serde_json::Value::Array(items) => {
            yaml_serde::Value::Sequence(items.iter().map(json_to_yaml).collect())
        }
        serde_json::Value::Object(map) => {
            let mut yaml_map = yaml_serde::Mapping::with_capacity(map.len());
            for (k, v) in map {
                yaml_map.insert(yaml_serde::Value::String(k.clone()), json_to_yaml(v));
            }
            yaml_serde::Value::Mapping(yaml_map)
        }
    }
}

/// Strictly validates and converts a Lua value into `serde_json::Value`,
/// rejecting `nil` (use `lua.null()` for JSON `null` or `storage.delete` for
/// removal), functions, threads, userdata, `NaN`/`Infinity`, non-string object
/// keys, mixed sequence/hash tables, and recursive tables.
fn lua_value_to_strict_json(
    lua: &Lua,
    value: LuaValue,
    visiting: &mut Vec<*const c_void>,
) -> LuaResult<serde_json::Value> {
    if value == lua.null() {
        return Ok(serde_json::Value::Null);
    }
    match value {
        LuaValue::Nil => Err(LuaError::runtime(
            "script storage does not accept nil values; use storage.delete(key) to remove an entry",
        )),
        LuaValue::Boolean(b) => Ok(serde_json::Value::Bool(b)),
        LuaValue::Integer(i) => Ok(serde_json::Value::Number(i.into())),
        LuaValue::Number(f) => {
            if !f.is_finite() {
                return Err(LuaError::runtime(
                    "script storage value must be finite JSON (NaN and math.huge are not allowed)",
                ));
            }
            let normalized = if f == 0.0 { 0.0 } else { f };
            let number = serde_json::Number::from_f64(normalized).ok_or_else(|| {
                LuaError::runtime("script storage number cannot be represented in JSON")
            })?;
            Ok(serde_json::Value::Number(number))
        }
        LuaValue::String(s) => {
            let text = s
                .to_str()
                .map_err(|_| LuaError::runtime("script storage string must be valid UTF-8"))?;
            Ok(serde_json::Value::String(text.to_owned()))
        }
        LuaValue::Table(table) => {
            let ptr = table.to_pointer();
            if visiting.contains(&ptr) {
                return Err(LuaError::runtime(
                    "script storage does not accept recursive tables",
                ));
            }
            visiting.push(ptr);
            let converted = convert_lua_table(lua, &table, visiting);
            visiting.pop();
            converted
        }
        other => Err(LuaError::runtime(format!(
            "script storage does not accept {} values",
            other.type_name()
        ))),
    }
}

fn convert_lua_table(
    lua: &Lua,
    table: &LuaTable,
    visiting: &mut Vec<*const c_void>,
) -> LuaResult<serde_json::Value> {
    let is_array_meta = table
        .metatable()
        .is_some_and(|mt| mt.to_pointer() == lua.array_metatable().to_pointer());

    let pairs = ordered_map::entries(lua, table)?;
    if pairs.is_empty() {
        if is_array_meta {
            return Ok(serde_json::Value::Array(Vec::new()));
        }
        return Ok(serde_json::Value::Object(serde_json::Map::new()));
    }

    // Determine whether the table is a pure 1..=N integer sequence (only for
    // plain tables/array_metatable; OrderedMap tables are always JSON objects).
    let is_ordered_map = table.metatable().is_none() && table.raw_len() == 0 && !pairs.is_empty();

    if !is_ordered_map {
        let n = pairs.len();
        let is_contiguous_sequence = pairs
            .iter()
            .enumerate()
            .all(|(idx, (k, _))| matches!(k, LuaValue::Integer(i) if *i == (idx as i64) + 1));
        if is_array_meta || is_contiguous_sequence {
            if !is_contiguous_sequence {
                return Err(LuaError::runtime(
                    "script storage array table must have contiguous 1..N integer keys",
                ));
            }
            let mut arr = Vec::with_capacity(n);
            for (_, v) in pairs {
                arr.push(lua_value_to_strict_json(lua, v, visiting)?);
            }
            return Ok(serde_json::Value::Array(arr));
        }
    }

    let mut obj = serde_json::Map::with_capacity(pairs.len());
    for (k, v) in pairs {
        let LuaValue::String(key_str) = k else {
            return Err(LuaError::runtime(
                "script storage JSON object keys must be strings",
            ));
        };
        let key_text = key_str
            .to_str()
            .map_err(|_| LuaError::runtime("script storage object key must be valid UTF-8"))?
            .to_owned();
        let val = lua_value_to_strict_json(lua, v, visiting)?;
        obj.insert(key_text, val);
    }
    Ok(serde_json::Value::Object(obj))
}

/// Registers global `storage` and `nyan.storage` tables in `lua`.
pub(super) fn register(
    lua: &Lua,
    port: Option<Arc<dyn ScriptStoragePort>>,
    exec_context: &ScriptExecutionContext,
) -> LuaResult<LuaTable> {
    let handle = LuaStorageHandle::from_parts(port, exec_context);
    let storage = lua.create_table()?;

    {
        let handle = handle.clone();
        storage.set(
            "get",
            lua.create_function(move |lua, mut args: LuaMultiValue| {
                let session = handle.require_session()?;
                let key = require_lua_key(args.pop_front())?;
                let (selector, _) = parse_lua_options(args.pop_front(), false)?;
                match session.get(&key, selector).map_err(to_lua_err)? {
                    None | Some(serde_json::Value::Null) => Ok(LuaValue::Nil),
                    Some(json_val) => {
                        let yaml_val = json_to_yaml(&json_val);
                        ordered_map::to_lua(lua, &yaml_val)
                    }
                }
            })?,
        )?;
    }

    {
        let handle = handle.clone();
        storage.set(
            "has",
            lua.create_function(move |_lua, mut args: LuaMultiValue| {
                let session = handle.require_session()?;
                let key = require_lua_key(args.pop_front())?;
                let (selector, _) = parse_lua_options(args.pop_front(), false)?;
                session.has(&key, selector).map_err(to_lua_err)
            })?,
        )?;
    }

    {
        let handle = handle.clone();
        storage.set(
            "keys",
            lua.create_function(move |lua, mut args: LuaMultiValue| {
                let session = handle.require_session()?;
                let (selector, prefix) = parse_lua_options(args.pop_front(), true)?;
                let keys = session
                    .keys(selector, prefix.as_deref())
                    .map_err(to_lua_err)?;
                let seq = lua.create_sequence_from(keys)?;
                seq.set_metatable(Some(lua.array_metatable()))?;
                Ok(seq)
            })?,
        )?;
    }

    {
        let handle = handle.clone();
        storage.set(
            "set",
            lua.create_function(move |lua, mut args: LuaMultiValue| {
                let session = handle.require_session()?;
                if args.len() < 2 {
                    return Err(LuaError::runtime(
                        "storage.set requires both key and value arguments",
                    ));
                }
                let key = require_lua_key(args.pop_front())?;
                let raw_val = args.pop_front().unwrap_or(LuaValue::Nil);
                let json_val = lua_value_to_strict_json(lua, raw_val, &mut Vec::new())?;
                let (selector, _) = parse_lua_options(args.pop_front(), false)?;
                session.set(&key, &json_val, selector).map_err(to_lua_err)?;
                Ok(())
            })?,
        )?;
    }

    {
        let handle = handle.clone();
        storage.set(
            "delete",
            lua.create_function(move |_lua, mut args: LuaMultiValue| {
                let session = handle.require_session()?;
                let key = require_lua_key(args.pop_front())?;
                let (selector, _) = parse_lua_options(args.pop_front(), false)?;
                session.delete(&key, selector).map_err(to_lua_err)
            })?,
        )?;
    }

    {
        storage.set(
            "clear",
            lua.create_function(move |_lua, mut args: LuaMultiValue| {
                let session = handle.require_session()?;
                let (selector, _) = parse_lua_options(args.pop_front(), false)?;
                session.clear(selector).map_err(to_lua_err)
            })?,
        )?;
    }

    let globals = lua.globals();
    globals.set("storage", storage.clone())?;
    let nyan = match globals.get::<LuaValue>("nyan")? {
        LuaValue::Table(existing) => existing,
        _ => {
            let tbl = lua.create_table()?;
            globals.set("nyan", tbl.clone())?;
            tbl
        }
    };
    nyan.set("storage", storage.clone())?;
    Ok(storage)
}
