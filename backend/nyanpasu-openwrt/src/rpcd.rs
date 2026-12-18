//! OpenWrt native async `rpcd` exec plugin (`/usr/libexec/rpcd/nyanpasu`).
//!
//! Invoked directly by OpenWrt `rpcd` (`uloop_process` + `ubus_defer_request`):
//! - `/usr/libexec/rpcd/nyanpasu list` prints the static ubus method signature JSON.
//! - `/usr/libexec/rpcd/nyanpasu call <method>` reads a bounded JSON object from `stdin`,
//!   validates parameters against a closed allowlist, and either:
//!   - executes a fixed `/etc/init.d/nyanpasu <verb>` action (zero wildcard `rc.init`, zero `/bin/sh`),
//!   - or drops privileges in-place (`setgroups(0)` + `setgid(650)` + `setuid(650)`) and pipes
//!     JSON over `stdin` to `/usr/bin/nyanpasu-cli --endpoint /tmp/nyanpasu/run/rpc.sock
//!     --config /tmp/nyanpasu/cli.toml --transport socket --json call <rpc> --params-stdin`
//!     with `NYANPASU_NO_KEYRING=1` (zero temp files, zero secrets in argv).

use std::{
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use ipnet::IpNet;
use nyanpasu_config::application::{
    ClashCore, HttpAccessConfig, HttpAuthentication, HttpListen, HttpTls, LocalSocketAccessConfig,
    RemoteAccessConfig,
};
use serde_json::{Map, Value, json};
use snafu::Snafu;

/// Hard upper bound on `stdin` accepted from `rpcd` (64 KiB).
pub const MAX_STDIN_BYTES: usize = 64 * 1024;

/// Fixed numeric UID/GID reserved in `openwrt/nyanpasu/Makefile` (`USERID:=nyanpasu=650:nyanpasu=650`).
pub const DEFAULT_NYANPASU_UID: u32 = 650;
pub const DEFAULT_NYANPASU_GID: u32 = 650;

/// Runtime paths and privilege target for the `rpcd` plugin.
#[derive(Debug, Clone)]
pub struct RpcdConfig {
    pub init_script: PathBuf,
    pub cli_bin: PathBuf,
    pub socket_path: PathBuf,
    pub cli_config_path: PathBuf,
    pub geodata_dir: PathBuf,
    pub core_bin: PathBuf,
    pub target_uid: u32,
    pub target_gid: u32,
}

impl Default for RpcdConfig {
    fn default() -> Self {
        Self {
            init_script: PathBuf::from("/etc/init.d/nyanpasu"),
            cli_bin: PathBuf::from("/usr/bin/nyanpasu-cli"),
            socket_path: PathBuf::from("/tmp/nyanpasu/run/rpc.sock"),
            cli_config_path: PathBuf::from("/tmp/nyanpasu/cli.toml"),
            geodata_dir: PathBuf::from("/usr/share/nyanpasu/geodata"),
            core_bin: PathBuf::from("/usr/bin/mihomo"),
            target_uid: DEFAULT_NYANPASU_UID,
            target_gid: DEFAULT_NYANPASU_GID,
        }
    }
}

/// Errors returned while validating or dispatching a single `rpcd` invocation.
#[derive(Debug, Snafu)]
pub enum RpcdError {
    #[snafu(display("unknown rpcd method `{method}`"))]
    UnknownMethod { method: String },
    #[snafu(display("invalid rpcd request parameters: {reason}"))]
    InvalidParams { reason: String },
    #[snafu(display("failed to read rpcd stdin: {reason}"))]
    StdinRead { reason: String },
    #[snafu(display("failed to drop privileges to {uid}:{gid}: {reason}"))]
    PrivilegeDrop { uid: u32, gid: u32, reason: String },
    #[snafu(display("command execution failed: {reason}"))]
    CommandFailed { reason: String },
}

/// In-place privilege drop abstraction (tested with fakes, implemented via `libc` on Unix).
pub trait PrivilegeDropper {
    fn drop_to(&self, uid: u32, gid: u32) -> Result<(), RpcdError>;
}

/// Process execution abstraction so unit tests verify exact argv/env/stdin without spawning OS tools.
pub trait ProcessRunner {
    fn run_init(&self, init_script: &Path, verb: &str) -> Result<i32, RpcdError>;
    fn run_cli(
        &self,
        cli_bin: &Path,
        args: &[String],
        env: &[(&str, &str)],
        stdin_json: &str,
    ) -> Result<CliOutput, RpcdError>;
}

/// Captured output of a `nyanpasu-cli` subprocess.
#[derive(Debug, Clone)]
pub struct CliOutput {
    pub status_code: i32,
    pub stdout: String,
    pub stderr: String,
}

/// Production Unix privilege dropper: `setgroups(0)` + `setgid(gid)` + `setuid(uid)` + verify.
#[derive(Debug, Default, Clone, Copy)]
pub struct OsPrivilegeDropper;

impl PrivilegeDropper for OsPrivilegeDropper {
    #[cfg(unix)]
    fn drop_to(&self, uid: u32, gid: u32) -> Result<(), RpcdError> {
        // SAFETY: `geteuid`/`getegid`/`setgroups`/`setgid`/`setuid` are standard POSIX/Linux
        // syscalls called in-place in a single-threaded short-lived `rpcd` exec process before
        // spawning `nyanpasu-cli`.
        unsafe {
            let current_uid = libc::geteuid();
            let current_gid = libc::getegid();
            if current_uid == uid && current_gid == gid {
                return Ok(());
            }
            if current_uid != 0 {
                return Err(RpcdError::PrivilegeDrop {
                    uid,
                    gid,
                    reason: format!(
                        "running as uid={current_uid} gid={current_gid}, cannot switch to {uid}:{gid}"
                    ),
                });
            }
            if libc::setgroups(0, std::ptr::null()) != 0 {
                return Err(RpcdError::PrivilegeDrop {
                    uid,
                    gid,
                    reason: format!("setgroups(0) failed: {}", io::Error::last_os_error()),
                });
            }
            if libc::setgid(gid) != 0 {
                return Err(RpcdError::PrivilegeDrop {
                    uid,
                    gid,
                    reason: format!("setgid({gid}) failed: {}", io::Error::last_os_error()),
                });
            }
            if libc::setuid(uid) != 0 {
                return Err(RpcdError::PrivilegeDrop {
                    uid,
                    gid,
                    reason: format!("setuid({uid}) failed: {}", io::Error::last_os_error()),
                });
            }
            if libc::geteuid() != uid || libc::getegid() != gid {
                return Err(RpcdError::PrivilegeDrop {
                    uid,
                    gid,
                    reason: "effective uid/gid verification failed after drop".to_owned(),
                });
            }
        }
        Ok(())
    }

    #[cfg(not(unix))]
    fn drop_to(&self, uid: u32, gid: u32) -> Result<(), RpcdError> {
        Err(RpcdError::PrivilegeDrop {
            uid,
            gid,
            reason: "privilege drop is only supported on Unix hosts".to_owned(),
        })
    }
}

/// Production OS process runner using direct `execve` (never `/bin/sh`).
#[derive(Debug, Default, Clone, Copy)]
pub struct OsProcessRunner;

impl ProcessRunner for OsProcessRunner {
    fn run_init(&self, init_script: &Path, verb: &str) -> Result<i32, RpcdError> {
        let status = Command::new(init_script)
            .arg(verb)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|error| RpcdError::CommandFailed {
                reason: format!("failed to execute {}: {error}", init_script.display()),
            })?;
        Ok(status.code().unwrap_or(1))
    }

    fn run_cli(
        &self,
        cli_bin: &Path,
        args: &[String],
        env: &[(&str, &str)],
        stdin_json: &str,
    ) -> Result<CliOutput, RpcdError> {
        let mut command = Command::new(cli_bin);
        command
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (key, value) in env {
            command.env(key, value);
        }
        let mut child = command.spawn().map_err(|error| RpcdError::CommandFailed {
            reason: format!("failed to spawn {}: {error}", cli_bin.display()),
        })?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(stdin_json.as_bytes())
                .map_err(|error| RpcdError::CommandFailed {
                    reason: format!("failed to pipe params to cli stdin: {error}"),
                })?;
        }
        let output = child
            .wait_with_output()
            .map_err(|error| RpcdError::CommandFailed {
                reason: format!("failed to wait for cli: {error}"),
            })?;
        Ok(CliOutput {
            status_code: output.status.code().unwrap_or(1),
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        })
    }
}

/// Returns the static `rpcd list` signature object registered on the `nyanpasu` ubus object.
#[must_use]
pub fn list_methods_schema() -> Value {
    json!({
        // Read-only methods (granted to `read` ACL)
        "service_status": {},
        "core_status": {},
        "remote_status": {},
        "tls_info": {},
        "net_diagnostics": {},
        "list_local_networks": {},
        // Write / administrative methods (granted ONLY to `write` ACL)
        "service_start": {},
        "service_stop": {},
        "service_restart": {},
        "service_enable": {},
        "service_disable": {},
        "webui_launch": { "role": "string" },
        "core_start": {},
        "core_stop": {},
        "core_switch": { "clash_core": "string" },
        "set_remote_access": {
            "enabled": true,
            "listen": "string",
            "port": 7899,
            "serve_webui": true,
            "lan_allow": ["string"]
        },
        "list_tokens": {},
        "create_token": {
            "name": "string",
            "role": "string",
            "expires_at_ms": 0
        },
        "revoke_token": { "id": "string" },
        "list_sessions": {},
        "revoke_session": { "id": "string" },
        "reset_tls": {},
        "export_ca_pem": {},
        "clear_core_logs": {},
        "net_reconcile": { "config": {} },
        "net_cleanup": {}
    })
}

/// Reads at most `MAX_STDIN_BYTES` from `reader` and parses a JSON object (empty stdin => `{}`).
pub fn parse_stdin_params<R: Read>(reader: R) -> Result<Map<String, Value>, RpcdError> {
    let mut limited = reader.take((MAX_STDIN_BYTES as u64) + 1);
    let mut buf = Vec::new();
    limited
        .read_to_end(&mut buf)
        .map_err(|error| RpcdError::StdinRead {
            reason: error.to_string(),
        })?;
    if buf.len() > MAX_STDIN_BYTES {
        return Err(RpcdError::InvalidParams {
            reason: format!("stdin exceeds {MAX_STDIN_BYTES} byte limit"),
        });
    }
    let text = std::str::from_utf8(&buf).map_err(|_| RpcdError::InvalidParams {
        reason: "stdin is not valid UTF-8".to_owned(),
    })?;
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(Map::new());
    }
    let parsed: Value =
        serde_json::from_str(trimmed).map_err(|error| RpcdError::InvalidParams {
            reason: format!("invalid JSON: {error}"),
        })?;
    match parsed {
        Value::Object(map) => Ok(map),
        _ => Err(RpcdError::InvalidParams {
            reason: "request payload must be a JSON object".to_owned(),
        }),
    }
}

fn require_non_empty_string<'a>(
    params: &'a Map<String, Value>,
    field: &str,
) -> Result<&'a str, RpcdError> {
    let value = params
        .get(field)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| RpcdError::InvalidParams {
            reason: format!("missing or empty `{field}`"),
        })?;
    Ok(value)
}

/// OpenWrt Q1/Q5 lock: LuCI only issues `viewer` or `operator` roles (never `admin` or `owner`).
fn validate_openwrt_role(raw: &str) -> Result<&'static str, RpcdError> {
    match raw {
        "viewer" => Ok("viewer"),
        "operator" => Ok("operator"),
        other => Err(RpcdError::InvalidParams {
            reason: format!(
                "role `{other}` is not allowed on OpenWrt; only `viewer` and `operator` are permitted"
            ),
        }),
    }
}

fn validate_set_remote_access(params: &Map<String, Value>) -> Result<Value, RpcdError> {
    let enabled = params
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| RpcdError::InvalidParams {
            reason: "missing boolean `enabled`".to_owned(),
        })?;
    let listen_raw = params
        .get("listen")
        .and_then(Value::as_str)
        .unwrap_or("lan");
    let listen = match listen_raw {
        "local" => HttpListen::Local,
        "lan" => HttpListen::Lan,
        other => {
            return Err(RpcdError::InvalidParams {
                reason: format!(
                    "listen scope `{other}` is not allowed on OpenWrt MVP; use `local` or `lan`"
                ),
            });
        }
    };
    let port = match params.get("port") {
        None | Some(Value::Null) => Some(crate::bootstrap::DEFAULT_OPENWRT_HTTP_PORT),
        Some(v) => {
            let n = v.as_u64().ok_or_else(|| RpcdError::InvalidParams {
                reason: "`port` must be an integer between 1 and 65535".to_owned(),
            })?;
            let p = u16::try_from(n).ok().filter(|&p| p > 0).ok_or_else(|| {
                RpcdError::InvalidParams {
                    reason: "`port` must be between 1 and 65535".to_owned(),
                }
            })?;
            Some(p)
        }
    };
    let serve_webui = params
        .get("serve_webui")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let mut lan_allow = Vec::new();
    if let Some(arr) = params.get("lan_allow") {
        let items = arr.as_array().ok_or_else(|| RpcdError::InvalidParams {
            reason: "`lan_allow` must be an array of CIDR strings".to_owned(),
        })?;
        for item in items {
            let text = item.as_str().ok_or_else(|| RpcdError::InvalidParams {
                reason: "`lan_allow` entries must be strings".to_owned(),
            })?;
            let net: IpNet = text.parse().map_err(|error| RpcdError::InvalidParams {
                reason: format!("invalid CIDR `{text}` in `lan_allow`: {error}"),
            })?;
            lan_allow.push(net.trunc());
        }
    }
    let config = RemoteAccessConfig {
        http: HttpAccessConfig {
            enabled,
            listen,
            // Q3: Mandatory HTTPS + required authentication on OpenWrt.
            tls: HttpTls::SelfSigned,
            auth: HttpAuthentication::Required,
            port,
            serve_webui,
            lan_allow,
            ..HttpAccessConfig::default()
        },
        // Structural invariant: LocalSocket stays enabled so LuCI can never lock itself out.
        local_socket: LocalSocketAccessConfig { enabled: true },
    };
    config
        .validate()
        .map_err(|error| RpcdError::InvalidParams {
            reason: error.to_string(),
        })?;
    let serialized = serde_json::to_value(&config).map_err(|error| RpcdError::InvalidParams {
        reason: error.to_string(),
    })?;
    Ok(json!({ "config": serialized }))
}

fn invoke_local_rpc(
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    runner: &dyn ProcessRunner,
    rpc_method: &str,
    rpc_params: &Value,
) -> Result<Value, RpcdError> {
    dropper.drop_to(config.target_uid, config.target_gid)?;
    let args = vec![
        "--endpoint".to_owned(),
        config.socket_path.to_string_lossy().into_owned(),
        "--config".to_owned(),
        config.cli_config_path.to_string_lossy().into_owned(),
        "--transport".to_owned(),
        "socket".to_owned(),
        "--json".to_owned(),
        "call".to_owned(),
        rpc_method.to_owned(),
        "--params-stdin".to_owned(),
    ];
    let stdin_json =
        serde_json::to_string(rpc_params).map_err(|error| RpcdError::InvalidParams {
            reason: error.to_string(),
        })?;
    let output = runner.run_cli(
        &config.cli_bin,
        &args,
        &[("NYANPASU_NO_KEYRING", "1")],
        &stdin_json,
    )?;
    if output.status_code != 0 {
        let message = output.stderr.trim();
        return Err(RpcdError::CommandFailed {
            reason: if message.is_empty() {
                format!("nyanpasu-cli exited with code {}", output.status_code)
            } else {
                message.to_owned()
            },
        });
    }
    let trimmed = output.stdout.trim();
    if trimmed.is_empty() {
        return Ok(json!({ "ok": true }));
    }
    let parsed: Value =
        serde_json::from_str(trimmed).map_err(|error| RpcdError::CommandFailed {
            reason: format!("invalid JSON from nyanpasu-cli: {error}"),
        })?;
    Ok(json!({ "ok": true, "result": parsed }))
}

fn collect_geodata_status(geodata_dir: &Path) -> Value {
    let files = ["geoip.dat", "geosite.dat", "country.mmdb"];
    let mut map = Map::new();
    for name in files {
        let path = geodata_dir.join(name);
        let present = path.is_file();
        let size = if present {
            std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0)
        } else {
            0
        };
        map.insert(
            name.to_owned(),
            json!({
                "present": present,
                "size_bytes": size,
            }),
        );
    }
    Value::Object(map)
}

/// Dispatches one validated `rpcd call <method>` request.
pub fn dispatch_call(
    method: &str,
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    runner: &dyn ProcessRunner,
) -> Result<Value, RpcdError> {
    match method {
        // --- Fixed service control methods (hardcoded `/etc/init.d/nyanpasu`) ---
        "service_status" => {
            let running = runner.run_init(&config.init_script, "running")? == 0;
            let enabled = runner.run_init(&config.init_script, "enabled")? == 0;
            let socket_present = config.socket_path.exists();
            let core_bin_present = config.core_bin.is_file();
            Ok(json!({
                "ok": true,
                "running": running,
                "enabled": enabled,
                "socket_path": config.socket_path.to_string_lossy(),
                "socket_present": socket_present,
                "core_bin": config.core_bin.to_string_lossy(),
                "core_bin_present": core_bin_present,
                "geodata_dir": config.geodata_dir.to_string_lossy(),
                "geodata": collect_geodata_status(&config.geodata_dir),
            }))
        }
        "service_start" => {
            let code = runner.run_init(&config.init_script, "start")?;
            Ok(json!({ "ok": code == 0, "exit_code": code }))
        }
        "service_stop" => {
            let code = runner.run_init(&config.init_script, "stop")?;
            Ok(json!({ "ok": code == 0, "exit_code": code }))
        }
        "service_restart" => {
            let code = runner.run_init(&config.init_script, "restart")?;
            Ok(json!({ "ok": code == 0, "exit_code": code }))
        }
        "service_enable" => {
            let code = runner.run_init(&config.init_script, "enable")?;
            Ok(json!({ "ok": code == 0, "exit_code": code }))
        }
        "service_disable" => {
            let code = runner.run_init(&config.init_script, "disable")?;
            Ok(json!({ "ok": code == 0, "exit_code": code }))
        }

        // --- Read-only local RPC methods (drop to uid/gid 650 before invoking CLI) ---
        "core_status" => invoke_local_rpc(config, dropper, runner, "get_core_status", &json!({})),
        "remote_status" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "get_http_server_status",
            &json!({}),
        ),
        "tls_info" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "get_remote_access_certificate",
            &json!({}),
        ),
        "net_diagnostics" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "get_transparent_proxy_diagnostics",
            &json!({}),
        ),
        "list_local_networks" => {
            invoke_local_rpc(config, dropper, runner, "list_local_networks", &json!({}))
        }

        // --- Write / privileged local RPC methods ---
        "webui_launch" => {
            let raw_role = params
                .get("role")
                .and_then(Value::as_str)
                .unwrap_or("operator");
            let role = validate_openwrt_role(raw_role)?;
            invoke_local_rpc(
                config,
                dropper,
                runner,
                "issue_http_launch_code",
                &json!({ "grant": { "role": role } }),
            )
        }
        "core_start" => invoke_local_rpc(config, dropper, runner, "restart_sidecar", &json!({})),
        "core_stop" => invoke_local_rpc(config, dropper, runner, "stop_core", &json!({})),
        "core_switch" => {
            let raw_core = require_non_empty_string(params, "clash_core")?;
            let core: ClashCore = serde_json::from_value(Value::String(raw_core.to_owned()))
                .map_err(|_| RpcdError::InvalidParams {
                    reason: format!("unsupported `clash_core` value `{raw_core}`"),
                })?;
            invoke_local_rpc(
                config,
                dropper,
                runner,
                "change_clash_core",
                &json!({ "clash_core": core }),
            )
        }
        "set_remote_access" => {
            let payload = validate_set_remote_access(params)?;
            invoke_local_rpc(config, dropper, runner, "set_remote_access", &payload)
        }
        "list_tokens" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "list_remote_access_tokens",
            &json!({}),
        ),
        "create_token" => {
            let name = require_non_empty_string(params, "name")?;
            let raw_role = require_non_empty_string(params, "role")?;
            let role = validate_openwrt_role(raw_role)?;
            let expires_at_ms = match params.get("expires_at_ms") {
                None | Some(Value::Null) => None,
                Some(v) => Some(v.as_i64().ok_or_else(|| RpcdError::InvalidParams {
                    reason: "`expires_at_ms` must be an integer millisecond timestamp".to_owned(),
                })?),
            };
            let mut request = json!({
                "name": name,
                "grant": { "role": role },
            });
            if let Some(ts) = expires_at_ms {
                request["expires_at_ms"] = json!(ts);
            }
            invoke_local_rpc(
                config,
                dropper,
                runner,
                "create_remote_access_token",
                &json!({ "request": request }),
            )
        }
        "revoke_token" => {
            let id = require_non_empty_string(params, "id")?;
            invoke_local_rpc(
                config,
                dropper,
                runner,
                "revoke_remote_access_token",
                &json!({ "id": id }),
            )
        }
        "list_sessions" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "list_remote_browser_sessions",
            &json!({}),
        ),
        "revoke_session" => {
            let id = require_non_empty_string(params, "id")?;
            invoke_local_rpc(
                config,
                dropper,
                runner,
                "revoke_remote_browser_session",
                &json!({ "id": id }),
            )
        }
        "reset_tls" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "reset_remote_access_tls",
            &json!({}),
        ),
        "export_ca_pem" => invoke_local_rpc(
            config,
            dropper,
            runner,
            "get_remote_access_authority_pem",
            &json!({}),
        ),
        "clear_core_logs" => {
            invoke_local_rpc(config, dropper, runner, "clear_core_logs", &json!({}))
        }
        "net_reconcile" => {
            let patch = params
                .get("config")
                .filter(|v| v.is_object())
                .cloned()
                .ok_or_else(|| RpcdError::InvalidParams {
                    reason: "missing object `config` for net_reconcile".to_owned(),
                })?;
            invoke_local_rpc(
                config,
                dropper,
                runner,
                "patch_clash_system_config",
                &json!({ "payload": patch }),
            )
        }
        "net_cleanup" => {
            let netd = Path::new("/usr/bin/nyanpasu-netd");
            if netd.is_file() {
                let code = runner.run_init(netd, "cleanup")?;
                return Ok(
                    json!({ "ok": code == 0, "exit_code": code, "cleaned_by": "nyanpasu-netd" }),
                );
            }
            invoke_local_rpc(config, dropper, runner, "stop_core", &json!({}))
        }

        other => Err(RpcdError::UnknownMethod {
            method: other.to_owned(),
        }),
    }
}

/// Entrypoint for `/usr/libexec/rpcd/nyanpasu`.
pub fn run_main() -> std::process::ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let config = RpcdConfig::default();
    match args.get(1).map(String::as_str) {
        Some("list") => {
            println!("{}", list_methods_schema());
            std::process::ExitCode::SUCCESS
        }
        Some("call") => {
            let Some(method) = args.get(2).map(String::as_str) else {
                println!(
                    "{}",
                    json!({ "ok": false, "error": "missing rpcd method name" })
                );
                return std::process::ExitCode::FAILURE;
            };
            let result = parse_stdin_params(io::stdin()).and_then(|params| {
                dispatch_call(
                    method,
                    &params,
                    &config,
                    &OsPrivilegeDropper,
                    &OsProcessRunner,
                )
            });
            match result {
                Ok(value) => {
                    println!("{value}");
                    std::process::ExitCode::SUCCESS
                }
                Err(error) => {
                    println!("{}", json!({ "ok": false, "error": error.to_string() }));
                    std::process::ExitCode::SUCCESS
                }
            }
        }
        _ => {
            eprintln!("usage: nyanpasu-rpcd <list|call <method>>");
            std::process::ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    struct RecordingDropper {
        calls: RefCell<Vec<(u32, u32)>>,
    }

    impl RecordingDropper {
        fn new() -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
            }
        }
    }

    impl PrivilegeDropper for RecordingDropper {
        fn drop_to(&self, uid: u32, gid: u32) -> Result<(), RpcdError> {
            self.calls.borrow_mut().push((uid, gid));
            Ok(())
        }
    }

    type CliCall = (PathBuf, Vec<String>, Vec<(String, String)>, String);

    struct RecordingRunner {
        init_calls: RefCell<Vec<(PathBuf, String)>>,
        cli_calls: RefCell<Vec<CliCall>>,
        cli_stdout: String,
    }

    impl RecordingRunner {
        fn new(cli_stdout: impl Into<String>) -> Self {
            Self {
                init_calls: RefCell::new(Vec::new()),
                cli_calls: RefCell::new(Vec::new()),
                cli_stdout: cli_stdout.into(),
            }
        }
    }

    impl ProcessRunner for RecordingRunner {
        fn run_init(&self, init_script: &Path, verb: &str) -> Result<i32, RpcdError> {
            self.init_calls
                .borrow_mut()
                .push((init_script.to_path_buf(), verb.to_owned()));
            Ok(0)
        }

        fn run_cli(
            &self,
            cli_bin: &Path,
            args: &[String],
            env: &[(&str, &str)],
            stdin_json: &str,
        ) -> Result<CliOutput, RpcdError> {
            self.cli_calls.borrow_mut().push((
                cli_bin.to_path_buf(),
                args.to_vec(),
                env.iter()
                    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                    .collect(),
                stdin_json.to_owned(),
            ));
            Ok(CliOutput {
                status_code: 0,
                stdout: self.cli_stdout.clone(),
                stderr: String::new(),
            })
        }
    }

    #[test]
    fn list_schema_contains_all_acl_methods_and_no_generic_call_proxy() {
        let schema = list_methods_schema();
        let obj = schema.as_object().unwrap();
        for expected in [
            "service_status",
            "service_start",
            "service_stop",
            "service_restart",
            "service_enable",
            "service_disable",
            "core_status",
            "core_start",
            "core_stop",
            "core_switch",
            "remote_status",
            "set_remote_access",
            "tls_info",
            "reset_tls",
            "export_ca_pem",
            "webui_launch",
            "list_tokens",
            "create_token",
            "revoke_token",
            "list_sessions",
            "revoke_session",
            "list_local_networks",
            "clear_core_logs",
            "net_diagnostics",
            "net_reconcile",
            "net_cleanup",
        ] {
            assert!(obj.contains_key(expected), "missing rpcd method {expected}");
        }
        assert!(!obj.contains_key("call"));
        assert!(!obj.contains_key("rc_init"));
    }

    #[test]
    fn service_methods_hardcode_init_script_and_never_drop_privileges() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new("{}");

        let res =
            dispatch_call("service_restart", &Map::new(), &config, &dropper, &runner).unwrap();
        assert_eq!(res["ok"], true);
        assert!(dropper.calls.borrow().is_empty());
        assert_eq!(
            *runner.init_calls.borrow(),
            vec![(PathBuf::from("/etc/init.d/nyanpasu"), "restart".to_owned())]
        );
    }

    #[test]
    fn rpc_methods_drop_to_650_and_pipe_params_via_stdin_without_keyring() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner =
            RecordingRunner::new(r#"{"code":"secret-123","issued_at_ms":1,"expires_at_ms":61000}"#);

        let res = dispatch_call("webui_launch", &Map::new(), &config, &dropper, &runner).unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["result"]["code"], "secret-123");
        assert_eq!(*dropper.calls.borrow(), vec![(650, 650)]);

        let calls = runner.cli_calls.borrow();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, PathBuf::from("/usr/bin/nyanpasu-cli"));
        assert_eq!(
            calls[0].1,
            vec![
                "--endpoint",
                "/tmp/nyanpasu/run/rpc.sock",
                "--config",
                "/tmp/nyanpasu/cli.toml",
                "--transport",
                "socket",
                "--json",
                "call",
                "issue_http_launch_code",
                "--params-stdin",
            ]
        );
        assert_eq!(
            calls[0].2,
            vec![("NYANPASU_NO_KEYRING".to_owned(), "1".to_owned())]
        );
        let piped: Value = serde_json::from_str(&calls[0].3).unwrap();
        assert_eq!(piped, json!({ "grant": { "role": "operator" } }));
    }

    #[test]
    fn rejects_admin_and_owner_roles_for_webui_launch_and_create_token() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new("{}");

        for bad_role in ["admin", "owner", "anonymous", "root"] {
            let launch_params: Map<String, Value> =
                serde_json::from_value(json!({ "role": bad_role })).unwrap();
            assert!(
                dispatch_call("webui_launch", &launch_params, &config, &dropper, &runner).is_err(),
                "webui_launch must reject role {bad_role}"
            );

            let token_params: Map<String, Value> =
                serde_json::from_value(json!({ "name": "ci", "role": bad_role })).unwrap();
            assert!(
                dispatch_call("create_token", &token_params, &config, &dropper, &runner).is_err(),
                "create_token must reject role {bad_role}"
            );
        }
        assert!(dropper.calls.borrow().is_empty());
        assert!(runner.cli_calls.borrow().is_empty());
    }

    #[test]
    fn set_remote_access_enforces_https_auth_and_always_on_local_socket() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new(r#"{"kind":"committed"}"#);

        let params: Map<String, Value> = serde_json::from_value(json!({
            "enabled": true,
            "listen": "lan",
            "port": 7899,
            "serve_webui": true,
            "lan_allow": ["192.168.1.5/24", "fd00:1234::1/64"]
        }))
        .unwrap();
        dispatch_call("set_remote_access", &params, &config, &dropper, &runner).unwrap();

        let calls = runner.cli_calls.borrow();
        let piped: Value = serde_json::from_str(&calls[0].3).unwrap();
        assert_eq!(piped["config"]["http"]["tls"], "self_signed");
        assert_eq!(piped["config"]["http"]["auth"], "required");
        assert_eq!(piped["config"]["local_socket"]["enabled"], true);
        assert_eq!(
            piped["config"]["http"]["lan_allow"],
            json!(["192.168.1.0/24", "fd00:1234::/64"])
        );

        // Rejects `listen: "all"` in MVP.
        let bad: Map<String, Value> = serde_json::from_value(json!({
            "enabled": true,
            "listen": "all",
            "port": 7899,
            "lan_allow": ["192.168.1.0/24"]
        }))
        .unwrap();
        assert!(dispatch_call("set_remote_access", &bad, &config, &dropper, &runner).is_err());
    }

    #[test]
    fn rejects_unknown_methods_and_oversized_stdin() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new("{}");
        assert!(matches!(
            dispatch_call("get_app_config", &Map::new(), &config, &dropper, &runner),
            Err(RpcdError::UnknownMethod { .. })
        ));

        let oversized = vec![b' '; MAX_STDIN_BYTES + 10];
        assert!(matches!(
            parse_stdin_params(oversized.as_slice()),
            Err(RpcdError::InvalidParams { .. })
        ));
    }

    #[test]
    fn luci_acl_json_matches_rpcd_schema_and_forbids_wildcard_rc_init_or_readonly_escalation() {
        let acl_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(
            "../../openwrt/luci-app-nyanpasu/root/usr/share/rpcd/acl.d/luci-app-nyanpasu.json",
        );
        let raw = std::fs::read_to_string(&acl_path)
            .unwrap_or_else(|e| panic!("failed to read {}: {e}", acl_path.display()));
        let acl: Value = serde_json::from_str(&raw).expect("valid ACL JSON");
        let entry = &acl["luci-app-nyanpasu"];
        let schema = list_methods_schema();
        let schema_obj = schema.as_object().unwrap();

        for section in ["read", "write"] {
            let ubus = entry[section]["ubus"].as_object().unwrap();
            assert!(
                !ubus.contains_key("rc"),
                "ACL {section} must NOT grant wildcard rc.init"
            );
            let methods = ubus["nyanpasu"].as_array().unwrap();
            for m in methods {
                let name = m.as_str().unwrap();
                assert!(
                    schema_obj.contains_key(name),
                    "ACL {section} references unknown rpcd method `{name}`"
                );
            }
        }

        // Read-only ACL must never contain webui_launch, token/session lists, or write methods.
        let read_methods: Vec<&str> = entry["read"]["ubus"]["nyanpasu"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        for forbidden_in_read in [
            "webui_launch",
            "list_tokens",
            "create_token",
            "revoke_token",
            "list_sessions",
            "revoke_session",
            "service_start",
            "service_stop",
            "service_restart",
            "set_remote_access",
            "reset_tls",
            "export_ca_pem",
            "clear_core_logs",
            "core_start",
            "core_stop",
        ] {
            assert!(
                !read_methods.contains(&forbidden_in_read),
                "read ACL must NOT grant `{forbidden_in_read}`"
            );
        }
    }
}
