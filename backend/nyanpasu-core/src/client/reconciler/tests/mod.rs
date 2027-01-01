use crate::{
    actor_v2::endpoint::{CheckSubmission, CheckSupport},
    client::{
        UiEventSink,
        test_support::workflow::{
            Fixture, Installer, Progress, ScriptedWaitEndpoint, WaitScript,
            disable_mode_interruption, override_patch, start_replacement,
        },
    },
};
mod applications;
mod candidates;
mod closing;
mod commit_first;
mod connection_policy;
mod core_changes;
mod mutations;
mod profile_content;
mod recovery;
mod service_recovery;
mod startup;
mod validation;

use super::{super::NyanpasuClient, *};
use crate::client::test_support::{
    TestControlEndpoint, runtime_build::TestRuntimeBuildPort, set_service_mode,
    test_client_args_with_endpoint,
};
use futures_util::FutureExt;
use nyanpasu_config::application::ClashCore;
use nyanpasu_core_manager::{CoreError, CoreErrorKind};
use nyanpasu_updater::BinaryInstallProgress;
use std::{
    sync::atomic::{AtomicBool, AtomicUsize, Ordering},
    time::Duration,
};
use struct_patch::Patch;
use tokio::sync::Notify;

fn stopped_endpoint() -> Arc<TestControlEndpoint> {
    let endpoint = TestControlEndpoint::succeeding();
    endpoint.set_status(
        Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
        None,
    );
    endpoint
}

/// A publication that fails the way a full disk does.
pub(super) fn scripted_publish_failure() -> nyanpasu_runtime_values::publish::PublishRuntimeError {
    nyanpasu_runtime_values::publish::PublishRuntimeError::CreateRuntimeDirectory {
        path: std::path::PathBuf::from("runtime").into(),
        source: std::io::Error::other("scripted publish failure"),
    }
}

struct BlockingBuilder {
    delegate: TestRuntimeBuildPort,
    calls: AtomicUsize,
    entered: Notify,
    release: Notify,
    /// Scripts a runtime build that fails outright, so a test can drive a
    /// caller through a non-retryable apply failure.
    fail: AtomicBool,
}

#[async_trait::async_trait]
impl ports::RuntimeBuildPort for BlockingBuilder {
    async fn capture_content(
        &self,
        profiles: &nyanpasu_config::profile::Profiles,
    ) -> super::inputs::FrozenProfileContent {
        self.delegate.capture_content(profiles).await
    }

    async fn core_spec(
        &self,
        core: &ClashCore,
    ) -> Result<nyanpasu_core_manager::CoreSpec, nyanpasu_runtime_values::core_spec::CoreSpecError>
    {
        self.delegate.core_spec(core).await
    }
    async fn build(
        &self,
        revision: runtime::RuntimeRevision,
        inputs: crate::client::reconciler::inputs::RuntimeInputs,
        ports: nyanpasu_config::runtime::executor::ResolvedPortBindings,
        strict_transforms: bool,
    ) -> Result<Arc<runtime::RuntimeSnapshot>, ports::RuntimeBuildFailure> {
        if self.calls.fetch_add(1, Ordering::SeqCst) == 0 {
            self.entered.notify_one();
            self.release.notified().await;
        }
        if self.fail.load(Ordering::SeqCst) {
            return Err(nyanpasu_profile_transform::RuntimeBuildError::ConfigNotMapping.into());
        }
        self.delegate
            .build(revision, inputs, ports, strict_transforms)
            .await
    }
    async fn publish(
        &self,
        snapshot: &runtime::RuntimeSnapshot,
    ) -> Result<(), nyanpasu_runtime_values::publish::PublishRuntimeError> {
        self.delegate.publish(snapshot).await
    }
}

async fn workflow_graph(
    dir: &tempfile::TempDir,
) -> (
    RuntimeReconcilerClient,
    Arc<BlockingBuilder>,
    super::super::application::ApplicationClient,
    super::super::clash_config::ClashConfigClient,
) {
    workflow_graph_with_store(dir, runtime::RuntimeSnapshotStore::default()).await
}

#[tokio::test]
async fn injected_snapshot_store_is_shared_by_workflow_and_reader() {
    let dir = tempfile::tempdir().unwrap();
    let store = runtime::RuntimeSnapshotStore::default();
    let (client, builder, _, _) = workflow_graph_with_store(&dir, store.clone()).await;
    let reconcile = {
        let client = client.clone();
        tokio::spawn(async move { client.reconcile().await })
    };
    builder.entered.notified().await;
    builder.release.notify_one();
    reconcile.await.unwrap().unwrap();
    let written = store.read().promoted.unwrap();
    let observed = client.runtime().promoted.unwrap();
    assert!(Arc::ptr_eq(&written, &observed));
}

/// A confirmed submission is recorded before its optional effective-config
/// inspection, so the latest accepted revision remains available as evidence.
#[tokio::test]
async fn a_confirmed_apply_advances_without_waiting_for_an_inspection() {
    let dir = tempfile::tempdir().unwrap();
    let store = runtime::RuntimeSnapshotStore::default();
    let (client, builder, _, _) = workflow_graph_with_store(&dir, store.clone()).await;
    builder.release.notify_one();

    client.reconcile().await.unwrap();
    let first = store
        .last_confirmed_runtime_receipt()
        .expect("the core confirmed the first apply");
    assert!(
        store.read().applied.is_none(),
        "no effective config arrived, so nothing is inspected"
    );
    assert!(
        store.read().pending.is_some(),
        "the apply is recorded as awaiting its inspection"
    );

    client.reconcile().await.unwrap();
    let second = store
        .last_confirmed_runtime_receipt()
        .expect("the core confirmed the second apply");
    assert!(
        second.revision.get() > first.revision.get(),
        "the baseline follows the latest confirmed apply, not the last inspected one"
    );
    assert!(store.read().applied.is_none());
}

/// An unobserved reconcile is the third case where the confirmed binding stops
/// being a fact, and the one where it matters most: the core may already be
/// listening on the candidate's ports and the app cannot ask. Publishing the
/// previous binding afterwards is exactly the "the port we used last time"
/// decay the module disclaims.
#[tokio::test]
async fn an_unobserved_reconcile_stops_publishing_the_previous_port_binding() {
    let dir = tempfile::tempdir().unwrap();
    let endpoint = stopped_endpoint();
    let core = CoreClient::spawn(endpoint.clone()).await.unwrap();
    let service = {
        let process_control = Arc::new(crate::actor_v2::test_support::IdleServiceAdapter);
        ServiceClient::spawn(process_control.clone(), process_control, 0)
    }
    .await
    .unwrap();
    let ports = Arc::new(super::super::SessionPortResolver::default());
    let (client, builder, _, clash) = workflow_graph_with_clients(
        &dir,
        core,
        service,
        false,
        ports.clone(),
        CancellationToken::new(),
    )
    .await;
    builder.release.notify_one();

    // Two ports that are distinct by construction. Nothing binds them here, and
    // two ephemeral probes can hand back the same number once the first
    // listener is dropped, which would make the assertion below vacuous.
    let mut config = clash.snapshot().state;
    config.mixed_port = fixed_port(48611);
    clash.replace(config.clone()).await.unwrap();
    client.reconcile().await.unwrap();
    let confirmed = ports
        .confirmed()
        .expect("the apply the core accepted confirms its ports");

    // A new candidate on a different port, and a reconcile whose result is
    // lost: the core may or may not have moved onto it.
    config.mixed_port = fixed_port(48612);
    clash.replace(config).await.unwrap();
    endpoint.set_result_missing(true);
    client
        .reconcile()
        .await
        .expect_err("an unobserved outcome is not an applied one");

    assert_eq!(
        ports.confirmed(),
        None,
        "the previous binding on {} is no longer a fact about anything",
        confirmed.mixed_port
    );
}

/// V11 (port half): the confirmed binding describes a running instance. When
/// the user stops the core nothing is holding those ports any more, so the
/// self-proxy source and the system proxy must get "unavailable" rather than
/// the endpoint the stopped core used to listen on.
#[tokio::test]
async fn stopping_the_core_ends_the_confirmed_port_binding() {
    let dir = tempfile::tempdir().unwrap();
    let core = CoreClient::spawn(stopped_endpoint()).await.unwrap();
    let service = {
        let process_control = Arc::new(crate::actor_v2::test_support::IdleServiceAdapter);
        ServiceClient::spawn(process_control.clone(), process_control, 0)
    }
    .await
    .unwrap();
    let ports = Arc::new(super::super::SessionPortResolver::default());
    let (client, builder, _, _) = workflow_graph_with_clients(
        &dir,
        core,
        service,
        false,
        ports.clone(),
        CancellationToken::new(),
    )
    .await;
    builder.release.notify_one();

    assert_eq!(
        ports.confirmed(),
        None,
        "nothing has been applied yet, so nothing is listening"
    );
    client.reconcile().await.unwrap();
    let running = ports
        .confirmed()
        .expect("the apply the core accepted confirms its ports");

    client.stop_core().await.unwrap();

    assert_eq!(
        ports.confirmed(),
        None,
        "a stopped core is not still holding {}",
        running.mixed_port
    );
}

async fn workflow_graph_with_store(
    dir: &tempfile::TempDir,
    snapshots: runtime::RuntimeSnapshotStore,
) -> (
    RuntimeReconcilerClient,
    Arc<BlockingBuilder>,
    super::super::application::ApplicationClient,
    super::super::clash_config::ClashConfigClient,
) {
    let core = CoreClient::spawn(stopped_endpoint()).await.unwrap();
    let service = {
        let process_control = Arc::new(crate::actor_v2::test_support::IdleServiceAdapter);
        ServiceClient::spawn(process_control.clone(), process_control, 0)
    }
    .await
    .unwrap();
    workflow_graph_with_clients(
        dir,
        core,
        service,
        false,
        Arc::new(super::super::SessionPortResolver::new(snapshots)),
        CancellationToken::new(),
    )
    .await
}

async fn workflow_graph_with_clients(
    dir: &tempfile::TempDir,
    core: CoreClient,
    service: ServiceClient,
    schedule_ticks: bool,
    // Injected so a test can read the binding the workflow confirms; the
    // workflow is the only writer.
    ports: Arc<super::super::SessionPortResolver>,
    // Cancelling it closes the workflow the way the root shutdown does.
    shutdown: CancellationToken,
) -> (
    RuntimeReconcilerClient,
    Arc<BlockingBuilder>,
    super::super::application::ApplicationClient,
    super::super::clash_config::ClashConfigClient,
) {
    use crate::client::test_support::{test_materialization_port, test_typed_config_clients};
    use nyanpasu_contracts::profiles::ports::{MockProfileFsPort, MockSubscriptionFetcher};
    let (application, _, clash) =
        test_typed_config_clients(dir, crate::state::mutation::MutationCoordinator::isolated())
            .await;
    let profiles = super::super::profiles::ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        camino::Utf8PathBuf::from_path_buf(dir.path().join("profiles.yaml")).unwrap(),
        Arc::new(MockProfileFsPort::new()),
        Arc::new(MockSubscriptionFetcher::new()),
        test_materialization_port(),
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    let paths = runtime::RuntimePaths::from_resolver(&crate::utils::test_support::test_paths(
        dir.path(),
        dir.path().join("data"),
    ));
    // The graph's router already drives the host it was built on, and these
    // tests are not about proving that.
    let ownership = super::super::core_lifecycle::Ownership::Established {
        host: core.status().host,
    };
    let builder = Arc::new(BlockingBuilder {
        delegate: TestRuntimeBuildPort::from_directory(dir.path().join("profiles"), paths),
        calls: AtomicUsize::new(0),
        entered: Notify::new(),
        release: Notify::new(),
        fail: AtomicBool::new(false),
    });
    let client = RuntimeReconcilerClient::spawn_with_ticks(
        RuntimeReconcilerArgs {
            revisions: crate::client::runtime::RuntimeRevisionAllocator::new(),
            notifications: Arc::new(crate::client::effects::ports::NoopCommitNotifications),
            application: application.snapshot_handle(),
            intent_store: Arc::new(super::ports::NoopCoreRunIntentStore),
            clash: clash.snapshot_handle(),
            profile_content: profiles.content_reader(),
            script_storage_revision: Default::default(),
            core,
            service,
            builder: builder.clone(),
            ports,
            versions: crate::client::test_support::test_core_versions(),
            installer: Arc::new(Installer::succeeding()),
            ownership,
            instance_config_dir: Default::default(),
            shutdown,
            tasks: tokio_util::task::TaskTracker::new(),
            candidates: crate::client::candidate_inspection::CandidateStore::for_tests(),
        },
        schedule_ticks,
    )
    .await
    .unwrap();
    (client, builder, application, clash)
}

fn fixed_port(port: u16) -> nyanpasu_config::clash::config::clash_strategy::port::PortStrategy {
    nyanpasu_config::clash::config::clash_strategy::port::PortStrategy {
        kind: nyanpasu_config::clash::config::clash_strategy::port::PortStrategyKind::Fixed,
        start_port: port,
    }
}

#[tokio::test]
async fn idle_ticks_do_not_advance_the_status() {
    let dir = tempfile::tempdir().unwrap();
    let (client, builder, ..) = workflow_graph(&dir).await;
    builder.release.notify_one();
    client.reconcile().await.unwrap();
    barrier(&client).await;
    let mut status = client.subscribe_reconciler();
    status.borrow_and_update();
    let before = client.reconciler_status().seq;
    client.0.actor.cast(Message::Tick).unwrap();
    barrier(&client).await;
    assert_eq!(client.reconciler_status().seq, before);
    assert!(!status.has_changed().unwrap());
}

struct ParkedEndpoint {
    delegate: crate::actor_v2::endpoint::EndpointHandle,
    entered: Notify,
    release: Notify,
}

#[async_trait::async_trait]
impl crate::actor_v2::endpoint::ControlEndpoint for ParkedEndpoint {
    async fn verify_enrollment(
        &self,
        identity: &nyanpasu_contracts::core_compat::CoreIdentity,
    ) -> Result<(), CoreError> {
        self.delegate.verify_enrollment(identity).await
    }
    fn host(&self) -> ExecutionHost {
        self.delegate.host()
    }
    async fn check_config(&self, submission: CheckSubmission) -> CheckSupport {
        self.delegate.check_config(submission).await
    }
    async fn submit(
        &self,
        submission: crate::actor_v2::endpoint::CoreSubmission,
    ) -> Result<nyanpasu_ipc::api::core::v2::OperationInfo, CoreError> {
        self.delegate.submit(submission).await
    }
    async fn wait_operation(
        &self,
        id: OperationId,
        timeout: Duration,
    ) -> Option<nyanpasu_ipc::api::core::v2::OperationInfo> {
        let result = self.delegate.wait_operation(id, timeout).await;
        if matches!(
            result.as_ref().and_then(|r| r.output.as_ref()),
            Some(nyanpasu_ipc::api::core::v2::OperationOutputInfo::Reconciled(_))
        ) {
            self.entered.notify_one();
            self.release.notified().await;
        }
        result
    }
    async fn status(&self) -> Result<crate::actor_v2::endpoint::CoreStatusSnapshot, CoreError> {
        self.delegate.status().await
    }
}

/// Commit notifications that count what the Runtime told them. The Runtime
/// sends only its own slice; a source's slice here is a bug.
#[derive(Default)]
struct RecordingNotifications {
    bound: AtomicUsize,
    full: AtomicUsize,
}

impl RecordingNotifications {
    fn bound(&self) -> usize {
        self.bound.load(Ordering::SeqCst)
    }

    fn full(&self) -> usize {
        self.full.load(Ordering::SeqCst)
    }
}

impl crate::client::effects::ports::CommitNotifications for RecordingNotifications {
    fn application_committed(
        &self,
        _: crate::state::mutation::ports::Attribution,
        _: crate::client::effects::plan::ApplicationEffectFields,
        _: Vec<nyanpasu_runtime_values::configuration::EffectKind>,
    ) {
        unreachable!("only the application owner sends its slice")
    }

    fn clash_committed(
        &self,
        _: crate::state::mutation::ports::Attribution,
        _: crate::client::effects::plan::ClashEffectFields,
    ) {
        unreachable!("only the clash config owner sends its slice")
    }

    fn profiles_committed(
        &self,
        _: crate::state::mutation::ports::Attribution,
        _: Vec<nyanpasu_config::profile::ProfileId>,
    ) {
        unreachable!("only the profiles owner sends its slice")
    }

    fn runtime_bound(
        &self,
        _: Option<nyanpasu_config::runtime::executor::ResolvedPortBindings>,
        _: bool,
    ) {
        self.bound.fetch_add(1, Ordering::SeqCst);
    }

    fn publish_full(&self, _: Option<nyanpasu_config::runtime::executor::ResolvedPortBindings>) {
        self.full.fetch_add(1, Ordering::SeqCst);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn uninstall_waits_for_the_complete_host_switch_then_checks_ownership() {
    use crate::{
        actor_v2::test_support::HostTransitionServiceAdapter,
        client::test_support::HostTransitionEndpoint,
    };
    let dir = tempfile::tempdir().unwrap();
    let calls = Arc::new(std::sync::Mutex::new(Vec::new()));
    let endpoint = Arc::new(ParkedEndpoint {
        delegate: HostTransitionEndpoint::stopped(ExecutionHost::Service, calls.clone()),
        entered: Notify::new(),
        release: Notify::new(),
    });
    let (core, service) = (async {
        let core = CoreClient::spawn(HostTransitionEndpoint::stopped(
            ExecutionHost::Local,
            calls.clone(),
        ))
        .await
        .unwrap();
        let service = {
            let process_control = Arc::new(HostTransitionServiceAdapter {
                endpoint: endpoint.clone(),
                calls: calls.clone(),
                stopped: AtomicBool::new(false),
                installed_for: dir.path().into(),
            });
            ServiceClient::spawn(process_control.clone(), process_control, 0)
        }
        .await
        .unwrap();
        (core, service)
    })
    .await;
    let mut args = test_client_args_with_endpoint(
        &dir,
        stopped_endpoint(),
        crate::client::test_support::profile_test_adapters(&dir),
    )
    .await;
    args.core_v2 = core;
    args.service = service;
    let client = NyanpasuClient::try_new(args).await.unwrap();
    (async {
        assert_eq!(
            client.startup_reconcile().await.outcome,
            super::startup::StartupOutcome::Ready
        );
        let switch = {
            let client = client.clone();
            tokio::spawn(async move { set_service_mode(&client, true).await })
        };
        tokio::time::timeout(Duration::from_secs(5), endpoint.entered.notified())
            .await
            .unwrap();
        // Polling once sends the request, so it is in the mailbox behind the
        // switch before the switch is released.
        let mut uninstall = Box::pin(client.uninstall_service());
        assert!(uninstall.as_mut().now_or_never().is_none());
        assert!(!calls.lock().unwrap().contains(&"uninstall"));
        endpoint.release.notify_one();
        assert!(matches!(
            switch.await.unwrap().unwrap(),
            nyanpasu_runtime_values::runtime::MutationOutcome::Committed { .. }
        ));
        assert!(matches!(
            uninstall.await.unwrap_err(),
            RuntimeError::ServiceHostsCore
        ));
        set_service_mode(&client, false).await.unwrap();
        client.uninstall_service().await.unwrap();
        let calls = calls.lock().unwrap();
        let reconcile = calls.iter().rposition(|c| *c == "reconcile_local").unwrap();
        let uninstall = calls.iter().position(|c| *c == "uninstall").unwrap();
        assert!(reconcile < uninstall);
    })
    .await;
}

/// Which owner the idle workflow holds proven.
async fn ownership(client: &RuntimeReconcilerClient) -> Ownership {
    match client
        .0
        .actor
        .call(Message::Ownership, Some(Duration::from_secs(5)))
        .await
        .unwrap()
    {
        CallResult::Success(ownership) => ownership,
        other => panic!("the idle workflow should answer: {other:?}"),
    }
}

/// How many readiness notifications the workflow has handled.
async fn readiness_seen(client: &RuntimeReconcilerClient) -> u64 {
    match client
        .0
        .actor
        .call(Message::ReadinessSeen, Some(Duration::from_secs(5)))
        .await
        .unwrap()
    {
        CallResult::Success(seen) => seen,
        other => panic!("the idle workflow should answer: {other:?}"),
    }
}

async fn barrier(client: &RuntimeReconcilerClient) {
    assert!(matches!(
        client
            .0
            .actor
            .call(Message::Barrier, Some(Duration::from_secs(5)))
            .await
            .unwrap(),
        CallResult::Success(())
    ));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn replacement_decisions_use_applied_identity_and_always_recover() {
    use nyanpasu_core_manager::CoreKind;
    use nyanpasu_ipc::api::status::CoreStateDetail;
    // desired, applied kind, stopped, target, calls before copy, restart
    let cases = [
        (
            ClashCore::Mihomo,
            Some(CoreKind::ClashRust),
            false,
            ClashCore::ClashRs,
            2,
            true,
        ),
        (
            ClashCore::Mihomo,
            Some(CoreKind::Mihomo),
            false,
            ClashCore::ClashRs,
            1,
            false,
        ),
        // The host omitted the kind, but the confirmed receipt names Mihomo.
        (ClashCore::Mihomo, None, false, ClashCore::ClashRs, 1, false),
        (ClashCore::ClashRs, None, true, ClashCore::ClashRs, 1, false),
        (ClashCore::Mihomo, None, true, ClashCore::ClashRs, 1, false),
    ];
    for (desired, kind, stopped, target, before_copy, restart) in cases {
        let f = Fixture::new(false, false).await;
        (async {
            f.endpoint.prime(&f.client).await;
            f.client.stop_core().await.unwrap();
            let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
            patch.core = Some(desired);
            f.client.patch_app_config(patch).await.unwrap();
            if !stopped {
                f.client.reconcile_core().await.unwrap();
            }
            f.endpoint.reset_tracking();
            f.endpoint.set_status(
                Some(if stopped {
                    CoreStateDetail::Stopped { reason: None }
                } else {
                    CoreStateDetail::Running { epoch: 1, pid: 7 }
                }),
                kind,
            );
            let (artifact, progress) = f.artifact(target);
            f.client
                .inner
                .reconciler
                .replace_binary(artifact)
                .await
                .unwrap();
            assert_eq!(
                f.installer.submissions_at_copy.load(Ordering::SeqCst),
                before_copy
            );
            assert_eq!(f.endpoint.submissions(), before_copy + usize::from(restart));
            assert_eq!(progress.0.load(Ordering::SeqCst), restart);
            if restart {
                assert_eq!(
                    f.client.promoted_runtime().await.unwrap().target_core,
                    desired
                );
            }
        })
        .await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_confirmed_core_identity_keeps_an_inactive_update_from_restarting_it() {
    use nyanpasu_ipc::api::status::CoreStateDetail;

    let f = Fixture::new(false, false).await;
    (async {
        f.endpoint.prime(&f.client).await;
        // The service host does not publish the applied kind. The receipt from
        // the confirmed apply is still proof of which core is running.
        f.endpoint
            .set_status(Some(CoreStateDetail::Running { epoch: 1, pid: 7 }), None);

        let (artifact, progress) = f.artifact(ClashCore::ClashRs);
        f.client
            .inner
            .reconciler
            .replace_binary(artifact)
            .await
            .unwrap();

        assert_eq!(f.installer.calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            f.endpoint.submissions(),
            1,
            "updating an inactive core must neither stop nor reconcile the running one"
        );
        assert!(!progress.0.load(Ordering::SeqCst));
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unverified_core_identity_keeps_the_conservative_stop() {
    use nyanpasu_ipc::api::status::CoreStateDetail;

    let f = Fixture::new(false, false).await;
    (async {
        f.endpoint.prime(&f.client).await;
        // The running document is not the one the receipt confirmed, so the
        // receipt cannot name the binary that is in use.
        f.endpoint.set_source_hash("another-document");
        f.endpoint
            .set_status(Some(CoreStateDetail::Running { epoch: 1, pid: 7 }), None);

        let (artifact, progress) = f.artifact(ClashCore::ClashRs);
        f.client
            .inner
            .reconciler
            .replace_binary(artifact)
            .await
            .unwrap();

        assert_eq!(f.installer.submissions_at_copy.load(Ordering::SeqCst), 2);
        assert_eq!(f.endpoint.submissions(), 3);
        assert!(progress.0.load(Ordering::SeqCst));
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_installer_handoff_excludes_selection_and_replacement_until_release() {
    use crate::client::app_update::UpgradeGate as _;
    use nyanpasu_contracts::core_compat::{BlockReason, CorePolicy, POLICY_BYTES};
    let f = Fixture::new(false, false).await;
    let gate = super::CoreUpgradeGate {
        runtime: f.client.inner.reconciler.clone(),
        reader: f.client.inner.core_versions.clone(),
    };
    let policy: CorePolicy = serde_json::from_slice(POLICY_BYTES).unwrap();
    let lease = gate.admit(&policy).await.unwrap();
    assert!(matches!(gate.admit(&policy).await, Err(BlockReason::Busy)));
    assert!(f.client.update_core(ClashCore::ClashRs).await.is_err());
    let (artifact, _) = f.artifact(ClashCore::Mihomo);
    assert!(
        f.client
            .inner
            .reconciler
            .replace_binary(artifact)
            .await
            .is_err()
    );
    assert_eq!(f.installer.calls.load(Ordering::SeqCst), 0);
    for result in [
        f.client.stop_service().await,
        f.client.restart_service().await,
        f.client.update_service().await,
        f.client.uninstall_service().await,
    ] {
        assert!(
            matches!(result,Err(RuntimeError::ApplyRuntime { failure,.. }) if failure.kind==Some(nyanpasu_core_manager::CoreErrorKind::OperationConflict))
        );
    }
    drop(lease);
    assert!(gate.admit(&policy).await.is_ok());
}

#[tokio::test]
async fn rolling_alpha_is_checked_installed_and_selectable_locally() {
    let f = Fixture::new(false, false).await;
    let core = ClashCore::MihomoAlpha;
    let (artifact, _) = f.artifact(core);
    f.client
        .inner
        .reconciler
        .replace_binary(artifact)
        .await
        .unwrap();
    assert_eq!(f.installer.calls.load(Ordering::SeqCst), 1);
    assert!(!f.endpoint.checked().is_empty());

    let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
    patch.core = Some(core);
    f.client.patch_app_config(patch).await.unwrap();
    assert_eq!(f.client.inner.application.snapshot().state.core, core);
    let slots = f.client.list_core_slots().await.unwrap();
    let alpha = slots.iter().find(|slot| slot.summary.core == core).unwrap();
    assert!(matches!(
        alpha.summary.source,
        crate::client::core_catalog::CoreSource::Managed
    ));
    assert!(alpha.summary.unanchored);
    assert_eq!(alpha.summary.blocked, None);

    let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
    patch.enable_service_mode = Some(true);
    assert!(f.client.patch_app_config(patch).await.is_err());
    assert!(
        !f.client
            .inner
            .application
            .snapshot()
            .state
            .enable_service_mode
    );
}

#[tokio::test]
async fn service_preference_keeps_upstream_checksum_downloads_local() {
    let f = Fixture::new(false, false).await;
    let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
    patch.enable_service_mode = Some(true);
    f.client.inner.application.patch(patch).await.unwrap();
    let (artifact, _) = f.artifact(ClashCore::MihomoAlpha);
    f.client
        .inner
        .reconciler
        .replace_binary(artifact)
        .await
        .unwrap();
    assert_eq!(f.installer.calls.load(Ordering::SeqCst), 1);
    let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
    patch.core = Some(ClashCore::MihomoAlpha);
    assert!(f.client.patch_app_config(patch).await.is_err());
    assert_eq!(
        f.client.inner.application.snapshot().state.core,
        ClashCore::Mihomo
    );
}

#[tokio::test]
async fn a_failed_candidate_check_keeps_the_running_core() {
    use crate::client::test_support::TestCheckAnswer;
    let f = Fixture::new(false, false).await;
    f.endpoint.prime(&f.client).await;
    f.endpoint.reset_tracking();
    f.endpoint.set_check_answer(TestCheckAnswer::Unsupported);
    let (artifact, _) = f.artifact(ClashCore::Mihomo);
    assert!(
        f.client
            .inner
            .reconciler
            .replace_binary(artifact)
            .await
            .is_err()
    );
    assert_eq!(f.installer.calls.load(Ordering::SeqCst), 0);
    assert_eq!(f.endpoint.checked().len(), 1);
    assert_eq!(f.endpoint.submissions(), 0);
}

#[tokio::test]
async fn failed_death_proof_never_installs_even_when_status_says_stopped() {
    let f = Fixture::new(false, false).await;
    (async {
        f.endpoint.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
            None,
        );
        f.endpoint.set_recover_should_fail(true);
        let (artifact, progress) = f.artifact(ClashCore::ClashRs);
        assert!(
            f.client
                .inner
                .reconciler
                .replace_binary(artifact)
                .await
                .is_err()
        );
        assert_eq!(f.installer.calls.load(Ordering::SeqCst), 0);
        assert!(!progress.0.load(Ordering::SeqCst));
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn shutdown_rejects_pending_work_and_waits_for_the_active_installation() {
    let f = Fixture::new(true, false).await;
    (async {
        let (replace, _) = start_replacement(&f).await;
        let mut reconcile = Box::pin(f.client.reconcile_core());
        assert!(reconcile.as_mut().now_or_never().is_none());
        f.client.request_shutdown();
        let mut shutdown = Box::pin(f.client.wait_shutdown());
        assert!(shutdown.as_mut().now_or_never().is_none());
        assert_eq!(f.endpoint.submissions(), 2);
        f.installer.release.notify_one();
        replace.await.unwrap().unwrap();
        assert!(matches!(
            reconcile.await.unwrap_err(),
            RuntimeError::ShuttingDown
        ));
        shutdown.await;
        let before = f.endpoint.submissions();
        assert!(f.client.reconcile_core().await.is_err());
        assert_eq!(f.endpoint.submissions(), before);
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn failed_installation_does_not_restart() {
    let f = Fixture::new(false, true).await;
    (async {
        let (artifact, progress) = f.artifact(ClashCore::Mihomo);
        assert!(
            f.client
                .inner
                .reconciler
                .replace_binary(artifact)
                .await
                .is_err()
        );
        assert!(!progress.0.load(Ordering::SeqCst));
        assert_eq!(f.endpoint.submissions(), 2);
        assert!(!f.client.inner.reconciler.status().uncertain);
        f.client.reconcile_core().await.unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unknown_apply_keeps_the_product_and_allows_source_commits() {
    let f = Fixture::new(false, false).await;
    f.endpoint.prime(&f.client).await;
    f.endpoint.set_result_missing(true);
    let error = f.client.reconcile_core().await.unwrap_err();
    assert_eq!(error.core_kind(), Some(CoreErrorKind::BackendUnavailable));
    assert_eq!(
        f.client.configuration_status().runtime.health,
        nyanpasu_runtime_values::configuration::ConvergenceHealth::WaitingDependency
    );
    assert!(f.client.promoted_runtime().await.is_some());
    let outcome = f
        .client
        .patch_runtime_overrides(override_patch(
            serde_json::json!({"ipv6":{"kind":"managed","value":true}}),
        ))
        .await
        .unwrap();
    assert_eq!(
        commit_first::receipt(&outcome).runtime,
        nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Deferred
    );
    assert_eq!(
        serde_json::to_value(f.client.get_clash_config().await.unwrap().overrides).unwrap()["ipv6"],
        serde_json::json!({"kind": "managed", "value": true})
    );
    assert_eq!(f.endpoint.submissions(), 1);
}

/// Two graphs share no workflow state: a reconcile in one builds nothing in
/// the other, and stopping one leaves the other able to reconcile.
#[tokio::test]
async fn a_reconcile_and_a_shutdown_stay_within_their_graph() {
    let dir_a = tempfile::tempdir().unwrap();
    let dir_b = tempfile::tempdir().unwrap();
    let (a, build_a, _, _) = workflow_graph(&dir_a).await;
    let (b, build_b, _, _) = workflow_graph(&dir_b).await;
    let reconcile_a = {
        let a = a.clone();
        tokio::spawn(async move { a.reconcile().await })
    };
    build_a.entered.notified().await;
    barrier(&b).await;
    assert_eq!(build_b.calls.load(Ordering::SeqCst), 0);
    build_a.release.notify_one();
    reconcile_a.await.unwrap().unwrap();
    let stopped = a.0.actor.get_cell();
    drop(a);
    stopped
        .wait(Some(Duration::from_secs(5)))
        .await
        .expect("the abandoned workflow stops");
    let reconcile_b = {
        let b = b.clone();
        tokio::spawn(async move { b.reconcile().await })
    };
    build_b.entered.notified().await;
    build_b.release.notify_one();
    reconcile_b.await.unwrap().unwrap();
    assert_eq!(build_a.calls.load(Ordering::SeqCst), 1);
    assert_eq!(build_b.calls.load(Ordering::SeqCst), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn config_writes_preserve_both_fields_and_reconcile_each_committed_patch() {
    let dir = tempfile::tempdir().unwrap();
    let endpoint = stopped_endpoint();
    let client = NyanpasuClient::try_new(
        test_client_args_with_endpoint(
            &dir,
            endpoint.clone(),
            crate::client::test_support::profile_test_adapters(&dir),
        )
        .await,
    )
    .await
    .unwrap();
    (async {
        endpoint.prime(&client).await;
        disable_mode_interruption(&client).await;
        let (left, right) = tokio::join!(
            client.patch_runtime_overrides(override_patch(serde_json::json!({"mode":"global"}))),
            client.patch_runtime_overrides(override_patch(serde_json::json!({"ipv6":{"kind":"managed","value":true}})))
        );
        assert!(left.unwrap().degradations().is_empty());
        assert!(right.unwrap().degradations().is_empty());
        let saved =
            serde_json::to_value(client.get_clash_config().await.unwrap().overrides).unwrap();
        assert_eq!(saved["mode"], "global");
        assert_eq!(
            saved["ipv6"],
            serde_json::json!({"kind": "managed", "value": true})
        );
        let applied = client.inner.reconciler.runtime().promoted.unwrap();
        assert_eq!(applied.config()["mode"].as_str(), Some("global"));
        assert_eq!(applied.config()["ipv6"].as_bool(), Some(true));
        assert_eq!(
            applied.target_core,
            client.get_app_config().await.unwrap().core
        );
        // Concurrent commits that land before the first reconcile round reads the
        // snapshot coalesce into a single submission; otherwise each triggers its own.
        let concurrent_submissions = endpoint.submissions();
        assert!(
            (1..=2).contains(&concurrent_submissions),
            "expected 1 or 2 submissions for concurrent override patches, got {concurrent_submissions}"
        );

        let third = client
            .patch_runtime_overrides(override_patch(serde_json::json!({"allow-lan": true})))
            .await;
        assert!(third.unwrap().degradations().is_empty());
        let saved =
            serde_json::to_value(client.get_clash_config().await.unwrap().overrides).unwrap();
        assert_eq!(saved["mode"], "global");
        assert_eq!(
            saved["ipv6"],
            serde_json::json!({"kind": "managed", "value": true})
        );
        assert_eq!(saved["allow-lan"], true);
        let applied = client.inner.reconciler.runtime().promoted.unwrap();
        assert_eq!(applied.config()["allow-lan"].as_bool(), Some(true));
        assert_eq!(endpoint.submissions(), concurrent_submissions + 1);
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn config_commit_failure_never_reconciles_or_changes_the_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let endpoint = stopped_endpoint();
    let args = test_client_args_with_endpoint(
        &dir,
        endpoint.clone(),
        crate::client::test_support::profile_test_adapters(&dir),
    )
    .await;
    let client = NyanpasuClient::try_new(args).await.unwrap();
    (async {
        endpoint.prime(&client).await;
        disable_mode_interruption(&client).await;
        let before = client.inner.clash_config.snapshot();
        endpoint.set_check_answer(crate::client::test_support::TestCheckAnswer::Reject(
            nyanpasu_core_manager::CoreError::new(
                nyanpasu_core_manager::CoreErrorKind::ConfigCheckFailed,
                "candidate rejected",
                false,
            ),
        ));
        assert!(
            client
                .patch_runtime_overrides(override_patch(serde_json::json!({"mode":"global"})))
                .await
                .is_err()
        );
        let after = client.inner.clash_config.snapshot();
        assert_eq!(after.version, before.version);
        assert_eq!(
            serde_json::to_value(after.state).unwrap(),
            serde_json::to_value(before.state).unwrap()
        );
        assert_eq!(endpoint.submissions(), 0);
        assert_eq!(
            client
                .inner
                .reconciler
                .runtime()
                .promoted
                .unwrap()
                .revision
                .get(),
            1
        );
    })
    .await;
}

/// An installation sent after the workflow has stopped never reaches it, so it
/// certainly did not run: the caller gets a definite refusal, and the progress
/// observer its one terminal answer.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_installation_the_workflow_never_received_is_refused_as_not_run() {
    let f = Fixture::new(false, false).await;
    (async {
        f.client.request_shutdown();
        f.client.wait_shutdown().await;
        let (mut artifact, _) = f.artifact(ClashCore::Mihomo);
        let terminal = Arc::new(TerminalProgress::default());
        artifact.progress = terminal.clone();
        let error = f
            .client
            .inner
            .reconciler
            .replace_binary(artifact)
            .await
            .unwrap_err();
        assert!(matches!(error, RuntimeError::ShuttingDown), "{error}");
        let outcomes = terminal.0.lock().unwrap().clone();
        assert_eq!(outcomes.len(), 1, "exactly one terminal notification");
        assert!(outcomes[0].as_ref().unwrap().contains("shutting down"));
        assert_eq!(f.installer.calls.load(Ordering::SeqCst), 0);

        // Through the updater, the same refusal ends its task as a failure
        // that reserves nothing.
        use nyanpasu_updater::{UpdaterClient, UpdaterState};
        let updater = UpdaterClient::spawn(
            None,
            Arc::new(nyanpasu_updater::test_support::ReadyBackend),
            Arc::new(crate::client::CoreInstaller {
                runtime: f.client.inner.reconciler.clone(),
                updates: f.client.inner.app_updater.clone(),
            }),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        updater.refresh().await.unwrap();
        let id = updater
            .update(ClashCore::Mihomo, Default::default())
            .await
            .unwrap();
        let state = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let state = updater.inspect(id).await.unwrap().state;
                if matches!(state, UpdaterState::Done | UpdaterState::Failed(_)) {
                    return state;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the updater task ends");
        assert!(
            matches!(&state, UpdaterState::Failed(reason) if reason.contains("shutting down")),
            "{state:?}"
        );
        assert_ne!(
            updater
                .update(ClashCore::Mihomo, Default::default())
                .await
                .unwrap(),
            id,
            "a failed task reserves nothing"
        );
    })
    .await;
}

/// Counts the ClashConfig notifications the client sends the UI.
struct CountingUi {
    refreshed: tokio::sync::watch::Sender<usize>,
}
impl UiEventSink for CountingUi {
    fn state_changed(&self, state: crate::client::StateChanged) {
        if matches!(state, crate::client::StateChanged::ClashConfig) {
            self.refreshed.send_modify(|count| *count += 1);
        }
    }
}

/// Waits until every notification sent so far has reached the UI, so a
/// later refresh can only come from what the test does next. An idle
/// workflow has sent its last operation's notification, the effects barrier
/// has queued what it carried, and no pending effect is left to refresh.
async fn until_notified(client: &NyanpasuClient) {
    let mut status = client.inner.reconciler.subscribe_status();
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        status.wait_for(|status| status.active.is_none()),
    )
    .await
    .unwrap()
    .unwrap();
    client.inner.effects.barrier().await;
    let mut effects = client.inner.effects.subscribe();
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        effects.wait_for(|snapshot| {
            snapshot.effects.iter().all(|progress| {
                progress.health
                    != nyanpasu_runtime_values::configuration::ConvergenceHealth::Pending
            })
        }),
    )
    .await
    .unwrap()
    .unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_override_patch_submits_once_and_notifies_the_ui() {
    let dir = tempfile::tempdir().unwrap();
    let endpoint = stopped_endpoint();
    let ui = Arc::new(CountingUi {
        refreshed: tokio::sync::watch::Sender::new(0),
    });
    let mut args = test_client_args_with_endpoint(
        &dir,
        endpoint.clone(),
        crate::client::test_support::profile_test_adapters(&dir),
    )
    .await;
    args.ui_sink = ui.clone();
    let client = NyanpasuClient::try_new(args).await.unwrap();
    (async {
        endpoint.prime(&client).await;
        disable_mode_interruption(&client).await;
        until_notified(&client).await;
        let mut refreshed = ui.refreshed.subscribe();
        let before = *refreshed.borrow_and_update();
        let outcome = client
            .patch_runtime_overrides(override_patch(serde_json::json!({"mode":"global"})))
            .await
            .unwrap();
        assert_eq!(endpoint.submissions(), 1);
        assert!(outcome.degradations().is_empty());
        assert_eq!(
            client.inner.reconciler.runtime().promoted.unwrap().config()["mode"].as_str(),
            Some("global")
        );
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            refreshed.wait_for(|count| *count > before),
        )
        .await
        .expect("the UI hears about the ClashConfig change")
        .unwrap();
    })
    .await;
}

/// A core reconcile refreshes the UI's clash view, as every lifecycle command
/// does; the removed rebuild route only repeated this refresh.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_core_reconcile_notifies_the_ui() {
    let dir = tempfile::tempdir().unwrap();
    let endpoint = stopped_endpoint();
    let ui = Arc::new(CountingUi {
        refreshed: tokio::sync::watch::Sender::new(0),
    });
    let mut args = test_client_args_with_endpoint(
        &dir,
        endpoint.clone(),
        crate::client::test_support::profile_test_adapters(&dir),
    )
    .await;
    args.ui_sink = ui.clone();
    let client = NyanpasuClient::try_new(args).await.unwrap();
    (async {
        endpoint.prime(&client).await;
        until_notified(&client).await;
        let mut refreshed = ui.refreshed.subscribe();
        let before = *refreshed.borrow_and_update();
        client.reconcile_core().await.unwrap();
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            refreshed.wait_for(|count| *count > before),
        )
        .await
        .expect("the UI hears about the reconcile")
        .unwrap();
    })
    .await;
}

/// The explicit start a reconcile becomes while no owner is proven refreshes
/// the clash view too.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_explicit_start_notifies_the_ui() {
    let dir = tempfile::tempdir().unwrap();
    let endpoint = stopped_endpoint();
    // No StartupReconcile runs, so nothing proves who owns the stopped core.
    endpoint.set_status(
        Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
        None,
    );
    let ui = Arc::new(CountingUi {
        refreshed: tokio::sync::watch::Sender::new(0),
    });
    let mut args = test_client_args_with_endpoint(
        &dir,
        endpoint.clone(),
        crate::client::test_support::profile_test_adapters(&dir),
    )
    .await;
    args.ui_sink = ui.clone();
    let client = NyanpasuClient::try_new(args).await.unwrap();
    (async {
        let workflow = &client.inner.reconciler;
        assert_eq!(ownership(workflow).await, Ownership::Unproven);
        until_notified(&client).await;
        let mut refreshed = ui.refreshed.subscribe();
        let before = *refreshed.borrow_and_update();
        client.reconcile_core().await.unwrap();
        assert_eq!(
            ownership(workflow).await,
            Ownership::Established {
                host: ExecutionHost::Local
            }
        );
        tokio::time::timeout(
            std::time::Duration::from_secs(5),
            refreshed.wait_for(|count| *count > before),
        )
        .await
        .expect("the UI hears about the explicit start")
        .unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_control_channel_patch_applies_the_committed_channel() {
    use nyanpasu_config::clash::config::{ClashConfig, ClashControlChannel};
    use nyanpasu_core_manager::LocalIpcPolicy;

    let f = Fixture::new(false, false).await;
    (async {
        f.endpoint.prime(&f.client).await;
        for (channel, disable_http, policy) in [
            (ClashControlChannel::HttpOnly, true, LocalIpcPolicy::Disable),
            (
                ClashControlChannel::HttpOnly,
                false,
                LocalIpcPolicy::Disable,
            ),
            (ClashControlChannel::PreferIpc, true, LocalIpcPolicy::Prefer),
            (
                ClashControlChannel::PreferIpc,
                false,
                LocalIpcPolicy::Prefer,
            ),
        ] {
            let mut patch = ClashConfig::new_empty_patch();
            patch.clash_control_channel = Some(channel);
            patch.clash_ipc_disable_http_controller = Some(disable_http);
            f.client.patch_clash_config(patch).await.unwrap();
            let settings = f.endpoint.local_ipc.lock().unwrap().unwrap();
            assert_eq!(settings.policy, policy);
            assert_eq!(settings.keep_http_controller, !disable_http);
        }
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_control_channel_patch_does_not_start_a_stopped_core() {
    use nyanpasu_config::clash::config::{ClashConfig, ClashControlChannel};

    let f = Fixture::new(false, false).await;
    (async {
        f.endpoint.prime(&f.client).await;
        f.client.stop_core().await.unwrap();
        f.endpoint.reset_tracking();
        let mut patch = ClashConfig::new_empty_patch();
        patch.clash_control_channel = Some(ClashControlChannel::HttpOnly);
        f.client.patch_clash_config(patch).await.unwrap();
        assert_eq!(f.endpoint.submissions(), 0);
        f.client.reconcile_core().await.unwrap();
        f.endpoint.reset_tracking();
        let mut patch = ClashConfig::new_empty_patch();
        patch.clash_control_channel = Some(ClashControlChannel::PreferIpc);
        // Also change the HTTP setting so this target differs from the still-running baseline.
        patch.clash_ipc_disable_http_controller = Some(
            !f.client
                .get_clash_config()
                .await
                .unwrap()
                .clash_ipc_disable_http_controller,
        );
        f.client.patch_clash_config(patch).await.unwrap();
        assert_eq!(f.endpoint.submissions(), 1);
    })
    .await;
}

#[derive(Default)]
struct TerminalProgress(std::sync::Mutex<Vec<Option<String>>>);
impl BinaryInstallProgress for TerminalProgress {
    fn restarting(&self) {
        panic!("a rejected installation must not restart");
    }
    fn finished(&self, error: Option<&str>) {
        self.0.lock().unwrap().push(error.map(str::to_owned));
    }
}

/// A caller leaving does not drop the queued installation's terminal progress
/// notification when shutdown or a pending external action prevents it running.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_queued_installation_settles_progress_when_shutdown_or_pending_work_blocks_it() {
    for lose_restart in [false, true] {
        let f = Fixture::new(true, false).await;
        (async {
            // A running core, so the installation ends in a restart.
            f.endpoint.prime(&f.client).await;
            let (first, _) = start_replacement(&f).await;
            let (mut queued, _) = f.artifact(ClashCore::ClashRs);
            let terminal = Arc::new(TerminalProgress::default());
            queued.progress = terminal.clone();
            let client = &f.client.inner.reconciler;
            // Polling once sends the request; dropping the call then is the
            // caller giving up on it.
            let mut call = Box::pin(client.call(Command::ReplaceCoreBinary(queued)));
            assert!(call.as_mut().now_or_never().is_none());
            drop(call);
            assert!(terminal.0.lock().unwrap().is_empty());
            if lose_restart {
                // The parked installation's restart loses its result.
                f.endpoint.set_result_missing(true);
                f.installer.release.notify_one();
                assert!(first.await.unwrap().is_err());
                barrier(client).await;
                assert!(client.status().uncertain);
            } else {
                f.client.request_shutdown();
                f.installer.release.notify_one();
                first.await.unwrap().unwrap();
                f.client.wait_shutdown().await;
            }
            let outcomes = terminal.0.lock().unwrap().clone();
            assert_eq!(
                outcomes.len(),
                1,
                "rejected request must deliver exactly one terminal notification"
            );
            assert!(outcomes[0].as_ref().unwrap().contains(if lose_restart {
                "core operation"
            } else {
                "shutting down"
            }));
            assert_eq!(f.installer.calls.load(Ordering::SeqCst), 1);
        })
        .await;
    }
}

#[tokio::test]
async fn serialized_replacement_rejects_an_outdated_plan_before_stopping() {
    let f = Fixture::new(false, false).await;
    f.endpoint.prime(&f.client).await;
    f.endpoint.reset_tracking();
    let (mut artifact, _) = f.artifact(ClashCore::Mihomo);
    artifact.record.identity = nyanpasu_contracts::core_compat::CoreIdentity::from_banner(
        ClashCore::Mihomo,
        artifact.record.identity.binary_sha256(),
        "Mihomo Meta v0.9.9",
        None,
    )
    .unwrap();
    assert!(matches!(
        f.client.inner.reconciler.replace_binary(artifact).await,
        Err(RuntimeError::ResolveCoreBinary {
            source: nyanpasu_runtime_values::core_spec::CoreSpecError::CoreBlock {
                reason: nyanpasu_contracts::core_compat::BlockReason::NoCommonRelease,
                ..
            },
            ..
        })
    ));
    assert_eq!(f.installer.calls.load(Ordering::SeqCst), 0);
    assert_eq!(f.endpoint.submissions(), 0);
}
