use super::super::runtime;
use nyanpasu_runtime_values::check::RuntimeCheckUnavailable;

use async_trait::async_trait;
use nyanpasu_config::{
    application::ClashCore,
    runtime::executor::{PortError, ScriptRunner},
};
use nyanpasu_profile_transform::{BuildFailure, RuntimeBuildError};
use nyanpasu_runtime_values::{core_spec::CoreSpecError, publish::PublishRuntimeError};
use std::sync::Arc;

/// A failed build, with the candidate it had produced when it failed after
/// the pipeline recorded any step.
#[derive(Debug)]
pub struct RuntimeBuildFailure {
    pub error: RuntimeBuildError,
    pub(in crate::client) candidate:
        Option<Box<crate::client::candidate_inspection::CandidateEvidence>>,
}

impl From<RuntimeBuildError> for RuntimeBuildFailure {
    fn from(error: RuntimeBuildError) -> Self {
        Self {
            error,
            candidate: None,
        }
    }
}

impl RuntimeBuildFailure {
    pub(in crate::client) fn of_build(
        revision: runtime::RuntimeRevision,
        target_core: ClashCore,
        failure: BuildFailure,
    ) -> Self {
        let BuildFailure { error, candidate } = failure;
        let candidate = candidate.map(|candidate| {
            Box::new(
                crate::client::candidate_inspection::CandidateEvidence::of_build(
                    revision,
                    target_core,
                    candidate,
                    &error,
                ),
            )
        });
        Self { error, candidate }
    }
}

/// Builds a script runner on the blocking thread that will use and drop it.
pub type ScriptRunnerFactory = dyn Fn() -> Result<Box<dyn ScriptRunner>, PortError> + Send + Sync;

#[async_trait]
pub trait RuntimeBuildPort: Send + Sync + 'static {
    async fn capture_content(
        &self,
        profiles: &nyanpasu_config::profile::Profiles,
    ) -> super::inputs::FrozenProfileContent;
    async fn core_spec(
        &self,
        core: &nyanpasu_config::application::ClashCore,
    ) -> Result<nyanpasu_core_manager::CoreSpec, CoreSpecError>;
    /// Builds a candidate runtime from explicit inputs. The resolved ports are
    /// one of them: resolving inside the build would hide a probe that races
    /// the running core and would tie the build to a shared port cache.
    async fn build(
        &self,
        revision: runtime::RuntimeRevision,
        inputs: super::inputs::RuntimeInputs,
        ports: nyanpasu_config::runtime::executor::ResolvedPortBindings,
        strict_transforms: bool,
    ) -> Result<Arc<runtime::RuntimeSnapshot>, RuntimeBuildFailure>;
    async fn publish(&self, snapshot: &runtime::RuntimeSnapshot)
    -> Result<(), PublishRuntimeError>;
    /// Evaluates top-level declarative script metadata/schema in an isolated
    /// sandbox without invoking `transform()` or mutating script storage.
    async fn extract_script_manifest(
        &self,
        _runtime: nyanpasu_config::profile::ScriptRuntime,
        _source: String,
    ) -> Result<Option<nyanpasu_config::script_transform::ScriptManifest>, String> {
        Ok(None)
    }
}

/// One advisory check of a candidate runtime. The document is the built
/// `RuntimeIntent`, never a re-serialization: the check and the reconcile have
/// to consume the identical to-be-committed bytes.
pub(in crate::client) struct RuntimeCheckRequest<'a> {
    pub service: Option<crate::actor_v2::endpoint::EndpointHandle>,
    pub program: Option<nyanpasu_contracts::core_version::ResolvedCore>,
    pub core_spec: nyanpasu_core_manager::CoreSpec,
    pub intent: &'a crate::actor_v2::intent::RuntimeIntent,
}

/// What the core said about a candidate document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::client) enum RuntimeCheckOutcome {
    /// The core's own validation accepted the document.
    Passed,
    /// The core rejected it. Deterministic: the same bytes fail again.
    Rejected {
        kind: Option<nyanpasu_core_manager::CoreErrorKind>,
        message: String,
    },
    Unavailable(RuntimeCheckUnavailable),
}

/// The check capability, as the application consumes it.
#[async_trait]
pub(in crate::client) trait RuntimeValidatorPort: Send + Sync + 'static {
    async fn check(&self, request: RuntimeCheckRequest<'_>) -> RuntimeCheckOutcome;
}

/// Durable storage for the reconciler's explicit start/stop core lifecycle intent.
#[async_trait]
pub(in crate::client) trait CoreRunIntentStore: Send + Sync + 'static {
    async fn persist(
        &self,
        intent: nyanpasu_config::application::CoreRunIntent,
    ) -> Result<(), crate::state::config_error::ConfigError>;
}

/// In-memory no-op intent store for isolated reconciler tests without an application actor.
#[cfg(test)]
pub(in crate::client) struct NoopCoreRunIntentStore;

#[cfg(test)]
#[async_trait]
impl CoreRunIntentStore for NoopCoreRunIntentStore {
    async fn persist(
        &self,
        _intent: nyanpasu_config::application::CoreRunIntent,
    ) -> Result<(), crate::state::config_error::ConfigError> {
        Ok(())
    }
}
