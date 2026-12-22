use std::{os::unix::net::UnixListener as StdUnixListener, path::Path};

use nyanpasu_ipc::api::{
    RBuilder,
    status::{CoreInfos, CoreState, CoreStateDetail, RuntimeInfos, StatusResBody},
};
use tokio::{
    io::{AsyncReadExt as _, AsyncWriteExt as _},
    net::UnixListener,
};

use super::*;

fn control(socket: &Path) -> IpcServiceProcessControl {
    IpcServiceProcessControl::new(Client::at_path(socket).unwrap())
}

async fn probe(socket: &Path) -> Result<StatusInfo<'static>, ServiceCommandError> {
    let output = control(socket).probe().await?;
    Ok(serde_json::from_str(&output).unwrap())
}

fn status_body() -> StatusResBody<'static> {
    StatusResBody {
        log_query_version: None,
        version: Cow::Borrowed("2.0.5"),
        core_infos: CoreInfos {
            instance_id: None,
            r#type: None,
            state: CoreState::Stopped(None),
            state_changed_at: 0,
            config_path: None,
            controller: None,
            health: None,
            revision: None,
            detail: Some(CoreStateDetail::Stopped { reason: None }),
        },
        runtime_infos: RuntimeInfos {
            service_data_dir: Cow::Owned("service-data".into()),
            service_config_dir: Cow::Owned("service-config".into()),
            nyanpasu_config_dir: Cow::Owned("config".into()),
            nyanpasu_data_dir: Cow::Owned("data".into()),
        },
        logs: None,
    }
}

/// Answers one request with `body` as a JSON response.
async fn answer_once(listener: UnixListener, body: String) {
    let (mut stream, _) = listener.accept().await.unwrap();
    let mut request = Vec::new();
    while !request.windows(4).any(|window| window == b"\r\n\r\n") {
        assert_ne!(stream.read_buf(&mut request).await.unwrap(), 0);
    }
    let response = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes()).await.unwrap();
    stream.shutdown().await.unwrap();
}

#[tokio::test]
async fn an_answering_daemon_is_running_with_its_own_version() {
    let dir = tempfile::tempdir().unwrap();
    let socket = dir.path().join("service.sock");
    let listener = UnixListener::bind(&socket).unwrap();
    let body = serde_json::to_string(&RBuilder::success(status_body())).unwrap();
    let daemon = tokio::spawn(answer_once(listener, body));

    let info = probe(&socket).await.unwrap();
    daemon.await.unwrap();

    assert_eq!(info.status, ServiceStatus::Running);
    assert_eq!(info.version, "2.0.5");
    assert_eq!(info.server.unwrap().version, "2.0.5");
}

#[tokio::test]
async fn a_missing_socket_is_not_installed() {
    let dir = tempfile::tempdir().unwrap();

    let info = probe(&dir.path().join("service.sock")).await.unwrap();

    assert_eq!(info.status, ServiceStatus::NotInstalled);
    assert_eq!(info.version, "");
    assert!(info.server.is_none());
}

#[tokio::test]
async fn a_refused_connection_is_stopped() {
    let dir = tempfile::tempdir().unwrap();
    let socket = dir.path().join("service.sock");
    drop(StdUnixListener::bind(&socket).unwrap());

    let info = probe(&socket).await.unwrap();

    assert_eq!(info.status, ServiceStatus::Stopped);
    assert!(info.server.is_none());
}

#[tokio::test]
async fn an_unreadable_answer_is_an_error_and_not_a_state() {
    let dir = tempfile::tempdir().unwrap();
    let socket = dir.path().join("service.sock");
    let listener = UnixListener::bind(&socket).unwrap();
    let daemon = tokio::spawn(answer_once(listener, "not json".to_owned()));

    let error = probe(&socket).await.unwrap_err();
    daemon.await.unwrap();

    assert!(matches!(
        error,
        ServiceCommandError::RunServiceStatus { .. }
    ));
}

#[tokio::test(start_paused = true)]
async fn a_silent_daemon_times_out() {
    let dir = tempfile::tempdir().unwrap();
    let socket = dir.path().join("service.sock");
    // Never accepted: the connection stays in the backlog without an answer.
    let _listener = StdUnixListener::bind(&socket).unwrap();

    let error = probe(&socket).await.unwrap_err();

    assert!(matches!(
        error,
        ServiceCommandError::TimedOut { limit_ms: 3000 }
    ));
}

#[tokio::test]
async fn no_command_reaches_the_daemon() {
    let dir = tempfile::tempdir().unwrap();
    let control = control(&dir.path().join("service.sock"));

    for (result, expected) in [
        (control.install().await, ServiceCommand::Install),
        (control.uninstall().await, ServiceCommand::Uninstall),
        (control.start_daemon().await, ServiceCommand::Start),
        (control.stop_daemon().await, ServiceCommand::Stop),
        (control.update().await, ServiceCommand::Update),
    ] {
        assert!(matches!(
            result,
            Err(ServiceCommandError::ExternallyManaged { command }) if command == expected
        ));
    }
}
