//! Service process commands and the OS implementation of process control.

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::ExitStatus,
    sync::Arc,
};

#[cfg(unix)]
use std::os::unix::process::ExitStatusExt;

#[cfg(windows)]
use nyanpasu_contracts::service::SessionEndingSnafu;
use nyanpasu_contracts::{
    elevation::{ElevationConsent, ElevationOperation},
    service::{
        AuthorizeServiceCommandSnafu, ResolveServiceDirsSnafu, ResolveServiceUserSnafu,
        RunElevatedSnafu, RunServiceStatusSnafu, ServiceCommand, ServiceCommandError,
        ServiceCommandExitSnafu, ServiceProcessControl, ServiceStatusExitSnafu,
        ServiceStatusNotUtf8Snafu,
    },
};

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
use runas::Command as RunasCommand;
use snafu::{ResultExt, ensure};

use crate::elevation::runner::{CommandRunner, OsCommandRunner};

fn signal(status: &ExitStatus) -> Option<i32> {
    #[cfg(unix)]
    {
        status.signal()
    }
    #[cfg(not(unix))]
    {
        let _ = status;
        None
    }
}

/// The service binary's name, without the platform's executable suffix.
const SERVICE_BINARY: &str = "nyanpasu-service";

/// The `nyanpasu-service` binary, shipped next to the executable.
pub fn service_binary(install_dir: &Path) -> PathBuf {
    install_dir.join(format!("{SERVICE_BINARY}{}", std::env::consts::EXE_SUFFIX))
}

/// Resolves the current user and builds the service installation command arguments.
pub async fn get_service_install_args(
    data_dir: &Path,
    config_dir: &Path,
    app_dir: &Path,
) -> Result<Vec<OsString>, ServiceCommandError> {
    let user = {
        #[cfg(windows)]
        {
            nyanpasu_utils::os::get_current_user_sid()
                .await
                .context(ResolveServiceUserSnafu)?
        }
        #[cfg(not(windows))]
        {
            whoami::username().context(ResolveServiceUserSnafu)?
        }
    };

    let args: Vec<OsString> = vec![
        "install".into(),
        "--user".into(),
        user.into(),
        "--nyanpasu-data-dir".into(),
        data_dir.into(),
        "--nyanpasu-config-dir".into(),
        config_dir.into(),
        "--nyanpasu-app-dir".into(),
        app_dir.into(),
    ];

    Ok(args)
}

/// Runs `nyanpasu-service` elevated and waits for it to exit successfully.
/// Arguments stay lazy so refusal also precedes install's user-lookup processes.
async fn run_elevated(
    command: ServiceCommand,
    service_binary: &Path,
    args: impl std::future::Future<Output = Result<Vec<OsString>, ServiceCommandError>>,
    consent: &dyn ElevationConsent,
    runner: Arc<dyn CommandRunner>,
) -> Result<(), ServiceCommandError> {
    consent
        .authorize(ElevationOperation::Service { command })
        .context(AuthorizeServiceCommandSnafu { command })?;
    let args = args.await?;
    #[cfg(windows)]
    ensure_session_active()?;
    let service_binary = service_binary.to_path_buf();
    let status = crate::blocking::join(
        tokio::task::spawn_blocking(move || {
            #[cfg(windows)]
            ensure_session_active()?;
            #[cfg(target_os = "linux")]
            {
                let mut pkexec = std::process::Command::new("pkexec");
                pkexec
                    .arg("--disable-internal-agent")
                    .arg(&service_binary)
                    .args(&args)
                    .stdin(std::process::Stdio::null());
                let status = runner.command(&mut pkexec).context(RunElevatedSnafu { command })?;
                if status.code() == Some(127) {
                    return Err(ServiceCommandError::RunElevated {
                        command,
                        source: std::io::Error::other(
                            "polkit authorization or the service command failed (exit 127); check that a graphical authentication agent is available for the current desktop session",
                        ),
                    });
                }
                Ok(status)
            }
            #[cfg(not(any(target_os = "linux", target_os = "macos")))]
            {
                runner
                    .runas(
                        RunasCommand::new(service_binary.as_path())
                            .args(&args)
                            .gui(true)
                            .show(false),
                    )
                    .context(RunElevatedSnafu { command })
            }
            #[cfg(target_os = "macos")]
            {
                use crate::elevation::macos;
                let args = args
                    .iter()
                    .map(|arg| format!("'{}'", arg.to_string_lossy().replace('\'', "'\\''")))
                    .collect::<Vec<_>>();
                match macos::sudo(service_binary.to_string_lossy(), &args, runner.as_ref()) {
                    Ok(()) => Ok(std::process::ExitStatus::from_raw(0)),
                    Err(e) => {
                        tracing::error!("failed to run the service {command} command: {}", e);
                        Err(e)
                    }
                }
                .context(RunElevatedSnafu { command })
            }
        })
        .await,
    )?;
    ensure!(
        status.success(),
        ServiceCommandExitSnafu {
            command,
            exit_code: status.code(),
            signal: signal(&status),
        }
    );
    Ok(())
}

/// Installs the service with the supplied application directories.
pub async fn install_service(
    consent: &dyn ElevationConsent,
    service_binary: &Path,
    data_dir: &Path,
    config_dir: &Path,
    app_dir: &Path,
) -> Result<(), ServiceCommandError> {
    run_elevated(
        ServiceCommand::Install,
        service_binary,
        get_service_install_args(data_dir, config_dir, app_dir),
        consent,
        Arc::new(OsCommandRunner),
    )
    .await
}

/// Use the same account, paths and policy for prompted and elevated updates.
pub async fn service_update_args(
    paths: &nyanpasu_paths::PathResolver,
) -> Result<Vec<OsString>, ServiceCommandError> {
    let app = paths.app_install_dir().context(ResolveServiceDirsSnafu)?;
    let mut args = get_service_install_args(
        paths.app_data_dir().as_std_path(),
        paths.app_config_dir().as_std_path(),
        app.as_std_path(),
    )
    .await?;
    args[0] = "update".into();
    args.extend([
        "--force".into(),
        "--local-ipc-policy".into(),
        "disable".into(),
    ]);
    Ok(args)
}

/// Removes the service through its elevated command.
pub async fn uninstall_service(
    consent: &dyn ElevationConsent,
    service_binary: &Path,
) -> Result<(), ServiceCommandError> {
    run_elevated(
        ServiceCommand::Uninstall,
        service_binary,
        async { Ok(vec!["uninstall".into()]) },
        consent,
        Arc::new(OsCommandRunner),
    )
    .await
}

/// Starts the service daemon through its elevated command.
pub async fn start_service(
    consent: &dyn ElevationConsent,
    service_binary: &Path,
) -> Result<(), ServiceCommandError> {
    run_elevated(
        ServiceCommand::Start,
        service_binary,
        async { Ok(vec!["start".into()]) },
        consent,
        Arc::new(OsCommandRunner),
    )
    .await
}

/// Stops the service daemon through its elevated command.
pub async fn stop_service(
    consent: &dyn ElevationConsent,
    service_binary: &Path,
) -> Result<(), ServiceCommandError> {
    run_elevated(
        ServiceCommand::Stop,
        service_binary,
        async { Ok(vec!["stop".into()]) },
        consent,
        Arc::new(OsCommandRunner),
    )
    .await
}

/// Restarts the service daemon through its elevated command.
pub async fn restart_service(
    consent: &dyn ElevationConsent,
    service_binary: &Path,
) -> Result<(), ServiceCommandError> {
    run_elevated(
        ServiceCommand::Restart,
        service_binary,
        async { Ok(vec!["restart".into()]) },
        consent,
        Arc::new(OsCommandRunner),
    )
    .await
}

/// Returns raw UTF-8 status output after checking the service process exit status.
pub async fn status(service_binary: &Path) -> Result<String, ServiceCommandError> {
    status_with_runner(service_binary, &OsCommandRunner).await
}

#[tracing::instrument(name = "status", skip(runner))]
async fn status_with_runner(
    service_binary: &Path,
    runner: &dyn CommandRunner,
) -> Result<String, ServiceCommandError> {
    #[cfg(windows)]
    ensure_session_active()?;
    let mut cmd = tokio::process::Command::new(service_binary);
    cmd.args(["status", "--json"]);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let output = runner
        .output(&mut cmd)
        .await
        .context(RunServiceStatusSnafu)?;
    ensure!(
        output.status.success(),
        ServiceStatusExitSnafu {
            exit_code: output.status.code(),
            signal: signal(&output.status),
        }
    );
    let status = String::from_utf8(output.stdout).context(ServiceStatusNotUtf8Snafu)?;
    tracing::trace!("service status: {}", status);
    Ok(status)
}

#[cfg(windows)]
fn ensure_session_active() -> Result<(), ServiceCommandError> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SHUTTINGDOWN};

    // SAFETY: GetSystemMetrics reads an OS metric and takes no pointers.
    ensure!(
        unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) } == 0,
        SessionEndingSnafu
    );
    Ok(())
}

/// Runs service commands against the binary and application directories supplied by the shell.
pub struct OsServiceProcessControl {
    service_binary: PathBuf,
    paths: nyanpasu_paths::PathResolver,
    consent: Arc<dyn ElevationConsent>,
    runner: Arc<dyn CommandRunner>,
}

impl OsServiceProcessControl {
    /// Binds service process control to the supplied executable and path resolver;
    /// `consent` is checked before every elevated service command.
    pub fn new(
        service_binary: PathBuf,
        paths: nyanpasu_paths::PathResolver,
        consent: Arc<dyn ElevationConsent>,
    ) -> Self {
        Self {
            service_binary,
            paths,
            consent,
            runner: Arc::new(OsCommandRunner),
        }
    }

    /// Intercepts status probes and elevated launches while retaining the real adapter.
    #[cfg(feature = "test-support")]
    pub fn new_with_runner(
        service_binary: PathBuf,
        paths: nyanpasu_paths::PathResolver,
        consent: Arc<dyn ElevationConsent>,
        runner: Arc<dyn CommandRunner>,
    ) -> Self {
        Self {
            service_binary,
            paths,
            consent,
            runner,
        }
    }
}

#[async_trait::async_trait]
impl ServiceProcessControl for OsServiceProcessControl {
    async fn probe(&self) -> Result<String, ServiceCommandError> {
        status_with_runner(&self.service_binary, self.runner.as_ref()).await
    }

    async fn install(&self) -> Result<(), ServiceCommandError> {
        let app_dir = self
            .paths
            .app_install_dir()
            .context(ResolveServiceDirsSnafu)?;
        run_elevated(
            ServiceCommand::Install,
            &self.service_binary,
            get_service_install_args(
                self.paths.app_data_dir().as_std_path(),
                self.paths.app_config_dir().as_std_path(),
                app_dir.as_std_path(),
            ),
            self.consent.as_ref(),
            self.runner.clone(),
        )
        .await
    }

    async fn uninstall(&self) -> Result<(), ServiceCommandError> {
        run_elevated(
            ServiceCommand::Uninstall,
            &self.service_binary,
            async { Ok(vec!["uninstall".into()]) },
            self.consent.as_ref(),
            self.runner.clone(),
        )
        .await
    }

    async fn start_daemon(&self) -> Result<(), ServiceCommandError> {
        run_elevated(
            ServiceCommand::Start,
            &self.service_binary,
            async { Ok(vec!["start".into()]) },
            self.consent.as_ref(),
            self.runner.clone(),
        )
        .await
    }

    async fn stop_daemon(&self) -> Result<(), ServiceCommandError> {
        run_elevated(
            ServiceCommand::Stop,
            &self.service_binary,
            async { Ok(vec!["stop".into()]) },
            self.consent.as_ref(),
            self.runner.clone(),
        )
        .await
    }

    async fn update(&self) -> Result<(), ServiceCommandError> {
        run_elevated(
            ServiceCommand::Update,
            &self.service_binary,
            service_update_args(&self.paths),
            self.consent.as_ref(),
            self.runner.clone(),
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn update_resets_the_store_for_the_desktop_account_and_current_paths() {
        let paths =
            nyanpasu_paths::PathResolver::with_base_dirs("my config".into(), "my data".into())
                .with_install_dir("my app".into());
        let args = service_update_args(&paths).await.unwrap();
        assert_eq!(args[0], "update");
        assert_eq!(args[1], "--user");
        assert!(!args[2].is_empty());
        #[cfg(windows)]
        assert!(args[2].to_string_lossy().starts_with("S-"));
        assert_eq!(
            args[3..],
            [
                "--nyanpasu-data-dir",
                "my data",
                "--nyanpasu-config-dir",
                "my config",
                "--nyanpasu-app-dir",
                "my app",
                "--force",
                "--local-ipc-policy",
                "disable"
            ]
        );
    }

    #[tokio::test]
    async fn refused_service_command_never_spawns() {
        use crate::elevation::{RefuseElevation, runner::CountingRunner};
        use nyanpasu_contracts::elevation::ElevationConsentError;
        use std::sync::atomic::{AtomicUsize, Ordering};

        let runner = Arc::new(CountingRunner::default());
        let prepared = AtomicUsize::new(0);
        for command in [
            ServiceCommand::Install,
            ServiceCommand::Update,
            ServiceCommand::Uninstall,
            ServiceCommand::Start,
            ServiceCommand::Stop,
            ServiceCommand::Restart,
        ] {
            let error = run_elevated(
                command,
                Path::new("unused-service"),
                async {
                    prepared.fetch_add(1, Ordering::SeqCst);
                    Ok(vec![command.to_string().into()])
                },
                &RefuseElevation,
                runner.clone(),
            )
            .await
            .unwrap_err();
            assert_eq!(
                runner.0.load(Ordering::SeqCst),
                0,
                "{command} launched a process"
            );
            assert_eq!(
                prepared.load(Ordering::SeqCst),
                0,
                "{command} prepared its helper"
            );
            assert!(
                matches!(error, ServiceCommandError::AuthorizeServiceCommand {
                command: actual,
                source: ElevationConsentError::AuthorizeElevation {
                    operation: ElevationOperation::Service { command: requested }
                }
            } if actual == command && requested == command)
            );
        }
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn service_polkit_uses_the_desktop_agent_and_reports_unavailable_authentication() {
        use nyanpasu_contracts::elevation::{ElevationConsentError, ElevationOperation};
        use std::sync::{
            Mutex,
            atomic::{AtomicI32, Ordering},
        };

        struct Allow;
        impl ElevationConsent for Allow {
            fn authorize(&self, _: ElevationOperation) -> Result<(), ElevationConsentError> {
                Ok(())
            }
        }
        struct RecordingRunner(Mutex<Vec<OsString>>, AtomicI32);
        #[async_trait::async_trait]
        impl CommandRunner for RecordingRunner {
            fn runas(&self, _: &mut runas::Command) -> std::io::Result<ExitStatus> {
                panic!("Linux service must use pkexec directly")
            }
            async fn output(
                &self,
                _: &mut tokio::process::Command,
            ) -> std::io::Result<std::process::Output> {
                panic!("an elevated service command does not read status output")
            }
            fn command(&self, command: &mut std::process::Command) -> std::io::Result<ExitStatus> {
                assert_eq!(command.get_program(), "pkexec");
                *self.0.lock().unwrap() = command.get_args().map(OsString::from).collect();
                Ok(ExitStatus::from_raw(self.1.load(Ordering::SeqCst) << 8))
            }
        }

        let runner = Arc::new(RecordingRunner(Mutex::new(Vec::new()), AtomicI32::new(127)));
        let error = run_elevated(
            ServiceCommand::Start,
            Path::new("/path with spaces/nyanpasu-service"),
            async { Ok(vec!["start".into()]) },
            &Allow,
            runner.clone(),
        )
        .await
        .unwrap_err();
        assert_eq!(
            *runner.0.lock().unwrap(),
            [
                "--disable-internal-agent",
                "/path with spaces/nyanpasu-service",
                "start"
            ]
            .map(OsString::from),
        );
        assert!(error.to_string().contains("graphical authentication agent"));

        runner.1.store(0, Ordering::SeqCst);
        run_elevated(
            ServiceCommand::Start,
            Path::new("/service"),
            async { Ok(vec!["start".into()]) },
            &Allow,
            runner.clone(),
        )
        .await
        .unwrap();
        runner.1.store(126, Ordering::SeqCst);
        let cancelled = run_elevated(
            ServiceCommand::Start,
            Path::new("/service"),
            async { Ok(vec!["start".into()]) },
            &Allow,
            runner,
        )
        .await
        .unwrap_err();
        assert!(matches!(
            cancelled,
            ServiceCommandError::ServiceCommandExit {
                exit_code: Some(126),
                ..
            }
        ));
    }

    #[test]
    fn a_failed_command_names_the_command_and_how_it_ended() {
        let error = ServiceCommandError::ServiceCommandExit {
            command: ServiceCommand::Install,
            exit_code: Some(5),
            signal: None,
        };

        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({
                "kind": "service_command_exit",
                "command": "install",
                "exit_code": 5,
                "signal": null,
            })
        );
        assert!(error.to_string().contains("install"), "{error}");
    }

    #[test]
    fn the_service_binary_sits_next_to_the_executable() {
        let dir = tempfile::tempdir().unwrap();

        let binary = service_binary(dir.path());

        assert_eq!(binary.parent(), Some(dir.path()));
        assert_eq!(
            binary.file_name().unwrap().to_str(),
            Some(format!("nyanpasu-service{}", std::env::consts::EXE_SUFFIX).as_str())
        );
    }

    #[test]
    fn the_io_error_stays_out_of_the_wire_form_but_in_the_message() {
        let error = ServiceCommandError::RunElevated {
            command: ServiceCommand::Start,
            source: std::io::Error::other("the user cancelled"),
        };

        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({ "kind": "run_elevated", "command": "start" })
        );
        assert!(error.to_string().contains("the user cancelled"), "{error}");
    }
}
