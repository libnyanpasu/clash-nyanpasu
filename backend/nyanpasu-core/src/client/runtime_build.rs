//! Application orchestration for content capture, blocking builds, and runtime publication.

use std::sync::Arc;

use async_trait::async_trait;
use nyanpasu_config::{
    application::ClashCore,
    profile::Profiles,
    runtime::{
        executor::{ProfileContentSource, RuntimeArtifact, ScriptRunner},
        policy::FinalArtifactPolicy,
    },
};
use nyanpasu_profile_transform::{
    BuildFailure, RuntimeBuildInput, RuntimeBuilder, StartScriptRunnerSnafu,
};
use snafu::ResultExt;

use crate::client::{
    artifact_snapshot::{render_final_config, runtime_snapshot_data_from_artifact},
    reconciler::{
        inputs,
        ports::{RuntimeBuildFailure, RuntimeBuildPort, ScriptRunnerFactory},
    },
    runtime,
};
use nyanpasu_runtime_values::{core_spec::CoreSpecError, publish::PublishRuntimeError};

/// Resolves the process specification for the selected core using shell-provided paths.
pub type CoreSpecResolver = dyn Fn(
        &nyanpasu_config::application::ClashCore,
    ) -> Result<nyanpasu_core_manager::CoreSpec, CoreSpecError>
    + Send
    + Sync;

/// Builds application runtime snapshots using injected content and script execution ports.
pub struct RuntimeBuildService {
    content: Arc<dyn ProfileContentSource + Send + Sync>,
    core_specs: Arc<CoreSpecResolver>,
    paths: runtime::RuntimePaths,
    scripts: Arc<ScriptRunnerFactory>,
    final_artifact_policy: FinalArtifactPolicy,
}

impl RuntimeBuildService {
    /// Injects content capture, publication paths, core resolution and a blocking runner factory.
    pub fn new(
        content: Arc<dyn ProfileContentSource + Send + Sync>,
        core_specs: Arc<CoreSpecResolver>,
        paths: runtime::RuntimePaths,
        scripts: Arc<ScriptRunnerFactory>,
    ) -> Self {
        Self {
            content,
            core_specs,
            paths,
            scripts,
            final_artifact_policy: FinalArtifactPolicy::default(),
        }
    }

    /// Applies an explicit host policy to every final rendered runtime document before publication.
    #[must_use]
    pub fn with_final_artifact_policy(mut self, policy: FinalArtifactPolicy) -> Self {
        self.final_artifact_policy = policy;
        self
    }
}

#[async_trait]
impl RuntimeBuildPort for RuntimeBuildService {
    async fn capture_content(
        &self,
        profiles: &nyanpasu_config::profile::Profiles,
    ) -> inputs::FrozenProfileContent {
        let mut content = inputs::FrozenProfileContent::default();
        for uid in crate::state::profiles::ProfilesActor::current_closure(profiles) {
            if let Some(item) = profiles.items.get(&uid)
                && let Some(source_path) = item.definition.source()
            {
                if self.final_artifact_policy.forbid_external_profiles
                    && nyanpasu_config::profile::Profiles::is_external_item(item)
                {
                    continue;
                }
                let path = &source_path.materialized().file;
                let text = self.content.read(path).map_err(|error| error.to_string());
                content.0.insert(path.to_string(), text);
            }
        }
        content
    }

    fn core_spec(
        &self,
        core: &nyanpasu_config::application::ClashCore,
    ) -> Result<nyanpasu_core_manager::CoreSpec, CoreSpecError> {
        (self.core_specs)(core)
    }

    async fn build(
        &self,
        revision: runtime::RuntimeRevision,
        inputs: inputs::RuntimeInputs,
        resolved_ports: nyanpasu_config::runtime::executor::ResolvedPortBindings,
        strict_transforms: bool,
    ) -> Result<Arc<runtime::RuntimeSnapshot>, RuntimeBuildFailure> {
        let script_runner = self.scripts.clone();
        let final_artifact_policy = self.final_artifact_policy.clone();
        let built = tokio::task::spawn_blocking(move || {
            let scripts = script_runner()
                .context(StartScriptRunnerSnafu)
                .map_err(RuntimeBuildFailure::from)?;
            build_snapshot(
                revision,
                inputs,
                resolved_ports,
                strict_transforms,
                scripts.as_ref(),
                &final_artifact_policy,
            )
        })
        .await;
        nyanpasu_owner_support::blocking::join(built)
    }

    async fn publish(
        &self,
        snapshot: &runtime::RuntimeSnapshot,
    ) -> Result<(), PublishRuntimeError> {
        runtime::write_product(self.paths.product().as_std_path(), snapshot.product_bytes()).await
    }

    async fn extract_script_manifest(
        &self,
        runtime: nyanpasu_config::profile::ScriptRuntime,
        source: String,
    ) -> Result<Option<nyanpasu_config::script_transform::ScriptManifest>, String> {
        let script_runner = self.scripts.clone();
        let extracted = tokio::task::spawn_blocking(move || {
            let scripts = script_runner().map_err(|error| error.to_string())?;
            scripts
                .extract_manifest(runtime, &source)
                .map_err(|error| error.to_string())
        })
        .await;
        nyanpasu_owner_support::blocking::join(extracted)
    }
}

/// Builds a snapshot on the calling blocking thread. A failure keeps the
/// candidate the build had produced.
pub(in crate::client) fn build_snapshot(
    revision: runtime::RuntimeRevision,
    inputs: inputs::RuntimeInputs,
    resolved_ports: nyanpasu_config::runtime::executor::ResolvedPortBindings,
    strict_transforms: bool,
    scripts: &dyn ScriptRunner,
    policy: &FinalArtifactPolicy,
) -> Result<Arc<runtime::RuntimeSnapshot>, RuntimeBuildFailure> {
    let inputs::RuntimeInputs {
        app,
        clash,
        profiles,
        content,
        script_storage_revision: _,
    } = inputs;
    let core = app.core;
    let builtin_enabled = app.enable_builtin_enhanced;
    let input = RuntimeBuildInput {
        profiles: profiles.clone(),
        clash,
        app,
        resolved_ports,
    };
    let artifact = RuntimeBuilder::build_with_policy(&input, &content, scripts, policy)
        .map_err(|failure| RuntimeBuildFailure::of_build(revision, core, failure))?;
    finish_snapshot(
        revision,
        core,
        artifact,
        &profiles,
        builtin_enabled,
        strict_transforms,
    )
}

fn finish_snapshot(
    revision: runtime::RuntimeRevision,
    core: ClashCore,
    artifact: RuntimeArtifact,
    profiles: &Profiles,
    builtin_enabled: bool,
    strict_transforms: bool,
) -> Result<Arc<runtime::RuntimeSnapshot>, RuntimeBuildFailure> {
    let rendered = if strict_transforms {
        RuntimeBuilder::validate_transforms(&artifact)
    } else {
        Ok(())
    }
    .and_then(|()| render_final_config(&artifact));
    let config_text = match rendered {
        Ok(config_text) => config_text,
        Err(error) => {
            return Err(RuntimeBuildFailure::of_build(
                revision,
                core,
                BuildFailure::complete(error, artifact),
            ));
        }
    };
    let data =
        runtime_snapshot_data_from_artifact(artifact, config_text, profiles, core, builtin_enabled);
    Ok(Arc::new(runtime::RuntimeSnapshot::from_data(
        revision, core, data,
    )))
}

#[cfg(test)]
mod tests;
