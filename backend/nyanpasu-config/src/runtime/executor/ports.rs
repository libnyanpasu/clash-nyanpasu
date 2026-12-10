//! Caller-implemented ports. The executor performs no IO of its own.

use crate::{
    profile::{ManagedProfilePath, ScriptRuntime},
    runtime::value::ConfigValue,
    script_storage::ScriptExecutionContext,
    script_transform::ScriptManifest,
};

use super::artifact::StepLogEntry;

pub type PortError = Box<dyn std::error::Error + Send + Sync + 'static>;

/// Reads the text content of a materialized profile file.
///
/// Adapters may pre-load every needed path into a map so the whole pipeline
/// runs without blocking (spec §6.3).
pub trait ProfileContentSource {
    fn read(&self, path: &ManagedProfilePath) -> Result<String, PortError>;
}

/// Script execution port.
///
/// Adapter obligations (spec §6.2):
/// 1. `run` MUST return an order-stable config — mihomo's dns policy depends
///    on mapping order (legacy lua runner's `correct_original_mapping_order`).
/// 2. Temp files, module loaders and thread hops are adapter-internal.
/// 3. `eval_item_*` carry legacy `use_merge` Lua-only semantics.
/// 4. Identical inputs produce identical replies when injected extensions observe
///    the same network, filesystem, clock and other capability values. HTTP caches
///    and Lua standard libraries do not promise unconditional replay.
pub trait ScriptRunner {
    /// Everything the script logs goes to `logs`, including what it logged
    /// before failing.
    fn run(
        &self,
        runtime: ScriptRuntime,
        source: &str,
        config: &ConfigValue,
        context: &ScriptExecutionContext,
        logs: &mut Vec<StepLogEntry>,
    ) -> Result<ConfigValue, PortError>;

    /// Overlay `filter__` string filter / `when` predicate.
    fn eval_item_predicate(&self, expr: &str, item: &ConfigValue) -> Result<bool, PortError>;

    /// Overlay `filter__` `when + expr` replacement value.
    fn eval_item_expr(&self, expr: &str, item: &ConfigValue) -> Result<ConfigValue, PortError>;

    /// Extracts a declarative `defineTransform` manifest without executing `transform()`
    /// or granting host storage access. Legacy scripts and runtimes without manifest
    /// support return `Ok(None)`.
    fn extract_manifest(
        &self,
        runtime: ScriptRuntime,
        source: &str,
    ) -> Result<Option<ScriptManifest>, PortError> {
        let _ = (runtime, source);
        Ok(None)
    }
}
