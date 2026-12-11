//! OpenWrt native async `rpcd` exec plugin (`/usr/libexec/rpcd/nyanpasu`).
//!
//! Invoked directly by OpenWrt `rpcd` (`uloop_process` + `ubus_defer_request`):
//! - `/usr/libexec/rpcd/nyanpasu list` prints the static ubus method signature JSON.
//! - `/usr/libexec/rpcd/nyanpasu call <method>` reads a bounded JSON object from `stdin`,
//!   validates parameters against a closed allowlist, and either:
//!   - executes a fixed `/etc/init.d/nyanpasu <verb>` action (zero wildcard `rc.init`, zero `/bin/sh`),
//!   - or drops privileges in-place (`setgroups(0)` + `setgid(650)` + `setuid(650)`) and talks
//!     directly to `/tmp/nyanpasu/run/rpc.sock` using synchronous `UnixStream` +
//!     `nyanpasu-rpc-wire` framing (zero Tokio runtime, zero subprocess spawns).
//!
//! For the LuCI-embedded fullscreen UI (`write` ACL only), five scalar-schema methods bridge
//! arbitrary allowed RPCs with bidirectional UTF-8 + Base64 chunking and `rpc_describe`
//! post-filtering against [`crate::luci_policy::OPENWRT_LUCI_RPC_COMMANDS`].

use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64_STANDARD};
use ipnet::IpNet;
use nyanpasu_config::application::{
    ClashCore, HttpAccessConfig, HttpAuthentication, HttpListen, HttpTls, LocalSocketAccessConfig,
    RemoteAccessConfig,
};
use nyanpasu_rpc_protocol::RpcError;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest as _, Sha256};
use snafu::Snafu;

use crate::{
    diagnostics::{BundleBuilder, tail_lines},
    luci_policy::is_luci_rpc_command_allowed,
    rpcd_client::{LocalRpcError, LocalRpcTransport, UnixSocketLocalRpcClient},
};

/// Hard upper bound on `stdin` accepted from `rpcd` (64 KiB).
pub const MAX_STDIN_BYTES: usize = 64 * 1024;

/// Maximum serialized UTF-8 JSON response returned inline in `rpc_call` / `rpc_chunk_commit` (512 KiB).
pub const INLINE_RESPONSE_LIMIT: usize = 512 * 1024;

/// Maximum single upload or chunked response blob size (4 MiB, matching `MAX_FRAME_LEN`).
pub const MAX_BLOB_BYTES: usize = 4 * 1024 * 1024;

/// Maximum raw bytes returned in a single `rpc_response_read` call (384 KiB -> ~512 KiB Base64).
pub const MAX_RESPONSE_READ_BYTES: usize = 384 * 1024;

/// Maximum concurrent active blob sessions (uploads + responses) under `blob_dir`.
pub const MAX_CONCURRENT_BLOBS: usize = 8;

/// Maximum aggregate disk usage across all files in `blob_dir` (16 MiB tmpfs cap).
pub const MAX_BLOB_DIR_BYTES: u64 = 16 * 1024 * 1024;

/// Unified TTL in seconds for both upload and response blobs under `blob_dir`.
pub const BLOB_TTL_SECS: u64 = 60;

/// Fixed numeric UID/GID reserved in `openwrt/nyanpasu/Makefile` (`USERID:=nyanpasu=650:nyanpasu=650`).
pub const DEFAULT_NYANPASU_UID: u32 = 650;
pub const DEFAULT_NYANPASU_GID: u32 = 650;

/// Default tmpfs directory for chunked request/response blobs owned by `nyanpasu:nyanpasu` (`0700`).
pub const DEFAULT_BLOB_DIR: &str = "/tmp/nyanpasu/run/luci-blobs";

const ANONYMOUS_LOCAL_SESSION_TAG: &str = "anonymous-local";
const RANDOM_ID_HEX_LEN: usize = 32;

/// Runtime paths and privilege target for the `rpcd` plugin.
#[derive(Debug, Clone)]
pub struct RpcdConfig {
    pub init_script: PathBuf,
    pub socket_path: PathBuf,
    pub blob_dir: PathBuf,
    pub geodata_dir: PathBuf,
    pub webui_dir: PathBuf,
    pub core_bin: PathBuf,
    pub server_bin: PathBuf,
    /// Privileged helper from the optional `nyanpasu-tproxy` package.
    pub netd_bin: PathBuf,
    pub release_file: PathBuf,
    pub target_uid: u32,
    pub target_gid: u32,
}

impl Default for RpcdConfig {
    fn default() -> Self {
        Self {
            init_script: PathBuf::from("/etc/init.d/nyanpasu"),
            socket_path: PathBuf::from("/tmp/nyanpasu/run/rpc.sock"),
            blob_dir: PathBuf::from(DEFAULT_BLOB_DIR),
            geodata_dir: PathBuf::from("/usr/share/nyanpasu/geodata"),
            webui_dir: PathBuf::from("/usr/share/nyanpasu/webui"),
            core_bin: PathBuf::from("/usr/bin/mihomo"),
            server_bin: PathBuf::from("/usr/bin/nyanpasu-server"),
            netd_bin: PathBuf::from("/usr/bin/nyanpasu-netd"),
            release_file: PathBuf::from("/etc/openwrt_release"),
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

/// Process execution abstraction for `/etc/init.d/nyanpasu` and `/usr/bin/nyanpasu-netd`.
pub trait ProcessRunner {
    fn run_init(&self, init_script: &Path, verb: &str) -> Result<i32, RpcdError>;

    /// Runs `program args` directly (no shell) and returns `(exit code, stdout + stderr)`, bounded
    /// by [`CAPTURE_MAX_BYTES`] and [`CAPTURE_TIMEOUT`]. Used only by `diagnostics_bundle`.
    fn capture(&self, program: &Path, args: &[&str]) -> Result<(i32, String), RpcdError>;
}

/// Per-command output cap for [`ProcessRunner::capture`].
pub const CAPTURE_MAX_BYTES: u64 = 256 * 1024;
/// Per-command wall-clock limit for [`ProcessRunner::capture`].
pub const CAPTURE_TIMEOUT: Duration = Duration::from_secs(5);

fn read_capped(reader: Option<impl Read>) -> Vec<u8> {
    let mut buf = Vec::new();
    if let Some(mut reader) = reader {
        let _ = (&mut reader).take(CAPTURE_MAX_BYTES).read_to_end(&mut buf);
        // Keep draining so a chatty child is not blocked on a full pipe.
        let _ = io::copy(&mut reader, &mut io::sink());
    }
    buf
}

/// Production Unix privilege dropper: `setgroups(0)` + `setgid(gid)` + `setuid(uid)` + verify.
#[derive(Debug, Default, Clone, Copy)]
pub struct OsPrivilegeDropper;

impl PrivilegeDropper for OsPrivilegeDropper {
    #[cfg(unix)]
    fn drop_to(&self, uid: u32, gid: u32) -> Result<(), RpcdError> {
        // SAFETY: `geteuid`/`getegid`/`setgroups`/`setgid`/`setuid` are standard POSIX/Linux
        // syscalls called in-place in a single-threaded short-lived `rpcd` exec process before
        // touching tmpfs blobs or connecting to the local Unix socket.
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

    fn capture(&self, program: &Path, args: &[&str]) -> Result<(i32, String), RpcdError> {
        let mut child = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| RpcdError::CommandFailed {
                reason: format!("failed to execute {}: {error}", program.display()),
            })?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let out_reader = thread::spawn(move || read_capped(stdout));
        let err_reader = thread::spawn(move || read_capped(stderr));
        let deadline = Instant::now() + CAPTURE_TIMEOUT;
        let code = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status.code().unwrap_or(1)),
                Ok(None) if Instant::now() >= deadline => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                Ok(None) => thread::sleep(Duration::from_millis(20)),
                Err(error) => {
                    return Err(RpcdError::CommandFailed {
                        reason: format!("failed to wait for {}: {error}", program.display()),
                    });
                }
            }
        };
        let mut text = String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).into_owned();
        text.push_str(&String::from_utf8_lossy(
            &err_reader.join().unwrap_or_default(),
        ));
        code.map(|code| (code, text))
            .ok_or_else(|| RpcdError::CommandFailed {
                reason: format!("{} timed out after {CAPTURE_TIMEOUT:?}", program.display()),
            })
    }
}

/// Returns the static `rpcd list` signature object registered on the `nyanpasu` ubus object.
#[must_use]
pub fn list_methods_schema() -> Value {
    json!({
        // Read-only methods (granted to `read` ACL; NEVER includes `rpc_call`)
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
        "net_cleanup": {},
        "diagnostics_bundle": {},
        // LuCI embedded UI RPC bridge (granted ONLY to `write` ACL; scalar top-level schema)
        "rpc_call": {
            "method": "string",
            "params_json": "string"
        },
        "rpc_chunk_begin": {
            "method": "string",
            "total_bytes": 0
        },
        "rpc_chunk_append": {
            "upload_id": "string",
            "seq": 0,
            "data_b64": "string"
        },
        "rpc_chunk_commit": {
            "upload_id": "string"
        },
        "rpc_response_read": {
            "response_id": "string",
            "offset": 0,
            "length": 0
        }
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

fn require_u64(params: &Map<String, Value>, field: &str) -> Result<u64, RpcdError> {
    params
        .get(field)
        .and_then(Value::as_u64)
        .ok_or_else(|| RpcdError::InvalidParams {
            reason: format!("missing non-negative integer `{field}`"),
        })
}

/// Computes a non-secret 128-bit session ownership tag from `ubus_rpc_session` (if present).
/// The raw `ubus_rpc_session` is never logged, returned, or forwarded to `nyanpasu-server`.
fn session_tag_from_params(params: &Map<String, Value>) -> String {
    match params
        .get("ubus_rpc_session")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(sid) => {
            let digest = Sha256::digest(sid.as_bytes());
            hex::encode(&digest[..16])
        }
        None => ANONYMOUS_LOCAL_SESSION_TAG.to_owned(),
    }
}

fn generate_random_hex_128() -> Result<String, RpcdError> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|error| RpcdError::CommandFailed {
        reason: format!("CSPRNG failed: {error}"),
    })?;
    Ok(hex::encode(bytes))
}

fn validate_blob_id(id: &str, prefix: &str, session_tag: &str) -> Result<(), RpcdError> {
    let expected_prefix = format!("{prefix}-{session_tag}-");
    let Some(suffix) = id.strip_prefix(&expected_prefix) else {
        return Err(RpcdError::InvalidParams {
            reason: "blob identifier is invalid or does not belong to this session".to_owned(),
        });
    };
    if suffix.len() != RANDOM_ID_HEX_LEN
        || !suffix
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(RpcdError::InvalidParams {
            reason: "malformed blob identifier".to_owned(),
        });
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
struct UploadMeta {
    method: String,
    total_bytes: usize,
    received_bytes: usize,
    next_seq: u64,
}

#[derive(Debug, Clone, Copy)]
struct BlobDirUsage {
    active_blobs: usize,
    total_bytes: u64,
}

fn ensure_blob_dir(dir: &Path) -> Result<(), RpcdError> {
    if let Ok(meta) = fs::symlink_metadata(dir) {
        if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
            return Err(RpcdError::CommandFailed {
                reason: "blob directory is not a regular directory".to_owned(),
            });
        }
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt as _;
            fs::DirBuilder::new()
                .recursive(true)
                .mode(0o700)
                .create(dir)
                .map_err(|error| RpcdError::CommandFailed {
                    reason: format!("failed to create blob directory: {error}"),
                })?;
        }
        #[cfg(not(unix))]
        {
            fs::create_dir_all(dir).map_err(|error| RpcdError::CommandFailed {
                reason: format!("failed to create blob directory: {error}"),
            })?;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|error| {
            RpcdError::CommandFailed {
                reason: format!("failed to harden blob directory permissions: {error}"),
            }
        })?;
    }
    Ok(())
}

/// Cleans expired upload/response blobs (unified 60s TTL) and measures remaining dir usage.
fn gc_and_measure_blob_dir(dir: &Path, now: SystemTime) -> Result<BlobDirUsage, RpcdError> {
    let ttl = Duration::from_secs(BLOB_TTL_SECS);
    let entries = fs::read_dir(dir).map_err(|error| RpcdError::CommandFailed {
        reason: format!("failed to read blob directory: {error}"),
    })?;
    let mut active_blobs = 0usize;
    let mut total_bytes = 0u64;
    for entry in entries {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() {
            continue;
        }
        let expired = meta
            .modified()
            .ok()
            .and_then(|mtime| now.duration_since(mtime).ok())
            .is_some_and(|age| age >= ttl);
        if expired {
            let _ = fs::remove_file(&path);
            continue;
        }
        total_bytes = total_bytes.saturating_add(meta.len());
        if let Some(name) = path.file_name().and_then(|n| n.to_str())
            && ((name.starts_with("req-") && name.ends_with(".meta"))
                || (name.starts_with("res-") && name.ends_with(".bin")))
        {
            active_blobs += 1;
        }
    }
    Ok(BlobDirUsage {
        active_blobs,
        total_bytes,
    })
}

fn create_exclusive_blob_file(path: &Path) -> Result<File, RpcdError> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    opts.open(path).map_err(|error| RpcdError::CommandFailed {
        reason: format!("failed to create blob file: {error}"),
    })
}

fn open_existing_blob_rw(path: &Path) -> Result<File, RpcdError> {
    let mut opts = OpenOptions::new();
    opts.read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    opts.open(path).map_err(|error| RpcdError::InvalidParams {
        reason: format!("blob not found or expired: {error}"),
    })
}

fn open_existing_blob_ro(path: &Path) -> Result<File, RpcdError> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        opts.custom_flags(libc::O_NOFOLLOW);
    }
    opts.open(path).map_err(|error| RpcdError::InvalidParams {
        reason: format!("response blob not found or expired: {error}"),
    })
}

#[cfg(unix)]
fn lock_exclusive(file: &File) -> Result<(), RpcdError> {
    use std::os::unix::io::AsRawFd as _;
    // SAFETY: `file.as_raw_fd()` is a live open file descriptor owned by `file`.
    let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) };
    if rc != 0 {
        return Err(RpcdError::CommandFailed {
            reason: format!("flock failed: {}", io::Error::last_os_error()),
        });
    }
    Ok(())
}

#[cfg(not(unix))]
fn lock_exclusive(_file: &File) -> Result<(), RpcdError> {
    Ok(())
}

fn upload_paths(blob_dir: &Path, upload_id: &str) -> (PathBuf, PathBuf) {
    (
        blob_dir.join(format!("{upload_id}.meta")),
        blob_dir.join(format!("{upload_id}.bin")),
    )
}

fn response_path(blob_dir: &Path, response_id: &str) -> PathBuf {
    blob_dir.join(format!("{response_id}.bin"))
}

fn cleanup_upload_files(meta_path: &Path, bin_path: &Path) {
    let _ = fs::remove_file(meta_path);
    let _ = fs::remove_file(bin_path);
}

fn unsupported_rpc_envelope(method: &str) -> Result<Value, RpcdError> {
    let error = RpcError::unsupported(method);
    let rpc_error_json = serde_json::to_string(&error).map_err(|err| RpcdError::CommandFailed {
        reason: format!("failed to serialize unsupported RpcError: {err}"),
    })?;
    Ok(json!({
        "ok": false,
        "rpc_error_json": rpc_error_json,
    }))
}

/// Post-filters `rpc_describe` results so every command outside `OPENWRT_LUCI_RPC_COMMANDS`
/// reports `allowed: false`, keeping frontend capability gating 100% aligned with `rpcd`.
fn post_filter_rpc_describe(value: &mut Value) {
    if let Some(commands) = value.get_mut("commands").and_then(Value::as_array_mut) {
        for entry in commands {
            let allowed = entry
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(is_luci_rpc_command_allowed);
            if !allowed && let Some(obj) = entry.as_object_mut() {
                obj.insert("allowed".to_owned(), Value::Bool(false));
            }
        }
    }
}

/// Executes an already-authorized LuCI RPC call after privileges have been dropped, applying
/// `rpc_describe` post-filtering and large-response tmpfs chunking (> 512 KiB).
fn execute_luci_rpc_call(
    config: &RpcdConfig,
    rpc: &dyn LocalRpcTransport,
    session_tag: &str,
    method: &str,
    params: Value,
) -> Result<Value, RpcdError> {
    match rpc.call(&config.socket_path, method, params) {
        Ok(mut value) => {
            if method == "rpc_describe" {
                post_filter_rpc_describe(&mut value);
            }
            let result_json =
                serde_json::to_string(&value).map_err(|error| RpcdError::CommandFailed {
                    reason: format!("failed to serialize RPC result: {error}"),
                })?;
            if result_json.len() <= INLINE_RESPONSE_LIMIT {
                return Ok(json!({
                    "ok": true,
                    "result_json": result_json,
                }));
            }
            if result_json.len() > MAX_BLOB_BYTES {
                return Ok(json!({
                    "ok": false,
                    "transport_error": format!(
                        "RPC response size {} exceeds {} byte limit",
                        result_json.len(),
                        MAX_BLOB_BYTES
                    ),
                }));
            }
            ensure_blob_dir(&config.blob_dir)?;
            let usage = gc_and_measure_blob_dir(&config.blob_dir, SystemTime::now())?;
            if usage.active_blobs >= MAX_CONCURRENT_BLOBS {
                return Ok(json!({
                    "ok": false,
                    "transport_error": "too many concurrent chunked RPC blobs in progress",
                }));
            }
            if usage.total_bytes.saturating_add(result_json.len() as u64) > MAX_BLOB_DIR_BYTES {
                return Ok(json!({
                    "ok": false,
                    "transport_error": "chunked RPC blob storage limit exceeded",
                }));
            }
            let response_id = format!("res-{session_tag}-{}", generate_random_hex_128()?);
            let path = response_path(&config.blob_dir, &response_id);
            let mut file = create_exclusive_blob_file(&path)?;
            if let Err(error) = file.write_all(result_json.as_bytes()) {
                let _ = fs::remove_file(&path);
                return Err(RpcdError::CommandFailed {
                    reason: format!("failed to write chunked response blob: {error}"),
                });
            }
            Ok(json!({
                "ok": true,
                "response_id": response_id,
                "total_bytes": result_json.len(),
            }))
        }
        Err(LocalRpcError::Rpc { error }) => {
            let rpc_error_json =
                serde_json::to_string(&error).map_err(|err| RpcdError::CommandFailed {
                    reason: format!("failed to serialize RpcError: {err}"),
                })?;
            Ok(json!({
                "ok": false,
                "rpc_error_json": rpc_error_json,
            }))
        }
        Err(err @ LocalRpcError::Timeout { .. }) => Ok(json!({
            "ok": false,
            "timeout": true,
            "transport_error": err.to_string(),
        })),
        Err(err) => Ok(json!({
            "ok": false,
            "transport_error": err.to_string(),
        })),
    }
}

fn parse_rpc_params_json(raw: &str) -> Result<Value, RpcdError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    let parsed: Value =
        serde_json::from_str(trimmed).map_err(|error| RpcdError::InvalidParams {
            reason: format!("invalid `params_json`: {error}"),
        })?;
    match parsed {
        Value::Object(_) => Ok(parsed),
        Value::Null => Ok(Value::Object(Map::new())),
        _ => Err(RpcdError::InvalidParams {
            reason: "`params_json` must decode to a JSON object".to_owned(),
        }),
    }
}

fn handle_rpc_call(
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    rpc: &dyn LocalRpcTransport,
) -> Result<Value, RpcdError> {
    let method = require_non_empty_string(params, "method")?;
    if !is_luci_rpc_command_allowed(method) {
        return unsupported_rpc_envelope(method);
    }
    let params_json = params
        .get("params_json")
        .and_then(Value::as_str)
        .unwrap_or("{}");
    let rpc_params = parse_rpc_params_json(params_json)?;
    let session_tag = session_tag_from_params(params);

    // Drop privileges FIRST before touching tmpfs blobs or connecting to rpc.sock.
    dropper.drop_to(config.target_uid, config.target_gid)?;

    execute_luci_rpc_call(config, rpc, &session_tag, method, rpc_params)
}

fn handle_rpc_chunk_begin(
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
) -> Result<Value, RpcdError> {
    let method = require_non_empty_string(params, "method")?;
    if !is_luci_rpc_command_allowed(method) {
        return unsupported_rpc_envelope(method);
    }
    let total_bytes_u64 = require_u64(params, "total_bytes")?;
    let total_bytes = usize::try_from(total_bytes_u64)
        .ok()
        .filter(|&n| (1..=MAX_BLOB_BYTES).contains(&n))
        .ok_or_else(|| RpcdError::InvalidParams {
            reason: format!("`total_bytes` must be between 1 and {MAX_BLOB_BYTES}"),
        })?;
    let session_tag = session_tag_from_params(params);

    // Drop privileges FIRST before touching tmpfs blob directory.
    dropper.drop_to(config.target_uid, config.target_gid)?;

    ensure_blob_dir(&config.blob_dir)?;
    let usage = gc_and_measure_blob_dir(&config.blob_dir, SystemTime::now())?;
    if usage.active_blobs >= MAX_CONCURRENT_BLOBS {
        return Err(RpcdError::CommandFailed {
            reason: "too many concurrent chunked uploads in progress".to_owned(),
        });
    }
    if usage.total_bytes.saturating_add(total_bytes as u64) > MAX_BLOB_DIR_BYTES {
        return Err(RpcdError::CommandFailed {
            reason: "chunked RPC blob storage limit exceeded".to_owned(),
        });
    }

    let upload_id = format!("req-{session_tag}-{}", generate_random_hex_128()?);
    let (meta_path, bin_path) = upload_paths(&config.blob_dir, &upload_id);
    let _bin_file = create_exclusive_blob_file(&bin_path)?;
    let mut meta_file = match create_exclusive_blob_file(&meta_path) {
        Ok(file) => file,
        Err(error) => {
            let _ = fs::remove_file(&bin_path);
            return Err(error);
        }
    };
    let meta = UploadMeta {
        method: method.to_owned(),
        total_bytes,
        received_bytes: 0,
        next_seq: 0,
    };
    let meta_bytes = serde_json::to_vec(&meta).map_err(|error| RpcdError::CommandFailed {
        reason: format!("failed to serialize upload metadata: {error}"),
    })?;
    if let Err(error) = meta_file.write_all(&meta_bytes) {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::CommandFailed {
            reason: format!("failed to write upload metadata: {error}"),
        });
    }
    Ok(json!({
        "ok": true,
        "upload_id": upload_id,
    }))
}

fn handle_rpc_chunk_append(
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
) -> Result<Value, RpcdError> {
    let upload_id = require_non_empty_string(params, "upload_id")?;
    let seq = require_u64(params, "seq")?;
    let data_b64 = require_non_empty_string(params, "data_b64")?;
    let session_tag = session_tag_from_params(params);
    validate_blob_id(upload_id, "req", &session_tag)?;

    let chunk = BASE64_STANDARD
        .decode(data_b64)
        .map_err(|error| RpcdError::InvalidParams {
            reason: format!("invalid base64 in `data_b64`: {error}"),
        })?;
    if chunk.is_empty() {
        return Err(RpcdError::InvalidParams {
            reason: "`data_b64` decoded to zero bytes".to_owned(),
        });
    }

    // Drop privileges FIRST before touching tmpfs blob directory.
    dropper.drop_to(config.target_uid, config.target_gid)?;

    ensure_blob_dir(&config.blob_dir)?;
    let usage = gc_and_measure_blob_dir(&config.blob_dir, SystemTime::now())?;

    let (meta_path, bin_path) = upload_paths(&config.blob_dir, upload_id);
    let mut meta_file = open_existing_blob_rw(&meta_path)?;
    lock_exclusive(&meta_file)?;

    let mut meta_raw = Vec::new();
    meta_file
        .read_to_end(&mut meta_raw)
        .map_err(|error| RpcdError::CommandFailed {
            reason: format!("failed to read upload metadata: {error}"),
        })?;
    let mut meta: UploadMeta = match serde_json::from_slice(&meta_raw) {
        Ok(meta) => meta,
        Err(error) => {
            cleanup_upload_files(&meta_path, &bin_path);
            return Err(RpcdError::CommandFailed {
                reason: format!("corrupt upload metadata: {error}"),
            });
        }
    };

    if seq != meta.next_seq {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::InvalidParams {
            reason: format!(
                "out-of-order chunk sequence: expected {}, got {seq}",
                meta.next_seq
            ),
        });
    }
    let Some(new_received) = meta.received_bytes.checked_add(chunk.len()) else {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::InvalidParams {
            reason: "upload byte count overflow".to_owned(),
        });
    };
    if new_received > meta.total_bytes || new_received > MAX_BLOB_BYTES {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::InvalidParams {
            reason: "chunk exceeds declared `total_bytes` or 4 MiB cap".to_owned(),
        });
    }
    if usage.total_bytes.saturating_add(chunk.len() as u64) > MAX_BLOB_DIR_BYTES {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::CommandFailed {
            reason: "chunked RPC blob storage limit exceeded".to_owned(),
        });
    }

    let mut bin_file = match open_existing_blob_rw(&bin_path) {
        Ok(file) => file,
        Err(error) => {
            cleanup_upload_files(&meta_path, &bin_path);
            return Err(error);
        }
    };
    if let Err(error) = bin_file
        .seek(SeekFrom::Start(meta.received_bytes as u64))
        .and_then(|_| bin_file.write_all(&chunk))
    {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::CommandFailed {
            reason: format!("failed to append chunk bytes: {error}"),
        });
    }

    meta.received_bytes = new_received;
    meta.next_seq = meta.next_seq.saturating_add(1);
    let updated = serde_json::to_vec(&meta).map_err(|error| RpcdError::CommandFailed {
        reason: format!("failed to serialize updated upload metadata: {error}"),
    })?;
    if let Err(error) = meta_file
        .seek(SeekFrom::Start(0))
        .and_then(|_| meta_file.set_len(0))
        .and_then(|_| meta_file.write_all(&updated))
    {
        cleanup_upload_files(&meta_path, &bin_path);
        return Err(RpcdError::CommandFailed {
            reason: format!("failed to update upload metadata: {error}"),
        });
    }

    Ok(json!({
        "ok": true,
        "received_bytes": meta.received_bytes,
        "next_seq": meta.next_seq,
    }))
}

fn handle_rpc_chunk_commit(
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    rpc: &dyn LocalRpcTransport,
) -> Result<Value, RpcdError> {
    let upload_id = require_non_empty_string(params, "upload_id")?;
    let session_tag = session_tag_from_params(params);
    validate_blob_id(upload_id, "req", &session_tag)?;

    // Drop privileges FIRST before touching tmpfs blobs or connecting to rpc.sock.
    dropper.drop_to(config.target_uid, config.target_gid)?;

    ensure_blob_dir(&config.blob_dir)?;
    let _ = gc_and_measure_blob_dir(&config.blob_dir, SystemTime::now())?;

    let (meta_path, bin_path) = upload_paths(&config.blob_dir, upload_id);
    let mut meta_file = open_existing_blob_rw(&meta_path)?;
    lock_exclusive(&meta_file)?;

    let read_result = (|| -> Result<(UploadMeta, Vec<u8>), RpcdError> {
        let mut meta_raw = Vec::new();
        meta_file
            .read_to_end(&mut meta_raw)
            .map_err(|error| RpcdError::CommandFailed {
                reason: format!("failed to read upload metadata: {error}"),
            })?;
        let meta: UploadMeta =
            serde_json::from_slice(&meta_raw).map_err(|error| RpcdError::CommandFailed {
                reason: format!("corrupt upload metadata: {error}"),
            })?;
        let bin_file = open_existing_blob_ro(&bin_path)?;
        let mut payload = Vec::with_capacity(meta.total_bytes.min(MAX_BLOB_BYTES));
        bin_file
            .take((MAX_BLOB_BYTES as u64) + 1)
            .read_to_end(&mut payload)
            .map_err(|error| RpcdError::CommandFailed {
                reason: format!("failed to read uploaded payload: {error}"),
            })?;
        Ok((meta, payload))
    })();

    // Unlink upload files immediately regardless of success or error.
    cleanup_upload_files(&meta_path, &bin_path);
    drop(meta_file);

    let (meta, payload) = read_result?;
    if payload.len() != meta.total_bytes || meta.received_bytes != meta.total_bytes {
        return Err(RpcdError::InvalidParams {
            reason: format!(
                "incomplete upload: received {} of {} bytes",
                payload.len(),
                meta.total_bytes
            ),
        });
    }
    if !is_luci_rpc_command_allowed(&meta.method) {
        return unsupported_rpc_envelope(&meta.method);
    }
    let text = std::str::from_utf8(&payload).map_err(|_| RpcdError::InvalidParams {
        reason: "uploaded payload is not valid UTF-8".to_owned(),
    })?;
    let rpc_params = parse_rpc_params_json(text)?;

    execute_luci_rpc_call(config, rpc, &session_tag, &meta.method, rpc_params)
}

fn handle_rpc_response_read(
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
) -> Result<Value, RpcdError> {
    let response_id = require_non_empty_string(params, "response_id")?;
    let offset = require_u64(params, "offset")?;
    let length_u64 = require_u64(params, "length")?;
    let length = usize::try_from(length_u64)
        .ok()
        .filter(|&n| (1..=MAX_RESPONSE_READ_BYTES).contains(&n))
        .ok_or_else(|| RpcdError::InvalidParams {
            reason: format!("`length` must be between 1 and {MAX_RESPONSE_READ_BYTES}"),
        })?;
    let session_tag = session_tag_from_params(params);
    validate_blob_id(response_id, "res", &session_tag)?;

    // Drop privileges FIRST before touching tmpfs blob directory.
    dropper.drop_to(config.target_uid, config.target_gid)?;

    ensure_blob_dir(&config.blob_dir)?;
    let _ = gc_and_measure_blob_dir(&config.blob_dir, SystemTime::now())?;

    let path = response_path(&config.blob_dir, response_id);
    let mut file = open_existing_blob_ro(&path)?;
    let total_bytes = file
        .metadata()
        .map_err(|error| RpcdError::CommandFailed {
            reason: format!("failed to stat response blob: {error}"),
        })?
        .len();
    if offset > total_bytes {
        let _ = fs::remove_file(&path);
        return Err(RpcdError::InvalidParams {
            reason: format!("offset {offset} exceeds response length {total_bytes}"),
        });
    }
    file.seek(SeekFrom::Start(offset))
        .map_err(|error| RpcdError::CommandFailed {
            reason: format!("failed to seek response blob: {error}"),
        })?;
    let to_read = usize::try_from(total_bytes - offset)
        .unwrap_or(usize::MAX)
        .min(length);
    let mut buf = vec![0u8; to_read];
    if let Err(error) = file.read_exact(&mut buf) {
        let _ = fs::remove_file(&path);
        return Err(RpcdError::CommandFailed {
            reason: format!("failed to read response blob: {error}"),
        });
    }
    let next_offset = offset + (buf.len() as u64);
    let eof = next_offset >= total_bytes;
    drop(file);
    if eof {
        let _ = fs::remove_file(&path);
    }

    Ok(json!({
        "ok": true,
        "data_b64": BASE64_STANDARD.encode(&buf),
        "offset": offset,
        "bytes_read": buf.len(),
        "total_bytes": total_bytes,
        "eof": eof,
    }))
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

/// Invokes a local RPC over the synchronous Unix socket transport for validated legacy wrappers,
/// preserving the `{ "ok": true, "result": <value> }` wire shape expected by existing LuCI views.
fn invoke_legacy_local_rpc(
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    rpc: &dyn LocalRpcTransport,
    rpc_method: &str,
    rpc_params: Value,
) -> Result<Value, RpcdError> {
    dropper.drop_to(config.target_uid, config.target_gid)?;
    match rpc.call(&config.socket_path, rpc_method, rpc_params) {
        Ok(value) => Ok(json!({ "ok": true, "result": value })),
        Err(LocalRpcError::Rpc { error }) => {
            let message = error
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| error.to_string());
            Err(RpcdError::CommandFailed { reason: message })
        }
        Err(error) => Err(RpcdError::CommandFailed {
            reason: error.to_string(),
        }),
    }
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

fn capture_text(runner: &dyn ProcessRunner, program: &str, args: &[&str]) -> String {
    match runner.capture(Path::new(program), args) {
        Ok((0, output)) => output,
        Ok((code, output)) => format!("(exit {code})\n{output}"),
        Err(error) => format!("(unavailable: {error})"),
    }
}

fn keep_lines_containing(text: &str, needles: &[&str]) -> String {
    text.lines()
        .filter(|line| {
            let lower = line.to_ascii_lowercase();
            needles.iter().any(|needle| lower.contains(needle))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn pretty_rpc(rpc: &dyn LocalRpcTransport, config: &RpcdConfig, method: &str) -> String {
    match rpc.call(&config.socket_path, method, json!({})) {
        Ok(value) => serde_json::to_string_pretty(&value).unwrap_or_default(),
        Err(error) => format!("(unavailable: {error})"),
    }
}

fn core_log_tail(rpc: &dyn LocalRpcTransport, config: &RpcdConfig) -> String {
    let query = json!({ "query": {
        "direction": "latest", "cursor": null, "level": null, "keyword": "", "limit": 200
    }});
    let page = match rpc.call(&config.socket_path, "query_core_logs", query) {
        Ok(page) => page,
        Err(error) => return format!("(unavailable: {error})"),
    };
    let mut rows: Vec<(i64, String)> = page["rows"]
        .as_array()
        .map(|rows| {
            rows.iter()
                .map(|row| {
                    let record = &row["record"];
                    let received = record["received_at"].as_i64().unwrap_or(0);
                    let line = format!(
                        "{} [{}] {}",
                        record["time"].as_str().unwrap_or("-"),
                        record["type"].as_str().unwrap_or("-"),
                        record["payload"].as_str().unwrap_or("")
                    );
                    (received, line)
                })
                .collect()
        })
        .unwrap_or_default();
    rows.sort_by_key(|(received, _)| *received);
    rows.into_iter()
        .map(|(_, line)| line)
        .collect::<Vec<_>>()
        .join("\n")
}

/// Builds the redacted diagnostics text. Root-only facts are read first; privileges are then
/// dropped to the service user before anything is asked of `nyanpasu-server` or the core binary.
fn handle_diagnostics_bundle(
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    runner: &dyn ProcessRunner,
    rpc: &dyn LocalRpcTransport,
) -> Result<Value, RpcdError> {
    // --- Phase 1: still root (rpcd exec), no connection to the server ---
    let service = dispatch_call("service_status", &Map::new(), config, dropper, runner, rpc)
        .map(|v| serde_json::to_string_pretty(&v).unwrap_or_default())
        .unwrap_or_else(|error| format!("(unavailable: {error})"));
    let release = fs::read_to_string(&config.release_file)
        .unwrap_or_else(|error| format!("(unavailable: {error})"));
    let uname = capture_text(runner, "/bin/uname", &["-srm"]);
    let mut packages = capture_text(runner, "/usr/bin/apk", &["list", "-I"]);
    if packages.starts_with('(') {
        packages = capture_text(runner, "/bin/opkg", &["list-installed"]);
    }
    if !packages.starts_with('(') {
        packages = keep_lines_containing(&packages, &["nyanpasu", "mihomo"]);
    }
    let uci = capture_text(runner, "/sbin/uci", &["show", "nyanpasu"]);
    let configured_core = capture_text(
        runner,
        "/sbin/uci",
        &["-q", "get", "nyanpasu.main.core_bin"],
    );
    let core_bin = Some(configured_core.trim())
        .filter(|path| path.starts_with('/') && !path.contains('\n'))
        .map_or_else(|| config.core_bin.clone(), PathBuf::from);
    let netd = if config.netd_bin.is_file() {
        capture_text(runner, &config.netd_bin.to_string_lossy(), &["diagnostics"])
    } else {
        "(not installed: nyanpasu-tproxy package is absent)".to_owned()
    };
    let syslog = capture_text(runner, "/sbin/logread", &["-l", "2000"]);
    let syslog = tail_lines(
        &keep_lines_containing(&syslog, &["nyanpasu", "mihomo", "fw4", "firewall"]),
        200,
        32 * 1024,
    );

    // --- Phase 2: service user (650) ---
    dropper.drop_to(config.target_uid, config.target_gid)?;
    let server_version = capture_text(runner, &config.server_bin.to_string_lossy(), &["--version"]);
    let core_version = capture_text(runner, &core_bin.to_string_lossy(), &["-v"]);
    let core_status = pretty_rpc(rpc, config, "get_core_status_summary");
    let core_log_status = pretty_rpc(rpc, config, "get_core_log_status_summary");
    let core_logs = tail_lines(&core_log_tail(rpc, config), 200, 32 * 1024);

    let generated = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let mut bundle = BundleBuilder::new(&format!(
        "Clash Nyanpasu diagnostics bundle (format 1)\nGenerated (unix seconds): {generated}\n\
         Redacted: URLs, secrets, tokens, passwords, private keys. Core logs may still contain domain names."
    ));
    bundle.section(
        "OpenWrt release",
        &config.release_file.to_string_lossy(),
        &release,
    );
    bundle.section("Kernel", "uname -srm", &uname);
    bundle.section("Packages", "apk list -I / opkg list-installed", &packages);
    bundle.section(
        "Service",
        "rpcd service_status (init.d running/enabled)",
        &service,
    );
    bundle.section(
        "Server version",
        "nyanpasu-server --version (uid 650)",
        &server_version,
    );
    bundle.section("Core version", "<core_bin> -v (uid 650)", &core_version);
    bundle.section(
        "Core status",
        "nyanpasu-server RPC get_core_status_summary",
        &core_status,
    );
    bundle.section("UCI nyanpasu", "uci show nyanpasu (root)", &uci);
    bundle.section(
        "Transparent proxy (conflicts, nft, ip rule, routes)",
        "nyanpasu-netd diagnostics (root)",
        &netd,
    );
    bundle.section(
        "System log (relevant lines)",
        "logread (root), filtered",
        &syslog,
    );
    bundle.section(
        "Core log status",
        "nyanpasu-server RPC get_core_log_status_summary",
        &core_log_status,
    );
    bundle.section(
        "Core log tail",
        "nyanpasu-server RPC query_core_logs (latest 200)",
        &core_logs,
    );
    let (text, truncated) = bundle.finish();
    Ok(json!({
        "ok": true,
        "filename": format!("nyanpasu-diagnostics-{generated}.txt"),
        "truncated": truncated,
        "text": text,
    }))
}

/// Dispatches one validated `rpcd call <method>` request.
pub fn dispatch_call(
    method: &str,
    params: &Map<String, Value>,
    config: &RpcdConfig,
    dropper: &dyn PrivilegeDropper,
    runner: &dyn ProcessRunner,
    rpc: &dyn LocalRpcTransport,
) -> Result<Value, RpcdError> {
    match method {
        // --- Fixed service control methods (hardcoded `/etc/init.d/nyanpasu`) ---
        "service_status" => {
            let running = runner.run_init(&config.init_script, "running")? == 0;
            let enabled = runner.run_init(&config.init_script, "enabled")? == 0;
            let socket_present = config.socket_path.exists();
            let core_bin_present = config.core_bin.is_file();
            let webui_present = config.webui_dir.join("index.html").is_file();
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
                "webui_dir": config.webui_dir.to_string_lossy(),
                "webui_present": webui_present,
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

        "diagnostics_bundle" => handle_diagnostics_bundle(config, dropper, runner, rpc),

        // --- LuCI embedded UI generic RPC bridge (write ACL only, allowlist-enforced) ---
        "rpc_call" => handle_rpc_call(params, config, dropper, rpc),
        "rpc_chunk_begin" => handle_rpc_chunk_begin(params, config, dropper),
        "rpc_chunk_append" => handle_rpc_chunk_append(params, config, dropper),
        "rpc_chunk_commit" => handle_rpc_chunk_commit(params, config, dropper, rpc),
        "rpc_response_read" => handle_rpc_response_read(params, config, dropper),

        // --- Read-only legacy local RPC wrappers (drop to uid/gid 650 before connecting) ---
        "core_status" => {
            invoke_legacy_local_rpc(config, dropper, rpc, "get_core_status", json!({}))
        }
        "remote_status" => {
            invoke_legacy_local_rpc(config, dropper, rpc, "get_http_server_status", json!({}))
        }
        "tls_info" => invoke_legacy_local_rpc(
            config,
            dropper,
            rpc,
            "get_remote_access_certificate",
            json!({}),
        ),
        "net_diagnostics" => invoke_legacy_local_rpc(
            config,
            dropper,
            rpc,
            "get_transparent_proxy_diagnostics",
            json!({}),
        ),
        "list_local_networks" => {
            invoke_legacy_local_rpc(config, dropper, rpc, "list_local_networks", json!({}))
        }

        // --- Write / privileged legacy local RPC wrappers ---
        "webui_launch" => {
            let raw_role = params
                .get("role")
                .and_then(Value::as_str)
                .unwrap_or("operator");
            let role = validate_openwrt_role(raw_role)?;
            invoke_legacy_local_rpc(
                config,
                dropper,
                rpc,
                "issue_http_launch_code",
                json!({ "grant": { "role": role } }),
            )
        }
        "core_start" => invoke_legacy_local_rpc(config, dropper, rpc, "restart_sidecar", json!({})),
        "core_stop" => invoke_legacy_local_rpc(config, dropper, rpc, "stop_core", json!({})),
        "core_switch" => {
            let raw_core = require_non_empty_string(params, "clash_core")?;
            let core: ClashCore = serde_json::from_value(Value::String(raw_core.to_owned()))
                .map_err(|_| RpcdError::InvalidParams {
                    reason: format!("unsupported `clash_core` value `{raw_core}`"),
                })?;
            invoke_legacy_local_rpc(
                config,
                dropper,
                rpc,
                "change_clash_core",
                json!({ "clash_core": core }),
            )
        }
        "set_remote_access" => {
            let payload = validate_set_remote_access(params)?;
            invoke_legacy_local_rpc(config, dropper, rpc, "set_remote_access", payload)
        }
        "list_tokens" => {
            invoke_legacy_local_rpc(config, dropper, rpc, "list_remote_access_tokens", json!({}))
        }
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
            invoke_legacy_local_rpc(
                config,
                dropper,
                rpc,
                "create_remote_access_token",
                json!({ "request": request }),
            )
        }
        "revoke_token" => {
            let id = require_non_empty_string(params, "id")?;
            invoke_legacy_local_rpc(
                config,
                dropper,
                rpc,
                "revoke_remote_access_token",
                json!({ "id": id }),
            )
        }
        "list_sessions" => invoke_legacy_local_rpc(
            config,
            dropper,
            rpc,
            "list_remote_browser_sessions",
            json!({}),
        ),
        "revoke_session" => {
            let id = require_non_empty_string(params, "id")?;
            invoke_legacy_local_rpc(
                config,
                dropper,
                rpc,
                "revoke_remote_browser_session",
                json!({ "id": id }),
            )
        }
        "reset_tls" => {
            invoke_legacy_local_rpc(config, dropper, rpc, "reset_remote_access_tls", json!({}))
        }
        "export_ca_pem" => invoke_legacy_local_rpc(
            config,
            dropper,
            rpc,
            "get_remote_access_authority_pem",
            json!({}),
        ),
        "clear_core_logs" => {
            invoke_legacy_local_rpc(config, dropper, rpc, "clear_core_logs", json!({}))
        }
        "net_reconcile" => {
            let patch = params
                .get("config")
                .filter(|v| v.is_object())
                .cloned()
                .ok_or_else(|| RpcdError::InvalidParams {
                    reason: "missing object `config` for net_reconcile".to_owned(),
                })?;
            invoke_legacy_local_rpc(
                config,
                dropper,
                rpc,
                "patch_clash_system_config",
                json!({ "payload": patch }),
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
            invoke_legacy_local_rpc(config, dropper, rpc, "stop_core", json!({}))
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
    let rpc = UnixSocketLocalRpcClient::default();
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
                    &rpc,
                )
            });
            match result {
                Ok(value) => {
                    println!("{value}");
                    std::process::ExitCode::SUCCESS
                }
                Err(error) => {
                    let message = error.to_string();
                    println!(
                        "{}",
                        json!({
                            "ok": false,
                            "error": message,
                            "transport_error": message,
                        })
                    );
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
    use std::{cell::RefCell, rc::Rc};

    use super::*;

    struct RecordingDropper {
        calls: RefCell<Vec<(u32, u32)>>,
        events: Option<Rc<RefCell<Vec<String>>>>,
        fail: bool,
    }

    impl RecordingDropper {
        fn new() -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
                events: None,
                fail: false,
            }
        }

        fn with_events(events: Rc<RefCell<Vec<String>>>) -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
                events: Some(events),
                fail: false,
            }
        }

        fn failing() -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
                events: None,
                fail: true,
            }
        }
    }

    impl PrivilegeDropper for RecordingDropper {
        fn drop_to(&self, uid: u32, gid: u32) -> Result<(), RpcdError> {
            self.calls.borrow_mut().push((uid, gid));
            if let Some(events) = &self.events {
                events.borrow_mut().push(format!("drop:{uid}:{gid}"));
            }
            if self.fail {
                return Err(RpcdError::PrivilegeDrop {
                    uid,
                    gid,
                    reason: "simulated drop failure".to_owned(),
                });
            }
            Ok(())
        }
    }

    struct RecordingRunner {
        init_calls: RefCell<Vec<(PathBuf, String)>>,
        /// `"<program> <args...>"` -> `(exit code, output)`; unscripted commands fail.
        captures: std::collections::HashMap<String, (i32, String)>,
        events: Option<Rc<RefCell<Vec<String>>>>,
    }

    impl RecordingRunner {
        fn new() -> Self {
            Self {
                init_calls: RefCell::new(Vec::new()),
                captures: std::collections::HashMap::new(),
                events: None,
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

        fn capture(&self, program: &Path, args: &[&str]) -> Result<(i32, String), RpcdError> {
            let key = format!("{} {}", program.display(), args.join(" "));
            if let Some(events) = &self.events {
                events.borrow_mut().push(format!("exec:{key}"));
            }
            self.captures
                .get(&key)
                .cloned()
                .ok_or_else(|| RpcdError::CommandFailed {
                    reason: format!("not scripted: {key}"),
                })
        }
    }

    type RpcHandler = Box<dyn Fn(&Path, &str, Value) -> Result<Value, LocalRpcError>>;

    struct MockRpcTransport {
        calls: RefCell<Vec<(PathBuf, String, Value)>>,
        events: Option<Rc<RefCell<Vec<String>>>>,
        handler: RpcHandler,
    }

    impl MockRpcTransport {
        fn fixed(response: Value) -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
                events: None,
                handler: Box::new(move |_, _, _| Ok(response.clone())),
            }
        }

        fn with_handler(
            handler: impl Fn(&Path, &str, Value) -> Result<Value, LocalRpcError> + 'static,
        ) -> Self {
            Self {
                calls: RefCell::new(Vec::new()),
                events: None,
                handler: Box::new(handler),
            }
        }

        fn with_events(mut self, events: Rc<RefCell<Vec<String>>>) -> Self {
            self.events = Some(events);
            self
        }
    }

    impl LocalRpcTransport for MockRpcTransport {
        fn call(
            &self,
            socket_path: &Path,
            method: &str,
            params: Value,
        ) -> Result<Value, LocalRpcError> {
            self.calls.borrow_mut().push((
                socket_path.to_path_buf(),
                method.to_owned(),
                params.clone(),
            ));
            if let Some(events) = &self.events {
                events.borrow_mut().push(format!("rpc:{method}"));
            }
            (self.handler)(socket_path, method, params)
        }
    }

    fn test_config(dir: &Path) -> RpcdConfig {
        RpcdConfig {
            blob_dir: dir.join("luci-blobs"),
            socket_path: dir.join("rpc.sock"),
            ..RpcdConfig::default()
        }
    }

    #[test]
    fn list_schema_contains_all_acl_and_chunking_methods_without_wildcard_proxy() {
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
            "diagnostics_bundle",
            "rpc_call",
            "rpc_chunk_begin",
            "rpc_chunk_append",
            "rpc_chunk_commit",
            "rpc_response_read",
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
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({}));

        let res = dispatch_call(
            "service_restart",
            &Map::new(),
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();
        assert_eq!(res["ok"], true);
        assert!(dropper.calls.borrow().is_empty());
        assert!(rpc.calls.borrow().is_empty());
        assert_eq!(
            *runner.init_calls.borrow(),
            vec![(PathBuf::from("/etc/init.d/nyanpasu"), "restart".to_owned())]
        );
    }

    #[test]
    fn legacy_rpc_methods_drop_to_650_and_call_direct_socket_transport() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({
            "code": "secret-123",
            "issued_at_ms": 1,
            "expires_at_ms": 61000
        }));

        let res = dispatch_call(
            "webui_launch",
            &Map::new(),
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["result"]["code"], "secret-123");
        assert_eq!(*dropper.calls.borrow(), vec![(650, 650)]);

        let calls = rpc.calls.borrow();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, PathBuf::from("/tmp/nyanpasu/run/rpc.sock"));
        assert_eq!(calls[0].1, "issue_http_launch_code");
        assert_eq!(calls[0].2, json!({ "grant": { "role": "operator" } }));
    }

    #[test]
    fn rejects_admin_and_owner_roles_for_webui_launch_and_create_token() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({}));

        for bad_role in ["admin", "owner", "anonymous", "root"] {
            let launch_params: Map<String, Value> =
                serde_json::from_value(json!({ "role": bad_role })).unwrap();
            assert!(
                dispatch_call(
                    "webui_launch",
                    &launch_params,
                    &config,
                    &dropper,
                    &runner,
                    &rpc
                )
                .is_err(),
                "webui_launch must reject role {bad_role}"
            );

            let token_params: Map<String, Value> =
                serde_json::from_value(json!({ "name": "ci", "role": bad_role })).unwrap();
            assert!(
                dispatch_call(
                    "create_token",
                    &token_params,
                    &config,
                    &dropper,
                    &runner,
                    &rpc
                )
                .is_err(),
                "create_token must reject role {bad_role}"
            );
        }
        assert!(dropper.calls.borrow().is_empty());
        assert!(rpc.calls.borrow().is_empty());
    }

    #[test]
    fn set_remote_access_enforces_https_auth_and_always_on_local_socket() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({ "kind": "committed" }));

        let params: Map<String, Value> = serde_json::from_value(json!({
            "enabled": true,
            "listen": "lan",
            "port": 7899,
            "serve_webui": true,
            "lan_allow": ["192.168.1.5/24", "fd00:1234::1/64"]
        }))
        .unwrap();
        dispatch_call(
            "set_remote_access",
            &params,
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();

        let calls = rpc.calls.borrow();
        let piped = &calls[0].2;
        assert_eq!(piped["config"]["http"]["tls"], "self_signed");
        assert_eq!(piped["config"]["http"]["auth"], "required");
        assert_eq!(piped["config"]["local_socket"]["enabled"], true);
        assert_eq!(
            piped["config"]["http"]["lan_allow"],
            json!(["192.168.1.0/24", "fd00:1234::/64"])
        );

        let bad: Map<String, Value> = serde_json::from_value(json!({
            "enabled": true,
            "listen": "all",
            "port": 7899,
            "lan_allow": ["192.168.1.0/24"]
        }))
        .unwrap();
        assert!(
            dispatch_call("set_remote_access", &bad, &config, &dropper, &runner, &rpc).is_err()
        );
    }

    #[test]
    fn rejects_unknown_methods_and_oversized_stdin() {
        let config = RpcdConfig::default();
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({}));
        assert!(matches!(
            dispatch_call(
                "get_app_config",
                &Map::new(),
                &config,
                &dropper,
                &runner,
                &rpc
            ),
            Err(RpcdError::UnknownMethod { .. })
        ));

        let oversized = vec![b' '; MAX_STDIN_BYTES + 10];
        assert!(matches!(
            parse_stdin_params(oversized.as_slice()),
            Err(RpcdError::InvalidParams { .. })
        ));
    }

    #[test]
    fn rpc_call_rejects_remote_log_sessions_and_status_service_without_socket_connect() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({}));

        for forbidden in [
            "set_remote_access",
            "create_remote_access_token",
            "issue_http_launch_code",
            "list_remote_access_tokens",
            "open_log_session",
            "query_logs",
            "close_log_session",
            "status_service",
            "set_hotkeys",
        ] {
            let params: Map<String, Value> = serde_json::from_value(json!({
                "method": forbidden,
                "params_json": "{}"
            }))
            .unwrap();
            let res = dispatch_call("rpc_call", &params, &config, &dropper, &runner, &rpc).unwrap();
            assert_eq!(res["ok"], false, "{forbidden} must be rejected");
            let err: Value = serde_json::from_str(res["rpc_error_json"].as_str().unwrap()).unwrap();
            assert_eq!(err["kind"], "unsupported", "{forbidden} kind mismatch");

            let begin_params: Map<String, Value> = serde_json::from_value(json!({
                "method": forbidden,
                "total_bytes": 128
            }))
            .unwrap();
            let begin_res = dispatch_call(
                "rpc_chunk_begin",
                &begin_params,
                &config,
                &dropper,
                &runner,
                &rpc,
            )
            .unwrap();
            assert_eq!(
                begin_res["ok"], false,
                "chunk_begin must reject {forbidden}"
            );
        }
        assert!(dropper.calls.borrow().is_empty());
        assert!(rpc.calls.borrow().is_empty());
        assert!(!config.blob_dir.exists());
    }

    #[test]
    fn rpc_describe_post_filter_marks_disallowed_commands_false_and_strips_ubus_session() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({
            "commands": [
                { "name": "rpc_describe", "allowed": true },
                { "name": "get_core_status", "allowed": true },
                { "name": "patch_clash_system_config", "allowed": true },
                { "name": "set_remote_access", "allowed": true },
                { "name": "open_log_session", "allowed": true },
                { "name": "query_logs", "allowed": true },
                { "name": "close_log_session", "allowed": true },
                { "name": "status_service", "allowed": true }
            ]
        }));

        let params: Map<String, Value> = serde_json::from_value(json!({
            "method": "rpc_describe",
            "params_json": "{}",
            "ubus_rpc_session": "super-secret-sid-value"
        }))
        .unwrap();
        let res = dispatch_call("rpc_call", &params, &config, &dropper, &runner, &rpc).unwrap();
        assert_eq!(res["ok"], true);
        let parsed: Value = serde_json::from_str(res["result_json"].as_str().unwrap()).unwrap();
        let allowed_of = |name: &str| {
            parsed["commands"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["name"] == name)
                .unwrap()["allowed"]
                .as_bool()
                .unwrap()
        };
        assert!(allowed_of("rpc_describe"));
        assert!(allowed_of("get_core_status"));
        assert!(allowed_of("patch_clash_system_config"));
        assert!(!allowed_of("set_remote_access"));
        assert!(!allowed_of("open_log_session"));
        assert!(!allowed_of("query_logs"));
        assert!(!allowed_of("close_log_session"));
        assert!(!allowed_of("status_service"));

        // `ubus_rpc_session` must never be forwarded to `nyanpasu-server`.
        let forwarded = &rpc.calls.borrow()[0].2;
        assert_eq!(*forwarded, json!({}));
        assert!(!forwarded.to_string().contains("super-secret-sid-value"));
    }

    #[test]
    fn privilege_drop_occurs_before_blob_io_and_socket_connect() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let runner = RecordingRunner::new();

        // 1. Ordering check on `rpc_call`: drop precedes rpc transport call.
        let events = Rc::new(RefCell::new(Vec::new()));
        let dropper = RecordingDropper::with_events(events.clone());
        let rpc = MockRpcTransport::fixed(json!({ "ok": 1 })).with_events(events.clone());
        let params: Map<String, Value> = serde_json::from_value(json!({
            "method": "get_core_status",
            "params_json": "{}"
        }))
        .unwrap();
        dispatch_call("rpc_call", &params, &config, &dropper, &runner, &rpc).unwrap();
        assert_eq!(
            *events.borrow(),
            vec!["drop:650:650", "rpc:get_core_status"]
        );

        // 2. Failed privilege drop prevents blob directory creation and socket calls.
        let failing_dropper = RecordingDropper::failing();
        let rpc2 = MockRpcTransport::fixed(json!({}));
        let begin_params: Map<String, Value> = serde_json::from_value(json!({
            "method": "save_profile_file",
            "total_bytes": 1024
        }))
        .unwrap();
        assert!(matches!(
            dispatch_call(
                "rpc_chunk_begin",
                &begin_params,
                &config,
                &failing_dropper,
                &runner,
                &rpc2
            ),
            Err(RpcdError::PrivilegeDrop { .. })
        ));
        assert!(
            !config.blob_dir.exists(),
            "blob_dir must not be created if privilege drop fails"
        );
        assert!(rpc2.calls.borrow().is_empty());
    }

    #[test]
    fn upload_chunking_handles_150kib_utf8_cjk_yaml_and_unlinks_on_commit() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();

        let line = "  - name: \"香港高速节点-测试🔥\"\n    server: hk.example.com\n    port: 443\n";
        let mut yaml = String::from("proxies:\n");
        while yaml.len() < 150 * 1024 {
            yaml.push_str(line);
        }
        assert!(yaml.len() >= 150 * 1024);

        let full_params = json!({
            "uid": "prof-cjk-1",
            "file_data": yaml,
        });
        let raw_bytes = serde_json::to_vec(&full_params).unwrap();
        let sid = "0123456789abcdef0123456789abcdef";

        let captured = Rc::new(RefCell::new(None::<Value>));
        let captured_clone = captured.clone();
        let rpc = MockRpcTransport::with_handler(move |_, method, params| {
            assert_eq!(method, "save_profile_file");
            *captured_clone.borrow_mut() = Some(params);
            Ok(json!({ "kind": "committed" }))
        });

        let begin_params: Map<String, Value> = serde_json::from_value(json!({
            "method": "save_profile_file",
            "total_bytes": raw_bytes.len(),
            "ubus_rpc_session": sid
        }))
        .unwrap();
        let begin_res = dispatch_call(
            "rpc_chunk_begin",
            &begin_params,
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();
        assert_eq!(begin_res["ok"], true);
        let upload_id = begin_res["upload_id"].as_str().unwrap().to_owned();

        // Stream 32 KiB raw byte slices encoded as Base64 (never splits UTF-8 codepoints fatally).
        for (seq, chunk) in raw_bytes.chunks(32 * 1024).enumerate() {
            let b64 = BASE64_STANDARD.encode(chunk);
            let append_payload = json!({
                "upload_id": upload_id,
                "seq": seq,
                "data_b64": b64,
                "ubus_rpc_session": sid
            });
            // Verify every append frame easily fits inside MAX_STDIN_BYTES (64 KiB).
            let wire_bytes = serde_json::to_vec(&append_payload).unwrap();
            assert!(
                wire_bytes.len() < MAX_STDIN_BYTES,
                "append frame {} bytes exceeded MAX_STDIN_BYTES",
                wire_bytes.len()
            );
            let parsed = parse_stdin_params(wire_bytes.as_slice()).unwrap();
            let append_res = dispatch_call(
                "rpc_chunk_append",
                &parsed,
                &config,
                &dropper,
                &runner,
                &rpc,
            )
            .unwrap();
            assert_eq!(append_res["ok"], true);
        }

        let commit_params: Map<String, Value> = serde_json::from_value(json!({
            "upload_id": upload_id,
            "ubus_rpc_session": sid
        }))
        .unwrap();
        let commit_res = dispatch_call(
            "rpc_chunk_commit",
            &commit_params,
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();
        assert_eq!(commit_res["ok"], true);
        assert_eq!(captured.borrow().as_ref().unwrap(), &full_params);

        // Upload temp files must be unlinked immediately on commit.
        let remaining: Vec<_> = fs::read_dir(&config.blob_dir).unwrap().collect();
        assert!(
            remaining.is_empty(),
            "expected blob_dir empty after commit, found {remaining:?}"
        );
    }

    #[test]
    fn large_1_5_mib_response_chunks_and_auto_unlinks_on_eof() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();

        // Build a ~1.5 MiB JSON response containing UTF-8 proxy names.
        let mut entries = Vec::new();
        let mut approx = 0usize;
        let mut idx = 0usize;
        while approx < 1_536 * 1024 {
            let entry = format!("节点-{idx:05}-{}", "x".repeat(120));
            approx += entry.len() + 4;
            entries.push(entry);
            idx += 1;
        }
        let expected_value = json!({ "rules": entries });
        let expected_json = serde_json::to_string(&expected_value).unwrap();
        assert!(expected_json.len() > 1_500 * 1024);

        let rpc = MockRpcTransport::fixed(expected_value);
        let sid = "fedcba9876543210fedcba9876543210";

        let call_params: Map<String, Value> = serde_json::from_value(json!({
            "method": "clash_api_get_rules",
            "params_json": "{}",
            "ubus_rpc_session": sid
        }))
        .unwrap();
        let res =
            dispatch_call("rpc_call", &call_params, &config, &dropper, &runner, &rpc).unwrap();
        assert_eq!(res["ok"], true);
        assert!(res.get("result_json").is_none());
        let response_id = res["response_id"].as_str().unwrap().to_owned();
        let total_bytes = res["total_bytes"].as_u64().unwrap();
        assert_eq!(total_bytes as usize, expected_json.len());

        // Read in 384 KiB chunks until EOF.
        let mut reassembled = Vec::new();
        let mut offset = 0u64;
        loop {
            let read_params: Map<String, Value> = serde_json::from_value(json!({
                "response_id": response_id,
                "offset": offset,
                "length": MAX_RESPONSE_READ_BYTES,
                "ubus_rpc_session": sid
            }))
            .unwrap();
            let chunk_res = dispatch_call(
                "rpc_response_read",
                &read_params,
                &config,
                &dropper,
                &runner,
                &rpc,
            )
            .unwrap();
            assert_eq!(chunk_res["ok"], true);
            let decoded = BASE64_STANDARD
                .decode(chunk_res["data_b64"].as_str().unwrap())
                .unwrap();
            reassembled.extend_from_slice(&decoded);
            offset += decoded.len() as u64;
            if chunk_res["eof"].as_bool().unwrap() {
                break;
            }
        }
        assert_eq!(String::from_utf8(reassembled).unwrap(), expected_json);

        // Response blob must be unlinked immediately on EOF.
        let remaining: Vec<_> = fs::read_dir(&config.blob_dir).unwrap().collect();
        assert!(
            remaining.is_empty(),
            "expected response blob unlinked on EOF, found {remaining:?}"
        );
    }

    #[test]
    fn worst_case_escaped_json_within_52kib_outer_envelope_fits_64kib_stdin_headroom() {
        // Construct a payload full of quotes and backslashes that expands under JSON escaping,
        // capped at the 52 KiB outer JSON body budget from design.md §3.2.
        let raw_content = "\"\\".repeat(6 * 1024);
        let params_json = serde_json::to_string(&json!({ "text": raw_content })).unwrap();
        let outer = json!({
            "method": "save_profile_file",
            "params_json": params_json,
            "ubus_rpc_session": "0123456789abcdef0123456789abcdef"
        });
        let serialized = serde_json::to_vec(&outer).unwrap();
        assert!(
            serialized.len() < 52 * 1024,
            "expected outer envelope < 52 KiB, got {}",
            serialized.len()
        );
        assert!(serialized.len() < MAX_STDIN_BYTES);
        let parsed = parse_stdin_params(serialized.as_slice()).unwrap();
        let inner = parse_rpc_params_json(parsed["params_json"].as_str().unwrap()).unwrap();
        assert_eq!(inner["text"], raw_content);
    }

    #[test]
    fn enforces_session_tag_binding_60s_ttl_gc_and_16mib_dir_cap() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::fixed(json!({}));

        let owner_sid = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let attacker_sid = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

        let begin_params: Map<String, Value> = serde_json::from_value(json!({
            "method": "save_profile_file",
            "total_bytes": 16,
            "ubus_rpc_session": owner_sid
        }))
        .unwrap();
        let upload_id = dispatch_call(
            "rpc_chunk_begin",
            &begin_params,
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap()["upload_id"]
            .as_str()
            .unwrap()
            .to_owned();

        // Another session cannot append or commit — and must NOT delete the owner's blob!
        let bad_append: Map<String, Value> = serde_json::from_value(json!({
            "upload_id": upload_id,
            "seq": 0,
            "data_b64": BASE64_STANDARD.encode(b"{}"),
            "ubus_rpc_session": attacker_sid
        }))
        .unwrap();
        assert!(
            dispatch_call(
                "rpc_chunk_append",
                &bad_append,
                &config,
                &dropper,
                &runner,
                &rpc
            )
            .is_err()
        );
        let (meta_path, bin_path) = upload_paths(&config.blob_dir, &upload_id);
        assert!(
            meta_path.exists() && bin_path.exists(),
            "session_tag mismatch must not delete owner's blob"
        );

        // Age both files past 60s TTL; next call must GC them automatically.
        let expired_time = SystemTime::now() - Duration::from_secs(BLOB_TTL_SECS + 5);
        File::options()
            .write(true)
            .open(&meta_path)
            .unwrap()
            .set_modified(expired_time)
            .unwrap();
        File::options()
            .write(true)
            .open(&bin_path)
            .unwrap()
            .set_modified(expired_time)
            .unwrap();

        let usage = gc_and_measure_blob_dir(&config.blob_dir, SystemTime::now()).unwrap();
        assert_eq!(usage.active_blobs, 0);
        assert_eq!(usage.total_bytes, 0);
        assert!(!meta_path.exists() && !bin_path.exists());

        // Enforce 16 MiB global cap: pre-populate 15 MiB of active files, then reject a 2 MiB begin.
        let filler = config
            .blob_dir
            .join("res-anonymous-local-00000000000000000000000000000000.bin");
        let f = create_exclusive_blob_file(&filler).unwrap();
        f.set_len(15 * 1024 * 1024).unwrap();

        let over_cap: Map<String, Value> = serde_json::from_value(json!({
            "method": "save_profile_file",
            "total_bytes": 2 * 1024 * 1024,
            "ubus_rpc_session": owner_sid
        }))
        .unwrap();
        assert!(
            dispatch_call(
                "rpc_chunk_begin",
                &over_cap,
                &config,
                &dropper,
                &runner,
                &rpc
            )
            .is_err()
        );
    }

    #[test]
    fn rpc_call_maps_timeout_and_structured_rpc_error_envelopes() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();

        let timeout_rpc = MockRpcTransport::with_handler(|_, method, _| {
            Err(LocalRpcError::Timeout {
                method: method.to_owned(),
                timeout_secs: 25,
            })
        });
        let params: Map<String, Value> = serde_json::from_value(json!({
            "method": "update_profile",
            "params_json": r#"{"uid":"p1"}"#
        }))
        .unwrap();
        let res = dispatch_call(
            "rpc_call",
            &params,
            &config,
            &dropper,
            &runner,
            &timeout_rpc,
        )
        .unwrap();
        assert_eq!(res["ok"], false);
        assert_eq!(res["timeout"], true);
        assert!(
            res["transport_error"]
                .as_str()
                .unwrap()
                .contains("timed out")
        );

        let app_err_rpc = MockRpcTransport::with_handler(|_, _, _| {
            Err(LocalRpcError::Rpc {
                error: json!({
                    "kind": "application_error",
                    "message": "bad yaml",
                    "code": "invalid_profile",
                    "retryable": false
                }),
            })
        });
        let res = dispatch_call(
            "rpc_call",
            &params,
            &config,
            &dropper,
            &runner,
            &app_err_rpc,
        )
        .unwrap();
        assert_eq!(res["ok"], false);
        assert!(res.get("timeout").is_none());
        let err: Value = serde_json::from_str(res["rpc_error_json"].as_str().unwrap()).unwrap();
        assert_eq!(err["kind"], "application_error");
        assert_eq!(err["code"], "invalid_profile");
    }

    #[test]
    fn diagnostics_bundle_reads_root_facts_before_dropping_and_redacts_everything() {
        let dir = tempfile::tempdir().unwrap();
        let release = dir.path().join("openwrt_release");
        std::fs::write(&release, "DISTRIB_RELEASE='24.10.7'\n").unwrap();
        let netd = dir.path().join("nyanpasu-netd");
        std::fs::write(&netd, "").unwrap();
        let config = RpcdConfig {
            release_file: release,
            netd_bin: netd.clone(),
            ..test_config(dir.path())
        };

        let events = Rc::new(RefCell::new(Vec::new()));
        let dropper = RecordingDropper::with_events(events.clone());
        let mut runner = RecordingRunner::new();
        runner.events = Some(events.clone());
        let netd_key = format!("{} diagnostics", netd.display());
        for (key, output) in [
            ("/bin/uname -srm", "Linux 6.6.100 x86_64"),
            (
                "/usr/bin/apk list -I",
                "nyanpasu-2.0.0 x86_64\nbusybox-1.37 x86_64\nmihomo-1.19 x86_64",
            ),
            (
                "/sbin/uci show nyanpasu",
                "nyanpasu.main.enabled='1'\nnyanpasu.main.secret='uci-secret-value'\nnyanpasu.main.sub_token='tok-9'",
            ),
            ("/sbin/uci -q get nyanpasu.main.core_bin", "/opt/mihomo\n"),
            (
                "/sbin/logread -l 2000",
                "Dec 11 daemon.err nyanpasu-server[1]: fetch https://sub.example.com/x?token=leak-1 failed\n\
                 Dec 11 daemon.info dropbear[2]: unrelated line\n\
                 Dec 11 daemon.notice netifd: fw4 reload",
            ),
            (
                "/usr/bin/nyanpasu-server --version",
                "nyanpasu-server 2.0.0",
            ),
            ("/opt/mihomo -v", "Mihomo Meta v1.19.0 linux amd64"),
        ] {
            runner
                .captures
                .insert(key.to_owned(), (0, output.to_owned()));
        }
        runner.captures.insert(
            netd_key,
            (
                0,
                "--- nft list table inet nyanpasu ---\ntable inet nyanpasu {}\n--- ip rule ---\n100: from all fwmark 0x40/0xff lookup 100".to_owned(),
            ),
        );
        let rpc = MockRpcTransport::with_handler(|_, method, _| match method {
            "get_core_status_summary" => Ok(json!({ "state": "running", "controller": "unix" })),
            "get_core_log_status_summary" => Ok(json!({ "count": 2 })),
            "query_core_logs" => Ok(json!({ "rows": [
                { "record": { "received_at": 2, "time": "t2", "type": "info",
                  "payload": "later line secret=core-secret-2" } },
                { "record": { "received_at": 1, "time": "t1", "type": "warn",
                  "payload": "dial https://node.example.org/path?id=abc" } },
            ]})),
            other => Err(LocalRpcError::Rpc {
                error: json!({ "message": format!("unexpected {other}") }),
            }),
        })
        .with_events(events.clone());

        let res = dispatch_call(
            "diagnostics_bundle",
            &Map::new(),
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();
        assert_eq!(res["ok"], true);
        let text = res["text"].as_str().unwrap();

        // Privilege split: root reads happen before the drop; server/core access after it.
        let events = events.borrow();
        let pos = |needle: &str| events.iter().position(|e| e.contains(needle)).unwrap();
        let drop_at = pos("drop:650:650");
        assert_eq!(events.iter().filter(|e| e.starts_with("drop:")).count(), 1);
        for root_only in [
            "nyanpasu-netd diagnostics",
            "/sbin/logread",
            "/sbin/uci show",
            "/bin/uname",
        ] {
            assert!(pos(root_only) < drop_at, "{root_only} must run as root");
        }
        for after in [
            "nyanpasu-server --version",
            "/opt/mihomo -v",
            "rpc:get_core_status_summary",
            "rpc:query_core_logs",
        ] {
            assert!(pos(after) > drop_at, "{after} must run as uid 650");
        }

        // Content.
        for expected in [
            "DISTRIB_RELEASE='24.10.7'",
            "Linux 6.6.100 x86_64",
            "nyanpasu-2.0.0 x86_64",
            "mihomo-1.19 x86_64",
            "nyanpasu.main.enabled='1'",
            "table inet nyanpasu {}",
            "100: from all fwmark 0x40/0xff lookup 100",
            "fw4 reload",
            "nyanpasu-server 2.0.0",
            "Mihomo Meta v1.19.0 linux amd64",
            "\"state\": \"running\"",
            "t1 [warn] dial https://<redacted-url>",
        ] {
            assert!(text.contains(expected), "missing `{expected}` in:\n{text}");
        }
        assert!(!text.contains("busybox"), "package list must be filtered");
        assert!(!text.contains("dropbear"), "syslog must be filtered");
        assert!(text.find("t1 [warn]").unwrap() < text.find("t2 [info]").unwrap());

        // Redaction.
        for secret in [
            "uci-secret-value",
            "tok-9",
            "leak-1",
            "sub.example.com",
            "core-secret-2",
            "node.example.org",
        ] {
            assert!(!text.contains(secret), "leaked `{secret}` in:\n{text}");
        }
        assert!(
            res["filename"]
                .as_str()
                .unwrap()
                .starts_with("nyanpasu-diagnostics-")
        );
    }

    #[test]
    fn diagnostics_bundle_degrades_when_helpers_and_server_are_missing() {
        let dir = tempfile::tempdir().unwrap();
        let config = RpcdConfig {
            release_file: dir.path().join("missing"),
            netd_bin: dir.path().join("no-netd"),
            ..test_config(dir.path())
        };
        let dropper = RecordingDropper::new();
        let runner = RecordingRunner::new();
        let rpc = MockRpcTransport::with_handler(|_, _, _| {
            Err(LocalRpcError::Rpc {
                error: json!({ "message": "socket closed" }),
            })
        });
        let res = dispatch_call(
            "diagnostics_bundle",
            &Map::new(),
            &config,
            &dropper,
            &runner,
            &rpc,
        )
        .unwrap();
        let text = res["text"].as_str().unwrap();
        assert!(text.contains("not installed: nyanpasu-tproxy"));
        assert!(text.contains("(unavailable:"));
        assert_eq!(*dropper.calls.borrow(), vec![(650, 650)]);
    }

    #[test]
    fn diagnostics_bundle_aborts_when_privilege_drop_fails() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        let rpc = MockRpcTransport::fixed(json!({}));
        let err = dispatch_call(
            "diagnostics_bundle",
            &Map::new(),
            &config,
            &RecordingDropper::failing(),
            &RecordingRunner::new(),
            &rpc,
        )
        .unwrap_err();
        assert!(matches!(err, RpcdError::PrivilegeDrop { .. }));
        assert!(rpc.calls.borrow().is_empty());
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

        // Read-only ACL must never contain webui_launch, token/session lists, write methods,
        // or the LuCI RPC bridge methods.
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
            "diagnostics_bundle",
            "rpc_call",
            "rpc_chunk_begin",
            "rpc_chunk_append",
            "rpc_chunk_commit",
            "rpc_response_read",
        ] {
            assert!(
                !read_methods.contains(&forbidden_in_read),
                "read ACL must NOT grant `{forbidden_in_read}`"
            );
        }
    }
}
