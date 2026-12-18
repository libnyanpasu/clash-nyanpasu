//! JavaScript and Lua adapters for config's synchronous script execution port.

#[cfg(any(feature = "javascript", feature = "lua"))]
use nyanpasu_config::profile::ScriptRuntime;

mod adapter;
pub use adapter::EnhanceScriptRunner;
#[cfg(all(test, feature = "javascript"))]
mod define_transform_tests;
#[cfg(feature = "javascript")]
pub mod js;
#[cfg(feature = "javascript")]
mod js_manifest;
#[cfg(feature = "javascript")]
mod js_storage;
#[cfg(feature = "lua")]
mod lua;
#[cfg(all(test, feature = "javascript", feature = "lua"))]
mod storage_tests;
pub use runner::{ConsoleSink, ScriptDirs};
pub mod extensions;
mod runner;
#[cfg(test)]
mod test_extensions;
#[cfg(any(feature = "javascript", feature = "lua"))]
use runner::RunnerManager;

#[cfg(any(feature = "javascript", feature = "lua"))]
#[derive(Debug, Clone)]
struct ScriptWrapper(ScriptRuntime, String);
