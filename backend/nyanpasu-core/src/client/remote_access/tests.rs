//! The serial owner's ordering, ownership and truthfulness, with a gated fake listener.

use std::{collections::VecDeque, sync::Arc};

use nyanpasu_config::application::{HttpAccessConfig, ReleaseChannel, RemoteAccessConfig};
use nyanpasu_runtime_values::runtime::{DegradationReason, MutationOutcome};
use parking_lot::Mutex;
use tokio::sync::oneshot;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::{RemoteAccessArgs, RemoteAccessClient, SetRemoteAccessError};
use crate::client::{
    application::ApplicationClient,
    http_server::{HttpServerControl, HttpServerControlError, HttpServerFault, HttpServerStatus},
    local_socket::{
        LocalSocketControl, LocalSocketControlError, LocalSocketFault, LocalSocketStatus,
    },
};
use nyanpasu_config::application::LocalSocketAccessConfig;

const OPEN_PORT: u16 = 40123;

/// One `configure` call that parks until the test releases it.
struct Gate {
    entered: oneshot::Sender<()>,
    release: oneshot::Receiver<()>,
}

struct Handle {
    entered: oneshot::Receiver<()>,
    release: oneshot::Sender<()>,
}

#[derive(Default)]
struct FakeListener {
    gates: Mutex<VecDeque<Gate>>,
    configured: Mutex<Vec<HttpAccessConfig>>,
    fault: Mutex<Option<HttpServerFault>>,
    fail: Mutex<bool>,
    shutdowns: Mutex<u32>,
}

impl FakeListener {
    /// The next unclaimed `configure` call parks until the handle releases it.
    fn gate_next(&self) -> Handle {
        let (entered_tx, entered) = oneshot::channel();
        let (release, release_rx) = oneshot::channel();
        self.gates.lock().push_back(Gate {
            entered: entered_tx,
            release: release_rx,
        });
        Handle { entered, release }
    }

    fn configurations(&self) -> Vec<HttpAccessConfig> {
        self.configured.lock().clone()
    }
}

#[async_trait::async_trait]
impl HttpServerControl for FakeListener {
    async fn status(&self) -> anyhow::Result<HttpServerStatus> {
        Ok(HttpServerStatus::default())
    }

    async fn configure(&self, config: &HttpAccessConfig) -> anyhow::Result<HttpServerStatus> {
        self.configured.lock().push(config.clone());
        let gate = self.gates.lock().pop_front();
        if let Some(gate) = gate {
            let _ = gate.entered.send(());
            let _ = gate.release.await;
        }
        anyhow::ensure!(!*self.fail.lock(), "listener failure");
        if !config.enabled {
            return Ok(HttpServerStatus::default());
        }
        if let Some(fault) = *self.fault.lock() {
            return Ok(HttpServerStatus {
                fault: Some(fault),
                ..Default::default()
            });
        }
        let port = config.port.unwrap_or(OPEN_PORT);
        Ok(HttpServerStatus {
            enabled: true,
            url: Some(format!("http://127.0.0.1:{port}/")),
            port: Some(port),
            tls: None,
            fault: None,
            listener_generation: 0,
        })
    }

    async fn shutdown(&self) -> anyhow::Result<()> {
        *self.shutdowns.lock() += 1;
        Ok(())
    }
}

#[derive(Default)]
struct FakeLocalSocket {
    configured: Mutex<Vec<LocalSocketAccessConfig>>,
    fault: Mutex<Option<LocalSocketFault>>,
    fail: Mutex<bool>,
    shutdowns: Mutex<u32>,
    enabled: Mutex<bool>,
}

impl FakeLocalSocket {
    fn configurations(&self) -> Vec<LocalSocketAccessConfig> {
        self.configured.lock().clone()
    }
}

#[async_trait::async_trait]
impl LocalSocketControl for FakeLocalSocket {
    async fn status(&self) -> anyhow::Result<LocalSocketStatus> {
        let enabled = *self.enabled.lock();
        let fault = *self.fault.lock();
        Ok(LocalSocketStatus {
            enabled: enabled && fault.is_none(),
            endpoint: (enabled && fault.is_none()).then(|| "/tmp/test-rpc.sock".into()),
            fault,
        })
    }

    async fn configure(
        &self,
        config: &LocalSocketAccessConfig,
    ) -> anyhow::Result<LocalSocketStatus> {
        self.configured.lock().push(config.clone());
        anyhow::ensure!(!*self.fail.lock(), "local socket failure");
        *self.enabled.lock() = config.enabled;
        if !config.enabled {
            return Ok(LocalSocketStatus::default());
        }
        if let Some(fault) = *self.fault.lock() {
            return Ok(LocalSocketStatus {
                enabled: false,
                endpoint: None,
                fault: Some(fault),
            });
        }
        Ok(LocalSocketStatus {
            enabled: true,
            endpoint: Some("/tmp/test-rpc.sock".into()),
            fault: None,
        })
    }

    async fn shutdown(&self) -> anyhow::Result<()> {
        *self.shutdowns.lock() += 1;
        *self.enabled.lock() = false;
        Ok(())
    }
}

impl Fixture {
    /// Stops every owner the fixture started, so no test leaks a background actor.
    async fn finish(self) {
        self.stop_keeping_files().await;
    }

    /// Stops the owners and returns the directory holding the config, to reload it.
    async fn stop_keeping_files(self) -> (tempfile::TempDir, camino::Utf8PathBuf) {
        self.shutdown.cancel();
        self.tasks.close();
        self.tasks.wait().await;
        (self.dir, self.config_path)
    }
}

struct Fixture {
    client: RemoteAccessClient,
    listener: Arc<FakeListener>,
    local_socket: Arc<FakeLocalSocket>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
    config_path: camino::Utf8PathBuf,
    dir: tempfile::TempDir,
}

async fn fixture(with_listener: bool) -> Fixture {
    fixture_with_adapters(with_listener, false).await
}

async fn fixture_with_adapters(with_http: bool, with_local_socket: bool) -> Fixture {
    fixture_with_policy(
        with_http,
        with_local_socket,
        nyanpasu_contracts::auth::RemoteAccessConfigPolicy::default(),
    )
    .await
}

async fn fixture_with_policy(
    with_http: bool,
    with_local_socket: bool,
    config_policy: nyanpasu_contracts::auth::RemoteAccessConfigPolicy,
) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let config_path =
        camino::Utf8PathBuf::from_path_buf(dir.path().join("application.yaml")).unwrap();
    let application = ApplicationClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        ReleaseChannel::Stable,
        config_path.clone(),
        shutdown.child_token(),
        &tasks,
    )
    .await
    .unwrap();
    let listener = Arc::new(FakeListener::default());
    let local_socket = Arc::new(FakeLocalSocket::default());
    let client = RemoteAccessClient::spawn(
        RemoteAccessArgs {
            application: application.clone(),
            http: with_http.then(|| listener.clone() as Arc<dyn HttpServerControl>),
            local_socket: with_local_socket
                .then(|| local_socket.clone() as Arc<dyn LocalSocketControl>),
            remote_auth: None,
            config_policy,
            shutdown: shutdown.child_token(),
        },
        &tasks,
    )
    .await
    .unwrap();
    Fixture {
        client,
        listener,
        local_socket,
        shutdown,
        tasks,
        config_path,
        dir,
    }
}

fn enabled(port: Option<u16>, serve_webui: bool) -> RemoteAccessConfig {
    RemoteAccessConfig {
        http: HttpAccessConfig {
            enabled: true,
            port,
            serve_webui,
            ..Default::default()
        },
        ..Default::default()
    }
}

fn local_enabled() -> RemoteAccessConfig {
    RemoteAccessConfig {
        local_socket: LocalSocketAccessConfig { enabled: true },
        ..Default::default()
    }
}

fn is_degraded_by_listener(outcome: &MutationOutcome<()>) -> bool {
    matches!(
        outcome.degradations(),
        [degradation] if matches!(degradation.reason, DegradationReason::HttpServerUnavailable)
    )
}

fn is_degraded_by_local_socket(outcome: &MutationOutcome<()>) -> bool {
    matches!(
        outcome.degradations(),
        [degradation] if matches!(degradation.reason, DegradationReason::LocalSocketUnavailable)
    )
}

#[tokio::test]
async fn conflicting_edits_configure_the_listener_in_commit_order() {
    let fixture = fixture(true).await;
    let first_gate = fixture.listener.gate_next();
    let (a, b) = (enabled(Some(1111), true), enabled(Some(2222), false));

    let first = tokio::spawn({
        let (client, a) = (fixture.client.clone(), a.clone());
        async move { client.set(a).await }
    });
    first_gate.entered.await.unwrap();

    // The first poll submits the change to the owner's mailbox and parks on its reply. The
    // owner is still inside the first change, so nothing of the second may have happened.
    let mut second = Box::pin(fixture.client.set(b.clone()));
    assert!(futures::poll!(second.as_mut()).is_pending());
    assert_eq!(fixture.listener.configurations(), vec![a.http.clone()]);
    assert_eq!(fixture.client.config(), a);

    first_gate.release.send(()).unwrap();
    first.await.unwrap().unwrap();
    second.await.unwrap();

    assert_eq!(
        fixture.listener.configurations(),
        vec![a.http, b.http.clone()]
    );
    assert_eq!(fixture.client.config(), b);
}

#[tokio::test]
async fn recording_the_first_port_cannot_overwrite_a_newer_edit() {
    let fixture = fixture(true).await;
    let gate = fixture.listener.gate_next();
    let newer = enabled(Some(2222), false);

    let first = tokio::spawn({
        let client = fixture.client.clone();
        async move { client.set(enabled(None, true)).await }
    });
    gate.entered.await.unwrap();
    let mut second = Box::pin(fixture.client.set(newer.clone()));
    assert!(futures::poll!(second.as_mut()).is_pending());
    gate.release.send(()).unwrap();
    first.await.unwrap().unwrap();
    second.await.unwrap();

    assert_eq!(
        fixture.client.config(),
        newer,
        "the later edit wins in full"
    );
    let seen = fixture.listener.configurations();
    assert_eq!(
        seen.len(),
        2,
        "recording the port does not reconfigure the listener"
    );
    assert_eq!(seen[1], newer.http);
    fixture.finish().await;
}

#[tokio::test]
async fn a_caller_that_leaves_does_not_cancel_the_admitted_change() {
    let fixture = fixture(true).await;
    let gate = fixture.listener.gate_next();

    let caller = tokio::spawn({
        let client = fixture.client.clone();
        async move { client.set(enabled(None, true)).await }
    });
    gate.entered.await.unwrap();
    caller.abort();
    assert!(caller.await.unwrap_err().is_cancelled());
    gate.release.send(()).unwrap();

    // Queued behind the abandoned change, so it observes the finished result.
    fixture.client.reconcile().await.unwrap();
    let config = fixture.client.config();
    assert!(config.http.enabled);
    assert_eq!(
        config.http.port,
        Some(OPEN_PORT),
        "the bound port was recorded"
    );
    assert_eq!(fixture.listener.configurations().len(), 2);
    fixture.finish().await;
}

#[tokio::test]
async fn a_listener_failure_after_the_commit_is_a_degraded_outcome() {
    let fixture = fixture(true).await;
    *fixture.listener.fail.lock() = true;

    let outcome = fixture.client.set(enabled(Some(8765), true)).await.unwrap();

    assert!(is_degraded_by_listener(&outcome));
    assert_eq!(fixture.client.config(), enabled(Some(8765), true));
    fixture.finish().await;
}

#[tokio::test]
async fn a_taken_port_degrades_the_commit_and_is_never_replaced() {
    let fixture = fixture(true).await;
    *fixture.listener.fault.lock() = Some(HttpServerFault::PortInUse);

    let outcome = fixture.client.set(enabled(Some(8765), true)).await.unwrap();

    assert!(is_degraded_by_listener(&outcome));
    assert_eq!(fixture.client.config().http.port, Some(8765));
    assert_eq!(fixture.listener.configurations().len(), 1);
    fixture.finish().await;
}

#[tokio::test]
async fn the_first_start_persists_the_port_and_later_starts_reuse_it() {
    let fixture = fixture(true).await;

    let outcome = fixture.client.set(enabled(None, true)).await.unwrap();
    assert!(outcome.degradations().is_empty());
    assert_eq!(fixture.client.config().http.port, Some(OPEN_PORT));
    fixture.client.reconcile().await.unwrap();
    let seen = fixture.listener.configurations();
    assert_eq!(seen.len(), 2);
    assert_eq!(seen[1].port, Some(OPEN_PORT));

    // The port is durable: a fresh application owner loading the same file after a restart
    // sees it, and a fresh remote-access owner binds that port again.
    let (_dir, path) = fixture.stop_keeping_files().await;
    let tasks = TaskTracker::new();
    let shutdown = CancellationToken::new();
    let reloaded = ApplicationClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        ReleaseChannel::Stable,
        path,
        shutdown.child_token(),
        &tasks,
    )
    .await
    .unwrap();
    let persisted = reloaded.snapshot().state.remote_access;
    assert_eq!(persisted.http.port, Some(OPEN_PORT));
    assert!(persisted.http.enabled);
    let listener = Arc::new(FakeListener::default());
    let restarted = RemoteAccessClient::spawn(
        RemoteAccessArgs {
            application: reloaded,
            http: Some(listener.clone() as Arc<dyn HttpServerControl>),
            local_socket: None,
            remote_auth: None,
            config_policy: nyanpasu_contracts::auth::RemoteAccessConfigPolicy::default(),
            shutdown: shutdown.child_token(),
        },
        &tasks,
    )
    .await
    .unwrap();
    restarted.reconcile().await.unwrap();
    assert_eq!(listener.configurations().len(), 1);
    assert_eq!(listener.configurations()[0].port, Some(OPEN_PORT));
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

#[tokio::test]
async fn invalid_persisted_settings_never_reach_the_listener() {
    let fixture = fixture(true).await;
    fixture
        .client
        .set(enabled(Some(OPEN_PORT), true))
        .await
        .unwrap();
    let (_dir, path) = fixture.stop_keeping_files().await;
    let document = std::fs::read_to_string(&path).unwrap();
    let valid_port = format!("port: {OPEN_PORT}");
    assert_eq!(document.matches(&valid_port).count(), 1);
    let invalid_document = document.replace(&valid_port, "port: 0");
    std::fs::write(&path, &invalid_document).unwrap();

    let tasks = TaskTracker::new();
    let shutdown = CancellationToken::new();
    let application = ApplicationClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        ReleaseChannel::Stable,
        path.clone(),
        shutdown.child_token(),
        &tasks,
    )
    .await
    .unwrap();
    assert_eq!(
        application.snapshot().state.remote_access.http.port,
        Some(0)
    );
    let listener = Arc::new(FakeListener::default());
    let restarted = RemoteAccessClient::spawn(
        RemoteAccessArgs {
            application,
            http: Some(listener.clone() as Arc<dyn HttpServerControl>),
            local_socket: None,
            remote_auth: None,
            config_policy: nyanpasu_contracts::auth::RemoteAccessConfigPolicy::default(),
            shutdown: shutdown.child_token(),
        },
        &tasks,
    )
    .await
    .unwrap();

    let outcome = restarted.reconcile().await.unwrap();
    assert!(is_degraded_by_listener(&outcome));
    assert!(listener.configurations().is_empty());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), invalid_document);
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

#[tokio::test]
async fn nothing_is_committed_without_a_listener_or_with_an_invalid_value() {
    let without = fixture(false).await;
    let error = without
        .client
        .set(enabled(Some(8765), true))
        .await
        .unwrap_err();
    assert!(matches!(
        error,
        SetRemoteAccessError::Server {
            source: HttpServerControlError::ChangeUnsupported
        }
    ));
    assert_eq!(without.client.config(), RemoteAccessConfig::default());
    without.finish().await;

    let with = fixture(true).await;
    let error = with.client.set(enabled(Some(0), true)).await.unwrap_err();
    assert!(matches!(error, SetRemoteAccessError::Client { .. }));
    assert_eq!(with.client.config(), RemoteAccessConfig::default());
    assert!(with.listener.configurations().is_empty());
    with.finish().await;
}

#[tokio::test]
async fn shutdown_refuses_new_changes_and_stops_the_listener() {
    let fixture = fixture(true).await;
    fixture.client.set(enabled(Some(8765), true)).await.unwrap();

    fixture.shutdown.cancel();
    fixture.tasks.close();
    fixture.tasks.wait().await;

    assert!(matches!(
        fixture.client.set(enabled(Some(9876), true)).await,
        Err(SetRemoteAccessError::OwnerStopped)
    ));
    assert_eq!(*fixture.listener.shutdowns.lock(), 1);
    assert_eq!(fixture.client.config().http.port, Some(8765));
}

#[tokio::test]
async fn local_socket_can_be_configured_independently_and_degrades_without_rollback() {
    let fixture = fixture_with_adapters(true, true).await;

    let outcome = fixture.client.set(local_enabled()).await.unwrap();
    assert!(outcome.degradations().is_empty());
    assert!(fixture.client.config().local_socket.enabled);
    assert!(fixture.listener.configurations().is_empty());
    assert_eq!(
        fixture.local_socket.configurations(),
        vec![LocalSocketAccessConfig { enabled: true }]
    );
    let status = fixture.client.local_socket_status().await.unwrap();
    assert!(status.enabled);
    assert_eq!(status.endpoint.as_deref(), Some("/tmp/test-rpc.sock"));

    *fixture.local_socket.fault.lock() = Some(LocalSocketFault::BindFailed);
    let degraded = fixture
        .client
        .set(RemoteAccessConfig::default())
        .await
        .unwrap();
    assert!(degraded.degradations().is_empty());
    let degraded = fixture.client.set(local_enabled()).await.unwrap();
    assert!(is_degraded_by_local_socket(&degraded));
    assert!(fixture.client.config().local_socket.enabled);

    fixture.finish().await;
}

#[tokio::test]
async fn missing_local_socket_adapter_rejects_local_socket_change_without_commit() {
    let fixture = fixture_with_adapters(true, false).await;
    let err = fixture.client.set(local_enabled()).await.unwrap_err();
    assert!(matches!(
        err,
        SetRemoteAccessError::LocalSocket {
            source: LocalSocketControlError::ChangeUnsupported
        }
    ));
    assert_eq!(fixture.client.config(), RemoteAccessConfig::default());
    assert!(matches!(
        fixture.client.local_socket_status().await,
        Err(LocalSocketControlError::ReadStatusUnsupported)
    ));
    fixture.finish().await;
}

#[tokio::test]
async fn shutdown_stops_both_http_and_local_socket_listeners() {
    let fixture = fixture_with_adapters(false, true).await;
    fixture.client.set(local_enabled()).await.unwrap();

    fixture.shutdown.cancel();
    fixture.tasks.close();
    fixture.tasks.wait().await;

    assert_eq!(*fixture.local_socket.shutdowns.lock(), 1);
    assert!(fixture.client.config().local_socket.enabled);
}

#[tokio::test]
async fn openwrt_config_policy_rejects_disallowed_remote_access_changes() {
    use nyanpasu_config::application::{HttpAuthentication, HttpListen, HttpTls};
    use nyanpasu_contracts::auth::RemoteAccessConfigPolicy;

    let fixture = fixture_with_policy(true, true, RemoteAccessConfigPolicy::openwrt()).await;
    let valid = RemoteAccessConfig {
        http: HttpAccessConfig {
            enabled: true,
            listen: HttpListen::Lan,
            tls: HttpTls::SelfSigned,
            auth: HttpAuthentication::Required,
            lan_allow: vec!["192.168.1.0/24".parse().unwrap()],
            port: Some(7899),
            ..Default::default()
        },
        local_socket: LocalSocketAccessConfig { enabled: true },
    };
    fixture.client.set(valid.clone()).await.unwrap();

    for mut bad in [
        {
            let mut c = valid.clone();
            c.http.listen = HttpListen::Any;
            c
        },
        {
            let mut c = valid.clone();
            c.http.listen = HttpListen::Local;
            c.http.tls = HttpTls::Http;
            c
        },
        {
            let mut c = valid.clone();
            c.http.listen = HttpListen::Local;
            c.http.auth = HttpAuthentication::Optional;
            c
        },
        {
            let mut c = valid.clone();
            c.local_socket.enabled = false;
            c
        },
    ] {
        let err = fixture.client.set(bad.clone()).await.unwrap_err();
        assert!(
            matches!(err, SetRemoteAccessError::PolicyDenied { .. }),
            "expected PolicyDenied for {bad:?}, got {err:?}"
        );
        // Even with http.enabled = false, policy invariants still hold.
        bad.http.enabled = false;
        let err = fixture.client.set(bad).await.unwrap_err();
        assert!(matches!(err, SetRemoteAccessError::PolicyDenied { .. }));
    }
    assert_eq!(fixture.client.config(), valid);
    fixture.finish().await;
}
