use super::runner::{ConsoleSink, Runner};
use crate::{
    ScriptDirs,
    extensions::{JavaScriptExtensions, ScriptExtensionFactory},
    js_manifest::{
        DefaultExportKind, build_empty_frozen_object, build_frozen_meta_object,
        build_frozen_options_object, classify_default_export,
    },
};
use anyhow::Context as _;
use async_trait::async_trait;
use boa_engine::{
    Context, JsError, JsNativeError, JsResult, JsValue, Source,
    builtins::promise::PromiseState,
    gc::{Finalize, Trace},
    job::{Job, JobExecutor, SimpleJobExecutor},
    js_string,
    module::{Module, SimpleModuleLoader},
    object::builtins::JsPromise,
    vm::RuntimeLimits,
};
use boa_runtime::console::{Console, ConsoleState, Logger};
use nyanpasu_config::{
    profile::ScriptRuntime,
    runtime::executor::{
        ScriptExecutionContext, ScriptExecutionError, ScriptOperation, StepLogEntry, StepLogLevel,
    },
    script_storage::ScriptStoragePort,
    script_transform::resolve_script_options,
};
use std::{
    cell::{Cell, RefCell},
    collections::VecDeque,
    path::{Path, PathBuf},
    rc::Rc,
    sync::Arc,
    time::{Duration, Instant},
};
pub(crate) use utils::wrap_script_if_not_esm;
use yaml_serde::Mapping;

use std::result::Result as StdResult;

type Result<T, E = JsRunnerError> = StdResult<T, E>;

// define a JsRunnerError due to boa engine error is not Send
#[derive(Debug, thiserror::Error)]
pub enum JsRunnerError {
    #[error("JsError: {0}")]
    JsError(#[from] boa_engine::JsError),
    #[error("JsNativeError: {0}")]
    JsNativeError(#[from] boa_engine::JsNativeError),
    #[error("IoError: {0}")]
    IoError(#[from] std::io::Error),
    #[error("Other: {0}")]
    Other(String),
}

impl Finalize for ConsoleSink {}

// SAFETY: the sink holds no `Gc` pointers.
unsafe impl Trace for ConsoleSink {
    boa_engine::gc::empty_trace!();
}

impl ConsoleSink {
    /// Installs an isolated JavaScript console that records this run's log entries.
    pub fn register_javascript(self, context: &mut Context) -> JsResult<()> {
        Console::register_with_logger(self, context)?;
        Ok(())
    }
}

impl Logger for ConsoleSink {
    fn log(&self, msg: String, _: &ConsoleState, _: &mut Context) -> JsResult<()> {
        self.push(StepLogLevel::Log, msg);
        Ok(())
    }

    fn info(&self, msg: String, _: &ConsoleState, _: &mut Context) -> JsResult<()> {
        self.push(StepLogLevel::Info, msg);
        Ok(())
    }

    fn warn(&self, msg: String, _: &ConsoleState, _: &mut Context) -> JsResult<()> {
        self.push(StepLogLevel::Warn, msg);
        Ok(())
    }

    fn error(&self, msg: String, _: &ConsoleState, _: &mut Context) -> JsResult<()> {
        self.push(StepLogLevel::Error, msg);
        Ok(())
    }
}

pub struct JSRunner {
    /// Canonical, like the root the module loader resolves imports against.
    scripts_dir: PathBuf,
    extensions: Arc<dyn ScriptExtensionFactory>,
}

impl JSRunner {
    pub fn new(
        dirs: &ScriptDirs,
        extensions: Arc<dyn ScriptExtensionFactory>,
    ) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&dirs.scripts).with_context(|| {
            format!(
                "failed to create the scripts dir {}",
                dirs.scripts.display()
            )
        })?;
        Ok(Self {
            scripts_dir: dunce::canonicalize(&dirs.scripts)?,
            extensions,
        })
    }
}

/// Registers the Web APIs scripts may use. Only pure ones: timers, fetch and
/// other time- or IO-bound APIs would make a transform's output depend on
/// more than its input.
pub(crate) fn register_web_apis(context: &mut Context) -> JsResult<()> {
    boa_runtime::base64::register(None, context)?;
    boa_runtime::clone::register(None, context)?;
    boa_runtime::text::register(None, context)?;
    boa_runtime::url::Url::register(None, context)?;
    Ok(())
}

/// Bounded synchronous job executor used in sandboxed Boa contexts to prevent
/// Promise microtask infinite loops and enforce wall-clock deadlines.
struct BoundedJobExecutor {
    promise_jobs: RefCell<VecDeque<boa_engine::job::PromiseJob>>,
    generic_jobs: RefCell<VecDeque<boa_engine::job::GenericJob>>,
    executed: Cell<usize>,
    max_jobs: usize,
    deadline: Instant,
}

impl BoundedJobExecutor {
    fn new(max_jobs: usize, max_duration: Duration) -> Self {
        Self {
            promise_jobs: RefCell::new(VecDeque::new()),
            generic_jobs: RefCell::new(VecDeque::new()),
            executed: Cell::new(0),
            max_jobs,
            deadline: Instant::now() + max_duration,
        }
    }
}

impl JobExecutor for BoundedJobExecutor {
    fn enqueue_job(self: Rc<Self>, job: Job, _context: &mut Context) {
        match job {
            Job::PromiseJob(p) => self.promise_jobs.borrow_mut().push_back(p),
            Job::GenericJob(g) => self.generic_jobs.borrow_mut().push_back(g),
            // Timers/intervals/async/future jobs are not supported in pure sandboxed transforms.
            _ => {}
        }
    }

    fn run_jobs(self: Rc<Self>, context: &mut Context) -> JsResult<()> {
        loop {
            if Instant::now() >= self.deadline {
                self.promise_jobs.borrow_mut().clear();
                self.generic_jobs.borrow_mut().clear();
                return Err(JsNativeError::error()
                    .with_message("JavaScript sandbox execution deadline exceeded")
                    .into());
            }
            let next_promise = self.promise_jobs.borrow_mut().pop_front();
            let next_generic = if next_promise.is_none() {
                self.generic_jobs.borrow_mut().pop_front()
            } else {
                None
            };
            if next_promise.is_none() && next_generic.is_none() {
                return Ok(());
            }
            let count = self.executed.get().saturating_add(1);
            if count > self.max_jobs {
                self.promise_jobs.borrow_mut().clear();
                self.generic_jobs.borrow_mut().clear();
                return Err(JsNativeError::error()
                    .with_message("JavaScript sandbox job limit exceeded")
                    .into());
            }
            self.executed.set(count);
            if let Some(job) = next_promise {
                job.call(context)?;
            } else if let Some(job) = next_generic {
                job.call(context)?;
            }
        }
    }
}

// boa engine is single-thread runner so that we can not define it in runner trait directly
pub struct BoaRunner {
    ctx: Rc<RefCell<Context>>,
    simple_loader: Rc<SimpleModuleLoader>,
    scripts_dir: PathBuf,
    console: fn(ConsoleSink, &mut Context) -> JsResult<()>,
    max_output_bytes: Option<usize>,
}

impl BoaRunner {
    pub fn try_new(scripts_dir: PathBuf, extensions: JavaScriptExtensions) -> Result<Self> {
        let simple_loader = extensions.loader.clone_simple();
        let max_output_bytes = extensions.sandbox.as_ref().map(|s| s.max_output_bytes);
        let mut builder = Context::builder().module_loader(extensions.loader);
        if let Some(ref limits) = extensions.sandbox {
            builder = builder.job_executor(Rc::new(BoundedJobExecutor::new(
                limits.max_jobs,
                limits.max_duration,
            )));
        } else {
            builder = builder.job_executor(Rc::new(SimpleJobExecutor::new()));
        }
        let mut context = builder.build()?;
        if let Some(ref limits) = extensions.sandbox {
            let mut runtime_limits = RuntimeLimits::default();
            runtime_limits.set_loop_iteration_limit(limits.loop_iteration_limit);
            runtime_limits.set_recursion_limit(limits.recursion_limit);
            runtime_limits.set_stack_size_limit(limits.stack_size_limit);
            runtime_limits.set_backtrace_limit(limits.backtrace_limit);
            context.set_runtime_limits(runtime_limits);
        }
        register_web_apis(&mut context)?;
        Ok(Self {
            ctx: Rc::new(RefCell::new(context)),
            simple_loader,
            scripts_dir,
            console: extensions.console,
            max_output_bytes,
        })
    }

    pub fn get_ctx(&self) -> Rc<RefCell<Context>> {
        self.ctx.clone()
    }

    /// Parse a module to prepare for execution.
    pub fn parse_module(&self, source: &str, name: &str) -> Result<Module> {
        let ctx = &mut self.ctx.borrow_mut();
        let path_name = format!("./{name}.mjs");
        let source = Source::from_reader(source.as_bytes(), Some(Path::new(&path_name)));
        // Can also pass a `Some(realm)` if you need to execute the module in another realm.
        let module = Module::parse(source, None, ctx)?;
        // Don't forget to insert the parsed module into the loader itself, since the root module
        // is not automatically inserted by the `ModuleLoader::load_imported_module` impl.
        //
        // Simulate as if the "fake" module is located in the modules root, just to ensure that
        // the loader won't double load in case someone tries to import "./main.mjs".
        self.simple_loader
            .insert(self.scripts_dir.join(&path_name), module.clone());
        Ok(module)
    }

    pub fn execute_module(&self, module: &Module) -> Result<()> {
        let ctx = &mut self.ctx.borrow_mut();
        let promise = module.load_link_evaluate(ctx);
        settle(&promise, ctx)?;
        Ok(())
    }
}

/// Runs the job queue until `promise` settles and returns its value.
fn settle(promise: &JsPromise, ctx: &mut Context) -> Result<JsValue> {
    // Very important to push forward the job queue after queueing promises.
    ctx.run_jobs()?;

    // Checking if the final promise didn't return an error.
    for _ in 0..20 {
        match promise.state() {
            PromiseState::Pending => std::thread::sleep(Duration::from_millis(100)),
            PromiseState::Fulfilled(v) => return Ok(v),
            PromiseState::Rejected(err) => return Err(JsError::from_opaque(err).into()),
        }
    }
    Err(JsRunnerError::Other("the script didn't finish".to_string()))
}

/// Evaluates `script` as a module from memory, then invokes either its legacy
/// `main(config, ctx)` function or its `defineTransform(...)` `transform(ctx)`
/// entrypoint and awaits the result. Everything the script logs goes to `console`.
fn run_module(
    scripts_dir: PathBuf,
    extensions: JavaScriptExtensions,
    storage_port: Option<Arc<dyn ScriptStoragePort>>,
    exec_context: &ScriptExecutionContext,
    script: &str,
    mapping: Mapping,
    console: ConsoleSink,
) -> Result<Mapping> {
    let boa_runner = BoaRunner::try_new(scripts_dir, extensions)?;
    let config_json = serde_json::to_value(&mapping)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let (config, initial_ctx) = {
        let mut ctx = boa_runner.ctx.borrow_mut();
        (boa_runner.console)(console, &mut ctx)?;
        let config_val = JsValue::from_json(&config_json, &mut ctx)?;
        let empty_opts = build_empty_frozen_object(&mut ctx)?;
        let base_ctx = crate::js_storage::build_js_execution_context(
            storage_port.clone(),
            exec_context,
            config_val.clone(),
            empty_opts,
            None,
            &mut ctx,
        )?;
        ctx.global_object().define_property_or_throw(
            js_string!("ctx"),
            boa_engine::property::PropertyDescriptor::builder()
                .value(base_ctx.clone())
                .writable(false)
                .enumerable(true)
                .configurable(true),
            &mut ctx,
        )?;
        (config_val, base_ctx)
    };
    let module = boa_runner.parse_module(script, "main")?;
    boa_runner.execute_module(&module)?;

    let max_output_bytes = boa_runner.max_output_bytes;
    let ctx = boa_runner.get_ctx();
    let ctx = &mut ctx.borrow_mut();
    let default_export = module.namespace(ctx).get(js_string!("default"), ctx)?;

    let returned = match classify_default_export(&default_export, ctx)
        .map_err(|msg| JsNativeError::typ().with_message(msg))?
    {
        DefaultExportKind::LegacyFunction(main) => {
            let res = main.call(&JsValue::undefined(), &[config, initial_ctx], ctx)?;
            return finish_js_result(res, false, max_output_bytes, ctx);
        }
        DefaultExportKind::DeclarativeTransform {
            manifest,
            transform_fn,
        } => {
            let resolved = resolve_script_options(&manifest, &exec_context.options);
            let options_obj = build_frozen_options_object(&manifest, &resolved, ctx)?;
            let meta_obj = manifest
                .meta
                .as_ref()
                .map(|meta| build_frozen_meta_object(meta, ctx))
                .transpose()?;
            let script_ctx = crate::js_storage::build_js_execution_context(
                storage_port,
                exec_context,
                config,
                options_obj,
                meta_obj,
                ctx,
            )?;
            ctx.global_object().define_property_or_throw(
                js_string!("ctx"),
                boa_engine::property::PropertyDescriptor::builder()
                    .value(script_ctx.clone())
                    .writable(false)
                    .enumerable(true)
                    .configurable(true),
                ctx,
            )?;
            transform_fn.call(&JsValue::undefined(), &[script_ctx], ctx)?
        }
    };
    finish_js_result(returned, true, max_output_bytes, ctx)
}

fn finish_js_result(
    returned: JsValue,
    is_declarative: bool,
    max_output_bytes: Option<usize>,
    ctx: &mut Context,
) -> Result<Mapping> {
    let result = settle(&JsPromise::resolve(returned, ctx)?, ctx)?;
    if is_declarative && result.is_null_or_undefined() {
        return Err(JsNativeError::typ()
            .with_message(
                "defineTransform transform(ctx) must explicitly return the modified config object (for example: return ctx.config)",
            )
            .into());
    }

    // JSON.stringify rather than `JsValue::to_json`: it honours `toJSON` and
    // drops functions and undefined members, which scripts rely on.
    let json = ctx.intrinsics().objects().json();
    let stringify = json.get(js_string!("stringify"), ctx)?;
    let result = stringify
        .as_callable()
        .ok_or_else(|| JsNativeError::typ().with_message("JSON.stringify is not callable"))?
        .call(&json.into(), &[result], ctx)?;
    let result = result
        .as_string()
        .ok_or_else(|| JsNativeError::typ().with_message("Expected string"))
        .map(|str| str.to_std_string_escaped())?;
    if let Some(max_bytes) = max_output_bytes
        && result.len() > max_bytes
    {
        return Err(JsRunnerError::Other(format!(
            "script output exceeded maximum size of {max_bytes} bytes"
        )));
    }
    let mapping = serde_json::from_str(&result)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    Ok(mapping)
}

#[derive(serde::Serialize, serde::Deserialize)]
struct SubprocessJsRequest {
    scripts_dir: PathBuf,
    script: String,
    mapping: serde_json::Value,
    loop_iteration_limit: u64,
    recursion_limit: usize,
    stack_size_limit: usize,
    backtrace_limit: usize,
    max_jobs: usize,
    max_duration_ms: u64,
    max_output_bytes: usize,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct SubprocessJsResponse {
    mapping: Option<serde_json::Value>,
    error: Option<String>,
    logs: Vec<StepLogEntry>,
}

/// Entry point for an isolated subprocess helper (`nyanpasu-server --internal-js-sandbox`)
/// executing untrusted JavaScript inside kernel-enforced `RLIMIT_AS` (Linux) and `SIGKILL` bounds.
pub fn run_sandboxed_js_stdio() -> anyhow::Result<()> {
    use std::io::{Read as _, Write as _};

    let mut input = Vec::new();
    std::io::stdin()
        .take(16 * 1024 * 1024)
        .read_to_end(&mut input)?;
    let req: SubprocessJsRequest = serde_json::from_slice(&input)?;
    let mapping: Mapping = serde_json::from_value(req.mapping)?;
    let console = ConsoleSink::default();
    let limits = crate::extensions::JsSandboxLimits {
        loop_iteration_limit: req.loop_iteration_limit,
        recursion_limit: req.recursion_limit,
        stack_size_limit: req.stack_size_limit,
        backtrace_limit: req.backtrace_limit,
        max_jobs: req.max_jobs,
        max_duration: Duration::from_millis(req.max_duration_ms),
        max_memory_bytes: 0,
        max_output_bytes: req.max_output_bytes,
        subprocess_helper: None,
    };
    let response = match (|| -> anyhow::Result<serde_json::Value> {
        let extensions = JavaScriptExtensions::new_without_http(
            &req.scripts_dir,
            ConsoleSink::register_javascript,
        )
        .map_err(|error| anyhow::anyhow!("{}", JsRunnerError::from(error)))?
        .with_sandbox(limits);
        let wrapped = wrap_script_if_not_esm(&req.script)?;
        let out = run_module(
            req.scripts_dir,
            extensions,
            // The helper process owns no script storage; `ctx.storage` stays unavailable.
            None,
            &ScriptExecutionContext::default(),
            &wrapped,
            mapping,
            console.clone(),
        )
        .map_err(|e| anyhow::anyhow!("{e}"))?;
        Ok(serde_json::to_value(out)?)
    })() {
        Ok(mapping) => SubprocessJsResponse {
            mapping: Some(mapping),
            error: None,
            logs: console.take(),
        },
        Err(error) => SubprocessJsResponse {
            mapping: None,
            error: Some(error.to_string()),
            logs: console.take(),
        },
    };
    let encoded = serde_json::to_vec(&response)?;
    let mut stdout = std::io::stdout().lock();
    stdout.write_all(&encoded)?;
    stdout.flush()?;
    Ok(())
}

async fn run_in_subprocess(
    helper: &crate::extensions::JsSubprocessHelper,
    scripts_dir: &Path,
    script: &str,
    mapping: Mapping,
    limits: &crate::extensions::JsSandboxLimits,
    logs: &mut Vec<StepLogEntry>,
) -> anyhow::Result<Mapping> {
    use tokio::io::AsyncWriteExt as _;

    let request = SubprocessJsRequest {
        scripts_dir: scripts_dir.to_path_buf(),
        script: script.to_owned(),
        mapping: serde_json::to_value(&mapping)?,
        loop_iteration_limit: limits.loop_iteration_limit,
        recursion_limit: limits.recursion_limit,
        stack_size_limit: limits.stack_size_limit,
        backtrace_limit: limits.backtrace_limit,
        max_jobs: limits.max_jobs,
        max_duration_ms: limits.max_duration.as_millis() as u64,
        max_output_bytes: limits.max_output_bytes,
    };
    let payload = serde_json::to_vec(&request)?;

    let mut command = tokio::process::Command::new(&helper.executable);
    command
        .args(&helper.args)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    #[cfg(unix)]
    {
        #[cfg(target_os = "linux")]
        let mem_limit = limits.max_memory_bytes as libc::rlim_t;
        let cpu_limit = (limits.max_duration.as_secs().max(1) + 2) as libc::rlim_t;
        // SAFETY: `setrlimit` is async-signal-safe and mutates only the spawned child's limits.
        unsafe {
            command.pre_exec(move || {
                // macOS rejects lowering `RLIMIT_AS`, so the memory cap is Linux-only.
                #[cfg(target_os = "linux")]
                if mem_limit > 0 {
                    let rlim = libc::rlimit {
                        rlim_cur: mem_limit,
                        rlim_max: mem_limit,
                    };
                    if libc::setrlimit(libc::RLIMIT_AS, &rlim) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                let cpu = libc::rlimit {
                    rlim_cur: cpu_limit,
                    rlim_max: cpu_limit,
                };
                if libc::setrlimit(libc::RLIMIT_CPU, &cpu) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }

    let mut child = command
        .spawn()
        .context("failed to spawn isolated JavaScript sandbox helper")?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(&payload).await?;
        drop(stdin);
    }

    let output = tokio::time::timeout(limits.max_duration, child.wait_with_output())
        .await
        .map_err(|_| {
            anyhow::anyhow!(
                "JavaScript sandbox helper timed out after {:?}",
                limits.max_duration
            )
        })?
        .context("failed to wait for JavaScript sandbox helper")?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        anyhow::bail!(
            "JavaScript sandbox helper terminated abnormally ({}): {}",
            output.status,
            stderr.trim()
        );
    }

    let response: SubprocessJsResponse = serde_json::from_slice(&output.stdout)
        .context("failed to decode JavaScript sandbox helper output")?;
    logs.extend(response.logs);
    if let Some(error) = response.error {
        anyhow::bail!("{error}");
    }
    let value = response
        .mapping
        .ok_or_else(|| anyhow::anyhow!("JavaScript sandbox helper returned no config"))?;
    Ok(serde_json::from_value(value)?)
}

#[async_trait]
impl Runner for JSRunner {
    async fn process(
        &self,
        mapping: Mapping,
        path: &str,
        logs: &mut Vec<StepLogEntry>,
    ) -> anyhow::Result<Mapping> {
        let content = tokio::fs::read_to_string(path)
            .await
            .context("failed to read the script file")?;
        self.process_honey(mapping, &content, logs).await
    }

    async fn process_honey_with_context(
        &self,
        mapping: Mapping,
        script: &str,
        context: &ScriptExecutionContext,
        logs: &mut Vec<StepLogEntry>,
    ) -> anyhow::Result<Mapping> {
        let script = script.to_owned();
        let exec_context = context.clone();
        // boa engine is single-thread runner so that we can use it in tokio::task::spawn_blocking
        let scripts_dir = self.scripts_dir.clone();
        let extensions = self.extensions.clone();
        // Probe whether the host configured subprocess isolation before entering spawn_blocking.
        let probe_scripts_dir = scripts_dir.clone();
        let probe_extensions = extensions.clone();
        let subprocess_config = tokio::task::spawn_blocking(move || {
            let ext = probe_extensions
                .javascript(&probe_scripts_dir)
                .map_err(|error| anyhow::anyhow!("{}", JsRunnerError::from(error)))?
                .ok_or(ScriptExecutionError::StartEngine {
                    runtime: ScriptRuntime::JavaScript,
                    operation: ScriptOperation::Transform,
                })?;
            Ok::<_, anyhow::Error>(
                ext.sandbox
                    .and_then(|limits| limits.subprocess_helper.clone().map(|h| (h, limits))),
            )
        })
        .await??;

        if let Some((helper, limits)) = subprocess_config {
            return run_in_subprocess(&helper, &scripts_dir, &script, mapping, &limits, logs).await;
        }

        let res = tokio::task::spawn_blocking(move || {
            // The sink is not Send, so it lives on this thread with the boa
            // context and only its entries cross back.
            let console = ConsoleSink::default();
            let result = (|| {
                let storage_port = extensions.script_storage();
                let extensions = extensions
                    .javascript(&scripts_dir)
                    .map_err(|error| anyhow::anyhow!("{}", JsRunnerError::from(error)))?
                    .ok_or(ScriptExecutionError::StartEngine {
                        runtime: ScriptRuntime::JavaScript,
                        operation: ScriptOperation::Transform,
                    })?;
                let script = wrap_script_if_not_esm(&script)?;
                run_module(
                    scripts_dir,
                    extensions,
                    storage_port,
                    &exec_context,
                    &script,
                    mapping,
                    console.clone(),
                )
                .map_err(|e| {
                    // Display, not Debug: a JsError's Display carries the
                    // script's stack with file, line and column.
                    tracing::error!("error: {e}");
                    anyhow::anyhow!("{e}")
                })
            })();
            (result, console.take())
        })
        .await;
        let (result, run_logs) = res?;
        logs.extend(run_logs);
        result
    }
}

mod utils {
    use oxc_allocator::Allocator;
    use oxc_ast_visit::{
        Visit,
        walk::{walk_function, walk_module_export_name},
    };
    use oxc_parser::Parser;
    use oxc_span::{SourceType, Span};
    use oxc_syntax::scope::ScopeFlags;

    use std::borrow::Cow;

    #[derive(Debug)]
    // TODO: support fn params check and support typescript type erase
    #[allow(dead_code)]
    struct DefaultExport {
        span: Span,
        is_function: bool,
    }

    #[derive(Debug, Default)]
    struct FunctionVisitor<'n> {
        exported_name: Vec<Cow<'n, str>>,
        declared_functions: Vec<(Cow<'n, str>, Cow<'n, Span>)>,
        default_export: Option<DefaultExport>,
    }

    impl<'n> Visit<'n> for FunctionVisitor<'n> {
        // Visit module exported name to confirm whether exists default export
        fn visit_module_export_name(&mut self, it: &oxc_ast::ast::ModuleExportName<'n>) {
            match it {
                oxc_ast::ast::ModuleExportName::IdentifierName(id) => {
                    self.exported_name.push(Cow::Borrowed(id.name.as_str()))
                }
                oxc_ast::ast::ModuleExportName::IdentifierReference(id) => {
                    self.exported_name.push(Cow::Borrowed(id.name.as_str()))
                }
                oxc_ast::ast::ModuleExportName::StringLiteral(s) => {
                    if let Some(name) = s.value.as_str() {
                        self.exported_name.push(Cow::Borrowed(name));
                    }
                }
            }
            walk_module_export_name(self, it);
        }

        // Visit function declaration to save the function name and span and check whether it is default export
        fn visit_function(&mut self, it: &oxc_ast::ast::Function<'n>, flags: ScopeFlags) {
            // eprintln!("function: {:#?}", it);
            if let Some(id) = it.id.clone() {
                self.declared_functions
                    .push((Cow::Borrowed(id.name.as_str()), Cow::Owned(it.span)));
            }
            walk_function(self, it, flags);
        }

        // Visit export default declaration to save the default export
        fn visit_export_default_declaration(
            &mut self,
            it: &oxc_ast::ast::ExportDefaultDeclaration<'n>,
        ) {
            self.default_export = Some(DefaultExport {
                is_function: matches!(
                    it.declaration,
                    oxc_ast::ast::ExportDefaultDeclarationKind::FunctionDeclaration(_)
                ),
                span: it.span,
            });
        }
    }

    /// This is a tool function to wrap the script if it is not a ESM script.
    pub fn wrap_script_if_not_esm(script: &str) -> Result<Cow<'_, str>, anyhow::Error> {
        let allocator = Allocator::default();
        let source_type = SourceType::default().with_module(true);
        // Parse the script as given: the spans below are inserted back into it.
        let result = Parser::new(&allocator, script, source_type).parse();

        if !result.diagnostics.is_empty() {
            let mut errors = String::new();
            for error in result.diagnostics {
                errors.push_str(&format!(
                    "{:?}\n",
                    error.with_source_code(script.to_string())
                ));
            }
            return Err(anyhow::anyhow!("parse error: {}", errors));
        }
        #[cfg(test)]
        eprintln!("result: {:#?}", result.program);
        let mut visitor = FunctionVisitor::default();
        visitor.visit_program(&result.program);
        #[cfg(test)]
        eprintln!("visitor: {:#?}", visitor);
        if visitor.default_export.is_some() {
            return Ok(Cow::Borrowed(script));
        }
        // check whether `function main` exists
        match visitor
            .declared_functions
            .iter()
            .find(|(name, _)| name == "main")
        {
            Some((_, span)) => {
                // just insert `export default` before the function
                let mut script = script.to_string();
                script.insert_str(span.start as usize, "export default ");
                Ok(Cow::Owned(script))
            }
            None => Err(anyhow::anyhow!("no default export or main function")),
        }
    }
}

#[cfg(test)]
mod test {
    use nyanpasu_config::runtime::executor::{StepLogEntry, StepLogLevel};
    use std::sync::Arc;

    #[tokio::test]
    async fn relative_imports_resolve_under_the_injected_root() {
        use crate::{runner::Runner as _, test_extensions::TestExtensions};
        let dir = tempfile::tempdir().unwrap();
        let dirs = crate::ScriptDirs::under(dir.path());
        let runner = super::JSRunner::new(&dirs, Arc::new(TestExtensions)).unwrap();
        std::fs::create_dir(dirs.scripts.join("nested")).unwrap();
        std::fs::write(dirs.scripts.join("value.mjs"), "export const value = 42;").unwrap();
        std::fs::write(
            dirs.scripts.join("nested/module.mjs"),
            "export { value } from '../value.mjs';",
        )
        .unwrap();
        let result = runner.process_honey(yaml_serde::Mapping::new(),
            "import { value } from './nested/module.mjs'; export default config => { config.value = value; return config; };",
            &mut Vec::new()).await.unwrap();
        assert_eq!(result["value"], yaml_serde::Value::from(42));
    }

    #[test]
    fn root_module_identity_survives_loader_injection() {
        use crate::{
            extensions::ScriptExtensionFactory as _, runner::ConsoleSink,
            test_extensions::TestExtensions,
        };
        let dir = tempfile::tempdir().unwrap();
        // Match SimpleModuleLoader's canonical root, including Windows' path prefix.
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let extensions = TestExtensions.javascript(&root).unwrap().unwrap();
        let result = super::run_module(
            root,
            extensions,
            None,
            &super::ScriptExecutionContext::default(),
            r#"
            import { marker as imported } from './main.mjs';
            export const marker = {};
            export default config => { config.same = marker === imported; return config; };
        "#,
            yaml_serde::Mapping::new(),
            ConsoleSink::default(),
        )
        .unwrap();
        assert_eq!(result["same"], yaml_serde::Value::Bool(true));
        assert!(!dir.path().join("main.mjs").exists());
    }

    /// The runner creates its scripts dir where it is told, runs the script
    /// from there and leaves nothing behind.
    #[tokio::test]
    async fn scripts_run_from_the_injected_dir() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let dirs = ScriptDirs::under(dir.path());
        let runner =
            JSRunner::new(&dirs, Arc::new(crate::test_extensions::TestExtensions)).unwrap();
        assert!(dirs.scripts.is_dir());

        let result = runner
            .process_honey(
                yaml_serde::from_str("a: 1").unwrap(),
                "export default function main(config) { return config; }",
                &mut Vec::new(),
            )
            .await;
        let expected: yaml_serde::Mapping = yaml_serde::from_str("a: 1").unwrap();
        assert_eq!(result.unwrap(), expected);
        assert_eq!(std::fs::read_dir(&dirs.scripts).unwrap().count(), 0);
    }

    #[tokio::test]
    async fn yaml_template_preserves_nested_config_through_runner() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let input = yaml_serde::from_str("existing: true").unwrap();
        let script = r#"
            import { yaml } from 'nyan:utils';
            export default function main(config) {
                config.a = yaml`nested:
  b: 1
  c: 2
`.nested;
                return config;
            }
        "#;
        let result = runner.process_honey(input, script, &mut Vec::new()).await;
        let expected: yaml_serde::Mapping =
            yaml_serde::from_str("existing: true\na:\n  b: 1\n  c: 2\n").unwrap();
        assert_eq!(result.unwrap(), expected);
    }

    #[tokio::test]
    async fn logs_written_before_a_throw_survive_the_failure() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let mut logs = Vec::new();
        let result = runner
            .process_honey(
                yaml_serde::Mapping::new(),
                "export default function main(config) { console.log('before'); throw new Error('boom'); }",
                &mut logs,
            )
            .await;
        assert!(result.is_err());
        assert_eq!(logs, vec![StepLogEntry::new(StepLogLevel::Log, "before")]);
    }

    async fn run_js(script: &str, input: &str) -> yaml_serde::Mapping {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let mut logs = Vec::new();
        runner
            .process_honey(yaml_serde::from_str(input).unwrap(), script, &mut logs)
            .await
            .unwrap_or_else(|e| panic!("{e:?}\nlogs: {logs:?}"))
    }

    fn yaml(text: &str) -> yaml_serde::Mapping {
        yaml_serde::from_str(text).unwrap()
    }

    #[tokio::test]
    async fn scripts_can_deep_copy_with_structured_clone() {
        let output = run_js(
            "export default function main(config) { const copy = structuredClone(config); copy.a.b = 2; config.copied = copy.a.b; return config; }",
            "a:\n  b: 1\n",
        )
        .await;
        assert_eq!(output, yaml("a:\n  b: 1\ncopied: 2\n"));
    }

    #[tokio::test]
    async fn scripts_can_use_atob_and_btoa() {
        let output = run_js(
            "export default function main(config) { config.encoded = btoa('hello'); config.decoded = atob('aGVsbG8='); return config; }",
            "{}",
        )
        .await;
        assert_eq!(output, yaml("encoded: aGVsbG8=\ndecoded: hello\n"));
    }

    #[tokio::test]
    async fn scripts_can_use_text_encoder_and_decoder() {
        let output = run_js(
            "export default function main(config) { const bytes = new TextEncoder().encode('你好'); config.length = bytes.length; config.text = new TextDecoder().decode(bytes); return config; }",
            "{}",
        )
        .await;
        assert_eq!(output, yaml("length: 6\ntext: 你好\n"));
    }

    #[tokio::test]
    async fn scripts_can_parse_share_links_with_url() {
        let output = run_js(
            "export default function main(config) { const url = new URL('trojan://secret@example.com:443?sni=a.com#Node%201'); config.user = url.username; config.host = url.hostname; config.port = url.port; config.search = url.search; config.name = decodeURIComponent(url.hash.slice(1)); return config; }",
            "{}",
        )
        .await;
        assert_eq!(
            output,
            yaml(
                "user: secret\nhost: example.com\nport: '443'\nsearch: ?sni=a.com\nname: Node 1\n"
            )
        );
    }

    /// The returned config goes through `JSON.stringify`, so `toJSON` applies
    /// and undefined members are dropped, as when the runner built the result
    /// in JavaScript.
    #[tokio::test]
    async fn returned_config_follows_json_stringify() {
        let output = run_js(
            "export default async function main(config) { config.gone = undefined; config.when = new Date(0); config.link = new URL('https://example.com/a'); return config; }",
            "kept: 1\n",
        )
        .await;
        assert_eq!(
            output,
            yaml("kept: 1\nwhen: 1970-01-01T00:00:00.000Z\nlink: https://example.com/a\n")
        );
    }

    async fn run_js_error(script: &str) -> String {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        runner
            .process_honey(yaml_serde::Mapping::new(), script, &mut Vec::new())
            .await
            .unwrap_err()
            .to_string()
    }

    #[tokio::test]
    async fn errors_carry_the_js_stack() {
        let error = run_js_error(
            "export default function main(config) {\n  helper();\n}\nfunction helper() {\n  throw new Error('boom');\n}\n",
        )
        .await;
        assert!(error.contains("Error: boom"), "{error}");
        assert!(error.contains("at helper (./main.mjs:5:9)"), "{error}");
        assert!(error.contains("at main (./main.mjs:2:"), "{error}");
    }

    #[tokio::test]
    async fn errors_after_an_await_carry_the_js_stack() {
        let error = run_js_error(
            "export default async function main(config) {\n  await null;\n  config.proxies.length;\n}\n",
        )
        .await;
        assert!(error.contains("TypeError"), "{error}");
        assert!(error.contains("at main (./main.mjs:3:"), "{error}");
    }

    #[tokio::test]
    async fn a_default_export_that_is_not_a_function_fails() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let error = runner
            .process_honey(
                yaml_serde::Mapping::new(),
                "export default 42;",
                &mut Vec::new(),
            )
            .await
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("the default export is not a function"),
            "{error}"
        );
    }

    /// Each run owns its console sink, so runs executing at the same time
    /// never see each other's logs.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn concurrent_runs_keep_their_logs_apart() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let script = |tag: &str| {
            format!(
                "export default function main(config) {{ for (let i = 0; i < 50; i++) console.log('{tag}'); return config; }}"
            )
        };
        let (script_a, script_b) = (script("a"), script("b"));
        let (mut logs_a, mut logs_b) = (Vec::new(), Vec::new());
        let (a, b) = tokio::join!(
            runner.process_honey(yaml_serde::Mapping::new(), &script_a, &mut logs_a),
            runner.process_honey(yaml_serde::Mapping::new(), &script_b, &mut logs_b),
        );
        for (tag, result, logs) in [("a", a, logs_a), ("b", b, logs_b)] {
            result.unwrap();
            assert_eq!(logs.len(), 50);
            assert!(
                logs.iter().all(|entry| entry.message == tag),
                "{tag}: {logs:?}"
            );
        }
    }

    #[test]
    fn test_wrap_script_if_not_esm() {
        let script = r#"function main(config) {
            return config
        };"#;
        let script = super::utils::wrap_script_if_not_esm(script).unwrap();
        assert_eq!(
            script,
            "export default function main(config) {\n            return config\n        };"
        );
    }

    #[test]
    fn test_wrap_script_if_esm() {
        let script =
            "export default function main(config) {\n            return config\n        };";
        let script = super::utils::wrap_script_if_not_esm(script).unwrap();
        assert_eq!(
            script,
            "export default function main(config) {\n            return config\n        };"
        );
    }

    #[test]
    fn wrap_preserves_quoted_export_names() {
        let script = "const value = 1; export { value as \"配置\" }; function main(config) { return config; }";
        let wrapped = super::utils::wrap_script_if_not_esm(script).unwrap();
        assert_eq!(
            wrapped,
            "const value = 1; export { value as \"配置\" }; export default function main(config) { return config; }"
        );
    }

    /// Leading blank lines are part of the script, so the insert offset
    /// must be taken from the script itself, not from a trimmed copy.
    #[test]
    fn wrap_inserts_export_before_main_after_leading_blank_lines() {
        let script =
            "\n\n// helper\nconst answer = 42;\nfunction main(config) {\n  return config;\n}\n";
        let script = super::utils::wrap_script_if_not_esm(script).unwrap();
        assert_eq!(
            script,
            "\n\n// helper\nconst answer = 42;\nexport default function main(config) {\n  return config;\n}\n"
        );
    }

    #[test]
    fn wrap_exports_main_rather_than_a_function_whose_name_contains_main() {
        let script = "function mainHelper(config) {\n  return config;\n}\nfunction main(config) {\n  return mainHelper(config);\n}\n";
        let script = super::utils::wrap_script_if_not_esm(script).unwrap();
        assert_eq!(
            script,
            "function mainHelper(config) {\n  return config;\n}\nexport default function main(config) {\n  return mainHelper(config);\n}\n"
        );
    }

    #[test]
    fn test_wrap_script_if_not_esm_sample_2() {
        let script = r#"// 国内DNS服务器
const domesticNameservers = [
  "https://dns.alidns.com/dns-query", // 阿里云公共DNS
  "https://doh.pub/dns-query", // 腾讯DNSPod
  "https://doh.360.cn/dns-query" // 360安全DNS
];
// 国外DNS服务器
const foreignNameservers = [
  "https://1.1.1.1/dns-query", // Cloudflare(主)
  "https://1.0.0.1/dns-query", // Cloudflare(备)
  "https://208.67.222.222/dns-query", // OpenDNS(主)
  "https://208.67.220.220/dns-query", // OpenDNS(备)
  "https://194.242.2.2/dns-query", // Mullvad(主)
  "https://194.242.2.3/dns-query" // Mullvad(备)
];
        function main(config) {
            // do something
            return config
        };"#;
        let script = super::utils::wrap_script_if_not_esm(script).unwrap();
        assert_eq!(
            script,
            r#"// 国内DNS服务器
const domesticNameservers = [
  "https://dns.alidns.com/dns-query", // 阿里云公共DNS
  "https://doh.pub/dns-query", // 腾讯DNSPod
  "https://doh.360.cn/dns-query" // 360安全DNS
];
// 国外DNS服务器
const foreignNameservers = [
  "https://1.1.1.1/dns-query", // Cloudflare(主)
  "https://1.0.0.1/dns-query", // Cloudflare(备)
  "https://208.67.222.222/dns-query", // OpenDNS(主)
  "https://208.67.220.220/dns-query", // OpenDNS(备)
  "https://194.242.2.2/dns-query", // Mullvad(主)
  "https://194.242.2.3/dns-query" // Mullvad(备)
];
        export default function main(config) {
            // do something
            return config
        };"#
        );
    }

    #[test]
    fn test_process_honey() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;
        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let mapping = yaml_serde::from_str(
            r#"
        rules:
                - RULE-SET,custom-reject,REJECT
                - RULE-SET,custom-direct,DIRECT
                - RULE-SET,custom-proxy,🚀
        tun:
            enable: false
        dns:
            enable: false
        "#,
        )
        .unwrap();
        let script = r#"
        export default async function main(config) {
            if (Array.isArray(config.rules)) {
                config.rules = [...config.rules, "MATCH,🚀"];
            }
            // print(JSON.stringify(config));
            console.log("Test console log");
            console.warn("Test console log");
            console.error("Test console log");
            config.proxies = ["Test"];
            return config;
        }"#;
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async move {
                let mut logs = Vec::new();
                let res = runner.process_honey(mapping, script, &mut logs).await;
                eprintln!("logs: {logs:?}");
                let mapping = res.unwrap();
                assert_eq!(
                    mapping["rules"],
                    yaml_serde::Value::Sequence(vec![
                        yaml_serde::Value::String("RULE-SET,custom-reject,REJECT".to_string()),
                        yaml_serde::Value::String("RULE-SET,custom-direct,DIRECT".to_string()),
                        yaml_serde::Value::String("RULE-SET,custom-proxy,🚀".to_string()),
                        yaml_serde::Value::String("MATCH,🚀".to_string())
                    ])
                );
                assert_eq!(
                    mapping["proxies"],
                    yaml_serde::Value::Sequence(vec![yaml_serde::Value::String(
                        "Test".to_string()
                    ),])
                );
                assert_eq!(
                    logs,
                    vec![
                        StepLogEntry::new(StepLogLevel::Log, "Test console log"),
                        StepLogEntry::new(StepLogLevel::Warn, "Test console log"),
                        StepLogEntry::new(StepLogLevel::Error, "Test console log"),
                    ]
                );
            });
    }

    #[test_log::test]
    fn test_process_honey_with_fetch() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;
        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let mapping = yaml_serde::from_str(
            r#"
        rules:
                - RULE-SET,custom-reject,REJECT
                - RULE-SET,custom-direct,DIRECT
                - RULE-SET,custom-proxy,🚀
        tun:
            enable: false
        dns:
            enable: false
        "#,
        )
        .unwrap();
        let script = r#"
        import YAML from 'https://esm.run/yaml@2.3.4';
        import fromAsync from 'https://esm.run/array-from-async@3.0.0';
        import { Base64 } from 'https://esm.run/js-base64@3.7.6';


        export default async function main(config) {
            const data = `
            object:
                array: ["hello", "world"]
                key: "value"
            `;

            const object = YAML.parse(data).object;

            let result = await fromAsync([
                Promise.resolve(Base64.encode(object.array[0])),
                Promise.resolve(Base64.encode(object.array[1])),
            ]);
            // add result to config.rules
            config.rules.push(`${result[0]}`);
            config.rules.push(`${result[1]}`);
            return config;
        }"#;
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async move {
                let mut logs = Vec::new();
                let res = runner.process_honey(mapping, script, &mut logs).await;
                eprintln!("logs: {logs:?}");
                let mapping = res.unwrap();
                assert_eq!(
                    mapping["rules"],
                    yaml_serde::Value::Sequence(vec![
                        yaml_serde::Value::String("RULE-SET,custom-reject,REJECT".to_string()),
                        yaml_serde::Value::String("RULE-SET,custom-direct,DIRECT".to_string()),
                        yaml_serde::Value::String("RULE-SET,custom-proxy,🚀".to_string()),
                        yaml_serde::Value::String("aGVsbG8=".to_string()),
                        yaml_serde::Value::String("d29ybGQ=".to_string()),
                    ])
                );
                assert_eq!(logs, vec![]);
            });
    }

    #[test_log::test]
    fn test_process_honey_with_builtin_modules() {
        use super::{super::runner::Runner, JSRunner};
        use crate::ScriptDirs;
        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(
            &ScriptDirs::under(dir.path()),
            Arc::new(crate::test_extensions::TestExtensions),
        )
        .unwrap();
        let mapping = yaml_serde::from_str(
            r#"
        rules:
                - RULE-SET,custom-reject,REJECT
                - RULE-SET,custom-direct,DIRECT
                - RULE-SET,custom-proxy,🚀
        tun:
            enable: false
        dns:
            enable: false
        "#,
        )
        .unwrap();
        let script = r#"
        import { yaml } from "nyan:utils";
        import { Base64 } from "nyan:js-base64";


        export default async function main(config) {
            const data = yaml`
            object:
                array: ["hello", "world"]
                key: "value"
            `;

            const object = data.object;

            let result = [
                Base64.encode(object.array[0]),
                Base64.encode(object.array[1]),
            ];
            // add result to config.rules
            config.rules.push(`${result[0]}`);
            config.rules.push(`${result[1]}`);
            return config;
        }"#;
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async move {
                let mut logs = Vec::new();
                let res = runner.process_honey(mapping, script, &mut logs).await;
                eprintln!("logs: {logs:?}");
                let mapping = res.unwrap();
                assert_eq!(
                    mapping["rules"],
                    yaml_serde::Value::Sequence(vec![
                        yaml_serde::Value::String("RULE-SET,custom-reject,REJECT".to_string()),
                        yaml_serde::Value::String("RULE-SET,custom-direct,DIRECT".to_string()),
                        yaml_serde::Value::String("RULE-SET,custom-proxy,🚀".to_string()),
                        yaml_serde::Value::String("aGVsbG8=".to_string()),
                        yaml_serde::Value::String("d29ybGQ=".to_string()),
                    ])
                );
                assert_eq!(logs, vec![]);
            });
    }

    #[tokio::test]
    async fn sandboxed_js_blocks_infinite_loops_recursion_promise_loops_and_http_imports() {
        use super::{super::runner::Runner, JSRunner};
        use crate::{
            ScriptDirs,
            extensions::{JavaScriptExtensions, JsSandboxLimits, ScriptExtensionFactory},
            runner::ConsoleSink,
        };
        use boa_engine::JsResult;
        use std::{path::Path, time::Duration};
        use yaml_serde::Mapping;

        struct SandboxedExt;
        impl ScriptExtensionFactory for SandboxedExt {
            fn javascript(&self, scripts_dir: &Path) -> JsResult<Option<JavaScriptExtensions>> {
                let mut limits = JsSandboxLimits::strict();
                limits.loop_iteration_limit = 50_000;
                limits.recursion_limit = 64;
                limits.max_jobs = 200;
                limits.max_duration = Duration::from_secs(2);
                Ok(Some(
                    JavaScriptExtensions::new_without_http(
                        scripts_dir,
                        ConsoleSink::register_javascript,
                    )?
                    .with_sandbox(limits),
                ))
            }
        }

        let dir = tempfile::tempdir().unwrap();
        let runner = JSRunner::new(&ScriptDirs::under(dir.path()), Arc::new(SandboxedExt)).unwrap();

        // Normal script still works under sandbox.
        let ok = runner
            .process_honey(
                Mapping::new(),
                "export default function(cfg) { cfg.ok = true; return cfg; }",
                &mut Vec::new(),
            )
            .await
            .unwrap();
        assert_eq!(ok["ok"], yaml_serde::Value::Bool(true));

        // Infinite while loop terminated by RuntimeLimits.
        assert!(
            runner
                .process_honey(
                    Mapping::new(),
                    "export default function(cfg) { while (true) {} return cfg; }",
                    &mut Vec::new(),
                )
                .await
                .is_err()
        );

        // Infinite recursion terminated by RuntimeLimits.
        assert!(
            runner
                .process_honey(
                    Mapping::new(),
                    "export default function(cfg) { function f() { return f(); } f(); return cfg; }",
                    &mut Vec::new(),
                )
                .await
                .is_err()
        );

        // Infinite Promise microtask chain terminated by BoundedJobExecutor.
        assert!(
            runner
                .process_honey(
                    Mapping::new(),
                    "export default function(cfg) { function loop() { return Promise.resolve().then(loop); } return loop(); }",
                    &mut Vec::new(),
                )
                .await
                .is_err()
        );
    }
}
