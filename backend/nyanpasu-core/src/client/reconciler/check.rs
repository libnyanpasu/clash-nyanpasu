//! Independent candidate validation; only successful checks and commits reach the workflow.
use std::sync::Arc;

use nyanpasu_config::{application::NyanpasuAppConfig, clash::config::ClashConfig};
use nyanpasu_contracts::core_version::CoreOrigin;
use nyanpasu_runtime_values::{mutation::ConfigDomain, runtime_error::RuntimeError};
use nyanpasu_state_engine::{StateSnapshot, Version};

use super::{
    RuntimeReconcilerClient,
    ports::{RuntimeBuildPort, RuntimeCheckOutcome, RuntimeCheckRequest, RuntimeValidatorPort},
    preparation::{PrepareFailure, RuntimePreparation},
};
use crate::{
    client::{
        candidate_inspection::{CandidateEvidence, CandidateSource, CandidateStore},
        core_lifecycle::ports::RuntimePreparationPort,
        ports::SessionPortResolver,
        runtime::RuntimeRevisionAllocator,
        runtime_inspection::CandidateStage,
    },
    state::mutation::{
        DomainChange,
        ports::{CheckPass, KeepChecked, RuntimeCandidate, RuntimeGate},
    },
};

pub(in crate::client) struct CandidateCheck {
    reader: Arc<dyn nyanpasu_contracts::core_version::CoreVersionReader>,
    application: StateSnapshot<NyanpasuAppConfig>,
    clash: StateSnapshot<ClashConfig>,
    preparation: RuntimePreparation,
    validator: Arc<dyn RuntimeValidatorPort>,
    workflow: RuntimeReconcilerClient,
    candidates: Arc<CandidateStore>,
}

pub(in crate::client) struct Args {
    pub reader: Arc<dyn nyanpasu_contracts::core_version::CoreVersionReader>,
    pub application: StateSnapshot<NyanpasuAppConfig>,
    pub clash: StateSnapshot<ClashConfig>,
    pub profile_content: crate::state::mutation::ProfileContentReader,
    pub script_storage_revision: super::preparation::ScriptStorageRevisionReader,
    pub builder: Arc<dyn RuntimeBuildPort>,
    pub ports: Arc<SessionPortResolver>,
    pub revisions: RuntimeRevisionAllocator,
    pub validator: Arc<dyn RuntimeValidatorPort>,
    pub workflow: RuntimeReconcilerClient,
    pub candidates: Arc<CandidateStore>,
}

impl CandidateCheck {
    pub(in crate::client) fn new(args: Args) -> Self {
        let Args {
            reader,
            application,
            clash,
            profile_content,
            script_storage_revision,
            builder,
            ports,
            revisions,
            validator,
            workflow,
            candidates,
        } = args;
        let preparation = RuntimePreparation::new(profile_content, builder, ports)
            .with_revisions(revisions)
            .with_script_storage_revision(script_storage_revision);
        Self {
            reader,
            application,
            clash,
            preparation,
            validator,
            workflow,
            candidates,
        }
    }

    /// Keeps the candidate the failure refused, naming it in the error.
    async fn keep(
        &self,
        error: RuntimeError,
        candidate: Option<Box<CandidateEvidence>>,
        source: Option<CandidateSource>,
    ) -> RuntimeError {
        let Some(candidate) = candidate else {
            return error;
        };
        match self.candidates.save((*candidate).from_source(source)).await {
            Some(id) => error.with_candidate_snapshot_id(id),
            None => error,
        }
    }
}

/// A candidate its source may commit, kept only if the source then fails to.
struct Prechecked {
    candidates: Arc<CandidateStore>,
    candidate: CandidateEvidence,
}

#[async_trait::async_trait]
impl KeepChecked for Prechecked {
    async fn keep(
        self: Box<Self>,
    ) -> Option<nyanpasu_runtime_values::candidate::CandidateSnapshotId> {
        self.candidates.save(self.candidate).await
    }
}

#[async_trait::async_trait]
impl RuntimeGate for CandidateCheck {
    async fn check(&self, candidate: RuntimeCandidate) -> Result<CheckPass, Arc<RuntimeError>> {
        let source = candidate.background.as_ref().map(CandidateSource::profile);
        let app = match &candidate.change {
            DomainChange::Application { candidate, .. } => candidate.as_ref().clone(),
            _ => self.application.load().state.clone(),
        };
        let service_mode = app.enable_service_mode;
        let enabling = service_mode
            && matches!(&candidate.change, DomainChange::Application { .. })
            && !self.application.load().state.enable_service_mode;
        let clash = match &candidate.change {
            DomainChange::Clash { candidate } => candidate.as_ref().clone(),
            _ => self.clash.load().state.clone(),
        };
        let mut inputs = match &candidate.change {
            DomainChange::Profiles { candidate, .. } => {
                self.preparation
                    .capture_inputs(app, clash, candidate.clone())
                    .await
            }
            _ => self
                .preparation
                .capture_committed_inputs(app, clash)
                .await
                .map(|(_, inputs)| inputs),
        }
        .map_err(Arc::new)?;
        for (path, content) in candidate.staged {
            inputs.content.0.insert(path, Ok(content));
        }
        let prepared = match self.preparation.prepare_candidate_inputs(inputs).await {
            Ok(prepared) => prepared,
            Err(PrepareFailure { error, candidate }) => {
                return Err(Arc::new(self.keep(error, candidate, source).await));
            }
        };
        let core = prepared.snapshot.target_core;
        let blocked = |reason| {
            Arc::new(RuntimeError::ResolveCoreBinary {
                source: nyanpasu_runtime_values::core_spec::CoreSpecError::CoreBlock {
                    core,
                    reason,
                },
                candidate_snapshot_id: None,
            })
        };
        // Saving a profile must not start or adopt a daemon while local fallback is active.
        let service_host = self.workflow.core_status().host
            == nyanpasu_runtime_values::execution_host::ExecutionHost::Service;
        let ready = self.workflow.service_status().phase
            == nyanpasu_runtime_values::core_status::ServicePhase::Ready;
        let service = if service_mode && (service_host || (enabling && ready)) {
            Some(
                self.workflow
                    .0
                    .service
                    .adopt_if_ready()
                    .await
                    .map_err(|_| {
                        blocked(nyanpasu_contracts::core_compat::BlockReason::ServiceNotReady)
                    })?,
            )
        } else {
            None
        };
        let bundle = if enabling && service.is_some() {
            let program = self.reader.resolve(core).await.map_err(blocked)?;
            matches!(program.origin, CoreOrigin::Bundled).then_some(program.identity)
        } else {
            None
        };
        let failure = match self
            .preparation
            .core_spec(&prepared.snapshot.target_core)
            .await
        {
            // The committed core is not installed yet, so nothing can judge the candidate.
            // Refusing it would keep a new host from being configured before its first core
            // download. The workflow is not told that it was checked.
            Err(nyanpasu_runtime_values::core_spec::CoreSpecError::CoreBlock {
                reason: nyanpasu_contracts::core_compat::BlockReason::Missing,
                ..
            }) if !enabling && core == self.application.load().state.core => {
                return Ok(CheckPass::new(Prechecked {
                    candidates: self.candidates.clone(),
                    candidate: CandidateEvidence::of_snapshot(&prepared.snapshot)
                        .from_source(source),
                }));
            }
            Err(source) => RuntimeError::ResolveCoreBinary {
                source,
                candidate_snapshot_id: None,
            },
            Ok(core_spec) => match self
                .validator
                .check(RuntimeCheckRequest {
                    service,
                    bundle,
                    core_spec,
                    intent: &prepared.intent,
                })
                .await
            {
                RuntimeCheckOutcome::Passed => {
                    let candidate = CandidateEvidence::of_snapshot(&prepared.snapshot)
                        .at(CandidateStage::Prechecked)
                        .from_source(source);
                    self.workflow.checked(prepared);
                    return Ok(CheckPass::new(Prechecked {
                        candidates: self.candidates.clone(),
                        candidate,
                    }));
                }
                RuntimeCheckOutcome::Rejected { kind, message } => {
                    RuntimeError::CoreRejectedConfig {
                        core_kind: kind,
                        message,
                        candidate_snapshot_id: None,
                    }
                }
                RuntimeCheckOutcome::Unavailable(reason) => RuntimeError::CheckUnavailable {
                    reason,
                    candidate_snapshot_id: None,
                },
            },
        };
        // Every refusal of a built candidate leaves through here.
        let candidate = CandidateEvidence::of_snapshot(&prepared.snapshot);
        Err(Arc::new(
            self.keep(failure, Some(Box::new(candidate)), source).await,
        ))
    }

    fn committed(&self, domain: ConfigDomain, version: Version) {
        self.workflow.source_committed(domain, version);
    }
}
