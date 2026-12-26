//! The endpoint port of CoreActor v2: one narrow trait over "a host's
//! `CoreControl`", implemented by the in-process Local adapter and the IPC v2
//! Service adapter.
//!
//! Design note (deviation from the integration design's concrete
//! `EndpointHandle` enum, recorded): the router consumes a trait object plus
//! an [`ExecutionHost`] tag instead of a two-variant enum. Same shape, one
//! test seam — the fake endpoint in the actor tests is the third
//! implementation the enum could not have carried.
//!
//! Everything here is *reading or forwarding*; the router never synthesizes
//! lifecycle state (invariant I-R3). The normalized snapshot below is a
//! field-by-field projection of what the host published, nothing more.

mod store;
use nyanpasu_ipc::api::core::ingest::FinishReq;
use nyanpasu_runtime_values::execution_host::ExecutionHost;
use std::{borrow::Cow, sync::Arc, time::Duration};

use nyanpasu_core_manager::{
    ApplyOutcome, CoreCommandEnvelope, CoreControl, CoreError, CoreErrorKind, CoreKind,
    OperationId, OperationOutput, OperationState,
};
use nyanpasu_ipc::api::{
    core::v2::{
        CoreCommandInfo, CoreOperationReq, CoreSubmitReq, OperationInfo, OperationOutputInfo,
        OperationPhase, ReconcileOutcomeInfo, ReconcileOutcomeKind,
    },
    status::{CoreInfos, CoreStateDetail},
};

/// The host's canonical core status, projected field by field for the app.
/// No field here is ever derived by the router itself.
#[derive(Debug, Clone, PartialEq)]
pub struct CoreStatusSnapshot {
    pub instance_id: Option<String>,
    pub controller: Option<nyanpasu_ipc::api::status::CoreControllerInfo>,
    /// `None` means the host published no state this router can trust — an
    /// unmapped future variant, or a daemon that answered without a detail.
    /// No consumer may read it as `Stopped`: "we do not know" is the one
    /// answer a stop proof must never accept.
    pub state: Option<CoreStateDetail>,
    pub state_changed_at: i64,
    /// The last applied revision's CAS identity, which may survive a stopped instance.
    pub revision: Option<nyanpasu_ipc::api::status::RevisionIdInfo>,
    /// The source identity of that same applied revision.
    ///
    /// Deliberately kept next to the CAS identity rather than folded into it:
    /// `RevisionIdInfo` is what a reconcile sends back as `expected_applied`,
    /// and `source_hash` takes no part in that comparison. It is here because
    /// it is the only document identity that survives a restart — the effective
    /// hash covers the epoch-specific controller endpoint the manager stamps
    /// into every new epoch, so two epochs of one unchanged configuration never
    /// share it.
    pub source_hash: Option<String>,
    /// Healthy / unhealthy, when the host reports it.
    pub healthy: Option<bool>,
    /// The kind of core the host has actually applied -- not the desired
    /// config. `None` when the host does not report an applied identity at
    /// all (an old daemon with no `type`, or a manager that has never
    /// applied anything). `CoreKind` collapses alpha channels on purpose: a
    /// running mihomo-alpha and a running mihomo both report `Mihomo`, and a
    /// consumer deciding whether an applied core "may be" some target must
    /// treat them the same way it treats an unknown `state` -- as a fact it
    /// cannot rule out, not as a mismatch.
    pub applied_kind: Option<CoreKind>,
}

#[derive(Debug, Clone)]
pub struct CoreSubmission {
    pub expected_owner: Option<(ExecutionHost, u64)>,
    pub envelope: CoreCommandEnvelope,
    pub core_type: Option<nyanpasu_utils::core::CoreType>,
}

/// An advisory check of the exact document intended for reconciliation.
/// Only the service adapter needs a temporary file for its IPC request.
#[derive(Debug, Clone)]
pub struct CheckSubmission {
    pub core_spec: nyanpasu_core_manager::CoreSpec,
    pub transaction: Option<uuid::Uuid>,
    /// Only present on an explicit service enable for a bundled installation.
    pub bundle: Option<nyanpasu_contracts::core_compat::CoreIdentity>,
    pub core_type: nyanpasu_utils::core::CoreType,
    pub config_bytes: Vec<u8>,
    /// `payload_digest` of `config_bytes`, verified on receipt where the host
    /// supports it.
    pub digest: String,
}

/// A host's answer about a check. `Unsupported` is deliberately not an error:
/// "this host cannot check" and "the core rejected the config" are different
/// facts, and neither may be read as a pass.
#[derive(Debug)]
pub enum CheckSupport {
    Ran(Result<(), CoreError>),
    Unsupported { reason: String },
}

/// One host's control plane, as the router consumes it. Submit is the only
/// mutating call and is always envelope-shaped; waiting on an operation is a
/// read and deliberately not routed through the actor mailbox.
#[async_trait::async_trait]
pub trait ControlEndpoint: Send + Sync {
    async fn verify_enrollment(
        &self,
        _identity: &nyanpasu_contracts::core_compat::CoreIdentity,
    ) -> Result<(), CoreError> {
        Err(store::unavailable())
    }

    /// A service may reuse a matching private record without a new transaction.
    async fn stage_core(
        &self,
        _artifact: &nyanpasu_updater::PreparedCoreBinary,
    ) -> Result<Option<FinishReq>, CoreError> {
        Err(store::unavailable())
    }

    async fn finish_core(&self, _request: &FinishReq) -> Result<(), CoreError> {
        Err(store::unavailable())
    }

    async fn reconcile_transparent_proxy(
        &self,
        _request: &nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyRequest,
    ) -> Result<
        nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyStatus,
        CoreError,
    > {
        Err(CoreError::new(
            CoreErrorKind::BackendUnavailable,
            "transparent capture requires a Linux service host with network support",
            false,
        ))
    }

    async fn transparent_proxy_status(
        &self,
    ) -> Result<
        nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyStatus,
        CoreError,
    > {
        Err(CoreError::new(
            CoreErrorKind::BackendUnavailable,
            "this execution host does not expose transparent capture",
            false,
        ))
    }

    async fn transparent_proxy_diagnostics(
        &self,
    ) -> Result<nyanpasu_runtime_values::transparent_proxy::TransparentProxyDiagnostics, CoreError>
    {
        Ok(nyanpasu_runtime_values::transparent_proxy::TransparentProxyDiagnostics::Unsupported)
    }

    async fn effective_config(
        &self,
    ) -> Result<Option<nyanpasu_ipc::api::core::v2::CoreEffectiveConfig>, CoreError> {
        Ok(None)
    }

    /// The applied process binding; absent means no usable API. Old hosts must
    /// fail explicitly rather than reconstructing credentials from globals.
    async fn api_connection(
        &self,
    ) -> Result<Option<nyanpasu_ipc::api::core::v2::CoreApiConnection>, CoreError> {
        Err(CoreError::new(
            CoreErrorKind::BackendUnavailable,
            "the endpoint does not expose instance-bound API access",
            false,
        ))
    }

    /// Ordered lifecycle notifications, used to wake API revocation checks.
    /// The periodic authority check also covers lost/coalesced notifications.
    async fn api_changes(&self) -> Result<Option<ApiChanges>, CoreError> {
        Ok(None)
    }

    fn host(&self) -> ExecutionHost;

    /// Advisory, read-only config validation. It never enters the mutating
    /// queue and is never a precondition for a change (core-manager amendment
    /// A2). The default is `Unsupported`: a host that has no check capability
    /// says so rather than answering "fine".
    async fn check_config(&self, _submission: CheckSubmission) -> CheckSupport {
        CheckSupport::Unsupported {
            reason: "this execution host exposes no config check".into(),
        }
    }

    /// Admission into the host's executor. Returns the operation's
    /// admission-time snapshot; the transaction survives this future's drop.
    async fn submit(&self, submission: CoreSubmission) -> Result<OperationInfo, CoreError>;

    /// Long-poll the host's registry. `None` = unknown/evicted id (recover by
    /// re-reading status; the revision CAS blocks double application).
    async fn wait_operation(&self, id: OperationId, timeout: Duration) -> Option<OperationInfo>;

    async fn status(&self) -> Result<CoreStatusSnapshot, CoreError>;
}

// ---------------------------------------------------------------------------
// Local host: the in-process CoreControl.
// ---------------------------------------------------------------------------

pub type ApiChanges = std::pin::Pin<Box<dyn futures::Stream<Item = Result<(), CoreError>> + Send>>;

pub struct LocalEndpoint {
    control: CoreControl,
}

impl LocalEndpoint {
    pub fn new(control: CoreControl) -> Self {
        Self { control }
    }
}

#[async_trait::async_trait]
impl ControlEndpoint for LocalEndpoint {
    async fn effective_config(
        &self,
    ) -> Result<Option<nyanpasu_ipc::api::core::v2::CoreEffectiveConfig>, CoreError> {
        self.control
            .effective_config()
            .await
            .map(|snapshot| {
                Ok(nyanpasu_ipc::api::core::v2::CoreEffectiveConfig {
                    instance_id: snapshot.instance_id.to_string(),
                    revision: nyanpasu_ipc::api::status::ConfigRevisionInfo {
                        epoch: snapshot.revision.epoch.get(),
                        generation: snapshot.revision.generation,
                        source_hash: snapshot.revision.source_hash.clone(),
                        effective_hash: snapshot.revision.effective_hash.clone(),
                    },
                    config: yaml_serde::to_string(snapshot.config.as_ref()).map_err(|_| {
                        CoreError::new(
                            CoreErrorKind::Internal,
                            "failed to serialize effective config",
                            false,
                        )
                    })?,
                })
            })
            .transpose()
    }

    async fn api_connection(
        &self,
    ) -> Result<Option<nyanpasu_ipc::api::core::v2::CoreApiConnection>, CoreError> {
        let Some(connection) = self.control.api_connection().await else {
            return Ok(None);
        };
        let controller = match connection.controller.host {
            clash_api::Host::Http(url) => {
                nyanpasu_ipc::api::status::CoreControllerInfo::Http(url.to_string())
            }
            clash_api::Host::UnixSocket(path) => {
                nyanpasu_ipc::api::status::CoreControllerInfo::UnixSocket(path)
            }
            clash_api::Host::NamedPipe(path) => {
                nyanpasu_ipc::api::status::CoreControllerInfo::NamedPipe(path)
            }
            _ => {
                return Err(CoreError::new(
                    CoreErrorKind::BackendUnavailable,
                    "unsupported API transport",
                    false,
                ));
            }
        };
        Ok(Some(nyanpasu_ipc::api::core::v2::CoreApiConnection {
            instance_id: connection.instance_id.to_string(),
            controller,
            secret: connection.controller.secret,
        }))
    }

    async fn api_changes(&self) -> Result<Option<ApiChanges>, CoreError> {
        let changes = futures::stream::unfold(self.control.subscribe(), |mut rx| async move {
            rx.changed().await.ok()?;
            Some((Ok(()), rx))
        });
        Ok(Some(Box::pin(changes)))
    }

    fn host(&self) -> ExecutionHost {
        ExecutionHost::Local
    }

    /// The in-process control plane takes the document inline, so the staged
    /// file a remote host would need is irrelevant here: these are literally
    /// the bytes the reconcile will carry.
    async fn check_config(&self, submission: CheckSubmission) -> CheckSupport {
        CheckSupport::Ran(
            self.control
                .check(nyanpasu_core_manager::CheckRequest {
                    core: submission.core_spec,
                    config: nyanpasu_core_manager::ConfigInput::Inline {
                        bytes: submission.config_bytes,
                        expected_digest: Some(submission.digest),
                    },
                })
                .await,
        )
    }

    async fn submit(&self, submission: CoreSubmission) -> Result<OperationInfo, CoreError> {
        let handle = self.control.submit(submission.envelope)?;
        Ok(map_local_operation(handle.id(), handle.state()))
    }

    async fn wait_operation(&self, id: OperationId, timeout: Duration) -> Option<OperationInfo> {
        self.control
            .wait_operation(id, timeout)
            .await
            .map(|state| map_local_operation(id, state))
    }

    async fn status(&self) -> Result<CoreStatusSnapshot, CoreError> {
        Ok(map_local_status(&self.control.status()))
    }
}

/// The local sibling of the daemon bridge's wire mapping. Duplicated on
/// purpose: the app must not depend on the daemon host crate, and the wire
/// DTO is the shared vocabulary both sides project into.
fn map_local_operation(id: OperationId, state: OperationState) -> OperationInfo {
    let (phase, output, error) = match state {
        OperationState::Queued => (OperationPhase::Queued, None, None),
        OperationState::Running => (OperationPhase::Running, None, None),
        OperationState::Succeeded(output) => (
            OperationPhase::Succeeded,
            Some(match output {
                OperationOutput::Reconciled(outcome) => {
                    OperationOutputInfo::Reconciled(map_local_outcome(&outcome))
                }
                OperationOutput::Stopped => OperationOutputInfo::Stopped,
                OperationOutput::Recovered => OperationOutputInfo::Recovered,
                OperationOutput::ShutDown => OperationOutputInfo::ShutDown,
            }),
            None,
        ),
        OperationState::Failed(failure) => (
            OperationPhase::Failed,
            None,
            Some(nyanpasu_ipc::api::core::v2::OperationErrorInfo {
                kind: failure.kind.map(|kind| Cow::Borrowed(kind.as_str())),
                message: failure.message,
                retryable: failure.retryable,
            }),
        ),
    };
    OperationInfo {
        id: id.to_string(),
        phase,
        output,
        error,
    }
}

fn map_local_outcome(outcome: &ApplyOutcome) -> ReconcileOutcomeInfo {
    let mut warnings = Vec::new();
    let mut current = outcome;
    while let ApplyOutcome::DurabilityUncertain { outcome, warning } = current {
        warnings.push(warning.clone());
        current = &**outcome;
    }
    let (kind, revision, failed_apply) = match current {
        ApplyOutcome::Started { revision } => (ReconcileOutcomeKind::Started, revision, None),
        ApplyOutcome::Noop { revision } => (ReconcileOutcomeKind::Noop, revision, None),
        ApplyOutcome::Patched { revision } => (ReconcileOutcomeKind::Patched, revision, None),
        ApplyOutcome::Reloaded { revision } => (ReconcileOutcomeKind::Reloaded, revision, None),
        ApplyOutcome::Restarted { revision } => (ReconcileOutcomeKind::Restarted, revision, None),
        ApplyOutcome::Switched { revision } => (ReconcileOutcomeKind::Switched, revision, None),
        ApplyOutcome::RolledBack {
            revision,
            failed_apply,
        } => (
            ReconcileOutcomeKind::RolledBack,
            revision,
            Some(failed_apply.clone()),
        ),
        ApplyOutcome::DurabilityUncertain { .. } => unreachable!("unwrapped by the loop above"),
    };
    ReconcileOutcomeInfo {
        outcome: kind,
        revision: nyanpasu_ipc::api::status::ConfigRevisionInfo {
            epoch: revision.epoch.get(),
            generation: revision.generation,
            source_hash: revision.source_hash.clone(),
            effective_hash: revision.effective_hash.clone(),
        },
        warning: (!warnings.is_empty()).then(|| warnings.join("; ")),
        failed_apply,
    }
}

fn map_local_status(status: &nyanpasu_core_manager::CoreStatus) -> CoreStatusSnapshot {
    use nyanpasu_core_manager::CoreState as ManagerCoreState;
    let state = match &status.state {
        ManagerCoreState::Stopped { reason } => Some(CoreStateDetail::Stopped {
            reason: reason.as_ref().map(|reason| reason.to_string()),
        }),
        ManagerCoreState::Starting { epoch } => {
            Some(CoreStateDetail::Starting { epoch: epoch.get() })
        }
        ManagerCoreState::Running { epoch, pid } => Some(CoreStateDetail::Running {
            epoch: epoch.get(),
            pid: *pid,
        }),
        ManagerCoreState::Restarting { epoch, attempt } => Some(CoreStateDetail::Restarting {
            epoch: epoch.get(),
            attempt: *attempt,
        }),
        ManagerCoreState::Switching { from, to } => Some(CoreStateDetail::Switching {
            from: from.map(|epoch| epoch.get()),
            to: to.get(),
        }),
        ManagerCoreState::Stopping { epoch } => {
            Some(CoreStateDetail::Stopping { epoch: epoch.get() })
        }
        // `CoreState` is `#[non_exhaustive]`; an unknown future state stays
        // unknown. Folding it into `Stopped` is how a router invents a stop
        // proof it never received.
        other => {
            tracing::warn!("unmapped manager core state: {other:?}");
            None
        }
    };
    CoreStatusSnapshot {
        instance_id: status.instance_id.map(|id| id.to_string()),
        controller: status.controller.as_ref().and_then(map_controller),
        state,
        state_changed_at: status.changed_at,
        revision: status.revision.as_ref().map(|revision| {
            nyanpasu_ipc::api::status::RevisionIdInfo {
                epoch: revision.epoch.get(),
                generation: revision.generation,
                effective_hash: revision.effective_hash.clone(),
            }
        }),
        source_hash: status
            .revision
            .as_ref()
            .map(|revision| revision.source_hash.clone()),
        healthy: status
            .health
            .as_ref()
            .map(|health| matches!(health.state, nyanpasu_core_manager::HealthState::Healthy)),
        applied_kind: status.spec.as_ref().map(|spec| spec.kind),
    }
}

// ---------------------------------------------------------------------------
// Service host: the daemon's CoreControl behind the IPC v2 wire.
// ---------------------------------------------------------------------------

pub struct ServiceEndpoint {
    client: nyanpasu_ipc::client::Client,
}

fn legacy_disabled_transparent_proxy_response(
    mode: nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyMode,
    error: &nyanpasu_ipc::client::ClientError,
) -> Option<nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyStatus> {
    use nyanpasu_ipc::api::network::transparent_proxy::{
        NetworkTransparentProxyMode::Disabled, NetworkTransparentProxyStatus,
    };

    (mode == Disabled
        && matches!(
            error,
            nyanpasu_ipc::client::ClientError::HttpStatus { status, .. } if status.as_u16() == 404
        ))
    .then_some(NetworkTransparentProxyStatus {
        supported: false,
        active: false,
        mode: None,
        revision: None,
        error: None,
    })
}

impl ServiceEndpoint {
    pub fn new(client: nyanpasu_ipc::client::Client) -> Self {
        Self { client }
    }
}

/// The daemon's own classification, kept whole.
///
/// A `Server` failure is the daemon answering: its `error_kind` and
/// `retryable` are facts about that failure and are carried through unchanged,
/// including a kind this build has no variant for — which stays `None` rather
/// than becoming a guess. Everything else is the transport itself failing,
/// which no daemon classified and which is retryable by definition.
fn map_client_error(error: nyanpasu_ipc::client::ClientError) -> CoreError {
    use nyanpasu_ipc::client::ClientError;
    // Log before the domain boundary flattens the error and loses its sources.
    let mut reason = error.to_string();
    let mut source = std::error::Error::source(&error);
    while let Some(cause) = source {
        reason.push_str(": ");
        reason.push_str(&cause.to_string());
        source = cause.source();
    }
    tracing::warn!("service IPC request failed: {reason}");
    if !matches!(error, ClientError::Server { .. }) {
        return CoreError::new(
            CoreErrorKind::BackendUnavailable,
            format!("service endpoint unreachable: {error}"),
            true,
        );
    }
    CoreError {
        kind: error.core_error_kind(),
        retryable: error.retryable(),
        message: error.to_string(),
        operation_id: None,
    }
}

#[async_trait::async_trait]
impl ControlEndpoint for ServiceEndpoint {
    async fn verify_enrollment(
        &self,
        identity: &nyanpasu_contracts::core_compat::CoreIdentity,
    ) -> Result<(), CoreError> {
        self.require_store().await?;
        self.match_current(&(&identity.slot()).into(), identity.binary_sha256())
            .await
            .map(|_| ())
    }
    async fn stage_core(
        &self,
        artifact: &nyanpasu_updater::PreparedCoreBinary,
    ) -> Result<Option<FinishReq>, CoreError> {
        self.stage_archive(artifact).await
    }

    async fn finish_core(&self, request: &FinishReq) -> Result<(), CoreError> {
        let result = self
            .client
            .finish_core(request)
            .await
            .map_err(map_client_error);
        if result.is_err()
            && request.commit
            && self.require_store().await.is_ok()
            && self
                .match_current(&request.core_type, request.binary_sha256.0.into())
                .await
                .is_ok()
        {
            // The daemon may have committed before losing its reply.
            return Ok(());
        }
        result
    }

    async fn reconcile_transparent_proxy(
        &self,
        request: &nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyRequest,
    ) -> Result<
        nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyStatus,
        CoreError,
    > {
        let response = match self
            .client
            .call::<nyanpasu_ipc::api::contract::NetworkTransparentProxyReconcile>(Some(request))
            .await
        {
            Ok(response) => response,
            Err(error) => {
                if let Some(status) =
                    legacy_disabled_transparent_proxy_response(request.mode, &error)
                {
                    return Ok(status);
                }
                return Err(map_client_error(error));
            }
        };
        response.data.ok_or_else(|| {
            CoreError::new(
                CoreErrorKind::BackendUnavailable,
                "service returned no transparent capture status",
                false,
            )
        })
    }

    async fn transparent_proxy_status(
        &self,
    ) -> Result<
        nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyStatus,
        CoreError,
    > {
        let response = match self
            .client
            .call::<nyanpasu_ipc::api::contract::NetworkTransparentProxyStatusQuery>(None)
            .await
        {
            Ok(response) => response,
            Err(error) => {
                if let Some(status) = legacy_disabled_transparent_proxy_response(
                    nyanpasu_ipc::api::network::transparent_proxy::NetworkTransparentProxyMode::Disabled,
                    &error,
                ) { return Ok(status); }
                return Err(map_client_error(error));
            }
        };
        response.data.ok_or_else(|| {
            CoreError::new(
                CoreErrorKind::BackendUnavailable,
                "service returned no transparent capture status",
                false,
            )
        })
    }

    async fn transparent_proxy_diagnostics(
        &self,
    ) -> Result<nyanpasu_runtime_values::transparent_proxy::TransparentProxyDiagnostics, CoreError>
    {
        use nyanpasu_runtime_values::transparent_proxy::TransparentProxyDiagnostics;

        let response = match self
            .client
            .call::<nyanpasu_ipc::api::contract::NetworkTransparentProxyDiagnosticsQuery>(None)
            .await
        {
            Ok(response) => response,
            Err(nyanpasu_ipc::client::ClientError::HttpStatus { status, .. })
                if status.as_u16() == 404 =>
            {
                return Ok(TransparentProxyDiagnostics::UpdateRequired);
            }
            Err(error) => return Err(map_client_error(error)),
        };
        response
            .data
            .map(|diagnostics| TransparentProxyDiagnostics::Available { diagnostics })
            .ok_or_else(|| {
                CoreError::new(
                    CoreErrorKind::BackendUnavailable,
                    "service returned no transparent capture diagnostics",
                    false,
                )
            })
    }

    async fn effective_config(
        &self,
    ) -> Result<Option<nyanpasu_ipc::api::core::v2::CoreEffectiveConfig>, CoreError> {
        self.client
            .call::<nyanpasu_ipc::api::contract::CoreV2EffectiveConfig>(None)
            .await
            .map(|response| response.data.flatten())
            .map_err(map_client_error)
    }

    async fn api_connection(
        &self,
    ) -> Result<Option<nyanpasu_ipc::api::core::v2::CoreApiConnection>, CoreError> {
        self.client
            .core_api_connection()
            .await
            .map_err(map_client_error)
    }

    async fn api_changes(&self) -> Result<Option<ApiChanges>, CoreError> {
        use futures::StreamExt;
        let changes = self
            .client
            .events()
            .await
            .map_err(map_client_error)?
            .filter_map(|event| async move {
                match event {
                    Ok(nyanpasu_ipc::api::ws::events::Event::CoreStatusChanged(_)) => Some(Ok(())),
                    Ok(_) => None,
                    Err(error) => Some(Err(map_client_error(error))),
                }
            });
        Ok(Some(Box::pin(changes)))
    }

    fn host(&self) -> ExecutionHost {
        ExecutionHost::Service
    }

    async fn check_config(&self, submission: CheckSubmission) -> CheckSupport {
        CheckSupport::Ran(self.check_stored(submission).await)
    }

    async fn submit(&self, submission: CoreSubmission) -> Result<OperationInfo, CoreError> {
        let digest = match &submission.envelope.command {
            nyanpasu_core_manager::CoreCommand::Reconcile(request) => {
                let core = submission
                    .core_type
                    .as_ref()
                    .ok_or_else(store::unavailable)?;
                Some(self.current_digest(core, &request.core).await?)
            }
            _ => None,
        };
        let request = wire_submit_request(&submission, digest)?;
        self.client
            .submit_core(&request)
            .await
            .map_err(map_client_error)
    }

    async fn wait_operation(&self, id: OperationId, timeout: Duration) -> Option<OperationInfo> {
        let id = id.to_string();
        let request = CoreOperationReq {
            operation_id: Cow::Borrowed(id.as_str()),
            wait_ms: Some(timeout.as_millis().min(u128::from(u64::MAX)) as u64),
        };
        // Transport failure and "unknown id" both surface as None here;
        // the caller's recovery path (re-read status + CAS) covers both.
        self.client
            .core_operation(&request)
            .await
            .map_err(map_client_error)
            .inspect_err(|error| {
                tracing::debug!("operation {id} could not be waited on: {error}");
            })
            .ok()
    }

    async fn status(&self) -> Result<CoreStatusSnapshot, CoreError> {
        let infos = self
            .client
            .core_status_v2()
            .await
            .map_err(map_client_error)?;
        Ok(map_service_status(&infos))
    }
}

/// The wire form of a local envelope. Only `Reconcile`, `Stop` and `Recover`
/// travel; a local-only command (`Shutdown`) aimed at the daemon is a caller
/// bug reported as such rather than silently dropped.
pub(super) fn wire_submit_request(
    submission: &CoreSubmission,
    digest: Option<nyanpasu_core_metadata::Sha256Hex>,
) -> Result<CoreSubmitReq<'static>, CoreError> {
    use nyanpasu_core_manager::{ConfigInput, CoreCommand};
    let envelope = &submission.envelope;
    let command = match &envelope.command {
        CoreCommand::Reconcile(request) => {
            let ConfigInput::Inline {
                bytes,
                expected_digest,
            } = &request.config;
            let config = String::from_utf8(bytes.clone()).map_err(|_| {
                CoreError::new(
                    CoreErrorKind::InvalidConfig,
                    "config bytes are not UTF-8 text",
                    false,
                )
            })?;
            CoreCommandInfo::Reconcile {
                binary_sha256: digest.ok_or_else(store::unavailable)?,
                local_ipc: request.options.local_ipc.map(|settings| {
                    nyanpasu_ipc::api::core::v2::LocalIpcSettingsInfo {
                        policy: match settings.policy {
                            nyanpasu_core_manager::LocalIpcPolicy::Force => {
                                nyanpasu_ipc::api::core::v2::LocalIpcPolicyInfo::Force
                            }
                            nyanpasu_core_manager::LocalIpcPolicy::Prefer => {
                                nyanpasu_ipc::api::core::v2::LocalIpcPolicyInfo::Prefer
                            }
                            _ => nyanpasu_ipc::api::core::v2::LocalIpcPolicyInfo::Disable,
                        },
                        keep_http_controller: settings.keep_http_controller,
                    }
                }),
                core_type: Cow::Owned(match &submission.core_type {
                    Some(core_type) => core_type.clone(),
                    None => app_core_kind_to_type(request.core.kind)?,
                }),
                config: Cow::Owned(config),
                expected_digest: expected_digest.clone().map(Cow::Owned),
                expected_applied: request.expected_applied.as_ref().map(|revision| {
                    nyanpasu_ipc::api::status::RevisionIdInfo {
                        epoch: revision.epoch.get(),
                        generation: revision.generation,
                        effective_hash: revision.effective_hash.clone(),
                    }
                }),
            }
        }
        CoreCommand::Stop => CoreCommandInfo::Stop,
        CoreCommand::Recover => CoreCommandInfo::Recover,
        CoreCommand::Shutdown => {
            return Err(CoreError::new(
                CoreErrorKind::OperationConflict,
                "the daemon's lifecycle is not controlled over the core wire",
                false,
            ));
        }
    };
    Ok(CoreSubmitReq {
        operation_id: Cow::Owned(envelope.operation_id.to_string()),
        command,
    })
}

/// Fallback used only when a caller did not carry the intent's full
/// `CoreType`. `CoreKind` collapses alpha channels, so facade submissions
/// always provide the original type. `Meow` has no fallback wire type.
fn app_core_kind_to_type(
    kind: nyanpasu_core_manager::CoreKind,
) -> Result<nyanpasu_utils::core::CoreType, CoreError> {
    use nyanpasu_utils::core::{ClashCoreType, CoreType};
    match kind {
        nyanpasu_core_manager::CoreKind::Mihomo => Ok(CoreType::Clash(ClashCoreType::Mihomo)),
        nyanpasu_core_manager::CoreKind::ClashRust => Ok(CoreType::Clash(ClashCoreType::ClashRust)),
        other => Err(CoreError::new(
            CoreErrorKind::Internal,
            format!("core kind {other:?} has no wire core type"),
            false,
        )),
    }
}

/// The reverse of [`app_core_kind_to_type`]: a wire `CoreType`, collapsed to
/// the coarser `CoreKind` the same way a local `CoreSpec` is built (see
/// `local_host::resolver`). `SingBox` has no `CoreKind` counterpart yet and
/// stays `None` -- the same "unmapped variant stays unknown" rule
/// `map_local_status` applies to a future `CoreState`.
///
/// Used to derive the *target*'s kind inside the binary replacement
/// (`CoreLifecycleWorkflow::replace_binary`), not the service host's
/// *applied* kind -- `map_service_status` no longer feeds its `applied_kind`
/// through this function; see that field's comment (R6b).
pub fn wire_core_type_to_kind(core_type: &nyanpasu_utils::core::CoreType) -> Option<CoreKind> {
    use nyanpasu_utils::core::{ClashCoreType, CoreType};
    match core_type {
        CoreType::Clash(ClashCoreType::Mihomo | ClashCoreType::MihomoAlpha) => {
            Some(CoreKind::Mihomo)
        }
        CoreType::Clash(ClashCoreType::ClashRust | ClashCoreType::ClashRustAlpha) => {
            Some(CoreKind::ClashRust)
        }
        CoreType::Clash(ClashCoreType::Meow | ClashCoreType::MeowAlpha) => Some(CoreKind::Meow),
        CoreType::SingBox => None,
    }
}

fn map_service_status(infos: &CoreInfos) -> CoreStatusSnapshot {
    CoreStatusSnapshot {
        instance_id: infos.instance_id.clone(),
        controller: infos.controller.clone(),
        // A daemon too old to publish `detail` leaves this unknown. The coarse
        // `CoreInfos::state` cannot stand in: it collapses Starting and
        // Restarting into a Stopped shape, which would read as a stop proof.
        state: infos.detail.clone(),
        state_changed_at: infos.state_changed_at,
        revision: infos.revision.as_ref().map(|revision| revision.id()),
        source_hash: infos
            .revision
            .as_ref()
            .map(|revision| revision.source_hash.clone()),
        healthy: infos.health.as_ref().map(|health| {
            matches!(
                health.state,
                nyanpasu_ipc::api::status::CoreHealthState::Healthy
            )
        }),
        // R6b: the daemon assembles `/v2/core/status` from the manager
        // status plus a *separate* `requested_core` watch that a spawned
        // task updates only after `handle.wait()` returns
        // (`manager_bridge.rs`'s `watch_reconcile_echo`), while the app's
        // operation poll returns independently from the control registry.
        // Immediately after a service-side switch, the app can therefore
        // observe the new state with the old `type` still echoed, which
        // would read as "a different kind is applied" and wrongly skip a
        // stop the binary replacement needs. The durable fix is a daemon
        // projection derived from the same manager snapshot the status
        // itself comes from (a runtime follow-up, out of scope here); until
        // then, the service host's applied identity is always unknown, so
        // replacing a core while one is running on this host always takes
        // the conservative stop-and-restart path.
        // TODO(service-applied-kind): publish the applied kind from the
        // daemon's manager snapshot and map it here. Until then
        // `verify_recovery_target` proves this host's core through the
        // confirmed submission instead of the observation.
        applied_kind: None,
    }
}

/// Shared handle shape the router stores and hands out.
pub type EndpointHandle = Arc<dyn ControlEndpoint>;

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_ipc::{
        api::{ResponseCode, status::CoreState},
        client::ClientError,
    };

    #[test]
    fn only_disabled_capture_treats_a_missing_legacy_endpoint_as_supported_noop() {
        use nyanpasu_ipc::api::network::transparent_proxy::{
            NetworkTransparentProxyMode as Mode, NetworkTransparentProxyStatus,
        };

        let missing = ClientError::HttpStatus {
            operation: "network.transparent_proxy.reconcile",
            status: 404u16.try_into().unwrap(),
            body: None,
        };
        let status = legacy_disabled_transparent_proxy_response(Mode::Disabled, &missing).unwrap();
        assert_eq!(
            status,
            NetworkTransparentProxyStatus {
                supported: false,
                active: false,
                mode: None,
                revision: None,
                error: None,
            }
        );
        assert!(legacy_disabled_transparent_proxy_response(Mode::Tproxy, &missing).is_none());

        let unavailable = ClientError::HttpStatus {
            operation: "network.transparent_proxy.reconcile",
            status: 503u16.try_into().unwrap(),
            body: None,
        };
        assert!(legacy_disabled_transparent_proxy_response(Mode::Disabled, &unavailable).is_none());
    }

    fn infos(detail: Option<CoreStateDetail>) -> CoreInfos {
        CoreInfos {
            instance_id: None,
            r#type: None,
            // Deliberately the shape a stopped core would publish: the point
            // is that the coarse state must not be consulted at all.
            state: CoreState::Stopped(None),
            state_changed_at: 7,
            config_path: None,
            controller: None,
            health: None,
            revision: None,
            detail,
        }
    }

    /// A daemon too old to publish `detail` leaves the state unknown. Reading
    /// the coarse `CoreState` instead would manufacture a `Stopped` that the
    /// handoff would then accept as proof.
    #[test]
    fn missing_service_detail_maps_to_unknown() {
        assert_eq!(map_service_status(&infos(None)).state, None);
        assert_eq!(
            map_service_status(&infos(Some(CoreStateDetail::Starting { epoch: 3 }))).state,
            Some(CoreStateDetail::Starting { epoch: 3 })
        );
    }

    fn server_error(kind: &str, retryable: Option<bool>) -> ClientError {
        ClientError::Server {
            operation: "/core/v2/submit",
            code: ResponseCode::OtherError,
            msg: "boom".into(),
            error_kind: Some(kind.to_owned()),
            retryable,
        }
    }

    #[test]
    fn a_classified_server_failure_keeps_its_kind_and_retryability() {
        for (kind, retryable, expected_kind, expected_retryable) in [
            (
                "operation_conflict",
                None,
                Some(CoreErrorKind::OperationConflict),
                false,
            ),
            ("queue_full", None, Some(CoreErrorKind::QueueFull), true),
            // The daemon's own answer outranks the kind's default.
            (
                "operation_conflict",
                Some(true),
                Some(CoreErrorKind::OperationConflict),
                true,
            ),
            // A kind this build does not know stays unclassified.
            ("made_up", None, None, false),
        ] {
            let error = map_client_error(server_error(kind, retryable));
            assert_eq!(error.kind, expected_kind, "kind for {kind}");
            assert_eq!(error.retryable, expected_retryable, "retryable for {kind}");
        }
    }

    #[test]
    fn a_transport_failure_is_backend_unavailable_and_retryable() {
        let error = map_client_error(ClientError::EmptyData {
            operation: "/core/v2/submit",
        });
        assert_eq!(error.kind, Some(CoreErrorKind::BackendUnavailable));
        assert!(error.retryable);
    }

    #[tokio::test]
    async fn an_ipc_failure_logs_the_operation_and_os_error_in_the_message() {
        use std::io::{Read, Seek};

        let client = nyanpasu_ipc::client::Client::new(&format!(
            "nyanpasu-log-test-{}",
            uuid::Uuid::new_v4()
        ))
        .unwrap();
        let error = tokio::time::timeout(Duration::from_secs(2), client.core_api_connection())
            .await
            .unwrap()
            .unwrap_err();
        assert!(matches!(error, ClientError::Request { .. }));

        let mut log = tempfile::tempfile().unwrap();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .with_ansi(false)
            .with_writer(std::sync::Mutex::new(log.try_clone().unwrap()))
            .finish();
        let mapped = tracing::subscriber::with_default(subscriber, || map_client_error(error));
        assert_eq!(mapped.kind, Some(CoreErrorKind::BackendUnavailable));
        assert!(mapped.retryable);

        log.rewind().unwrap();
        let mut output = String::new();
        log.read_to_string(&mut output).unwrap();
        let event: serde_json::Value = serde_json::from_str(&output).unwrap();
        assert_eq!(event["level"], "WARN");
        let message = event["fields"]["message"].as_str().unwrap();
        assert!(message.contains("service IPC request failed"), "{message}");
        assert!(message.contains("/v2/core/api-connection"), "{message}");
        assert!(message.contains("os error"), "{message}");
    }

    #[test]
    fn local_stop_reasons_classify_into_summary_reason_kinds() {
        use nyanpasu_core_manager::{CoreState as ManagerCoreState, CoreStatus, StopReason};
        use nyanpasu_runtime_values::observation::{CoreStateSummary, StopReasonKind};

        for (reason, expected_kind) in [
            (None, None),
            (Some(StopReason::Finished), Some(StopReasonKind::Finished)),
            (Some(StopReason::User), Some(StopReasonKind::User)),
            (
                Some(StopReason::Error("process exited with status 1".into())),
                Some(StopReasonKind::Error),
            ),
        ] {
            let status = CoreStatus {
                instance_id: None,
                state: ManagerCoreState::Stopped { reason },
                changed_at: 0,
                spec: None,
                controller: None,
                health: None,
                revision: None,
            };
            let snapshot = map_local_status(&status);
            let summary = snapshot.state.as_ref().map(CoreStateSummary::from);
            assert_eq!(
                summary,
                Some(CoreStateSummary::Stopped {
                    has_reason: expected_kind.is_some(),
                    reason_kind: expected_kind,
                })
            );
        }
    }
}

fn map_controller(
    host: &nyanpasu_core_manager::Host,
) -> Option<nyanpasu_ipc::api::status::CoreControllerInfo> {
    use nyanpasu_core_manager::Host;
    use nyanpasu_ipc::api::status::CoreControllerInfo;
    match host {
        Host::Http(url) => {
            let mut url = url.clone();
            let _ = url.set_username("");
            let _ = url.set_password(None);
            Some(CoreControllerInfo::Http(url.to_string()))
        }
        Host::UnixSocket(path) => Some(CoreControllerInfo::UnixSocket(path.clone())),
        Host::NamedPipe(path) => Some(CoreControllerInfo::NamedPipe(path.clone())),
        _ => None,
    }
}
