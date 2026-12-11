//! Lean Linux-only privileged network helper (`nyanpasu-netd`, M4-A2).
//!
//! Selected by the M4-pre empirical probe (`nyanpasu-service` stripped = 9.99 MiB > 4 MiB target):
//! `nyanpasu-netd` links ZERO `tokio`, `axum`, `reqwest`, `rustls`, `sysinfo`, `redb`, `boa`, or
//! `mlua`, keeping `nyanpasu-server` 100% unprivileged while enforcing all 5 fail-safe iron laws:
//! 1. Unconditional stale rule cleanup before apply.
//! 2. Liveness watchdog: removes rules immediately if `nyanpasu-server` socket disappears.
//! 3. `SIGTERM`/`SIGINT` immediate cleanup on daemon exit.
//! 4. Uninstall (`prerm`) explicit cleanup invocation.
//! 5. Post-cleanup read-back verification confirming zero residual nft/ip-rule state.

use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use snafu::Snafu;

use super::{
    config::{DnsHijackMode, OpenWrtTransparentConfig},
    conflicts::{ConflictIssue, HostNetworkSnapshot, detect_conflicts, has_blocking_conflicts},
    dns::{
        DNSMASQ_RAM_FRAGMENT_NAME, build_mode_b_mihomo_dns_patch, discover_dnsmasq_ram_dirs,
        render_mode_a_dnsmasq_fragment,
    },
    nft::{
        NFT_TABLE_NAME, policy_routing_apply_cmds, policy_routing_cleanup_cmds, render_apply_nft,
        render_cleanup_nft, targeted_lan_conntrack_flush_cmds,
    },
};

/// Default runtime config JSON written for `nyanpasu-netd` under tmpfs.
pub const DEFAULT_NETD_CONFIG_PATH: &str = "/tmp/nyanpasu/run/tproxy.json";
/// Default local management socket watched by `nyanpasu-netd serve`.
pub const DEFAULT_WATCHED_SOCKET_PATH: &str = "/tmp/nyanpasu/run/rpc.sock";

#[derive(Debug, Snafu)]
pub enum NetdError {
    #[snafu(display("blocking network conflicts prevent activation: {summary}"))]
    BlockingConflicts { summary: String },
    #[snafu(display("command `{program}` failed: {reason}"))]
    ExecFailed { program: String, reason: String },
    #[snafu(display("post-cleanup verification failed: residual state still present ({detail})"))]
    ResidualState { detail: String },
    #[snafu(display("invalid netd config at {}: {reason}", path.display()))]
    InvalidConfig { path: PathBuf, reason: String },
}

/// Result of a cleanup operation including post-cleanup read-back verification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CleanupReport {
    pub nft_table_absent: bool,
    pub ip_rules_absent: bool,
    pub dnsmasq_fragments_removed: usize,
    pub verified_zero_residuals: bool,
}

/// Result of `nyanpasu-netd status` / diagnostics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetdDiagnostics {
    pub table_present: bool,
    pub ip_rules_present: bool,
    pub conflicts: Vec<ConflictIssue>,
    pub mode_b_dns_patch: Value,
}

/// System command execution port for `nyanpasu-netd` (fakeable in unit tests).
pub trait NetdSystem {
    fn run_nft_stdin(&self, script: &str) -> Result<String, NetdError>;
    fn run_cmd(&self, program: &str, args: &[String]) -> Result<(i32, String, String), NetdError>;
    fn probe_host_snapshot(&self, config: &OpenWrtTransparentConfig) -> HostNetworkSnapshot;
    fn tmp_root(&self) -> &Path;
}

/// Production Linux OpenWrt system adapter.
pub struct LinuxNetdSystem {
    tmp_root: PathBuf,
}

impl Default for LinuxNetdSystem {
    fn default() -> Self {
        Self {
            tmp_root: PathBuf::from("/tmp"),
        }
    }
}

impl NetdSystem for LinuxNetdSystem {
    fn run_nft_stdin(&self, script: &str) -> Result<String, NetdError> {
        let mut child = Command::new("nft")
            .args(["-f", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| NetdError::ExecFailed {
                program: "nft".into(),
                reason: e.to_string(),
            })?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(script.as_bytes())
                .map_err(|e| NetdError::ExecFailed {
                    program: "nft".into(),
                    reason: e.to_string(),
                })?;
        }
        let out = child
            .wait_with_output()
            .map_err(|e| NetdError::ExecFailed {
                program: "nft".into(),
                reason: e.to_string(),
            })?;
        if !out.status.success() {
            return Err(NetdError::ExecFailed {
                program: "nft".into(),
                reason: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
            });
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    fn run_cmd(&self, program: &str, args: &[String]) -> Result<(i32, String, String), NetdError> {
        let out = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output()
            .map_err(|e| NetdError::ExecFailed {
                program: program.to_owned(),
                reason: e.to_string(),
            })?;
        Ok((
            out.status.code().unwrap_or(1),
            String::from_utf8_lossy(&out.stdout).into_owned(),
            String::from_utf8_lossy(&out.stderr).into_owned(),
        ))
    }

    fn probe_host_snapshot(&self, config: &OpenWrtTransparentConfig) -> HostNetworkSnapshot {
        let mut snap = HostNetworkSnapshot::default();
        if let Ok((0, stdout, _)) = self.run_cmd("nft", &["list".into(), "tables".into()]) {
            snap.nft_tables = stdout
                .lines()
                .filter_map(|l| l.trim().strip_prefix("table ").map(str::to_owned))
                .collect();
        }
        for svc in ["openclash", "nikki", "passwall", "homeproxy"] {
            let script = format!("/etc/init.d/{svc}");
            if Path::new(&script).is_file()
                && let Ok((0, _, _)) = self.run_cmd(&script, &["running".into()])
            {
                snap.active_competing_services.push(svc.to_owned());
            }
        }
        if Path::new("/etc/init.d/pbr").is_file()
            && let Ok((0, _, _)) = self.run_cmd("/etc/init.d/pbr", &["running".into()])
        {
            snap.pbr_active = true;
        }
        if Path::new("/etc/init.d/mwan3").is_file()
            && let Ok((0, _, _)) = self.run_cmd("/etc/init.d/mwan3", &["running".into()])
        {
            snap.mwan3_active = true;
        }
        if Path::new("/etc/init.d/qosify").is_file()
            && let Ok((0, _, _)) = self.run_cmd("/etc/init.d/qosify", &["running".into()])
        {
            snap.qosify_active = true;
        }
        if let Ok(fw_uci) = std::fs::read_to_string("/etc/config/firewall") {
            snap.flow_offloading_sw =
                crate::san::parse_uci_option(&fw_uci, "defaults", "flow_offloading").as_deref()
                    == Some("1");
            snap.flow_offloading_hw =
                crate::san::parse_uci_option(&fw_uci, "defaults", "flow_offloading_hw").as_deref()
                    == Some("1");
        }
        if let Ok((0, stdout, _)) = self.run_cmd("ip", &["-4".into(), "rule".into(), "show".into()])
        {
            for line in stdout.lines() {
                if let Some((pref_str, rest)) = line.split_once(':')
                    && let Ok(pref) = pref_str.trim().parse::<u32>()
                    && pref != config.rule_priority
                    && pref > 0
                    && pref < 32766
                {
                    snap.existing_rule_priorities.push(pref);
                    if let Some(idx) = rest.find("lookup ") {
                        let tok = rest[idx + 7..].split_whitespace().next().unwrap_or("");
                        if let Ok(tbl) = tok.parse::<u32>() {
                            snap.existing_routing_tables.push(tbl);
                        }
                    }
                }
            }
        }
        snap
    }

    fn tmp_root(&self) -> &Path {
        &self.tmp_root
    }
}

/// Unconditionally cleans up `table inet nyanpasu`, policy routes/rules, and Mode A RAM fragments,
/// then reads back kernel state to prove zero residuals.
pub fn cleanup_and_verify(
    config: &OpenWrtTransparentConfig,
    sys: &dyn NetdSystem,
) -> Result<CleanupReport, NetdError> {
    let _ = sys.run_nft_stdin(&render_cleanup_nft());
    for args in policy_routing_cleanup_cmds(config) {
        let _ = sys.run_cmd("ip", &args);
    }

    let mut removed = 0usize;
    for dir in discover_dnsmasq_ram_dirs(sys.tmp_root()) {
        let frag = dir.join(DNSMASQ_RAM_FRAGMENT_NAME);
        if frag.exists() && std::fs::remove_file(&frag).is_ok() {
            removed += 1;
        }
    }
    if removed > 0 {
        let _ = sys.run_cmd("/etc/init.d/dnsmasq", &["reload".into()]);
    }

    // Post-cleanup read-back verification (iron law #5).
    let nft_table_absent = match sys.run_cmd(
        "nft",
        &[
            "list".into(),
            "table".into(),
            "inet".into(),
            NFT_TABLE_NAME.into(),
        ],
    ) {
        Ok((code, _, _)) => code != 0,
        Err(_) => true,
    };
    let pref_prefix = format!("{}:", config.rule_priority);
    let ip_rules_absent = match sys.run_cmd("ip", &["-4".into(), "rule".into(), "show".into()]) {
        Ok((0, stdout, _)) => !stdout
            .lines()
            .any(|l| l.trim_start().starts_with(&pref_prefix)),
        _ => true,
    };

    let verified_zero_residuals = nft_table_absent && ip_rules_absent;
    let report = CleanupReport {
        nft_table_absent,
        ip_rules_absent,
        dnsmasq_fragments_removed: removed,
        verified_zero_residuals,
    };
    if !verified_zero_residuals {
        return Err(NetdError::ResidualState {
            detail: format!(
                "nft_table_absent={nft_table_absent}, ip_rules_absent={ip_rules_absent}"
            ),
        });
    }
    Ok(report)
}

/// Applies the transparent proxy & DNS plan safely: checks conflicts, wipes stale state first,
/// installs atomic nftables + policy routing + targeted LAN conntrack flush + optional Mode A RAM.
pub fn apply_plan(
    config: &OpenWrtTransparentConfig,
    sys: &dyn NetdSystem,
) -> Result<Vec<ConflictIssue>, NetdError> {
    if !config.enabled {
        cleanup_and_verify(config, sys)?;
        return Ok(Vec::new());
    }

    let snap = sys.probe_host_snapshot(config);
    let issues = detect_conflicts(config, &snap);
    if has_blocking_conflicts(&issues) {
        let summary = issues
            .iter()
            .filter(|i| i.severity == super::conflicts::ConflictSeverity::Blocking)
            .map(|i| i.message.as_str())
            .collect::<Vec<_>>()
            .join("; ");
        return Err(NetdError::BlockingConflicts { summary });
    }

    // Iron law #1: unconditional cleanup before apply.
    let _ = sys.run_nft_stdin(&render_cleanup_nft());
    for args in policy_routing_cleanup_cmds(config) {
        let _ = sys.run_cmd("ip", &args);
    }

    // Atomic nftables table creation.
    if let Err(err) = sys.run_nft_stdin(&render_apply_nft(config)) {
        let _ = cleanup_and_verify(config, sys);
        return Err(err);
    }

    // Policy routing for TProxy.
    for args in policy_routing_apply_cmds(config) {
        if let Ok((code, _, stderr)) = sys.run_cmd("ip", &args)
            && code != 0
        {
            let _ = cleanup_and_verify(config, sys);
            return Err(NetdError::ExecFailed {
                program: "ip".into(),
                reason: stderr.trim().to_owned(),
            });
        }
    }

    // Optional Mode A dnsmasq RAM fragment (never UCI/Flash).
    if config.dns_mode == DnsHijackMode::DnsmasqRamFragment {
        let content = render_mode_a_dnsmasq_fragment(config.dns_listen_port, true);
        let mut wrote_any = false;
        for dir in discover_dnsmasq_ram_dirs(sys.tmp_root()) {
            let frag = dir.join(DNSMASQ_RAM_FRAGMENT_NAME);
            if std::fs::write(&frag, &content).is_ok() {
                wrote_any = true;
            }
        }
        if wrote_any {
            let _ = sys.run_cmd("/etc/init.d/dnsmasq", &["reload".into()]);
        }
    }

    // Targeted LAN conntrack flush (best-effort; conntrack binary may be absent on minimal hosts).
    for args in targeted_lan_conntrack_flush_cmds(config) {
        let _ = sys.run_cmd("conntrack", &args);
    }

    Ok(issues)
}

/// Collects live diagnostics for `nyanpasu-netd status`.
#[must_use]
pub fn collect_diagnostics(
    config: &OpenWrtTransparentConfig,
    sys: &dyn NetdSystem,
) -> NetdDiagnostics {
    let snap = sys.probe_host_snapshot(config);
    let table_present = snap
        .nft_tables
        .iter()
        .any(|t| t.trim() == format!("inet {NFT_TABLE_NAME}"));
    let pref_prefix = format!("{}:", config.rule_priority);
    let ip_rules_present = match sys.run_cmd("ip", &["-4".into(), "rule".into(), "show".into()]) {
        Ok((0, stdout, _)) => stdout
            .lines()
            .any(|l| l.trim_start().starts_with(&pref_prefix)),
        _ => false,
    };
    NetdDiagnostics {
        table_present,
        ip_rules_present,
        conflicts: detect_conflicts(config, &snap),
        mode_b_dns_patch: build_mode_b_mihomo_dns_patch(config),
    }
}

/// Plain-text kernel-state report for `nyanpasu-netd diagnostics`.
///
/// Everything here needs root (`nft`, `ip rule`/`ip route` for our table), which is why the
/// diagnostics bundle sources it from this helper instead of the unprivileged server.
/// Each section is best-effort: a failing command is reported inline, never aborts the report.
#[must_use]
pub fn render_diagnostics_report(
    config: &OpenWrtTransparentConfig,
    sys: &dyn NetdSystem,
) -> String {
    fn command_section(
        out: &mut String,
        sys: &dyn NetdSystem,
        title: &str,
        program: &str,
        args: &[&str],
    ) {
        let args: Vec<String> = args.iter().map(|a| (*a).to_owned()).collect();
        out.push_str(&format!("--- {title} ---\n"));
        match sys.run_cmd(program, &args) {
            Ok((0, stdout, _)) => {
                out.push_str(stdout.trim_end());
                out.push('\n');
            }
            Ok((code, stdout, stderr)) => {
                out.push_str(&format!(
                    "(exit {code}) {}{}\n",
                    stdout.trim(),
                    stderr.trim()
                ));
            }
            Err(err) => out.push_str(&format!("(unavailable: {err})\n")),
        }
    }

    let diagnostics = collect_diagnostics(config, sys);
    let mut out = String::new();
    out.push_str("--- transparent proxy conflict report ---\n");
    out.push_str(
        &serde_json::to_string_pretty(&json!({
            "enabled": config.enabled,
            "mode": config.mode,
            "dns_mode": config.dns_mode,
            "table_present": diagnostics.table_present,
            "ip_rules_present": diagnostics.ip_rules_present,
            "has_blocking_conflicts": has_blocking_conflicts(&diagnostics.conflicts),
            "conflicts": diagnostics.conflicts,
        }))
        .unwrap_or_default(),
    );
    out.push('\n');

    let table = config.routing_table.to_string();
    command_section(
        &mut out,
        sys,
        "nft list table inet nyanpasu",
        "nft",
        &["list", "table", "inet", NFT_TABLE_NAME],
    );
    command_section(&mut out, sys, "ip rule", "ip", &["-4", "rule", "show"]);
    command_section(&mut out, sys, "ip -6 rule", "ip", &["-6", "rule", "show"]);
    command_section(
        &mut out,
        sys,
        &format!("ip route show table {table}"),
        "ip",
        &["-4", "route", "show", "table", &table],
    );
    command_section(
        &mut out,
        sys,
        &format!("ip -6 route show table {table}"),
        "ip",
        &["-6", "route", "show", "table", &table],
    );
    out
}

fn load_config(path: &Path) -> Result<OpenWrtTransparentConfig, NetdError> {
    if !path.exists() {
        return Ok(OpenWrtTransparentConfig::default());
    }
    let raw = std::fs::read_to_string(path).map_err(|e| NetdError::InvalidConfig {
        path: path.to_path_buf(),
        reason: e.to_string(),
    })?;
    let config: OpenWrtTransparentConfig =
        serde_json::from_str(&raw).map_err(|e| NetdError::InvalidConfig {
            path: path.to_path_buf(),
            reason: e.to_string(),
        })?;
    config
        .validate()
        .map_err(|reason| NetdError::InvalidConfig {
            path: path.to_path_buf(),
            reason,
        })?;
    Ok(config)
}

/// Loads the config for `subcmd`. `cleanup` and `serve` exist to take the data plane down, so an
/// unreadable or invalid config must not stop them: they fall back to the default rule table and
/// priority (which is what a config that never set them would have used).
fn load_config_for(subcmd: &str, path: &Path) -> Result<OpenWrtTransparentConfig, NetdError> {
    match load_config(path) {
        Err(_) if matches!(subcmd, "cleanup" | "serve") => Ok(OpenWrtTransparentConfig::default()),
        result => result,
    }
}

#[cfg(target_os = "linux")]
struct StopSignalFd(libc::c_int);

#[cfg(target_os = "linux")]
impl StopSignalFd {
    fn open() -> Option<Self> {
        // SAFETY: standard Linux `sigemptyset`/`sigaddset`/`sigprocmask`/`signalfd` sequence
        // called once on startup before entering the single-threaded serve loop.
        unsafe {
            let mut mask: libc::sigset_t = std::mem::zeroed();
            libc::sigemptyset(&mut mask);
            libc::sigaddset(&mut mask, libc::SIGTERM);
            libc::sigaddset(&mut mask, libc::SIGINT);
            if libc::sigprocmask(libc::SIG_BLOCK, &mask, std::ptr::null_mut()) != 0 {
                return None;
            }
            let fd = libc::signalfd(-1, &mask, libc::SFD_NONBLOCK | libc::SFD_CLOEXEC);
            (fd >= 0).then_some(Self(fd))
        }
    }

    fn received_stop(&self) -> bool {
        let mut info: libc::signalfd_siginfo = unsafe { std::mem::zeroed() };
        let expected = std::mem::size_of::<libc::signalfd_siginfo>();
        // SAFETY: `self.0` is a valid non-blocking signalfd; buffer size matches `signalfd_siginfo`.
        let n = unsafe {
            libc::read(
                self.0,
                (&mut info as *mut libc::signalfd_siginfo).cast(),
                expected,
            )
        };
        n as usize == expected
    }
}

#[cfg(target_os = "linux")]
impl Drop for StopSignalFd {
    fn drop(&mut self) {
        // SAFETY: closes the owned signalfd descriptor once.
        unsafe {
            libc::close(self.0);
        }
    }
}

/// Entrypoint for `/usr/bin/nyanpasu-netd`.
pub fn run_main() -> std::process::ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let subcmd = args.get(1).map(String::as_str).unwrap_or("status");
    let config_path = args
        .iter()
        .position(|a| a == "--config")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_NETD_CONFIG_PATH));
    let watched_socket = args
        .iter()
        .position(|a| a == "--watch-socket")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_WATCHED_SOCKET_PATH));

    let sys = LinuxNetdSystem::default();
    let config = match load_config_for(subcmd, &config_path) {
        Ok(c) => c,
        Err(err) => {
            println!("{}", json!({ "ok": false, "error": err.to_string() }));
            return std::process::ExitCode::FAILURE;
        }
    };

    match subcmd {
        "apply" | "reload" => match apply_plan(&config, &sys) {
            Ok(warnings) => {
                println!("{}", json!({ "ok": true, "warnings": warnings }));
                std::process::ExitCode::SUCCESS
            }
            Err(err) => {
                println!("{}", json!({ "ok": false, "error": err.to_string() }));
                std::process::ExitCode::FAILURE
            }
        },
        "cleanup" => match cleanup_and_verify(&config, &sys) {
            Ok(report) => {
                println!("{}", json!({ "ok": true, "report": report }));
                std::process::ExitCode::SUCCESS
            }
            Err(err) => {
                println!("{}", json!({ "ok": false, "error": err.to_string() }));
                std::process::ExitCode::FAILURE
            }
        },
        "diagnostics" => {
            print!("{}", render_diagnostics_report(&config, &sys));
            std::process::ExitCode::SUCCESS
        }
        "status" => {
            let diag = collect_diagnostics(&config, &sys);
            println!("{}", json!({ "ok": true, "diagnostics": diag }));
            std::process::ExitCode::SUCCESS
        }
        "serve" => {
            // Iron law #1: unconditional startup cleanup before watching/applying.
            let _ = cleanup_and_verify(&config, &sys);
            #[cfg(target_os = "linux")]
            let stop_fd = StopSignalFd::open();
            let mut active = false;
            loop {
                #[cfg(target_os = "linux")]
                if stop_fd.as_ref().is_some_and(StopSignalFd::received_stop) {
                    let _ = cleanup_and_verify(&config, &sys);
                    return std::process::ExitCode::SUCCESS;
                }
                let current_cfg = load_config(&config_path).unwrap_or_default();
                let server_alive = watched_socket.exists();
                if current_cfg.enabled && server_alive {
                    if !active && apply_plan(&current_cfg, &sys).is_ok() {
                        active = true;
                    }
                } else if active {
                    // Iron law #2: immediate teardown when server/core disappears (< 2s).
                    let _ = cleanup_and_verify(&current_cfg, &sys);
                    active = false;
                }
                thread::sleep(Duration::from_millis(1000));
            }
        }
        _ => {
            eprintln!(
                "usage: nyanpasu-netd <apply|reload|cleanup|status|diagnostics|serve> [--config PATH] [--watch-socket PATH]"
            );
            std::process::ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    #[test]
    fn cleanup_and_serve_fall_back_to_defaults_for_an_unusable_config() {
        let dir = tempfile::tempdir().unwrap();
        let corrupt = dir.path().join("tproxy.json");
        std::fs::write(&corrupt, "{ not json").unwrap();
        let missing = dir.path().join("absent.json");
        for subcmd in ["cleanup", "serve"] {
            for path in [&corrupt, &missing] {
                assert_eq!(
                    load_config_for(subcmd, path).unwrap(),
                    OpenWrtTransparentConfig::default(),
                    "{subcmd} {}",
                    path.display()
                );
            }
        }
        // Commands that build the data plane keep rejecting a config they cannot trust.
        for subcmd in ["apply", "reload", "status", "diagnostics"] {
            assert!(load_config_for(subcmd, &corrupt).is_err(), "{subcmd}");
        }
    }

    struct FakeNetdSystem {
        tmp: tempfile::TempDir,
        snapshot: HostNetworkSnapshot,
        nft_scripts: RefCell<Vec<String>>,
        cmds: RefCell<Vec<(String, Vec<String>)>>,
        table_present_after_cleanup: bool,
    }

    impl FakeNetdSystem {
        fn new(snapshot: HostNetworkSnapshot) -> Self {
            Self {
                tmp: tempfile::tempdir().unwrap(),
                snapshot,
                nft_scripts: RefCell::new(Vec::new()),
                cmds: RefCell::new(Vec::new()),
                table_present_after_cleanup: false,
            }
        }
    }

    impl NetdSystem for FakeNetdSystem {
        fn run_nft_stdin(&self, script: &str) -> Result<String, NetdError> {
            self.nft_scripts.borrow_mut().push(script.to_owned());
            Ok(String::new())
        }

        fn run_cmd(
            &self,
            program: &str,
            args: &[String],
        ) -> Result<(i32, String, String), NetdError> {
            self.cmds
                .borrow_mut()
                .push((program.to_owned(), args.to_vec()));
            if program == "nft" && args.first().map(String::as_str) == Some("list") {
                return Ok((
                    if self.table_present_after_cleanup {
                        0
                    } else {
                        1
                    },
                    String::new(),
                    String::new(),
                ));
            }
            Ok((0, String::new(), String::new()))
        }

        fn probe_host_snapshot(&self, _config: &OpenWrtTransparentConfig) -> HostNetworkSnapshot {
            self.snapshot.clone()
        }

        fn tmp_root(&self) -> &Path {
            self.tmp.path()
        }
    }

    #[test]
    fn diagnostics_report_lists_conflicts_and_every_kernel_state_command() {
        let cfg = OpenWrtTransparentConfig {
            enabled: true,
            routing_table: 233,
            ..OpenWrtTransparentConfig::default()
        };
        let sys = FakeNetdSystem::new(HostNetworkSnapshot {
            nft_tables: vec!["inet fw4".into(), "inet openclash".into()],
            ..HostNetworkSnapshot::default()
        });

        let report = render_diagnostics_report(&cfg, &sys);

        assert!(report.contains("--- transparent proxy conflict report ---"));
        assert!(report.contains("\"has_blocking_conflicts\": true"));
        for title in [
            "--- nft list table inet nyanpasu ---",
            "--- ip rule ---",
            "--- ip -6 rule ---",
            "--- ip route show table 233 ---",
            "--- ip -6 route show table 233 ---",
        ] {
            assert!(report.contains(title), "missing {title}");
        }
        let cmds = sys.cmds.borrow();
        for (program, args) in [
            ("nft", vec!["list", "table", "inet", "nyanpasu"]),
            ("ip", vec!["-4", "rule", "show"]),
            ("ip", vec!["-6", "rule", "show"]),
            ("ip", vec!["-4", "route", "show", "table", "233"]),
            ("ip", vec!["-6", "route", "show", "table", "233"]),
        ] {
            assert!(
                cmds.iter()
                    .any(|(p, a)| p == program
                        && a.iter().map(String::as_str).eq(args.iter().copied())),
                "command not run: {program} {args:?}"
            );
        }
    }

    #[test]
    fn diagnostics_report_survives_failing_commands() {
        struct Failing(FakeNetdSystem);
        impl NetdSystem for Failing {
            fn run_nft_stdin(&self, s: &str) -> Result<String, NetdError> {
                self.0.run_nft_stdin(s)
            }
            fn run_cmd(
                &self,
                program: &str,
                _args: &[String],
            ) -> Result<(i32, String, String), NetdError> {
                if program == "nft" {
                    Err(NetdError::ExecFailed {
                        program: "nft".into(),
                        reason: "not found".into(),
                    })
                } else {
                    Ok((
                        1,
                        String::new(),
                        "RTNETLINK answers: Operation not permitted".into(),
                    ))
                }
            }
            fn probe_host_snapshot(&self, c: &OpenWrtTransparentConfig) -> HostNetworkSnapshot {
                self.0.probe_host_snapshot(c)
            }
            fn tmp_root(&self) -> &Path {
                self.0.tmp_root()
            }
        }
        let sys = Failing(FakeNetdSystem::new(HostNetworkSnapshot::default()));
        let report = render_diagnostics_report(&OpenWrtTransparentConfig::default(), &sys);
        assert!(report.contains("(unavailable: command `nft` failed: not found)"));
        assert!(report.contains("(exit 1) RTNETLINK answers: Operation not permitted"));
        assert!(report.contains("--- ip -6 route show table 100 ---"));
    }

    #[test]
    fn apply_refuses_when_blocking_conflicts_exist() {
        let cfg = OpenWrtTransparentConfig {
            enabled: true,
            ..OpenWrtTransparentConfig::default()
        };
        let sys = FakeNetdSystem::new(HostNetworkSnapshot {
            nft_tables: vec!["inet openclash".into()],
            ..HostNetworkSnapshot::default()
        });
        assert!(matches!(
            apply_plan(&cfg, &sys),
            Err(NetdError::BlockingConflicts { .. })
        ));
        assert!(sys.nft_scripts.borrow().is_empty());
    }

    #[test]
    fn apply_and_cleanup_verify_zero_residuals_and_remove_mode_a_ram_fragments() {
        let cfg = OpenWrtTransparentConfig {
            enabled: true,
            dns_mode: DnsHijackMode::DnsmasqRamFragment,
            lan_ipv4_subnets: vec!["192.168.1.1/24".parse().unwrap()],
            ..OpenWrtTransparentConfig::default()
        };

        let sys = FakeNetdSystem::new(HostNetworkSnapshot::default());
        let dns_dir = sys.tmp.path().join("dnsmasq.cfg01411c.d");
        std::fs::create_dir(&dns_dir).unwrap();

        apply_plan(&cfg, &sys).unwrap();
        assert!(dns_dir.join(DNSMASQ_RAM_FRAGMENT_NAME).is_file());
        assert_eq!(sys.nft_scripts.borrow().len(), 2); // cleanup-first + apply

        let report = cleanup_and_verify(&cfg, &sys).unwrap();
        assert!(report.verified_zero_residuals);
        assert_eq!(report.dnsmasq_fragments_removed, 1);
        assert!(!dns_dir.join(DNSMASQ_RAM_FRAGMENT_NAME).exists());
    }
}
