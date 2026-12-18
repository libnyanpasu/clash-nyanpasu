use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Instant,
};

use mlua::{HookTriggers, VmState, prelude::*};
use nyanpasu_config::{
    runtime::executor::{ScriptExecutionContext, StepLogEntry},
    script_storage::ScriptStoragePort,
};
use yaml_serde::{Mapping, Value};

use crate::extensions::{LuaExtensions, LuaSandboxLimits};

use super::runner::{ConsoleSink, Runner};

mod console;
pub mod ordered_map;
mod storage;

const HOOK_INSTRUCTION_STEP: u32 = 10_000;

/// Globals stripped from `_G` in sandboxed Lua states to block host IO, bytecode loading,
/// GC manipulation, and unhooked coroutine creation.
const STRIPPED_LUA_GLOBALS: &[&str] = &[
    "dofile",
    "loadfile",
    "collectgarbage",
    "os",
    "io",
    "package",
    "debug",
    "coroutine",
    "require",
];

pub fn create_lua_context(extensions: &LuaExtensions) -> Result<Lua, anyhow::Error> {
    let lua = Lua::new_with(extensions.standard_libraries, LuaOptions::default())?;
    ordered_map::register(&lua)?;
    if let Some(limits) = extensions.sandbox {
        apply_lua_sandbox(&lua, limits)?;
    }
    Ok(lua)
}

fn apply_lua_sandbox(lua: &Lua, limits: LuaSandboxLimits) -> mlua::Result<()> {
    if limits.strip_dangerous_globals {
        let globals = lua.globals();
        for name in STRIPPED_LUA_GLOBALS {
            globals.set(*name, mlua::Value::Nil)?;
        }
        // Replace `load` with a text-only wrapper so untrusted scripts cannot load raw Lua
        // bytecode (`\x1bLua`), which bypasses source-level guarantees in Lua 5.4.
        if let Ok(original_load) = globals.get::<LuaFunction>("load") {
            let safe_load = lua.create_function(
                move |lua,
                      (chunk, chunkname, mode, env): (
                    mlua::Value,
                    Option<mlua::Value>,
                    Option<String>,
                    Option<mlua::Value>,
                )| {
                    if let Some(ref mode_str) = mode
                        && mode_str.contains('b')
                    {
                        return Err(mlua::Error::RuntimeError(
                            "binary Lua chunks are forbidden in sandbox mode".into(),
                        ));
                    }
                    if let mlua::Value::String(ref bytes) = chunk
                        && bytes.as_bytes().starts_with(b"\x1b")
                    {
                        return Err(mlua::Error::RuntimeError(
                            "binary Lua bytecode is forbidden in sandbox mode".into(),
                        ));
                    }
                    let text_mode = mlua::Value::String(lua.create_string("t")?);
                    let chunkname = chunkname.unwrap_or(mlua::Value::Nil);
                    match env {
                        Some(env) => original_load
                            .call::<mlua::MultiValue>((chunk, chunkname, text_mode, env)),
                        None => {
                            original_load.call::<mlua::MultiValue>((chunk, chunkname, text_mode))
                        }
                    }
                },
            )?;
            globals.set("load", safe_load)?;
        }
    }
    lua.set_memory_limit(limits.max_memory_bytes)?;
    let instructions = Arc::new(AtomicU64::new(0));
    let tripped = Arc::new(AtomicBool::new(false));
    let deadline = Instant::now() + limits.max_duration;
    let max_instructions = limits.max_instructions;

    // Wrap `pcall` and `xpcall` so a tripped sandbox budget cannot be swallowed by
    // `while true do pcall(function() while true do end end) end`.
    {
        let globals = lua.globals();
        for name in ["pcall", "xpcall"] {
            if let Ok(original) = globals.get::<LuaFunction>(name) {
                let tripped_guard = tripped.clone();
                let wrapped = lua.create_function(move |_, args: mlua::MultiValue| {
                    if tripped_guard.load(Ordering::Relaxed) {
                        return Err(mlua::Error::RuntimeError(
                            "lua sandbox execution limit exceeded".into(),
                        ));
                    }
                    let result = original.call::<mlua::MultiValue>(args)?;
                    if tripped_guard.load(Ordering::Relaxed) {
                        return Err(mlua::Error::RuntimeError(
                            "lua sandbox execution limit exceeded".into(),
                        ));
                    }
                    Ok(result)
                })?;
                globals.set(name, wrapped)?;
            }
        }
    }

    lua.set_global_hook(
        HookTriggers::new().every_nth_instruction(HOOK_INSTRUCTION_STEP),
        move |_lua, _debug| {
            if tripped.load(Ordering::Relaxed) {
                return Err(mlua::Error::RuntimeError(
                    "lua sandbox execution limit exceeded".into(),
                ));
            }
            let total = instructions.fetch_add(u64::from(HOOK_INSTRUCTION_STEP), Ordering::Relaxed)
                + u64::from(HOOK_INSTRUCTION_STEP);
            if total > max_instructions || Instant::now() >= deadline {
                tripped.store(true, Ordering::Relaxed);
                return Err(mlua::Error::RuntimeError(
                    "lua sandbox execution limit exceeded".into(),
                ));
            }
            Ok(VmState::Continue)
        },
    )?;
    Ok(())
}

/// Runs `script` against `mapping`. Everything the script logs goes to
/// `console`.
fn run_script(
    extensions: &LuaExtensions,
    storage_port: Option<Arc<dyn ScriptStoragePort>>,
    exec_context: &ScriptExecutionContext,
    mapping: Mapping,
    script: &str,
    console: &ConsoleSink,
) -> anyhow::Result<Mapping> {
    let lua = create_lua_context(extensions)?;
    (extensions.console)(&lua, console)?;
    let storage_tbl = storage::register(&lua, storage_port, exec_context)
        .context("Failed to register script storage")?;
    let config = ordered_map::to_lua(&lua, &Value::Mapping(mapping))
        .context("Failed to convert mapping to value")?;
    lua.globals()
        .set("config", config.clone())
        .context("Failed to set config")?;

    let mut options_mapping = Mapping::new();
    for (k, v) in &exec_context.options {
        options_mapping.insert(Value::String(k.clone()), storage::json_to_yaml(v));
    }
    let options_val = ordered_map::to_lua(&lua, &Value::Mapping(options_mapping))
        .context("Failed to convert options to value")?;
    let ctx_tbl = lua
        .create_table()
        .context("Failed to create Lua ctx table")?;
    ctx_tbl
        .set("config", config)
        .context("Failed to set ctx.config")?;
    ctx_tbl
        .set("storage", storage_tbl)
        .context("Failed to set ctx.storage")?;
    ctx_tbl
        .set("options", options_val)
        .context("Failed to set ctx.options")?;
    lua.globals()
        .set("ctx", ctx_tbl)
        .context("Failed to set ctx")?;
    // Without a name mlua labels the chunk with this Rust call site, so
    // errors and tracebacks would point at Rust source instead of the script.
    let output = lua.load(script).set_name("=script").eval::<mlua::Value>()?;
    if !output.is_table() {
        anyhow::bail!("Script must return a table, not {}", output.type_name());
    }
    match ordered_map::from_lua(&lua, output).context("Failed to convert output to config")? {
        Value::Mapping(config) => Ok(config),
        _ => anyhow::bail!("Script must return a mapping, not a sequence"),
    }
}

pub struct LuaRunner {
    extensions: LuaExtensions,
    storage: Option<Arc<dyn ScriptStoragePort>>,
}

impl LuaRunner {
    #[cfg(test)]
    pub fn new(extensions: LuaExtensions) -> Self {
        Self {
            extensions,
            storage: None,
        }
    }

    pub fn with_storage(
        extensions: LuaExtensions,
        storage: Option<Arc<dyn ScriptStoragePort>>,
    ) -> Self {
        Self {
            extensions,
            storage,
        }
    }
}

#[async_trait::async_trait]
impl Runner for LuaRunner {
    async fn process(
        &self,
        mapping: Mapping,
        path: &str,
        logs: &mut Vec<StepLogEntry>,
    ) -> anyhow::Result<Mapping> {
        let file = tokio::fs::read_to_string(path).await?;
        self.process_honey(mapping, &file, logs).await
    }
    async fn process_honey_with_context(
        &self,
        mapping: Mapping,
        script: &str,
        context: &ScriptExecutionContext,
        logs: &mut Vec<StepLogEntry>,
    ) -> anyhow::Result<Mapping> {
        let console = ConsoleSink::default();
        let result = run_script(
            &self.extensions,
            self.storage.clone(),
            context,
            mapping,
            script,
            &console,
        );
        logs.extend(console.take());
        result
    }
}

#[cfg(test)]
mod tests {
    use crate::{extensions::ScriptExtensionFactory as _, test_extensions::TestExtensions};
    #[test]
    fn test_process_honey() {
        use super::*;
        use crate::runner::Runner;
        use yaml_serde::Mapping;

        let runner = LuaRunner::new(TestExtensions.lua().unwrap());
        let mapping = r#"
        proxies:
        - 123
        - 12312
        - asdxxx
        shoud_remove: 123
        "#;

        let mapping = yaml_serde::from_str::<Mapping>(mapping).unwrap();
        let script = r#"
            console.log("Hello, world!");
            console.warn("Hello, world!");
            console.error("Hello, world!");
            config["proxies"] = {1, 2, 3};
            config["shoud_remove"] = nil;
            return config;
        "#;
        let expected = r#"
        proxies:
        - 1
        - 2
        - 3
        "#;

        let mut logs = Vec::new();
        let result = tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(runner.process_honey(mapping, script, &mut logs));
        eprintln!("{logs:?}\n{result:?}");
        assert!(result.is_ok());
        assert_eq!(logs.len(), 3);
        let expected = yaml_serde::from_str::<Mapping>(expected).unwrap();
        assert_eq!(expected, result.unwrap());
    }

    #[tokio::test]
    async fn logs_written_before_an_error_survive_the_failure() {
        use super::*;
        use crate::runner::Runner;
        use nyanpasu_config::runtime::executor::StepLogLevel;

        let mut logs = Vec::new();
        let result = LuaRunner::new(TestExtensions.lua().unwrap())
            .process_honey(
                Mapping::new(),
                r#"console.log("before"); error("boom")"#,
                &mut logs,
            )
            .await;
        assert!(result.is_err());
        assert_eq!(logs, vec![StepLogEntry::new(StepLogLevel::Log, "before")]);
    }

    #[tokio::test]
    async fn keeps_the_key_order_of_the_config() {
        use super::*;
        use crate::runner::Runner;

        let config: Mapping = yaml_serde::from_str(
            "zeta: 1\nalpha: 2\ndns:\n  nameserver-policy:\n    p1: a\n    p2: b\n",
        )
        .unwrap();
        let script = r#"
            OrderedMap.insert(config.dns["nameserver-policy"], 1, "p0", "z")
            config.omega = 3
            return config
        "#;
        let result = LuaRunner::new(TestExtensions.lua().unwrap())
            .process_honey(config, script, &mut Vec::new())
            .await
            .unwrap();
        assert_eq!(
            yaml_serde::to_string(&result).unwrap(),
            "zeta: 1\nalpha: 2\ndns:\n  nameserver-policy:\n    p0: z\n    p1: a\n    p2: b\nomega: 3\n"
        );
    }

    #[tokio::test]
    async fn a_script_returning_a_sequence_fails() {
        use super::*;
        use crate::runner::Runner;

        let error = LuaRunner::new(TestExtensions.lua().unwrap())
            .process_honey(Mapping::new(), "return { 1, 2 }", &mut Vec::new())
            .await
            .unwrap_err();
        assert_eq!(
            error.to_string(),
            "Script must return a mapping, not a sequence"
        );
    }

    #[tokio::test]
    async fn errors_name_the_script_and_carry_the_traceback() {
        use super::*;
        use crate::runner::Runner;

        let script = "local function helper()\n  error('boom')\nend\nhelper()\n";
        let error = LuaRunner::new(TestExtensions.lua().unwrap())
            .process_honey(Mapping::new(), script, &mut Vec::new())
            .await
            .unwrap_err()
            .to_string();
        assert!(
            error.starts_with("runtime error: script:2: boom"),
            "{error}"
        );
        assert!(error.contains("script:4: in main chunk"), "{error}");
        assert!(!error.contains(".rs:"), "{error}");
    }

    #[tokio::test]
    async fn sandboxed_lua_blocks_host_io_dangerous_globals_bytecode_loops_and_memory_bombs() {
        use super::*;
        use crate::{extensions::LuaSandboxLimits, runner::Runner};
        use std::time::Duration;

        let strict =
            LuaExtensions::sandboxed(ConsoleSink::register_lua).with_sandbox(LuaSandboxLimits {
                max_memory_bytes: 2 * 1024 * 1024,
                max_instructions: 100_000,
                max_duration: Duration::from_secs(2),
                strip_dangerous_globals: true,
            });
        let runner = LuaRunner::new(strict);

        // Dangerous globals must all be nil.
        let check_nil = r#"
            for _, name in ipairs({"os", "io", "package", "debug", "coroutine", "dofile", "loadfile", "collectgarbage", "require"}) do
                if _G[name] ~= nil then
                    error("global leaked: " .. name)
                end
            end
            return config
        "#;
        runner
            .process_honey(Mapping::new(), check_nil, &mut Vec::new())
            .await
            .expect("clean sandbox script should succeed");

        // Binary bytecode load must be rejected.
        let binary_load = r#"
            local fn = load("\27Lua\0\0", "=evil", "b")
            return config
        "#;
        assert!(
            runner
                .process_honey(Mapping::new(), binary_load, &mut Vec::new())
                .await
                .is_err()
        );

        // Plain infinite loop must terminate cleanly.
        assert!(
            runner
                .process_honey(Mapping::new(), "while true do end", &mut Vec::new())
                .await
                .is_err()
        );

        // pcall-wrapped infinite loop must STILL terminate cleanly because instruction counter is cumulative & sticky.
        let pcall_loop = r#"
            while true do
                pcall(function()
                    while true do end
                end)
            end
        "#;
        assert!(
            runner
                .process_honey(Mapping::new(), pcall_loop, &mut Vec::new())
                .await
                .is_err()
        );

        // Memory bomb must hit Lua memory limit cleanly without OOMing host.
        let mem_bomb = r#"
            local t = {}
            for i = 1, 10000 do
                t[i] = string.rep("x", 65536)
            end
            return config
        "#;
        assert!(
            runner
                .process_honey(Mapping::new(), mem_bomb, &mut Vec::new())
                .await
                .is_err()
        );
    }
}
