//! Host construction inputs for script capabilities, without engine-owned infrastructure.
use std::sync::Arc;
#[cfg(any(feature = "javascript", feature = "lua"))]
use std::time::Duration;
#[cfg(feature = "javascript")]
use std::{path::Path, path::PathBuf, rc::Rc};

use nyanpasu_config::script_storage::ScriptStoragePort;

#[cfg(feature = "javascript")]
use boa_engine::{Context, JsResult, module::SimpleModuleLoader};
#[cfg(feature = "javascript")]
use boa_utils::module::{
    builtin::BuiltinModuleLoader, combine::CombineModuleLoader, http::HttpModuleLoader,
};
#[cfg(feature = "lua")]
use mlua::{Lua, StdLib};

#[cfg(any(feature = "javascript", feature = "lua"))]
use crate::runner::ConsoleSink;

/// A host factory may cross threads; returned engine objects stay on the calling thread.
///
/// An engine is available only when its scripts feature is enabled and the host supplies
/// extensions. The default methods decline; `None` rejects the operation with
/// `ScriptExecutionError::StartEngine` before executing a script, without a fallback.
pub trait ScriptExtensionFactory: Send + Sync {
    /// Constructs loaders and console registration for one JavaScript execution.
    ///
    /// # Errors
    /// Returns the host loader construction error without leaving its thread.
    #[cfg(feature = "javascript")]
    fn javascript(&self, _scripts_dir: &Path) -> JsResult<Option<JavaScriptExtensions>> {
        Ok(None)
    }
    /// Supplies the Lua library set and per-run console registration.
    #[cfg(feature = "lua")]
    fn lua(&self) -> Option<LuaExtensions> {
        None
    }

    /// Supplies the host's scoped persistent storage port, when enabled.
    fn script_storage(&self) -> Option<Arc<dyn ScriptStoragePort>> {
        None
    }
}

/// Extension factory that declines every script engine (used when host disables user scripts).
#[derive(Debug, Default, Clone, Copy)]
pub struct DisabledScriptExtensions;

impl ScriptExtensionFactory for DisabledScriptExtensions {}

/// Subprocess helper specification used to enforce kernel memory (`RLIMIT_AS`, Linux only) and
/// hard `SIGKILL` wall-clock bounds around untrusted JavaScript execution.
#[cfg(feature = "javascript")]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JsSubprocessHelper {
    pub executable: PathBuf,
    pub args: Vec<String>,
}

/// Hard sandbox limits enforced on Boa JavaScript execution.
#[cfg(feature = "javascript")]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JsSandboxLimits {
    pub loop_iteration_limit: u64,
    pub recursion_limit: usize,
    pub stack_size_limit: usize,
    pub backtrace_limit: usize,
    pub max_jobs: usize,
    pub max_duration: Duration,
    pub max_memory_bytes: usize,
    pub max_output_bytes: usize,
    pub subprocess_helper: Option<JsSubprocessHelper>,
}

#[cfg(feature = "javascript")]
impl JsSandboxLimits {
    /// Conservative router/server sandbox bounds (500k loop iterations, 128 recursion,
    /// 10k promise jobs, 3s wall-clock timeout, 128 MiB address space cap in subprocess mode on Linux,
    /// 8 MiB serialized output cap).
    #[must_use]
    pub fn strict() -> Self {
        Self {
            loop_iteration_limit: 500_000,
            recursion_limit: 128,
            stack_size_limit: 4096,
            backtrace_limit: 32,
            max_jobs: 10_000,
            max_duration: Duration::from_secs(3),
            max_memory_bytes: 128 * 1024 * 1024,
            max_output_bytes: 8 * 1024 * 1024,
            subprocess_helper: None,
        }
    }

    #[must_use]
    pub fn with_subprocess_helper(mut self, helper: JsSubprocessHelper) -> Self {
        self.subprocess_helper = Some(helper);
        self
    }
}

/// JavaScript capabilities created on the same thread as the Boa context.
#[cfg(feature = "javascript")]
pub struct JavaScriptExtensions {
    pub(crate) loader: Rc<CombineModuleLoader>,
    pub(crate) console: fn(ConsoleSink, &mut Context) -> JsResult<()>,
    pub(crate) sandbox: Option<JsSandboxLimits>,
}

#[cfg(feature = "javascript")]
impl JavaScriptExtensions {
    /// Uses the injected local/HTTP/builtin loader and the per-run console installer.
    pub fn new(
        loader: Rc<CombineModuleLoader>,
        console: fn(ConsoleSink, &mut Context) -> JsResult<()>,
    ) -> Self {
        Self {
            loader,
            console,
            sandbox: None,
        }
    }

    /// Uses local + builtin modules only, refusing every HTTP module import.
    pub fn new_without_http(
        scripts_dir: &Path,
        console: fn(ConsoleSink, &mut Context) -> JsResult<()>,
    ) -> JsResult<Self> {
        Ok(Self {
            loader: Rc::new(CombineModuleLoader::new(
                SimpleModuleLoader::new(scripts_dir)?,
                HttpModuleLoader::new(std::sync::Arc::new(RejectHttpModuleSource)),
                BuiltinModuleLoader,
            )),
            console,
            sandbox: None,
        })
    }

    /// Enables hard sandbox limits (Boa `RuntimeLimits`, bounded jobs, and optional subprocess isolation).
    #[must_use]
    pub fn with_sandbox(mut self, limits: JsSandboxLimits) -> Self {
        self.sandbox = Some(limits);
        self
    }
}

#[cfg(feature = "javascript")]
struct RejectHttpModuleSource;

#[cfg(feature = "javascript")]
#[async_trait::async_trait]
impl boa_utils::module::http::HttpModuleSource for RejectHttpModuleSource {
    async fn load(
        &self,
        url: &url::Url,
    ) -> Result<boa_utils::module::http::CachedItem, boa_utils::module::http::HttpModuleError> {
        Err(boa_utils::module::http::HttpModuleError::LoadModule {
            source: Box::new(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                format!("HTTP module imports are disabled by host policy: {url}"),
            )),
        })
    }
}

/// Minimal safe Lua standard libraries for untrusted profile scripts (no OS, IO, PACKAGE, DEBUG, COROUTINE).
#[cfg(feature = "lua")]
#[must_use]
pub fn sandboxed_lua_stdlib() -> StdLib {
    StdLib::TABLE | StdLib::STRING | StdLib::MATH | StdLib::UTF8
}

/// Hard sandbox limits enforced on Lua execution.
#[cfg(feature = "lua")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LuaSandboxLimits {
    pub max_memory_bytes: usize,
    pub max_instructions: u64,
    pub max_duration: Duration,
    pub strip_dangerous_globals: bool,
}

#[cfg(feature = "lua")]
impl LuaSandboxLimits {
    /// Conservative router/server Lua sandbox bounds (16 MiB RAM, 2M instructions, 3s wall-clock).
    #[must_use]
    pub const fn strict() -> Self {
        Self {
            max_memory_bytes: 16 * 1024 * 1024,
            max_instructions: 2_000_000,
            max_duration: Duration::from_secs(3),
            strip_dangerous_globals: true,
        }
    }
}

/// Lua capabilities, applied to a fresh state for each execution.
#[cfg(feature = "lua")]
#[derive(Clone, Copy)]
pub struct LuaExtensions {
    pub(crate) standard_libraries: StdLib,
    pub(crate) console: fn(&Lua, &ConsoleSink) -> mlua::Result<()>,
    pub(crate) sandbox: Option<LuaSandboxLimits>,
}

#[cfg(feature = "lua")]
impl LuaExtensions {
    /// Chooses standard libraries and the console installer explicitly.
    pub fn new(
        standard_libraries: StdLib,
        console: fn(&Lua, &ConsoleSink) -> mlua::Result<()>,
    ) -> Self {
        Self {
            standard_libraries,
            console,
            sandbox: None,
        }
    }

    /// Hardened Lua profile using minimal standard libraries and strict memory/instruction/global bounds.
    pub fn sandboxed(console: fn(&Lua, &ConsoleSink) -> mlua::Result<()>) -> Self {
        Self {
            standard_libraries: sandboxed_lua_stdlib(),
            console,
            sandbox: Some(LuaSandboxLimits::strict()),
        }
    }

    /// Attaches explicit sandbox limits to this Lua configuration.
    #[must_use]
    pub const fn with_sandbox(mut self, limits: LuaSandboxLimits) -> Self {
        self.sandbox = Some(limits);
        self
    }
}
