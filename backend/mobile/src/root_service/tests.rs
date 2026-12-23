use std::os::unix::fs::PermissionsExt as _;

use super::*;

/// A control whose `su` runs `body`.
fn control(dir: &tempfile::TempDir, body: &str) -> RootServiceControl {
    let su = dir.path().join("su");
    std::fs::write(&su, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&su, std::fs::Permissions::from_mode(0o755)).unwrap();
    RootServiceControl {
        su,
        ..RootServiceControl::new(
            IpcServiceProcessControl::new(
                nyanpasu_ipc::client::Client::new("nyanpasu-mobile-test-absent").unwrap(),
            ),
            "/data/app/lib/arm64".into(),
            dir.path().join("deployed"),
        )
    }
}

#[tokio::test]
async fn a_refused_or_missing_su_is_an_authorization_error() {
    let dir = tempfile::tempdir().unwrap();
    let refused = control(&dir, "echo 'Permission denied' >&2; exit 13");
    assert!(matches!(
        refused.stop_daemon().await,
        Err(ServiceCommandError::AuthorizeServiceCommand { .. })
    ));

    let missing = RootServiceControl {
        su: dir.path().join("absent"),
        ..refused
    };
    assert!(matches!(
        missing.stop_daemon().await,
        Err(ServiceCommandError::AuthorizeServiceCommand { .. })
    ));
}

#[tokio::test]
async fn a_module_refuses_what_the_root_manager_does() {
    let dir = tempfile::tempdir().unwrap();
    let control = control(&dir, &format!("cat >/dev/null; echo {STARTED}; exit 20"));
    assert!(matches!(
        control.uninstall().await,
        Err(ServiceCommandError::ExternallyManaged {
            command: ServiceCommand::Uninstall
        })
    ));
}

#[tokio::test]
async fn a_failed_script_reports_its_exit_code() {
    let dir = tempfile::tempdir().unwrap();
    let control = control(&dir, &format!("cat >/dev/null; echo {STARTED}; exit 21"));
    assert!(matches!(
        control.stop_daemon().await,
        Err(ServiceCommandError::ServiceCommandExit {
            exit_code: Some(21),
            ..
        })
    ));
}

#[tokio::test]
async fn the_shell_gets_the_action_the_library_directory_and_the_control_script() {
    let dir = tempfile::tempdir().unwrap();
    let seen = dir.path().join("seen");
    let control = control(
        &dir,
        &format!(
            "echo \"$@\" >{0}.args; cat >{0}; echo {STARTED}",
            seen.display()
        ),
    );
    control.stop_daemon().await.unwrap();

    let args = std::fs::read_to_string(dir.path().join("seen.args")).unwrap();
    assert_eq!(args.trim(), "-M -c sh -s stop '/data/app/lib/arm64'");

    // Only the function's definition runs here, not the root script behind it.
    let sent = std::fs::read_to_string(&seen).unwrap();
    let prelude = sent.strip_suffix(ROOT_SCRIPT).unwrap();
    let printed = std::process::Command::new("sh")
        .arg("-c")
        .arg(format!("{prelude}\ncontrol_script"))
        .output()
        .unwrap();
    let printed = String::from_utf8(printed.stdout).unwrap();
    assert_eq!(
        printed.trim_end(),
        format!("{STARTED}\n{CONTROL_SCRIPT}").trim_end()
    );
}

async fn status(control: &RootServiceControl) -> ServiceStatus {
    let status = control.probe().await.unwrap();
    serde_json::from_str::<StatusInfo<'_>>(&status)
        .unwrap()
        .status
}

#[tokio::test]
async fn a_deployed_daemon_that_does_not_run_is_stopped_rather_than_absent() {
    let dir = tempfile::tempdir().unwrap();
    let answer = |code| format!("cat >/dev/null; echo {STARTED}; exit {code}");
    assert_eq!(
        status(&control(&dir, &answer(0))).await,
        ServiceStatus::NotInstalled
    );

    control(&dir, &answer(0)).stop_daemon().await.unwrap();
    assert_eq!(
        status(&control(&dir, &answer(0))).await,
        ServiceStatus::Stopped
    );

    // Someone deleted it behind the app's back.
    let gone = control(&dir, &answer(NOT_DEPLOYED));
    gone.stop_daemon().await.unwrap_err();
    assert_eq!(status(&gone).await, ServiceStatus::NotInstalled);

    let removed = control(&dir, &answer(0));
    removed.stop_daemon().await.unwrap();
    removed.uninstall().await.unwrap();
    assert_eq!(status(&removed).await, ServiceStatus::NotInstalled);
}
