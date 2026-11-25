//! Adversarial subprocess isolation tests for `--internal-js-sandbox`.

use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use nyanpasu_config::{
    profile::ScriptRuntime,
    runtime::{
        executor::{ScriptExecutionContext, ScriptRunner as _},
        value::ConfigValue,
    },
};
use nyanpasu_scripts::{
    ConsoleSink, EnhanceScriptRunner, ScriptDirs,
    extensions::{
        JavaScriptExtensions, JsSandboxLimits, JsSubprocessHelper, ScriptExtensionFactory,
    },
};

struct HelperExt(PathBuf);

impl ScriptExtensionFactory for HelperExt {
    fn javascript(&self, scripts_dir: &Path) -> boa_engine::JsResult<Option<JavaScriptExtensions>> {
        let mut limits = JsSandboxLimits::strict();
        limits.max_duration = Duration::from_secs(2);
        limits.max_memory_bytes = 256 * 1024 * 1024;
        limits = limits.with_subprocess_helper(JsSubprocessHelper {
            executable: self.0.clone(),
            args: vec!["--internal-js-sandbox".into()],
        });
        Ok(Some(
            JavaScriptExtensions::new_without_http(scripts_dir, ConsoleSink::register_javascript)?
                .with_sandbox(limits),
        ))
    }
}

#[tokio::test]
async fn internal_js_sandbox_subprocess_kills_memory_bombs_and_cpu_hangs() {
    let bin = PathBuf::from(env!("CARGO_BIN_EXE_nyanpasu-server"));
    let dir = tempfile::tempdir().unwrap();
    let dirs = ScriptDirs::under(dir.path());
    let ext = Arc::new(HelperExt(bin));

    tokio::task::spawn_blocking(move || {
        let runner = EnhanceScriptRunner::new(dirs, ext).unwrap();
        let base = ConfigValue::Object(Arc::new(Default::default()));

        // Normal script executes cleanly in subprocess.
        let mut logs = Vec::new();
        let ok = runner
            .run(
                ScriptRuntime::JavaScript,
                "export default function(c) { c.from_sandbox = true; return c; }",
                &base,
                &ScriptExecutionContext::default(),
                &mut logs,
            )
            .unwrap();
        assert_eq!(
            ok.as_object_arc().unwrap().get("from_sandbox"),
            Some(&ConfigValue::Bool(true))
        );

        // Exponential string memory bomb (30 iterations -> ~1 GiB) must fail cleanly under RLIMIT_AS,
        // which only Linux enforces.
        #[cfg(target_os = "linux")]
        {
            let bomb = r#"
            export default function(c) {
                let s = "a";
                for (let i = 0; i < 30; i++) { s = s + s; }
                c.len = s.length;
                return c;
            }
        "#;
            assert!(
                runner
                    .run(
                        ScriptRuntime::JavaScript,
                        bomb,
                        &base,
                        &ScriptExecutionContext::default(),
                        &mut Vec::new(),
                    )
                    .is_err()
            );
        }

        // Catastrophic regex backtracking CPU hang must be killed cleanly within timeout.
        let regex_hang = r#"
            export default function(c) {
                const m = /(a+)+$/.test("a".repeat(35) + "!");
                c.m = m;
                return c;
            }
        "#;
        let started = Instant::now();
        assert!(
            runner
                .run(
                    ScriptRuntime::JavaScript,
                    regex_hang,
                    &base,
                    &ScriptExecutionContext::default(),
                    &mut Vec::new()
                )
                .is_err()
        );
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "subprocess should have been killed promptly"
        );
    })
    .await
    .unwrap();
}
