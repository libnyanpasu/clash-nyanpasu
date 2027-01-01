//! Application facade, configuration, and profile fixtures shared by application tests.

pub mod facade;
pub(crate) mod profile_files;
pub mod profiles;
pub mod runtime_build;
pub mod startup_recovery;
pub mod workflow;

#[cfg(test)]
use super::Result;
use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata,
    local_networks::MockLocalNetworkSource,
    net::{ChangelogHttp, MockDirectEgressProbe, MockIconFetcher, MockNetworkDiagnostics},
};
use std::sync::{Arc, Mutex as StdMutex};

use camino::Utf8PathBuf;
use nyanpasu_config::{
    application::ReleaseChannel,
    clash::config::{ClashConfig, clash_strategy::PortStrategy},
    profile::{
        ConfigDefinition, FileConfig, LocalBinding, ManagedProfilePath, MaterializedFile,
        NewProfileRequest, ProfileDefinition, ProfileMetadata, ProfileSource,
    },
};
use nyanpasu_paths::PathResolver;
use tempfile::TempDir;

use super::{
    ClientSetupArgs, NyanpasuClient, RemoteAccessAuthPorts, RuntimePaths,
    application::ApplicationClient, clash_config::ClashConfigClient, effects,
    host_adapters::ClientHostAdapters, hotkey, jobs, logs, reconciler,
    session_state::SessionStateClient,
};
use crate::{
    actor_v2::{
        endpoint::{CheckSubmission, CheckSupport},
        test_support::{successful_reconcile, test_v2_clients_with_endpoint},
    },
    client::test_support::workflow::{Installer, NoopSystemDnsCache},
    storage::Storage,
    utils::test_support::test_paths,
};
use nyanpasu_contracts::{
    core_version,
    profiles::ports::{
        CleanupOutcome, MaterializationReconcileReport, MockProfileMaterializationPort,
        MockSubscriptionFetcher, PreparedCleanup, PreparedMaterialization,
        ProfileMaterializationPort,
    },
    system_proxy::{MockOsProxyPort, OsProxyConfig},
};
use nyanpasu_runtime_values::execution_host::ExecutionHost;

/// An OS proxy that reads as disabled. Reads are safe for a local caller to reach, so a
/// test that dispatches one must not panic on a mock without expectations; writes stay
/// unexpected.
fn idle_os_proxy() -> MockOsProxyPort {
    let mut os_proxy = MockOsProxyPort::new();
    os_proxy.expect_get().returning(|| {
        Ok(OsProxyConfig {
            enable: false,
            host: String::new(),
            port: 0,
            bypass: String::new(),
        })
    });
    os_proxy
}

pub struct TestControlEndpoint {
    /// Which host this endpoint claims to be. A graph that moves the
    /// runtime between hosts needs two of these, and the verification of a
    /// restore compares the host the receipt names with the one that
    /// answered.
    host: ExecutionHost,
    fail: std::sync::atomic::AtomicBool,
    failure_kind: StdMutex<Option<&'static str>>,
    effective_enabled: std::sync::atomic::AtomicBool,
    effective_queries: std::sync::atomic::AtomicUsize,
    submissions: std::sync::atomic::AtomicUsize,
    pub(crate) local_ipc: StdMutex<Option<nyanpasu_core_manager::LocalIpcSettings>>,
    /// The endpoint's current applied revision (finding 2's CAS
    /// enforcement). Starts non-`None` so the router's very first pump
    /// read seeds the projection with a real baseline, and advances on
    /// every accepted reconcile so a stale `expected_applied` can be
    /// told apart from a fresh one the way the real runtime's
    /// `apply_config` does.
    revision: StdMutex<nyanpasu_ipc::api::status::RevisionIdInfo>,
    /// The source identity of that same revision. Tracked separately
    /// because the two move independently: a restart re-stamps the
    /// epoch-specific controller endpoint into the effective document
    /// while the configuration it came from is unchanged.
    source_hash: StdMutex<String>,
    /// Terminal results, keyed by operation id, computed once at
    /// `submit` time so `wait_operation` replays that decision instead
    /// of re-running (and re-advancing) the CAS check.
    operations:
        StdMutex<std::collections::HashMap<String, nyanpasu_ipc::api::core::v2::OperationInfo>>,
    /// What `status()` reports for `state` and `applied_kind` (R5): the
    /// stop-decision tests script the host's applied identity
    /// independently of this fake's CAS bookkeeping. Defaults to
    /// `(None, None)` -- unknown state, unknown applied kind -- the same
    /// starting point a brand new endpoint the router has not yet
    /// classified would report, which the production rule already
    /// treats conservatively as "not proven stopped".
    status_override: StdMutex<(
        Option<nyanpasu_ipc::api::status::CoreStateDetail>,
        Option<nyanpasu_core_manager::CoreKind>,
    )>,
    /// Scripts whether the next `Recover` submission fails (R6a): the
    /// death-proof step must abort
    /// `RuntimeReconcilerClient::replace_binary` before the installer
    /// runs when recovery itself cannot prove the core is dead.
    /// Defaults to `false` so existing tests, which never scripted
    /// `Recover` before it became an unconditional step, keep seeing it
    /// succeed.
    recover_should_fail: std::sync::atomic::AtomicBool,
    result_missing: std::sync::atomic::AtomicBool,
    /// Every advisory check this endpoint was asked to run, so a test can
    /// compare what the check saw with what the reconcile submitted.
    checks: StdMutex<Vec<crate::actor_v2::endpoint::CheckSubmission>>,
    /// What the next check answers. The default mirrors the in-process
    /// control plane accepting a document.
    check_answer: StdMutex<TestCheckAnswer>,
    /// The config bytes of every reconcile, so a test can prove the check
    /// and the apply consumed the same document.
    reconciled: StdMutex<Vec<Vec<u8>>>,
    /// Scripts the runtime answering `RolledBack`: the request failed and
    /// the manager put itself back on whatever it was already running, so
    /// the tracked revision does not advance.
    rolls_back: std::sync::atomic::AtomicBool,
    /// Scripts `status()` failing, which is what an endpoint that stopped
    /// answering looks like to a caller that needs a fresh observation.
    status_fails: std::sync::atomic::AtomicBool,
    status_reads: std::sync::atomic::AtomicUsize,
    instance_id: StdMutex<String>,
    reconcile_outcome: StdMutex<nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind>,
}

/// The three things a host can say about a candidate document.
#[derive(Clone)]
pub enum TestCheckAnswer {
    Pass,
    Reject(nyanpasu_core_manager::CoreError),
    Unsupported,
}

impl TestControlEndpoint {
    pub fn succeeding() -> Arc<Self> {
        Self::succeeding_on(ExecutionHost::Local)
    }

    /// The same endpoint, owned by `host`.
    pub(crate) fn succeeding_on(host: ExecutionHost) -> Arc<Self> {
        Arc::new(Self {
            host,
            fail: std::sync::atomic::AtomicBool::new(false),
            failure_kind: StdMutex::new(None),
            effective_enabled: std::sync::atomic::AtomicBool::new(false),
            effective_queries: std::sync::atomic::AtomicUsize::new(0),
            submissions: std::sync::atomic::AtomicUsize::new(0),
            local_ipc: StdMutex::new(None),
            revision: StdMutex::new(Self::initial_revision()),
            source_hash: StdMutex::new("source".to_owned()),
            operations: StdMutex::new(std::collections::HashMap::new()),
            status_override: StdMutex::new((None, None)),
            recover_should_fail: std::sync::atomic::AtomicBool::new(false),
            result_missing: std::sync::atomic::AtomicBool::new(false),
            checks: StdMutex::new(Vec::new()),
            check_answer: StdMutex::new(TestCheckAnswer::Pass),
            reconciled: StdMutex::new(Vec::new()),
            rolls_back: std::sync::atomic::AtomicBool::new(false),
            status_fails: std::sync::atomic::AtomicBool::new(false),
            status_reads: std::sync::atomic::AtomicUsize::new(0),
            instance_id: StdMutex::new(uuid::Uuid::new_v4().to_string()),
            reconcile_outcome: StdMutex::new(
                nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind::Started,
            ),
        })
    }

    /// Boots `client` the way setup does: StartupReconcile proves the
    /// owner and applies the committed configuration. A host that has not
    /// been told otherwise boots with its core stopped, as a fresh one
    /// does.
    pub async fn prime(&self, client: &NyanpasuClient) {
        let failed = self.fail.swap(false, std::sync::atomic::Ordering::SeqCst);
        {
            let mut status = self.status_override.lock().unwrap();
            if status.0.is_none() {
                status.0 =
                    Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None });
            }
        }
        let report = client.startup_reconcile().await;
        assert_eq!(
            report.outcome,
            reconciler::startup::StartupOutcome::Ready,
            "fixture boot: {report:?}"
        );
        #[cfg(test)]
        client.inner.reconciler.settle_core_changes().await;
        self.fail.store(failed, std::sync::atomic::Ordering::SeqCst);
        self.reset_tracking();
    }

    /// Clears observations after a fixture has established its running or stopped intent.
    pub(crate) fn reset_tracking(&self) {
        self.submissions
            .store(0, std::sync::atomic::Ordering::SeqCst);
        self.checks.lock().unwrap().clear();
        self.reconciled.lock().unwrap().clear();
    }

    pub fn failing() -> Arc<Self> {
        Arc::new(Self {
            host: ExecutionHost::Local,
            fail: std::sync::atomic::AtomicBool::new(true),
            failure_kind: StdMutex::new(None),
            effective_enabled: std::sync::atomic::AtomicBool::new(false),
            effective_queries: std::sync::atomic::AtomicUsize::new(0),
            submissions: std::sync::atomic::AtomicUsize::new(0),
            local_ipc: StdMutex::new(None),
            revision: StdMutex::new(Self::initial_revision()),
            source_hash: StdMutex::new("source".to_owned()),
            operations: StdMutex::new(std::collections::HashMap::new()),
            status_override: StdMutex::new((None, None)),
            recover_should_fail: std::sync::atomic::AtomicBool::new(false),
            result_missing: std::sync::atomic::AtomicBool::new(false),
            checks: StdMutex::new(Vec::new()),
            check_answer: StdMutex::new(TestCheckAnswer::Pass),
            reconciled: StdMutex::new(Vec::new()),
            rolls_back: std::sync::atomic::AtomicBool::new(false),
            status_fails: std::sync::atomic::AtomicBool::new(false),
            status_reads: std::sync::atomic::AtomicUsize::new(0),
            instance_id: StdMutex::new(uuid::Uuid::new_v4().to_string()),
            reconcile_outcome: StdMutex::new(
                nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind::Started,
            ),
        })
    }

    fn initial_revision() -> nyanpasu_ipc::api::status::RevisionIdInfo {
        nyanpasu_ipc::api::status::RevisionIdInfo {
            epoch: 1,
            generation: 1,
            effective_hash: "effective".into(),
        }
    }

    #[cfg(test)]
    pub(crate) fn set_failure(&self, kind: Option<&'static str>) {
        self.fail
            .store(kind.is_some(), std::sync::atomic::Ordering::SeqCst);
        *self.failure_kind.lock().unwrap() = kind;
    }
    pub fn submissions(&self) -> usize {
        self.submissions.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Scripts `status()` as unreadable from now on.
    #[cfg(test)]
    pub(crate) fn status_reads(&self) -> usize {
        self.status_reads.load(std::sync::atomic::Ordering::SeqCst)
    }

    #[cfg(test)]
    pub(crate) fn set_status_fails(&self, fails: bool) {
        self.status_fails
            .store(fails, std::sync::atomic::Ordering::SeqCst);
    }

    /// Scripts the next reconciles as rolled back.
    #[cfg(test)]
    pub(crate) fn set_rolls_back(&self, rolls_back: bool) {
        self.rolls_back
            .store(rolls_back, std::sync::atomic::Ordering::SeqCst);
    }

    /// Scripts whether the host serves effective-config snapshots at all.
    /// Without one the apply is recorded but never inspected, so a test
    /// that needs `state.applied` to advance has to turn this on.
    #[cfg(test)]
    pub(crate) fn set_effective_enabled(&self, enabled: bool) {
        self.effective_enabled
            .store(enabled, std::sync::atomic::Ordering::SeqCst);
    }

    /// Moves the effective revision the endpoint reports as applied. On its
    /// own this is what a restart of the *same* configuration looks like:
    /// the managed controller endpoint carries the epoch, so a new epoch
    /// always brings a new effective hash.
    #[cfg(test)]
    pub(crate) fn set_effective_hash(&self, hash: &str) {
        self.revision.lock().unwrap().effective_hash = hash.into();
    }

    /// Moves the source identity the endpoint reports as applied, standing
    /// in for a core that is running a different document than the app
    /// expects.
    #[cfg(test)]
    pub(crate) fn set_source_hash(&self, hash: &str) {
        *self.source_hash.lock().unwrap() = hash.to_owned();
    }

    pub fn set_check_answer(&self, answer: TestCheckAnswer) {
        *self.check_answer.lock().unwrap() = answer;
    }

    /// The documents this endpoint was asked to check, in order.
    #[cfg(test)]
    pub(crate) fn checked(&self) -> Vec<crate::actor_v2::endpoint::CheckSubmission> {
        self.checks.lock().unwrap().clone()
    }

    /// The config bytes of every reconcile this endpoint was asked to run.
    pub fn reconciled_bytes(&self) -> Vec<Vec<u8>> {
        self.reconciled.lock().unwrap().clone()
    }

    /// Scripts what `status()` reports next (R5 stop-decision tests).
    pub fn set_status(
        &self,
        state: Option<nyanpasu_ipc::api::status::CoreStateDetail>,
        applied_kind: Option<nyanpasu_core_manager::CoreKind>,
    ) {
        let mut status = self.status_override.lock().unwrap();
        if matches!(
            state,
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Running { .. })
        ) && !matches!(
            status.0,
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Running { .. })
        ) {
            *self.instance_id.lock().unwrap() = uuid::Uuid::new_v4().to_string();
        }
        *status = (state, applied_kind);
    }

    #[cfg(test)]
    pub(crate) fn set_reconcile_outcome(
        &self,
        outcome: nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind,
    ) {
        *self.reconcile_outcome.lock().unwrap() = outcome;
    }

    /// Replaces the running process without changing its revision or connection.
    #[cfg(test)]
    pub(crate) fn respawn_process(&self) {
        *self.instance_id.lock().unwrap() = uuid::Uuid::new_v4().to_string();
    }

    /// Scripts whether the next `Recover` submission fails (R6a tests).
    #[cfg(test)]
    pub(crate) fn set_result_missing(&self, missing: bool) {
        self.result_missing
            .store(missing, std::sync::atomic::Ordering::SeqCst);
    }

    #[cfg(test)]
    pub(crate) fn set_recover_should_fail(&self, should_fail: bool) {
        self.recover_should_fail
            .store(should_fail, std::sync::atomic::Ordering::SeqCst);
    }

    /// Computes and records the terminal result for `submission`.
    /// `Reconcile` enforces CAS the way the real runtime's
    /// `apply_config` does: `expected_applied: None` skips the check, a
    /// `Some(r)` that disagrees with the tracked revision fails with
    /// `revision_conflict`, and an accepted reconcile advances it.
    fn operation(
        &self,
        submission: &crate::actor_v2::endpoint::CoreSubmission,
    ) -> nyanpasu_ipc::api::core::v2::OperationInfo {
        let id = submission.envelope.operation_id.to_string();
        if self.fail.load(std::sync::atomic::Ordering::SeqCst) {
            return nyanpasu_ipc::api::core::v2::OperationInfo {
                id,
                phase: nyanpasu_ipc::api::core::v2::OperationPhase::Failed,
                output: None,
                error: Some(nyanpasu_ipc::api::core::v2::OperationErrorInfo {
                    kind: self.failure_kind.lock().unwrap().map(Into::into),
                    message: "reconcile boom".into(),
                    retryable: false,
                }),
            };
        }
        // F4 regression coverage needs a real `Stopped` answer: the
        // updater's replacement step stops the core before copying the
        // binary, and the facade rejects any other output for `Stop`.
        if matches!(
            submission.envelope.command,
            nyanpasu_core_manager::CoreCommand::Stop
        ) {
            // A host that stopped its core says so when it is next read,
            // which is the proof a retired or stopped owner is held to.
            self.status_override.lock().unwrap().0 =
                Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None });
            return nyanpasu_ipc::api::core::v2::OperationInfo {
                id,
                phase: nyanpasu_ipc::api::core::v2::OperationPhase::Succeeded,
                output: Some(nyanpasu_ipc::api::core::v2::OperationOutputInfo::Stopped),
                error: None,
            };
        }
        // `RuntimeReconcilerClient::replace_binary` submits
        // `Recover` unconditionally as the death proof, and the facade
        // rejects any other output for it. Scriptable to fail so a test
        // can prove the replacement aborts before its installer runs when
        // recovery cannot prove the core dead.
        if matches!(
            submission.envelope.command,
            nyanpasu_core_manager::CoreCommand::Recover
        ) {
            if self
                .recover_should_fail
                .load(std::sync::atomic::Ordering::SeqCst)
            {
                return nyanpasu_ipc::api::core::v2::OperationInfo {
                    id,
                    phase: nyanpasu_ipc::api::core::v2::OperationPhase::Failed,
                    output: None,
                    error: Some(nyanpasu_ipc::api::core::v2::OperationErrorInfo {
                        kind: None,
                        message: "recover boom".into(),
                        retryable: false,
                    }),
                };
            }
            return nyanpasu_ipc::api::core::v2::OperationInfo {
                id,
                phase: nyanpasu_ipc::api::core::v2::OperationPhase::Succeeded,
                output: Some(nyanpasu_ipc::api::core::v2::OperationOutputInfo::Recovered),
                error: None,
            };
        }
        let nyanpasu_core_manager::CoreCommand::Reconcile(request) = &submission.envelope.command
        else {
            return successful_reconcile(submission.envelope.operation_id);
        };
        *self.local_ipc.lock().unwrap() = request.options.local_ipc;
        let nyanpasu_core_manager::ConfigInput::Inline { bytes, .. } = &request.config;
        self.reconciled.lock().unwrap().push(bytes.clone());
        let mut current = self.revision.lock().unwrap();
        if let Some(expected) = &request.expected_applied {
            let stopped = matches!(
                self.status_override.lock().unwrap().0,
                Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { .. })
            );
            let stale = stopped
                || expected.epoch.get() != current.epoch
                || expected.generation != current.generation
                || expected.effective_hash != current.effective_hash;
            if stale {
                return nyanpasu_ipc::api::core::v2::OperationInfo {
                    id,
                    phase: nyanpasu_ipc::api::core::v2::OperationPhase::Failed,
                    output: None,
                    error: Some(nyanpasu_ipc::api::core::v2::OperationErrorInfo {
                        kind: Some("revision_conflict".into()),
                        message: if stopped {
                            "revision conflict: actual revision is absent".to_owned()
                        } else {
                            format!(
                                "revision conflict: expected epoch={} generation={} \
                             effective_hash={}, actual epoch={} generation={} \
                             effective_hash={}",
                                expected.epoch.get(),
                                expected.generation,
                                expected.effective_hash,
                                current.epoch,
                                current.generation,
                                current.effective_hash,
                            )
                        },
                        retryable: true,
                    }),
                };
            }
        }
        let rolled_back = self.rolls_back.load(std::sync::atomic::Ordering::SeqCst);
        let outcome = if rolled_back {
            nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind::RolledBack
        } else {
            *self.reconcile_outcome.lock().unwrap()
        };
        if matches!(
            outcome,
            nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind::Started
                | nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind::Restarted
                | nyanpasu_ipc::api::core::v2::ReconcileOutcomeKind::Switched
        ) {
            *self.instance_id.lock().unwrap() = uuid::Uuid::new_v4().to_string();
        }
        if !rolled_back {
            current.generation += 1;
            *self.source_hash.lock().unwrap() = nyanpasu_core_manager::payload_digest(bytes);
            *self.status_override.lock().unwrap() = (
                Some(nyanpasu_ipc::api::status::CoreStateDetail::Running {
                    epoch: current.epoch,
                    pid: 7,
                }),
                Some(request.core.kind),
            );
        }
        let applied = current.clone();
        nyanpasu_ipc::api::core::v2::OperationInfo {
            id,
            phase: nyanpasu_ipc::api::core::v2::OperationPhase::Succeeded,
            output: Some(
                nyanpasu_ipc::api::core::v2::OperationOutputInfo::Reconciled(
                    nyanpasu_ipc::api::core::v2::ReconcileOutcomeInfo {
                        outcome,
                        revision: nyanpasu_ipc::api::status::ConfigRevisionInfo {
                            epoch: applied.epoch,
                            generation: applied.generation,
                            source_hash: self.source_hash.lock().unwrap().clone(),
                            effective_hash: applied.effective_hash,
                        },
                        warning: None,
                        failed_apply: rolled_back
                            .then(|| "scripted: the target would not start".to_owned()),
                    },
                ),
            ),
            error: None,
        }
    }
}

#[async_trait::async_trait]
impl crate::actor_v2::endpoint::ControlEndpoint for TestControlEndpoint {
    async fn verify_enrollment(
        &self,
        _identity: &nyanpasu_contracts::core_compat::CoreIdentity,
    ) -> std::result::Result<(), nyanpasu_core_manager::CoreError> {
        Ok(())
    }
    fn host(&self) -> ExecutionHost {
        self.host
    }

    async fn check_config(&self, submission: CheckSubmission) -> CheckSupport {
        let answer = self.check_answer.lock().unwrap().clone();
        self.checks.lock().unwrap().push(submission);
        match answer {
            TestCheckAnswer::Pass => CheckSupport::Ran(Ok(())),
            TestCheckAnswer::Reject(error) => CheckSupport::Ran(Err(error)),
            TestCheckAnswer::Unsupported => CheckSupport::Unsupported {
                reason: "scripted: this host exposes no config check".into(),
            },
        }
    }

    async fn submit(
        &self,
        submission: crate::actor_v2::endpoint::CoreSubmission,
    ) -> std::result::Result<
        nyanpasu_ipc::api::core::v2::OperationInfo,
        nyanpasu_core_manager::CoreError,
    > {
        self.submissions
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let info = self.operation(&submission);
        self.operations
            .lock()
            .unwrap()
            .insert(info.id.clone(), info.clone());
        Ok(info)
    }

    async fn wait_operation(
        &self,
        id: nyanpasu_core_manager::OperationId,
        _timeout: std::time::Duration,
    ) -> Option<nyanpasu_ipc::api::core::v2::OperationInfo> {
        if self
            .result_missing
            .load(std::sync::atomic::Ordering::SeqCst)
        {
            return None;
        }
        self.operations
            .lock()
            .unwrap()
            .get(&id.to_string())
            .cloned()
    }

    async fn effective_config(
        &self,
    ) -> std::result::Result<
        Option<nyanpasu_ipc::api::core::v2::CoreEffectiveConfig>,
        nyanpasu_core_manager::CoreError,
    > {
        use std::sync::atomic::Ordering;
        if !self.effective_enabled.load(Ordering::SeqCst) {
            return Ok(None);
        }
        if self.effective_queries.fetch_add(1, Ordering::SeqCst) == 0 {
            return Err(nyanpasu_core_manager::CoreError::new(
                nyanpasu_core_manager::CoreErrorKind::BackendUnavailable,
                "snapshot temporarily unavailable",
                true,
            ));
        }
        let current = self.revision.lock().unwrap().clone();
        Ok(Some(nyanpasu_ipc::api::core::v2::CoreEffectiveConfig {
            instance_id: self.instance_id.lock().unwrap().clone(),
            revision: nyanpasu_ipc::api::status::ConfigRevisionInfo {
                epoch: current.epoch,
                generation: current.generation,
                source_hash: self.source_hash.lock().unwrap().clone(),
                effective_hash: current.effective_hash,
            },
            config: "mode: rule\nexternal-controller-unix: /tmp/recovered.sock\n".into(),
        }))
    }

    async fn status(
        &self,
    ) -> std::result::Result<
        crate::actor_v2::endpoint::CoreStatusSnapshot,
        nyanpasu_core_manager::CoreError,
    > {
        self.status_reads
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if self.status_fails.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(nyanpasu_core_manager::CoreError::new(
                nyanpasu_core_manager::CoreErrorKind::BackendUnavailable,
                "scripted: the host stopped answering status reads",
                true,
            ));
        }
        let (state, applied_kind) = self.status_override.lock().unwrap().clone();
        Ok(crate::actor_v2::endpoint::CoreStatusSnapshot {
            instance_id: matches!(
                state,
                Some(nyanpasu_ipc::api::status::CoreStateDetail::Running { .. })
            )
            .then(|| self.instance_id.lock().unwrap().clone()),
            controller: None,
            state,
            state_changed_at: 0,
            revision: Some(self.revision.lock().unwrap().clone()),
            source_hash: Some(self.source_hash.lock().unwrap().clone()),
            healthy: Some(true),
            applied_kind,
        })
    }
}

#[cfg(test)]
pub(crate) struct HostTransitionEndpoint {
    host: ExecutionHost,
    calls: Arc<StdMutex<Vec<&'static str>>>,
    delegate: Arc<TestControlEndpoint>,
}
#[cfg(test)]
impl HostTransitionEndpoint {
    pub(crate) fn new(host: ExecutionHost, calls: Arc<StdMutex<Vec<&'static str>>>) -> Arc<Self> {
        Arc::new(Self {
            host,
            calls,
            delegate: TestControlEndpoint::succeeding_on(host),
        })
    }

    /// A freshly launched host with no core running, which is what
    /// startup finds.
    pub(crate) fn stopped(
        host: ExecutionHost,
        calls: Arc<StdMutex<Vec<&'static str>>>,
    ) -> Arc<Self> {
        let endpoint = Self::new(host, calls);
        endpoint.delegate.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
            None,
        );
        endpoint
    }
}
#[cfg(test)]
#[async_trait::async_trait]
impl crate::actor_v2::endpoint::ControlEndpoint for HostTransitionEndpoint {
    async fn verify_enrollment(
        &self,
        _identity: &nyanpasu_contracts::core_compat::CoreIdentity,
    ) -> std::result::Result<(), nyanpasu_core_manager::CoreError> {
        Ok(())
    }
    fn host(&self) -> ExecutionHost {
        self.host
    }
    async fn check_config(&self, submission: CheckSubmission) -> CheckSupport {
        self.delegate.check_config(submission).await
    }
    async fn submit(
        &self,
        submission: crate::actor_v2::endpoint::CoreSubmission,
    ) -> std::result::Result<
        nyanpasu_ipc::api::core::v2::OperationInfo,
        nyanpasu_core_manager::CoreError,
    > {
        match &submission.envelope.command {
            nyanpasu_core_manager::CoreCommand::Stop if self.host == ExecutionHost::Service => {
                self.calls.lock().unwrap().push("handoff_to_local")
            }
            nyanpasu_core_manager::CoreCommand::Reconcile(_) => {
                self.calls
                    .lock()
                    .unwrap()
                    .push(if self.host == ExecutionHost::Service {
                        "reconcile_service"
                    } else {
                        "reconcile_local"
                    })
            }
            _ => {}
        }
        self.delegate.submit(submission).await
    }
    async fn wait_operation(
        &self,
        id: nyanpasu_core_manager::OperationId,
        timeout: std::time::Duration,
    ) -> Option<nyanpasu_ipc::api::core::v2::OperationInfo> {
        self.delegate.wait_operation(id, timeout).await
    }
    async fn status(
        &self,
    ) -> std::result::Result<
        crate::actor_v2::endpoint::CoreStatusSnapshot,
        nyanpasu_core_manager::CoreError,
    > {
        self.delegate.status().await
    }
}

pub(super) fn temp_config_path(dir: &TempDir, file_name: &str) -> Utf8PathBuf {
    Utf8PathBuf::from_path_buf(dir.path().join(file_name)).expect("temp path should be UTF-8")
}

/// A clash config for tests that resolve ports. The default binds a fixed
/// mixed port, which parallel tests would contend for; port 0 never does.
pub(crate) fn test_clash_config() -> ClashConfig {
    ClashConfig {
        mixed_port: PortStrategy::new_allow_fallback(0),
        ..ClashConfig::default()
    }
}

/// Seeds `path` with [`test_clash_config`], which the clash config client
/// then loads instead of creating the default.
pub(super) fn test_backup_deps(dir: &TempDir) -> (PathResolver, Storage) {
    let paths = test_paths(dir.path(), dir.path().join("data"));
    std::fs::create_dir_all(paths.app_data_dir()).unwrap();
    let storage = Storage::try_new(paths.storage_path().as_std_path()).unwrap();
    (paths, storage)
}

pub(super) fn seed_test_clash_config(path: impl AsRef<std::path::Path>) {
    write_clash_config(path, &test_clash_config());
}

/// The stamped file the clash config client loads.
pub fn write_clash_config(path: impl AsRef<std::path::Path>, config: &ClashConfig) {
    use nyanpasu_persistence::format::Format as _;

    let mut content = Vec::new();
    nyanpasu_migration::modules::clash_config::ClashConfigFormat::default()
        .serialize(&mut content, config, None)
        .unwrap();
    std::fs::write(path, content).unwrap();
}

pub(crate) async fn test_typed_config_clients(
    dir: &TempDir,
    clash_mutations: crate::state::mutation::MutationCoordinator,
) -> (ApplicationClient, SessionStateClient, ClashConfigClient) {
    let application = ApplicationClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        ReleaseChannel::Stable,
        temp_config_path(dir, "application.yaml"),
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .expect("application client should be created");
    let session_state = SessionStateClient::new(
        temp_config_path(dir, "session-state.yaml"),
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .expect("session state client should be created");
    seed_test_clash_config(dir.path().join("clash-config.yaml"));
    let clash_config = ClashConfigClient::new(
        clash_mutations,
        temp_config_path(dir, "clash-config.yaml"),
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .expect("clash config client should be created");

    (application, session_state, clash_config)
}

pub(crate) fn test_materialization_port() -> Arc<dyn ProfileMaterializationPort> {
    let mut materialization = MockProfileMaterializationPort::new();
    materialization
        .expect_reconcile()
        .returning(|_| Ok(MaterializationReconcileReport::default()));
    materialization
        .expect_prepare_file_first()
        .returning(|_, _, _| Ok(PreparedMaterialization::new("file".into())));
    materialization.expect_promote().returning(|_| Ok(()));
    materialization.expect_complete().returning(|_| Ok(()));
    materialization.expect_compensate().returning(|_| Ok(()));
    materialization
        .expect_prepare_cleanup()
        .returning(|_, _| Ok(PreparedCleanup::new("cleanup".into())));
    materialization
        .expect_activate_cleanup()
        .returning(|_| Ok(()));
    materialization
        .expect_cancel_cleanup()
        .returning(|_| Ok(()));
    materialization
        .expect_retry_cleanup()
        .returning(|_, _| Ok(CleanupOutcome::Removed));
    Arc::new(materialization)
}

/// An authentication owner over in-memory storage and a clock that only a test moves.
pub fn test_remote_auth_ports() -> RemoteAccessAuthPorts {
    use nyanpasu_contracts::auth::{
        RemoteAuthPolicy,
        test_support::{CountingEntropy, FakeTlsGenerator, ManualAuthClock, MemorySecretStore},
    };

    RemoteAccessAuthPorts {
        clock: Arc::new(ManualAuthClock::default()),
        entropy: Arc::new(CountingEntropy::default()),
        store: Arc::new(MemorySecretStore::default()),
        tls_generator: Arc::new(FakeTlsGenerator::default()),
        policy: RemoteAuthPolicy::default(),
    }
}

pub fn test_core_versions() -> Arc<dyn core_version::CoreVersionReader> {
    let mut reader = core_version::MockCoreVersionReader::new();
    reader.expect_resolve().returning(|slot| {
        let record = nyanpasu_updater::test_support::test_record(slot);
        Ok(core_version::ResolvedCore {
            identity: record.identity,
            path: "fake-core".into(),
            origin: core_version::CoreOrigin::Managed(record.provenance),
        })
    });
    Arc::new(reader)
}

pub async fn test_client_args_with_endpoint(
    dir: &TempDir,
    endpoint: crate::actor_v2::endpoint::EndpointHandle,
    host_adapters: ClientHostAdapters,
) -> ClientSetupArgs {
    let (paths, storage) = test_backup_deps(dir);
    let script_storage =
        crate::script_storage::ScriptStorage::try_new(paths.script_storage_path().as_std_path())
            .expect("test script storage");
    seed_test_clash_config(paths.clash_config_path());
    let runtime_paths = RuntimePaths::from_resolver(&paths);
    let (shutdown, tasks) = (
        tokio_util::sync::CancellationToken::new(),
        tokio_util::task::TaskTracker::new(),
    );
    let (core_v2, service) = test_v2_clients_with_endpoint(endpoint).await;
    ClientSetupArgs {
        activity: test_activity(&shutdown, &tasks).await,
        jobs: jobs::test_client_with_owner(shutdown.clone(), &tasks).await,
        bundle_metadata: BundleMetadata {
            is_portable: false,
            is_fixed_webview: false,
            release_channel: ReleaseChannel::Stable,
            sourceforge_project: None,
            ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
        },
        host_adapters,
        logging: logs::test_setup(paths.app_logs_dir().into_std_path_buf()),
        paths,
        storage: Arc::new(storage),
        script_storage: Some(Arc::new(script_storage)),
        runtime_paths,
        remote_auth: test_remote_auth_ports(),
        ui_sink: Arc::new(crate::client::event_sink::NoopUiEventSink),
        updater_backend_factory: Arc::new(|_| {
            Ok(Arc::new(nyanpasu_updater::test_support::ReadyBackend))
        }),
        app_update_backend_factory: None,
        app_update_event_sink: None,
        core_v2,
        service,
        system_dns: Arc::new(NoopSystemDnsCache),
        direct_egress: Arc::new(MockDirectEgressProbe::new()),
        node_entry_resolver: Arc::new(nyanpasu_contracts::node_probe::MockNodeEntryResolver::new()),
        geo_index: Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
        os_proxy: Some(Arc::new(idle_os_proxy())),
        binary_installer: Arc::new(Installer::succeeding()),
        core_versions: test_core_versions(),
        effects: Arc::new(effects::ports::NoopApplicationEffects),
        // A mock rather than a no-op: a test that dispatches a window
        // action without saying so should fail, not pass silently.
        window: Some(Arc::new(hotkey::ports::MockWindowControl::new())),
        accelerators: Some(Arc::new(crate::client::test_support::AnyAccelerator)),
        traffic_store: None,
        sync_adapters: None,
        shutdown,
        tasks,
    }
}

pub(crate) async fn test_activity(
    shutdown: &tokio_util::sync::CancellationToken,
    tasks: &tokio_util::task::TaskTracker,
) -> super::activity::ActivityLogClient {
    super::activity::ActivityLogClient::spawn(
        super::activity::ActivityArgs {
            shutdown: shutdown.child_token(),
            events: None,
            notifications: None,
            notifications_enabled: true,
        },
        tasks,
    )
    .await
    .unwrap()
}

/// Switches the execution host the way the settings page does: an
/// `enable_service_mode` patch through the application transaction.
#[cfg(test)]
pub(crate) async fn set_service_mode(
    client: &NyanpasuClient,
    enabled: bool,
) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
    client.set_service_mode(enabled).await
}

pub fn minimal_file_profile_request() -> NewProfileRequest {
    NewProfileRequest {
        metadata: ProfileMetadata {
            name: "t".into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::File(FileConfig {
                source: ProfileSource::Local {
                    binding: LocalBinding::Managed {
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new("t.yaml").unwrap(),
                            updated_at: None,
                        },
                    },
                },
                transforms: vec![],
            }),
        },
        folder: None,
    }
}

/// The runtime paths every test client is built with.
pub fn test_runtime_paths(dir: &TempDir) -> RuntimePaths {
    RuntimePaths::from_resolver(&test_paths(dir.path(), dir.path().join("data")))
}

/// The fixed core spec tests inject in place of the on-disk lookup.
pub fn runtime_core_spec(
    core: &nyanpasu_config::application::ClashCore,
) -> futures::future::BoxFuture<
    'static,
    std::result::Result<
        nyanpasu_core_manager::CoreSpec,
        nyanpasu_runtime_values::core_spec::CoreSpecError,
    >,
> {
    use nyanpasu_core_manager::CoreKind;
    let kind = match core {
        nyanpasu_config::application::ClashCore::ClashRs
        | nyanpasu_config::application::ClashCore::ClashRsAlpha => CoreKind::ClashRust,
        nyanpasu_config::application::ClashCore::Mihomo
        | nyanpasu_config::application::ClashCore::MihomoAlpha => CoreKind::Mihomo,
        nyanpasu_config::application::ClashCore::Meow
        | nyanpasu_config::application::ClashCore::MeowAlpha => CoreKind::Meow,
    };
    Box::pin(async move {
        Ok(nyanpasu_core_manager::CoreSpec {
            execution_guard: None,
            kind,
            binary_path: camino::Utf8PathBuf::from("fake-core"),
            version: None,
            features: Vec::new(),
        })
    })
}

/// Accepts anything the shape rules already let through, so the registration
/// tests read as the spelling under test rather than as a platform verdict.
pub struct AnyAccelerator;

impl hotkey::ports::AcceleratorValidator for AnyAccelerator {
    fn validate(
        &self,
        _accelerator: &str,
    ) -> std::result::Result<(), nyanpasu_runtime_values::hotkey::HotkeyParseError> {
        Ok(())
    }

    fn canonical(
        &self,
        accelerator: &str,
    ) -> std::result::Result<String, nyanpasu_runtime_values::hotkey::HotkeyParseError> {
        Ok(accelerator.to_owned())
    }
}

struct DisabledHttpServer;

#[async_trait::async_trait]
impl super::http_server::HttpServerControl for DisabledHttpServer {
    async fn status(&self) -> anyhow::Result<super::http_server::HttpServerStatus> {
        Ok(super::http_server::HttpServerStatus::default())
    }

    async fn configure(
        &self,
        config: &nyanpasu_config::application::HttpAccessConfig,
    ) -> anyhow::Result<super::http_server::HttpServerStatus> {
        anyhow::ensure!(!config.enabled, "HTTP routes are unavailable");
        self.status().await
    }

    async fn shutdown(&self) -> anyhow::Result<()> {
        Ok(())
    }
}

struct UnconfiguredChangelogHttp;

#[async_trait::async_trait]
impl ChangelogHttp for UnconfiguredChangelogHttp {
    async fn get_text(&self, _url: &url::Url) -> anyhow::Result<String> {
        anyhow::bail!("changelog HTTP is not configured in this fixture")
    }
}

struct UnconfiguredRuleProviderFiles;

impl nyanpasu_contracts::rule_providers::RuleProviderFilePort for UnconfiguredRuleProviderFiles {
    fn read_rule_provider_file(
        &self,
        _root: nyanpasu_contracts::rule_providers::RuleProviderStorageRoot,
        _configured_path: &str,
        _max_bytes: usize,
    ) -> std::result::Result<
        nyanpasu_contracts::rule_providers::RuleProviderFileBytes,
        nyanpasu_contracts::rule_providers::RuleProviderFileError,
    > {
        Err(nyanpasu_contracts::rule_providers::RuleProviderFileError::NotFound)
    }
}

pub(crate) fn test_machine() -> Arc<nyanpasu_contracts::sync::MachineIdentity> {
    Arc::new(nyanpasu_contracts::sync::MachineIdentity::new(
        nyanpasu_config::machine::MachineId::try_from("m_testinstallation".to_owned()).unwrap(),
        None,
        [0; 32].into(),
    ))
}

pub fn test_adapters(
    profile_files: Arc<super::host_adapters::ProfileFileFactory>,
    runtime_build: Arc<dyn super::reconciler::ports::RuntimeBuildPort>,
) -> ClientHostAdapters {
    ClientHostAdapters {
        icon_fetcher: Arc::new(MockIconFetcher::new()),
        network_diagnostics: Arc::new(MockNetworkDiagnostics::new()),
        http_server: Some(Arc::new(|| {
            Box::pin(async {
                Ok(Arc::new(DisabledHttpServer) as Arc<dyn super::http_server::HttpServerControl>)
            })
        })),
        local_socket: None,
        changelog_http: Arc::new(|_| Arc::new(UnconfiguredChangelogHttp)),
        network_environment: None,
        local_networks: Arc::new({
            let mut source = MockLocalNetworkSource::new();
            source.expect_networks().returning(Vec::new);
            source
        }),
        outbound_policy: nyanpasu_contracts::net::OutboundPolicy::Unrestricted,
        machine: test_machine(),
        allow_external_profiles: true,
        runtime_build,
        profile_files,
        rule_provider_files: Arc::new(UnconfiguredRuleProviderFiles),
    }
}

#[cfg(any(test, feature = "test-support"))]
pub fn workflow(client: &NyanpasuClient) -> reconciler::RuntimeReconcilerClient {
    client.inner.reconciler.clone()
}
#[cfg(any(test, feature = "test-support"))]
pub fn clash_snapshot(client: &NyanpasuClient) -> crate::state::clash_config::ClashConfigSnapshot {
    client.inner.clash_config.snapshot()
}

pub(crate) fn unused_test_adapters(paths: &PathResolver) -> ClientHostAdapters {
    test_adapters(
        profile_files::unused_profile_file_factory(),
        Arc::new(runtime_build::TestRuntimeBuildPort::from_directory(
            paths.app_profiles_dir().into_std_path_buf(),
            RuntimePaths::from_resolver(paths),
        )),
    )
}

/// In-memory profile ports and runtime builder for downstream application tests.
pub fn profile_test_adapters(dir: &TempDir) -> ClientHostAdapters {
    let paths = test_paths(dir.path(), dir.path().join("data"));
    let ports =
        profile_files::scripted_profile_file_ports(Arc::new(MockSubscriptionFetcher::new()));
    let runtime_build = runtime_build::TestRuntimeBuildPort::from_profile_port(
        ports.fs.clone(),
        RuntimePaths::from_resolver(&paths),
    );
    test_adapters(
        profile_files::fixed_profile_file_factory(ports),
        Arc::new(runtime_build),
    )
}

#[cfg(test)]
mod revision_precondition_tests {
    use super::*;

    #[test]
    fn a_stopped_core_rejects_a_historical_revision_precondition() {
        use nyanpasu_core_manager::{
            ConfigInput, CoreCommand, CoreCommandEnvelope, CoreKind, CoreSpec, Epoch,
            InstanceOptions, OperationId, ReconcileRequest, RevisionId,
        };
        let endpoint = TestControlEndpoint::succeeding();
        endpoint.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped {
                reason: Some("crashed".into()),
            }),
            None,
        );
        let revision = endpoint.revision.lock().unwrap().clone();
        let result = endpoint.operation(&crate::actor_v2::endpoint::CoreSubmission {
            expected_owner: None,
            core_type: None,
            envelope: CoreCommandEnvelope {
                operation_id: OperationId::generate(),
                command: CoreCommand::Reconcile(Box::new(ReconcileRequest {
                    core: CoreSpec {
                        execution_guard: None,
                        kind: CoreKind::Mihomo,
                        binary_path: "mihomo".into(),
                        version: None,
                        features: vec![],
                    },
                    config: ConfigInput::Inline {
                        bytes: b"proxies: []".to_vec(),
                        expected_digest: None,
                    },
                    options: InstanceOptions::default(),
                    expected_applied: Some(RevisionId {
                        epoch: Epoch::new(revision.epoch).unwrap(),
                        generation: revision.generation,
                        effective_hash: revision.effective_hash,
                    }),
                })),
            },
        });
        let error = result.error.unwrap();
        assert_eq!(error.kind.as_deref(), Some("revision_conflict"));
        assert!(error.message.contains("actual revision is absent"));
    }
}
