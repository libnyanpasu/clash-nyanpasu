//! The app's command-line tool and agent skill actions: run the bundled `nyanpasu-cli`.
//!
//! The CLI owns how it is linked onto `PATH` and how the skill is placed in an agent's
//! folder, including the standalone copy an AppImage needs because its mount disappears
//! with the app, so the GUI starts the sidecar and reads its `--json` output instead of
//! repeating that logic. Windows checks and edits the persisted PATH directly so it can
//! distinguish a removable user entry from system and inherited entries. This is a
//! desktop adapter: it is reachable only from the native desktop dispatcher.

use std::{
    io,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

use nyanpasu_paths::{InstallDirError, PathResolver};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use snafu::{ResultExt as _, Snafu};
use tokio::process::Command;

/// The sidecar's file name, without a platform extension.
const CLI_NAME: &str = "nyanpasu-cli";

/// What `nyanpasu-cli --json install` reports. The field names are the CLI's `Installed`.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct CliInstallation {
    /// The link on `PATH`.
    pub link: String,
    /// The executable the link points at.
    pub target: String,
    /// The link already pointed there, so nothing changed.
    pub already_linked: bool,
    /// Whether the link's directory is on the app's `PATH`.
    pub on_path: bool,
    /// A command that links the executable for every user, which needs elevation.
    pub system_command: String,
}

/// Whether the tool can be called by name; the CLI's `CliPathState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum CliPathState {
    /// The executable's own directory is on `PATH`: an installer or package put it there.
    OnPath,
    /// The current Windows user has this directory on their persisted PATH.
    UserPath,
    /// `~/.local/bin/nyanpasu-cli` links to this app's executable.
    Linked,
    /// The link or the AppImage copy belongs to an app that was moved or updated.
    Stale,
    /// Nothing is placed.
    NotInstalled,
    /// `~/.local/bin/nyanpasu-cli` is a file or link the tool did not place.
    Conflict,
}

/// The persisted Windows PATH status or the CLI installation report on Unix.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct CliPathReport {
    /// The bundled executable.
    pub executable: String,
    /// Whether it can be called by name.
    pub state: CliPathState,
    /// `~/.local/bin/nyanpasu-cli`, on platforms that link.
    pub link: Option<String>,
    /// Whether the directory that makes it callable is on `PATH`. `None` on macOS, where an
    /// app started from Finder does not see the `PATH` of the user's terminal.
    pub on_path: Option<bool>,
    /// A command that makes it callable: the PowerShell line that appends the app's
    /// directory to the user `PATH` on Windows, the shell `export` line elsewhere.
    pub path_command: Option<String>,
    /// The elevated command that links it for every user, on platforms that link.
    pub system_command: Option<String>,
}

/// An agent with a known skill folder; the CLI's `--agent` values.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type, strum::IntoStaticStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum SkillAgent {
    /// Claude Code: `~/.claude/skills`.
    Claude,
    /// Codex: `~/.codex/skills`.
    Codex,
    /// The shared `~/.agents/skills` folder.
    Agents,
}

/// What an agent's skill folder holds under the skill's name; the CLI's `AgentSkillState`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum AgentSkillState {
    /// Nothing.
    NotInstalled,
    /// A link (on Windows, a junction) to the app's skill folder.
    Linked,
    /// A copy of the skill as it is now.
    CopyCurrent,
    /// A copy of an older skill, which installing again refreshes.
    CopyStale,
    /// A link to another folder that exists, which only a forced install replaces.
    LinkedElsewhere,
    /// A link whose target is gone, which installing again replaces.
    Dangling,
    /// A file or folder the tool did not place, which it never replaces.
    Conflict,
}

/// One agent's line of `nyanpasu-cli --json skill status`.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct AgentSkillReport {
    /// The agent.
    pub agent: SkillAgent,
    /// The skill's entry in the agent's skill folder.
    pub directory: String,
    /// What the entry is.
    pub state: AgentSkillState,
    /// Where the entry links, when it is a link.
    pub target: Option<String>,
}

/// What `nyanpasu-cli --json skill status` reports.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct SkillReport {
    /// The skill folder agents link to.
    pub skill: String,
    /// `sha256:<hex>` of its content.
    pub digest: String,
    /// Claude Code, Codex and the shared folder, in that order.
    pub agents: Vec<AgentSkillReport>,
}

/// The command-line tool and the agent skill, as the Integrations page shows them.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct CliIntegration {
    /// Whether the tool can be called by name.
    pub cli: CliPathReport,
    /// Where each agent stands with the skill.
    pub skill: SkillReport,
}

/// What `nyanpasu-cli skill install` did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SkillInstallOutcome {
    /// A new link (on Windows, a junction) now points at the skill folder.
    Linked,
    /// The link already pointed there.
    AlreadyLinked,
    /// Links are refused, so the folder was copied; installing again refreshes it.
    Copied,
}

/// What `nyanpasu-cli --json skill install` reports.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub struct AgentSkillInstallation {
    /// The agent the skill was installed for.
    pub agent: SkillAgent,
    /// The skill's entry in the agent's skill folder.
    pub directory: String,
    /// What the install did.
    pub outcome: SkillInstallOutcome,
}

#[derive(Debug, Snafu)]
pub enum InstallCliError {
    #[cfg(windows)]
    #[snafu(display("cannot access the Windows PATH: {source}"))]
    WindowsPath { source: io::Error },
    #[snafu(display("this installation method is unavailable on this platform"))]
    UnsupportedPlatform,
    #[snafu(display("cannot find the application's install directory"))]
    InstallDir { source: InstallDirError },
    #[snafu(display("cannot run {}", path.display()))]
    Spawn { path: PathBuf, source: io::Error },
    /// The CLI exited with an error; `message` is what it printed, such as the
    /// conflicting entry.
    #[snafu(display("{message}"))]
    Refused { message: String },
    #[snafu(display("nyanpasu-cli printed a result this version does not understand"))]
    Result { source: serde_json::Error },
}

/// Links the sidecar next to the application's executable onto the user's `PATH`.
///
/// # Errors
/// Fails when the sidecar cannot be started, or when it refuses; its message names the
/// conflicting entry or the failed filesystem operation.
pub async fn install_cli(paths: &PathResolver) -> Result<CliInstallation, InstallCliError> {
    if cfg!(windows) {
        return Err(InstallCliError::UnsupportedPlatform);
    }
    run(&sidecar(paths)?, &["--json", "install"]).await
}

/// Changes only the current user's Windows PATH, using the same directory as the sidecar.
#[cfg(windows)]
pub async fn set_cli_user_path(paths: &PathResolver, enabled: bool) -> Result<(), InstallCliError> {
    let directory = paths.app_install_dir().context(InstallDirSnafu)?;
    nyanpasu_os::user_path::set_enabled(directory.to_string(), enabled)
        .await
        .context(WindowsPathSnafu)
}

#[cfg(not(windows))]
pub async fn set_cli_user_path(
    _paths: &PathResolver,
    _enabled: bool,
) -> Result<(), InstallCliError> {
    Err(InstallCliError::UnsupportedPlatform)
}

#[cfg(windows)]
async fn path_report(cli: &Path) -> Result<CliPathReport, InstallCliError> {
    use nyanpasu_os::user_path::{self, Scope};

    let directory = cli
        .parent()
        .expect("the sidecar is joined to the install directory");
    let state = match user_path::scope(directory.to_string_lossy().into_owned())
        .await
        .context(WindowsPathSnafu)?
    {
        Scope::User => CliPathState::UserPath,
        Scope::System => CliPathState::OnPath,
        Scope::Missing => CliPathState::NotInstalled,
    };
    let on_path = state != CliPathState::NotInstalled;
    Ok(CliPathReport {
        executable: cli.to_string_lossy().into_owned(),
        state,
        link: None,
        on_path: Some(on_path),
        path_command: (!on_path)
            .then(|| nyanpasu_paths::windows_path::powershell_path_command(directory)),
        system_command: None,
    })
}

#[cfg(not(windows))]
async fn path_report(cli: &Path) -> Result<CliPathReport, InstallCliError> {
    let mut path: CliPathReport = run(cli, &["--json", "install", "--check"]).await?;
    if cfg!(target_os = "macos") {
        // An app started from Finder inherits launchd's minimal PATH.
        path.on_path = None;
    }
    Ok(path)
}

/// Reports whether the tool can be called by name and where each agent stands with the
/// skill. Changes nothing, except that in an AppImage the CLI refreshes the skill's copy
/// in the app's own data folder.
///
/// # Errors
/// Fails when the sidecar cannot be started, fails, or prints something unreadable.
pub async fn cli_integration(paths: &PathResolver) -> Result<CliIntegration, InstallCliError> {
    let cli = sidecar(paths)?;
    let (path, skill) = tokio::join!(
        path_report(&cli),
        run::<SkillReport>(&cli, &["--json", "skill", "status"]),
    );
    Ok(CliIntegration {
        cli: path?,
        skill: skill?,
    })
}

/// Links the skill into `agent`'s folder or, where links are refused, copies it. `force`
/// replaces a link to another folder; the CLI never replaces a folder it did not place.
///
/// # Errors
/// Fails when the sidecar cannot be started or refuses; its message names the
/// conflicting entry or the failed filesystem operation.
pub async fn install_agent_skill(
    paths: &PathResolver,
    agent: SkillAgent,
    force: bool,
) -> Result<AgentSkillInstallation, InstallCliError> {
    let mut args = vec!["--json", "skill", "install", "--agent", agent.into()];
    if force {
        args.push("--force");
    }
    run(&sidecar(paths)?, &args).await
}

/// The sidecar next to the application's executable.
fn sidecar(paths: &PathResolver) -> Result<PathBuf, InstallCliError> {
    Ok(paths
        .app_install_dir()
        .context(InstallDirSnafu)?
        .join(format!("{CLI_NAME}{}", std::env::consts::EXE_SUFFIX))
        .into_std_path_buf())
}

fn sidecar_command(cli: &Path, args: &[&str]) -> Command {
    let mut command = Command::new(cli);
    // Piping output alone still lets Windows create a console for a GUI-launched sidecar.
    #[cfg(windows)]
    command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    command.args(args).stdin(Stdio::null()).kill_on_drop(true);
    command
}

/// Runs the sidecar with `args` and decodes the JSON it prints.
async fn run<T: DeserializeOwned>(cli: &Path, args: &[&str]) -> Result<T, InstallCliError> {
    let mut attempts = 0;
    let output = loop {
        match sidecar_command(cli, args).output().await {
            Ok(output) => break output,
            Err(err)
                if (err.kind() == io::ErrorKind::ExecutableFileBusy
                    || err.raw_os_error() == Some(26))
                    && attempts < 10 =>
            {
                attempts += 1;
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            Err(err) => return Err(err).context(SpawnSnafu { path: cli }),
        }
    };
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        return Err(InstallCliError::Refused {
            message: message.trim().trim_start_matches("error: ").to_owned(),
        });
    }
    serde_json::from_slice(&output.stdout).context(ResultSnafu)
}

#[cfg(all(test, windows))]
mod windows_tests {
    use windows_sys::Win32::System::Console::GetConsoleWindow;

    #[tokio::test]
    async fn sidecar_has_no_console() {
        const PROBE: &str = "NYANPASU_TEST_SIDECAR_CONSOLE";
        if std::env::var_os(PROBE).is_some() {
            // SAFETY: GetConsoleWindow has no preconditions and only queries this process.
            assert!(unsafe { GetConsoleWindow() }.is_null());
            return;
        }

        let name = format!(
            "{}::sidecar_has_no_console",
            module_path!().split_once("::").unwrap().1
        );
        let output = super::sidecar_command(&std::env::current_exe().unwrap(), &["--exact", &name])
            .env(PROBE, "1")
            .output()
            .await
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains("1 passed"),
            "{stdout}"
        );
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::{fs, os::unix::fs::PermissionsExt as _};

    use super::*;

    /// A stand-in for the sidecar: a script that prints `stdout` and `stderr` and exits.
    fn fake_cli(dir: &Path, stdout: &str, stderr: &str, code: u8) -> PathBuf {
        let path = dir.join("nyanpasu-cli");
        let script =
            format!("#!/bin/sh\nprintf '%s' '{stdout}'\nprintf '%s' '{stderr}' >&2\nexit {code}\n");
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[tokio::test]
    async fn the_clis_result_is_decoded() {
        let dir = tempfile::tempdir().unwrap();
        let cli = fake_cli(
            dir.path(),
            r#"{"link":"/home/u/.local/bin/nyanpasu-cli","target":"/Applications/App/nyanpasu-cli","already_linked":false,"on_path":true,"system_command":"sudo ln -sf x y"}"#,
            "",
            0,
        );

        assert_eq!(
            run::<CliInstallation>(&cli, &["--json", "install"])
                .await
                .unwrap(),
            CliInstallation {
                link: "/home/u/.local/bin/nyanpasu-cli".to_owned(),
                target: "/Applications/App/nyanpasu-cli".to_owned(),
                already_linked: false,
                on_path: true,
                system_command: "sudo ln -sf x y".to_owned(),
            }
        );
    }

    #[tokio::test]
    async fn a_refusal_carries_the_clis_message() {
        let dir = tempfile::tempdir().unwrap();
        let cli = fake_cli(
            dir.path(),
            "",
            "error: /home/u/.local/bin/nyanpasu-cli already exists and is not a link; remove it first\n",
            1,
        );

        let error = run::<CliInstallation>(&cli, &["--json", "install"])
            .await
            .unwrap_err();
        let InstallCliError::Refused { message } = &error else {
            panic!("expected a refusal, got {error:?}");
        };
        assert_eq!(
            message,
            "/home/u/.local/bin/nyanpasu-cli already exists and is not a link; remove it first"
        );
    }

    #[tokio::test]
    async fn an_unreadable_result_and_a_missing_sidecar_are_distinct_failures() {
        let dir = tempfile::tempdir().unwrap();
        let cli = fake_cli(dir.path(), "not json", "", 0);
        assert!(matches!(
            run::<CliInstallation>(&cli, &["--json", "install"])
                .await
                .unwrap_err(),
            InstallCliError::Result { .. }
        ));

        assert!(matches!(
            run::<CliInstallation>(&dir.path().join("missing"), &["--json", "install"])
                .await
                .unwrap_err(),
            InstallCliError::Spawn { .. }
        ));
    }

    #[tokio::test]
    async fn the_integration_reports_are_decoded() {
        let dir = tempfile::tempdir().unwrap();
        let cli = fake_cli(
            dir.path(),
            r#"{"executable":"/opt/app/nyanpasu-cli","state":"not_installed","link":"/home/u/.local/bin/nyanpasu-cli","on_path":false,"path_command":"export PATH=x","system_command":"sudo ln -sf x y"}"#,
            "",
            0,
        );
        assert_eq!(
            run::<CliPathReport>(&cli, &["--json", "install", "--check"])
                .await
                .unwrap(),
            CliPathReport {
                executable: "/opt/app/nyanpasu-cli".to_owned(),
                state: CliPathState::NotInstalled,
                link: Some("/home/u/.local/bin/nyanpasu-cli".to_owned()),
                on_path: Some(false),
                path_command: Some("export PATH=x".to_owned()),
                system_command: Some("sudo ln -sf x y".to_owned()),
            }
        );

        let cli = fake_cli(
            dir.path(),
            r#"{"skill":"/opt/app/skills/nyanpasu-cli","digest":"sha256:ab","agents":[{"agent":"claude","directory":"/home/u/.claude/skills/nyanpasu-cli","state":"copy_stale","target":null},{"agent":"agents","directory":"/home/u/.agents/skills/nyanpasu-cli","state":"linked_elsewhere","target":"/old/skills/nyanpasu-cli"}]}"#,
            "",
            0,
        );
        let report = run::<SkillReport>(&cli, &["--json", "skill", "status"])
            .await
            .unwrap();
        assert_eq!(report.digest, "sha256:ab");
        assert_eq!(
            report.agents[0],
            AgentSkillReport {
                agent: SkillAgent::Claude,
                directory: "/home/u/.claude/skills/nyanpasu-cli".to_owned(),
                state: AgentSkillState::CopyStale,
                target: None,
            }
        );
        assert_eq!(report.agents[1].state, AgentSkillState::LinkedElsewhere);
        assert_eq!(
            report.agents[1].target.as_deref(),
            Some("/old/skills/nyanpasu-cli")
        );
    }

    #[tokio::test]
    async fn a_skill_installation_is_decoded() {
        let dir = tempfile::tempdir().unwrap();
        let cli = fake_cli(
            dir.path(),
            r#"{"agent":"codex","directory":"/home/u/.codex/skills/nyanpasu-cli","outcome":"already_linked"}"#,
            "",
            0,
        );
        assert_eq!(
            run::<AgentSkillInstallation>(&cli, &["--json", "skill", "install"])
                .await
                .unwrap(),
            AgentSkillInstallation {
                agent: SkillAgent::Codex,
                directory: "/home/u/.codex/skills/nyanpasu-cli".to_owned(),
                outcome: SkillInstallOutcome::AlreadyLinked,
            }
        );
    }

    #[test]
    fn an_agent_is_passed_by_its_cli_name() {
        for (agent, name) in [
            (SkillAgent::Claude, "claude"),
            (SkillAgent::Codex, "codex"),
            (SkillAgent::Agents, "agents"),
        ] {
            assert_eq!(<&str>::from(agent), name);
            assert_eq!(serde_json::to_value(agent).unwrap(), name);
        }
    }
}
