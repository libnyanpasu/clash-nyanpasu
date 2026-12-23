//! The service daemon on a rooted phone. It is observed over IPC and changed with `su`, which asks
//! the user through the root manager. The commands run `android/root/nyanpasu-root.sh`, which
//! hands them to the root module where one is installed.

use std::{path::PathBuf, process::Stdio, time::Duration};

use nyanpasu_contracts::{
    elevation::{ElevationConsentError, ElevationOperation},
    service::{ServiceCommand, ServiceCommandError, ServiceProcessControl},
};
use nyanpasu_ipc::types::{ServiceStatus, StatusInfo};
use nyanpasu_server::ipc_service::IpcServiceProcessControl;
use tokio::io::AsyncWriteExt as _;

const CONTROL_SCRIPT: &str = include_str!("../../../android/kernelsu/nyanpasu.sh");
const ROOT_SCRIPT: &str = include_str!("../../../android/root/nyanpasu-root.sh");
/// Ends the control script inside the script sent to `su`.
const SCRIPT_END: &str = "NYANPASU_CONTROL_SCRIPT_END";
/// Printed first, which tells a script that failed from a shell `su` never started.
const STARTED: &str = "nyanpasu-root-started";
const MODULE_MANAGED: i32 = 20;
const NOT_DEPLOYED: i32 = 21;

/// How long a started daemon may take to answer.
const START_TIMEOUT: Duration = Duration::from_secs(20);
const START_POLL: Duration = Duration::from_millis(300);

pub(crate) struct RootServiceControl {
    probe: IpcServiceProcessControl,
    su: PathBuf,
    library_dir: PathBuf,
    /// Exists while a daemon is known to be deployed. Without root, one that does not run looks
    /// the same as one that was never installed.
    deployed: PathBuf,
}

impl RootServiceControl {
    pub(crate) fn new(
        probe: IpcServiceProcessControl,
        library_dir: PathBuf,
        deployed: PathBuf,
    ) -> Self {
        Self {
            probe,
            su: "su".into(),
            library_dir,
            deployed,
        }
    }

    async fn run(&self, command: ServiceCommand, action: &str) -> Result<(), ServiceCommandError> {
        let failed = |source| ServiceCommandError::RunElevated { command, source };
        let denied = || ServiceCommandError::AuthorizeServiceCommand {
            command,
            source: ElevationConsentError::AuthorizeElevation {
                operation: ElevationOperation::Service { command },
            },
        };
        let mut su = tokio::process::Command::new(&self.su);
        // The daemon outlives the app, so it needs the global mount namespace, not the app's.
        su.arg("-M")
            .arg("-c")
            .arg(format!(
                "sh -s {action} '{}'",
                self.library_dir.to_string_lossy()
            ))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        close_inherited(&mut su);
        let mut child = match su.spawn() {
            Ok(child) => child,
            // Root managers hide `su` from apps the user has not granted root.
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied
                ) =>
            {
                return Err(denied());
            }
            Err(error) => return Err(failed(error)),
        };
        let mut stdin = child.stdin.take().expect("piped");
        // A refused `su` exits without reading, which its status reports.
        let _ = stdin.write_all(script().as_bytes()).await;
        drop(stdin);
        let output = child.wait_with_output().await.map_err(failed)?;
        let stderr = String::from_utf8_lossy(&output.stderr);
        if !output.status.success() {
            tracing::warn!(%command, status = %output.status, "root command failed: {}", stderr.trim());
        }
        if !String::from_utf8_lossy(&output.stdout).contains(STARTED) {
            return Err(denied());
        }
        match output.status.code() {
            Some(0) if command == ServiceCommand::Uninstall => self.record_deployed(false),
            Some(NOT_DEPLOYED) => self.record_deployed(false),
            Some(0 | MODULE_MANAGED) => self.record_deployed(true),
            _ => {}
        }
        match output.status.code() {
            Some(0) => Ok(()),
            Some(MODULE_MANAGED) => Err(ServiceCommandError::ExternallyManaged { command }),
            exit_code => Err(ServiceCommandError::ServiceCommandExit {
                command,
                exit_code,
                signal: std::os::unix::process::ExitStatusExt::signal(&output.status),
            }),
        }
    }

    fn record_deployed(&self, deployed: bool) {
        let recorded = if deployed {
            std::fs::write(&self.deployed, "")
        } else {
            std::fs::remove_file(&self.deployed)
        };
        if let Err(error) = recorded
            && error.kind() != std::io::ErrorKind::NotFound
        {
            tracing::warn!(%error, "failed to record whether the root service is deployed");
        }
    }

    /// Waits until the daemon answers. The script returns once the supervisor runs, and the
    /// caller reads the daemon's state right after this.
    async fn wait_running(&self) {
        let running = async {
            while !self.is_running().await {
                tokio::time::sleep(START_POLL).await;
            }
        };
        if tokio::time::timeout(START_TIMEOUT, running).await.is_err() {
            tracing::warn!("the root service does not answer yet");
        }
    }

    async fn is_running(&self) -> bool {
        self.probe
            .probe()
            .await
            .ok()
            .and_then(|status| serde_json::from_str::<serde_json::Value>(&status).ok())
            .is_some_and(|status| status["server"].is_object())
    }
}

#[async_trait::async_trait]
impl ServiceProcessControl for RootServiceControl {
    async fn probe(&self) -> Result<String, ServiceCommandError> {
        let status = self.probe.probe().await?;
        let mut info: StatusInfo<'_> = serde_json::from_str(&status)
            .map_err(|source| ServiceCommandError::ParseServiceStatus { source })?;
        if info.status == ServiceStatus::NotInstalled && self.deployed.exists() {
            info.status = ServiceStatus::Stopped;
        }
        serde_json::to_string(&info)
            .map_err(|source| ServiceCommandError::ParseServiceStatus { source })
    }

    /// A stopped module looks like an absent daemon from here; starting it is what was asked.
    async fn install(&self) -> Result<(), ServiceCommandError> {
        match self.run(ServiceCommand::Install, "install").await {
            Err(ServiceCommandError::ExternallyManaged { .. }) => {
                self.run(ServiceCommand::Start, "start").await?;
            }
            result => result?,
        }
        self.wait_running().await;
        Ok(())
    }

    async fn uninstall(&self) -> Result<(), ServiceCommandError> {
        self.run(ServiceCommand::Uninstall, "uninstall").await
    }

    async fn start_daemon(&self) -> Result<(), ServiceCommandError> {
        self.run(ServiceCommand::Start, "start").await?;
        self.wait_running().await;
        Ok(())
    }

    async fn stop_daemon(&self) -> Result<(), ServiceCommandError> {
        self.run(ServiceCommand::Stop, "stop").await
    }

    async fn update(&self) -> Result<(), ServiceCommandError> {
        self.run(ServiceCommand::Update, "update").await?;
        self.wait_running().await;
        Ok(())
    }
}

/// The text given to the root shell.
fn script() -> String {
    format!(
        "echo {STARTED}\ncontrol_script() {{\ncat <<'{SCRIPT_END}'\n{CONTROL_SCRIPT}\n{SCRIPT_END}\n}}\n{ROOT_SCRIPT}"
    )
}

/// The TUN device is inheritable while a core uses it. A daemon that inherited it as well would
/// keep the VPN open.
fn close_inherited(command: &mut tokio::process::Command) {
    // SAFETY: the closure only calls `fcntl`, which is async-signal-safe.
    unsafe {
        command.pre_exec(|| {
            for descriptor in 3..1024 {
                libc::fcntl(descriptor, libc::F_SETFD, libc::FD_CLOEXEC);
            }
            Ok(())
        });
    }
}

#[cfg(test)]
mod tests;
