//! Read-only projections of one immutable, promoted pipeline build.
use nyanpasu_config::redact::redact_config;
use std::sync::Arc;

use nyanpasu_config::{
    application::ClashCore,
    profile::ProfileId,
    runtime::{
        executor::{PipelineHalt, StepLog, StepLogEntry, StepLogLevel},
        snapshot::{
            BuiltinStepKind, Idx, OperatorTag, SnapshotBuildError, SnapshotDiffHunk,
            StoredConfigSnapshotsGraph, changed_fields_between, persistence::CandidateArchive,
        },
    },
};
use serde::Serialize;
use snafu::{OptionExt, ResultExt, ensure};

use super::{NyanpasuClient, runtime::RuntimeSnapshot};
use crate::actor_v2::facade::AppliedConfigBinding;
use nyanpasu_runtime_values::{
    candidate::CandidateSnapshotId,
    runtime_error::{
        ConvertRuntimeConfigSnafu, NoRuntimeConfigSnafu, RuntimeError, RuntimeNodeNotFoundSnafu,
        RuntimeSnapshotChangedSnafu, SerializeRuntimeConfigSnafu,
    },
};

#[derive(Debug, Clone)]
pub(crate) struct RuntimeInspectionData {
    pub graph: StoredConfigSnapshotsGraph,
    /// The node of `graph` whose config is the built document.
    pub final_node: Idx,
    pub step_logs: Vec<StepLog>,
}

/// The configuration the core reported running for an applied build, viewed
/// as the final node's child. It stays outside the build's graph, so
/// stamping a build never copies the graph.
#[derive(Debug)]
pub(crate) struct EffectiveInspection {
    pub config: nyanpasu_ipc::api::core::v2::CoreEffectiveConfig,
    pub host: (nyanpasu_runtime_values::execution_host::ExecutionHost, u64),
    /// The final node the effective document is compared against.
    parent: Idx,
    tag: OperatorTag,
    /// Computed once when stamped, against the final node.
    changed_fields: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RuntimeInspection {
    pub snapshot_id: String,
    pub applied: bool,
    pub effective_pending: bool,
    pub effective_revision: Option<nyanpasu_ipc::api::status::ConfigRevisionInfo>,
    pub revision: String,
    pub target_core: String,
    pub root_id: u32,
    /// The built final node. The core's effective view, when present, is a
    /// later node and never this one.
    pub final_id: u32,
    pub nodes: Vec<RuntimeInspectionNode>,
}

/// A candidate kept after a failed change, as the inspection viewer shows it.
#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct CandidateInspection {
    /// `snapshot_id` is the candidate's ID; `final_id` is its built document,
    /// or the last step a stopped build completed.
    pub inspection: RuntimeInspection,
    /// Which step a stopped build could not run, which has no node, and
    /// why. `None` when the build finished.
    pub halted: Option<PipelineHalt>,
    pub stage: CandidateStage,
}

/// How far a kept candidate got; the error that names it says what failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum CandidateStage {
    /// The build of a change that did not take effect.
    Built,
    /// The core accepted it in a check, and then the source did not commit
    /// the change.
    Prechecked,
    /// It took effect, but the files derived from it were not published.
    AppliedUnpublished,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RuntimeInspectionNode {
    pub id: u32,
    pub tag: OperatorTag,
    pub next: Vec<u32>,
    pub has_logs: bool,
    /// The highest level among this node's step logs; `None` when it has none.
    pub max_log_level: Option<StepLogLevel>,
    /// None means unchanged or no comparison baseline (including independent roots).
    pub changed_fields: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RuntimeInspectionContent {
    pub yaml: String,
    pub diff: Option<RuntimeInspectionDiff>,
    pub logs: Vec<StepLogEntry>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct RuntimeInspectionDiff {
    pub parent_id: u32,
    pub hunks: Vec<SnapshotDiffHunk>,
}

impl RuntimeSnapshot {
    pub(crate) fn with_effective_config(
        &self,
        effective: nyanpasu_ipc::api::core::v2::CoreEffectiveConfig,
        host: nyanpasu_runtime_values::execution_host::ExecutionHost,
        generation: u64,
    ) -> anyhow::Result<Self> {
        let binding = self
            .applied_binding
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("effective snapshot has no successful apply binding"))?;
        anyhow::ensure!(
            binding.revision == effective.revision
                && (binding.host, binding.generation) == (host, generation),
            "effective snapshot does not match the applied build"
        );
        let graph = &self.inspection.graph;
        let (parent, selected_profile_id) = self.final_node();
        let config = document_json(&effective.config)?;
        let changed_fields = changed_fields_between(&graph.restore(parent)?, &config)
            .map(|fields| fields.into_iter().collect());
        let mut snapshot = self.clone();
        snapshot.inspection_id = nanoid::nanoid!();
        snapshot.effective = Some(Arc::new(EffectiveInspection {
            config: effective,
            host: (host, generation),
            parent,
            tag: OperatorTag::BuiltinStep {
                selected_profile_id,
                step: BuiltinStepKind::CoreController,
            },
            changed_fields,
        }));
        Ok(snapshot)
    }

    /// The same build without the core's view of it.
    ///
    /// A verified restore stamps a build that already carries an effective
    /// view: the document is the one this build produced, and only the
    /// instance running it has moved. Taking the old view off gives the new
    /// stamp a fresh inspection id. A build that was never stamped is returned
    /// unchanged.
    pub(crate) fn without_effective_config(&self) -> Self {
        let mut snapshot = self.clone();
        if snapshot.effective.take().is_some() {
            snapshot.inspection_id = nanoid::nanoid!();
        }
        snapshot
    }

    fn inspection_view(&self) -> InspectionView<'_> {
        InspectionView {
            inspection_id: &self.inspection_id,
            revision: self.revision.get(),
            target_core: &self.target_core,
            graph: &self.inspection.graph,
            final_id: self.inspection.final_node,
            step_logs: &self.inspection.step_logs,
            applied_binding: self.applied_binding.as_ref(),
            effective: self.effective.as_deref(),
            origin: GraphOrigin::Recorded,
        }
    }

    fn final_node(&self) -> (Idx, Option<ProfileId>) {
        self.inspection_view().final_node()
    }

    fn config_json(&self) -> serde_json::Value {
        restored(self.inspection_view().config_json())
    }

    fn inspection_summary(&self) -> RuntimeInspection {
        self.inspection_view().inspection_summary()
    }

    fn inspection_content(
        &self,
        snapshot_id: &str,
        node_id: u32,
    ) -> Result<RuntimeInspectionContent, RuntimeError> {
        self.inspection_view()
            .inspection_content(snapshot_id, node_id)
    }
}

/// Where a viewed graph came from, which decides what a failed replay means.
#[derive(Debug, Clone, Copy)]
enum GraphOrigin {
    /// Recorded by this process's executor, which checked every replay.
    Recorded,
    /// Decoded from a kept candidate: a node that does not replay means the
    /// kept copy is no longer usable.
    Archived,
}

/// The projections' borrowed input, shared by live builds and kept candidates.
struct InspectionView<'a> {
    inspection_id: &'a str,
    revision: u64,
    target_core: &'a ClashCore,
    graph: &'a StoredConfigSnapshotsGraph,
    final_id: Idx,
    step_logs: &'a [StepLog],
    applied_binding: Option<&'a AppliedConfigBinding>,
    effective: Option<&'a EffectiveInspection>,
    origin: GraphOrigin,
}

impl<'a> InspectionView<'a> {
    fn candidate(id: &'a str, archive: &'a CandidateArchive) -> Self {
        Self {
            inspection_id: id,
            revision: archive.revision,
            target_core: &archive.target_core,
            graph: &archive.graph,
            final_id: archive.final_node,
            step_logs: &archive.step_logs,
            applied_binding: None,
            effective: None,
            origin: GraphOrigin::Archived,
        }
    }

    fn replayed<T>(&self, result: Result<T, SnapshotBuildError>) -> Result<T, RuntimeError> {
        match self.origin {
            GraphOrigin::Recorded => Ok(restored(result)),
            GraphOrigin::Archived => result.map_err(|error| {
                tracing::debug!(%error, "a kept candidate node does not replay");
                RuntimeError::RuntimeSnapshotChanged
            }),
        }
    }

    /// The node whose config is the built document, with its selected profile.
    fn final_node(&self) -> (Idx, Option<ProfileId>) {
        let id = self.final_id;
        let selected_profile_id = match self.graph.nodes.get(id as usize).map(|node| &node.tag) {
            Some(
                OperatorTag::BuiltinStep {
                    selected_profile_id,
                    ..
                }
                | OperatorTag::BuiltinTransform {
                    selected_profile_id,
                    ..
                },
            ) => selected_profile_id.clone(),
            _ => None,
        };
        (id, selected_profile_id)
    }

    /// The built document as JSON, restored from the graph rather than
    /// re-parsed from `config_text`, so the view keeps the converter's
    /// semantics instead of acquiring the YAML parser's limits.
    fn config_json(&self) -> Result<serde_json::Value, SnapshotBuildError> {
        let (final_node, _) = self.final_node();
        self.graph.restore(final_node)
    }

    fn max_log_level(&self, tag: &OperatorTag) -> Option<StepLogLevel> {
        let key = tag.node_key();
        self.step_logs
            .iter()
            .filter(|log| log.key == key)
            .flat_map(|log| &log.entries)
            .map(|entry| entry.level)
            .max()
    }

    fn inspection_summary(&self) -> RuntimeInspection {
        let graph = self.graph;
        let (final_id, _) = self.final_node();
        let mut nodes: Vec<_> = graph
            .nodes
            .iter()
            .enumerate()
            .map(|(id, node)| {
                let max_log_level = self.max_log_level(&node.tag);
                RuntimeInspectionNode {
                    id: id as u32,
                    has_logs: max_log_level.is_some(),
                    max_log_level,
                    tag: node.tag.clone(),
                    next: node.next.clone().unwrap_or_default(),
                    changed_fields: node
                        .changed_fields
                        .as_ref()
                        .map(|fields| fields.iter().cloned().collect()),
                }
            })
            .collect();
        // The core's view is projected as the final node's last child.
        if let Some(effective) = self.effective {
            let id = nodes.len() as u32;
            nodes[effective.parent as usize].next.push(id);
            let max_log_level = self.max_log_level(&effective.tag);
            nodes.push(RuntimeInspectionNode {
                id,
                has_logs: max_log_level.is_some(),
                max_log_level,
                tag: effective.tag.clone(),
                next: Vec::new(),
                changed_fields: effective.changed_fields.clone(),
            });
        }
        RuntimeInspection {
            snapshot_id: self.inspection_id.to_owned(),
            applied: false,
            effective_pending: self.applied_binding.is_some() && self.effective.is_none(),
            effective_revision: self
                .effective
                .as_ref()
                .map(|effective| effective.config.revision.clone())
                .or_else(|| {
                    self.applied_binding
                        .as_ref()
                        .map(|binding| binding.revision.clone())
                }),
            revision: self.revision.to_string(),
            target_core: self.target_core.to_string(),
            root_id: graph.root_id,
            final_id,
            nodes,
        }
    }

    fn inspection_content(
        &self,
        snapshot_id: &str,
        node_id: u32,
    ) -> Result<RuntimeInspectionContent, RuntimeError> {
        ensure!(
            self.inspection_id == snapshot_id,
            RuntimeSnapshotChangedSnafu
        );
        let graph = self.graph;
        let (tag, config, parent) = match self.effective {
            Some(effective) if node_id as usize == graph.nodes.len() => (
                &effective.tag,
                document_json(&effective.config.config)?,
                Some((
                    effective.parent,
                    self.replayed(graph.restore(effective.parent))?,
                )),
            ),
            _ => {
                let node = graph
                    .nodes
                    .get(node_id as usize)
                    .context(RuntimeNodeNotFoundSnafu { node_id })?;
                let (config, parent) = self.replayed(graph.restore_with_parent(node_id))?;
                (&node.tag, config, parent)
            }
        };
        let yaml =
            yaml_serde::to_string(&redact_config(config)).context(SerializeRuntimeConfigSnafu)?;
        let key = tag.node_key();
        Ok(RuntimeInspectionContent {
            diff: parent
                .map(|(parent_id, parent)| -> Result<_, RuntimeError> {
                    Ok(RuntimeInspectionDiff {
                        parent_id,
                        hunks: nyanpasu_config::runtime::snapshot::ConfigSnapshot::new_unchanged(
                            redact_config(parent),
                        )
                        .diff_yaml_to(&yaml)
                        .context(SerializeRuntimeConfigSnafu)?,
                    })
                })
                .transpose()?,
            yaml,
            logs: self
                .step_logs
                .iter()
                .filter(|log| log.key == key)
                .flat_map(|log| log.entries.iter().cloned())
                .collect(),
        })
    }
}

/// The core's YAML document as the JSON nodes are compared in.
fn document_json(config: &str) -> Result<serde_json::Value, RuntimeError> {
    let value: yaml_serde::Value =
        yaml_serde::from_str(config).context(SerializeRuntimeConfigSnafu)?;
    serde_json::to_value(value).context(ConvertRuntimeConfigSnafu)
}

/// The executor validated the graph and checked every delta's replay while
/// recording it, so a recorded node always restores.
fn restored<T>(result: Result<T, SnapshotBuildError>) -> T {
    result.expect("a recorded runtime graph restores every node")
}

impl NyanpasuClient {
    pub async fn inspect_runtime(&self) -> Option<RuntimeInspection> {
        self.recover_effective_snapshot().await;
        let snapshot = self.promoted_runtime().await?;
        Some(self.inspect_snapshot(&snapshot).await)
    }

    /// The candidate kept for a failed change in this session.
    ///
    /// # Errors
    /// [`RuntimeError::RuntimeSnapshotChanged`] when this session no longer
    /// keeps it.
    pub async fn inspect_candidate_runtime(
        &self,
        id: &CandidateSnapshotId,
    ) -> Result<CandidateInspection, RuntimeError> {
        let key = id.to_string();
        self.inner
            .candidates
            .inspect(id, move |archive, stage| {
                Ok(CandidateInspection {
                    inspection: InspectionView::candidate(&key, archive).inspection_summary(),
                    halted: archive.halted.clone(),
                    stage,
                })
            })
            .await
    }

    /// One node of a kept candidate; only that node and its parent replay.
    ///
    /// # Errors
    /// The stale-snapshot or missing-node error when it is unavailable.
    pub async fn inspect_candidate_node(
        &self,
        id: &CandidateSnapshotId,
        node_id: u32,
    ) -> Result<RuntimeInspectionContent, RuntimeError> {
        let key = id.to_string();
        self.inner
            .candidates
            .inspect(id, move |archive, _| {
                InspectionView::candidate(&key, archive).inspection_content(&key, node_id)
            })
            .await
    }

    pub async fn inspect_applied_runtime(&self) -> Option<RuntimeInspection> {
        self.recover_effective_snapshot().await;
        let snapshot = self.inner.reconciler.runtime().applied?;
        Some(self.inspect_snapshot(&snapshot).await)
    }

    /// Inspection recovery is read-only with respect to the core. A newer
    /// successful bind wins even if this query completes after another build.
    async fn recover_effective_snapshot(&self) {
        let store = self.inner.reconciler.snapshot_store();
        let Some(pending) = store.read().pending else {
            return;
        };
        let Some(binding) = &pending.applied_binding else {
            return;
        };
        let before = self.inner.core_api.status();
        if (before.host, before.generation) != (binding.host, binding.generation) {
            return;
        }
        let Ok(Some(effective)) = self.inner.core_api.effective_config().await else {
            return;
        };
        let after = self.inner.core_api.status();
        if (after.host, after.generation) != (binding.host, binding.generation)
            || effective.revision != binding.revision
        {
            return;
        }
        match pending.with_effective_config(effective, binding.host, binding.generation) {
            Ok(snapshot) => store.applied(&pending.inspection_id, Arc::new(snapshot)),
            Err(error) => tracing::warn!(%error, "effective inspection recovery failed"),
        }
    }

    async fn inspect_snapshot(&self, snapshot: &RuntimeSnapshot) -> RuntimeInspection {
        let mut summary = snapshot.inspection_summary();
        if let Some(effective) = &snapshot.effective {
            let before = self.inner.core_api.status();
            let current = self.inner.core_api.effective_config().await.ok().flatten();
            let after = self.inner.core_api.status();
            summary.applied = effective.host == (before.host, before.generation)
                && (before.host, before.generation) == (after.host, after.generation)
                && current.is_some_and(|current| current.revision == effective.config.revision);
        }
        summary
    }

    pub async fn inspect_runtime_node(
        &self,
        snapshot_id: &str,
        node_id: u32,
    ) -> Result<RuntimeInspectionContent, RuntimeError> {
        let state = self.inner.reconciler.runtime();
        let snapshot = [state.promoted, state.applied]
            .into_iter()
            .flatten()
            .find(|snapshot| snapshot.inspection_id == snapshot_id)
            .context(RuntimeSnapshotChangedSnafu)?;
        let snapshot_id = snapshot_id.to_owned();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || snapshot.inspection_content(&snapshot_id, node_id))
                .await,
        )
    }

    /// The promoted runtime configuration as the JSON the frontend renders.
    pub async fn runtime_config(&self) -> Result<Option<serde_json::Value>, RuntimeError> {
        let Some(state) = self.promoted_runtime().await else {
            return Ok(None);
        };
        Ok(Some(state.config_json()))
    }

    /// The promoted runtime configuration as YAML text.
    pub async fn runtime_yaml(&self) -> Result<String, RuntimeError> {
        let state = self
            .promoted_runtime()
            .await
            .context(NoRuntimeConfigSnafu)?;
        Ok(state.config_text.to_string())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::client::runtime::{RuntimeRevisionAllocator, RuntimeSnapshotData};
    use nyanpasu_config::{
        application::ClashCore,
        runtime::{executor::StepLogLevel, snapshot::ConfigSnapshotsBuilder, value::ConfigValue},
    };
    use nyanpasu_profile_transform::PostProcessingOutput;
    use std::sync::Arc;

    pub(crate) fn inspection_data() -> RuntimeInspectionData {
        let (graph, final_node) = ConfigSnapshotsBuilder::new_root(
            Arc::new(
                serde_json::from_value::<ConfigValue>(serde_json::json!({"mode": "rule"})).unwrap(),
            ),
            OperatorTag::BareRoot,
        )
        .build_stored_with_current()
        .unwrap();
        let key = graph.nodes[0].tag.node_key();
        RuntimeInspectionData {
            graph,
            final_node,
            step_logs: vec![StepLog {
                key,
                entries: vec![StepLogEntry::new(StepLogLevel::Info, "built")],
            }],
        }
    }

    fn snapshot() -> RuntimeSnapshot {
        RuntimeSnapshot::from_data(
            RuntimeRevisionAllocator::new().allocate(),
            ClashCore::default(),
            RuntimeSnapshotData {
                config_text: Arc::from("mode: rule\n"),
                exists_keys: Vec::new(),
                overridden_fields: Vec::new(),
                postprocessing_output: PostProcessingOutput::default(),
                inspection: Arc::new(inspection_data()),
            },
        )
    }

    #[tokio::test]
    async fn a_kept_candidate_projects_like_a_live_build_until_it_is_dropped() {
        use crate::client::candidate_inspection::CandidateEvidence;
        let dir = tempfile::tempdir().unwrap();
        let client = crate::client::test_support::facade::test_client(&dir).await;
        let mut candidate = snapshot();
        let mut graph = ConfigSnapshotsBuilder::new_root(
            Arc::new(
                serde_json::from_value::<ConfigValue>(serde_json::json!({"mode": "rule"})).unwrap(),
            ),
            OperatorTag::BareRoot,
        );
        let tag = OperatorTag::BuiltinStep {
            selected_profile_id: None,
            step: BuiltinStepKind::Defaults,
        };
        graph
            .push(
                tag.clone(),
                Arc::new(
                    serde_json::from_value::<ConfigValue>(serde_json::json!({"mode": "global"}))
                        .unwrap(),
                ),
            )
            .unwrap();
        let (graph, final_node) = graph.build_stored_with_current().unwrap();
        candidate.inspection = Arc::new(RuntimeInspectionData {
            graph,
            final_node,
            step_logs: vec![StepLog {
                key: tag.node_key(),
                entries: vec![StepLogEntry::new(StepLogLevel::Warn, "candidate log")],
            }],
        });
        let id = client
            .inner
            .candidates
            .save(CandidateEvidence::of_snapshot(&candidate))
            .await
            .unwrap();
        candidate.inspection_id = id.to_string();
        let expected = serde_json::to_value(candidate.inspection_summary()).unwrap();
        let expected_node = serde_json::to_value(
            candidate
                .inspection_content(id.as_str(), final_node)
                .unwrap(),
        )
        .unwrap();

        let inspection = client.inspect_candidate_runtime(&id).await.unwrap();
        assert!(inspection.halted.is_none());
        assert_eq!(
            serde_json::to_value(&inspection.inspection).unwrap(),
            expected
        );
        assert_eq!(inspection.inspection.snapshot_id, id.as_str());
        // A kept candidate is no live snapshot.
        assert!(matches!(
            client.inspect_runtime_node(id.as_str(), final_node).await,
            Err(RuntimeError::RuntimeSnapshotChanged)
        ));
        let content = client
            .inspect_candidate_node(&id, final_node)
            .await
            .unwrap();
        assert_eq!(serde_json::to_value(&content).unwrap(), expected_node);
        assert!(!content.diff.unwrap().hunks.is_empty());
        assert_eq!(content.logs[0].level, StepLogLevel::Warn);
        assert!(matches!(
            client.inspect_candidate_node(&id, u32::MAX).await,
            Err(RuntimeError::RuntimeNodeNotFound { node_id: u32::MAX })
        ));
        client.inner.candidates.release();
        assert!(matches!(
            client.inspect_candidate_runtime(&id).await,
            Err(RuntimeError::RuntimeSnapshotChanged)
        ));
    }

    #[test]
    fn a_kept_node_that_no_longer_replays_reads_as_changed() {
        use nyanpasu_config::runtime::snapshot::persistence::CandidateArchive;
        let data = inspection_data();
        let mut graph = data.graph.clone();
        // A node whose delta cannot replay: its parent link is gone.
        graph.nodes.push(graph.nodes[0].clone());
        let archive = CandidateArchive {
            format_version: 1,
            revision: 1,
            target_core: ClashCore::default(),
            graph,
            final_node: 0,
            step_logs: Vec::new(),
            halted: Some(PipelineHalt {
                step: None,
                reason: "stopped".into(),
            }),
        };
        let view = InspectionView::candidate("id", &archive);
        assert!(matches!(
            view.replayed(Err::<(), _>(SnapshotBuildError::MissingRoot { root_id: 1 })),
            Err(RuntimeError::RuntimeSnapshotChanged)
        ));
        assert_eq!(view.inspection_summary().final_id, 0);
    }

    #[test]
    fn effective_config_is_a_separate_node_and_store_rejects_stale_reports() {
        use crate::client::runtime::RuntimeSnapshotStore;
        use nyanpasu_config::runtime::snapshot::BuiltinStepKind;
        let input =
            serde_json::json!({"external-controller": "127.0.0.1:9090", "secret": "private"});
        let value = Arc::new(serde_json::from_value::<ConfigValue>(input.clone()).unwrap());
        let mut graph = ConfigSnapshotsBuilder::new_root(value.clone(), OperatorTag::BareRoot);
        graph
            .push(
                OperatorTag::BuiltinStep {
                    selected_profile_id: None,
                    step: BuiltinStepKind::Defaults,
                },
                value,
            )
            .unwrap();
        let mut generated = snapshot();
        generated.config_text = Arc::from("external-controller: 127.0.0.1:9090\nsecret: private\n");
        let (graph, final_node) = graph.build_stored_with_current().unwrap();
        generated.inspection = Arc::new(RuntimeInspectionData {
            graph,
            final_node,
            step_logs: vec![],
        });
        let effective = nyanpasu_ipc::api::core::v2::CoreEffectiveConfig {
            instance_id: "instance-1".into(),
            revision: nyanpasu_ipc::api::status::ConfigRevisionInfo {
                epoch: 1,
                generation: 1,
                source_hash: "source".into(),
                effective_hash: "effective".into(),
            },
            config: "external-controller-unix: /tmp/managed.sock\nsecret: private\n".into(),
        };
        generated.applied_binding = Some(crate::actor_v2::facade::AppliedConfigBinding {
            revision: effective.revision.clone(),
            host: nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
            generation: 1,
        });
        let applied = generated
            .with_effective_config(
                effective,
                nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
                1,
            )
            .unwrap();
        assert_eq!(
            generated.config_text, applied.config_text,
            "next rebuild must use the original source"
        );
        assert!(
            Arc::ptr_eq(&generated.inspection, &applied.inspection),
            "stamping must not copy the build's graph"
        );
        let summary = applied.inspection_summary();
        assert_eq!(summary.nodes.len(), 3);
        assert_eq!(
            summary.final_id, 1,
            "the core's view is never the final node"
        );
        assert_eq!(summary.nodes[1].next, [2]);
        assert_eq!(
            summary.nodes[2].changed_fields,
            Some(vec![
                "external-controller-unix".to_string(),
                "external-controller".to_string()
            ])
        );
        let unstamped = applied.without_effective_config();
        assert_ne!(unstamped.inspection_id, applied.inspection_id);
        assert_eq!(unstamped.inspection_summary().nodes.len(), 2);
        assert_eq!(unstamped.inspection_summary().final_id, 1);
        assert!(
            unstamped
                .inspection_content(&unstamped.inspection_id, 2)
                .is_err()
        );
        let node = applied
            .inspection_content(&applied.inspection_id, 2)
            .unwrap();
        assert!(node.yaml.contains("/tmp/managed.sock"));
        assert!(!node.yaml.contains("private"));
        assert!(node.diff.is_some());
        assert!(!format!("{:?}", node.diff).contains("private"));
        let store = RuntimeSnapshotStore::default();
        store.generated(Arc::new(generated.clone()));
        store.bind_applied(Arc::new(generated.clone()));
        store.applied("stale-build", Arc::new(applied.clone()));
        assert!(store.read().applied.is_none());
        store.applied(&generated.inspection_id, Arc::new(applied.clone()));
        assert!(store.read().applied.is_some());
        store.generated(Arc::new(generated.clone()));
        assert!(
            store.read().applied.is_some(),
            "a rejected candidate must retain the last applied view"
        );
        let mut next = generated.clone();
        next.inspection_id = "new-success".into();
        next.applied_binding.as_mut().unwrap().revision.generation += 1;
        let next = Arc::new(next);
        store.generated(next.clone());
        store.bind_applied(next.clone());
        store.applied(&generated.inspection_id, Arc::new(applied.clone()));
        assert_eq!(
            store.read().pending.as_ref().unwrap().inspection_id,
            "new-success"
        );
        let mut candidate = generated.clone();
        candidate.inspection_id = "new-failed-build".into();
        candidate.applied_binding = None;
        store.generated(Arc::new(candidate));
        let mut effective = applied.effective.as_ref().unwrap().config.clone();
        assert!(
            next.with_effective_config(
                effective.clone(),
                nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
                1
            )
            .is_err()
        );
        effective.revision = next.applied_binding.as_ref().unwrap().revision.clone();
        assert!(
            next.with_effective_config(
                effective.clone(),
                nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
                2
            )
            .is_err()
        );
        let recovered = next
            .with_effective_config(
                effective,
                nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
                1,
            )
            .unwrap();
        store.applied(&next.inspection_id, Arc::new(recovered));
        assert!(store.read().pending.is_none());
        assert_eq!(
            store.read().promoted.unwrap().inspection_id,
            "new-failed-build"
        );
        assert_eq!(
            store.read().applied.unwrap().applied_binding,
            next.applied_binding
        );
    }

    /// The JSON view is the built document itself; nesting deeper than the
    /// YAML parser accepts must not make it unavailable.
    #[test]
    fn config_json_is_the_built_document_at_any_depth() {
        let mut nested = serde_json::json!("leaf");
        for _ in 0..200 {
            nested = serde_json::json!({ "inner": nested });
        }
        let document = serde_json::json!({ "mode": "rule", "extra": nested });
        let root = Arc::new(serde_json::from_value::<ConfigValue>(document.clone()).unwrap());
        let mut graph = ConfigSnapshotsBuilder::new_root(
            Arc::new(serde_json::from_value(serde_json::json!({"mode": "rule"})).unwrap()),
            OperatorTag::BareRoot,
        );
        graph
            .push(
                OperatorTag::BuiltinStep {
                    selected_profile_id: None,
                    step: BuiltinStepKind::Defaults,
                },
                root,
            )
            .unwrap();
        let mut snapshot = snapshot();
        let (graph, final_node) = graph.build_stored_with_current().unwrap();
        snapshot.inspection = Arc::new(RuntimeInspectionData {
            graph,
            final_node,
            step_logs: vec![],
        });
        assert_eq!(snapshot.config_json(), document);
    }

    /// A snapshot is cloned on every apply; no clone may copy a document.
    #[test]
    fn cloning_a_stamped_snapshot_shares_every_document() {
        let value = Arc::new(
            serde_json::from_value::<ConfigValue>(serde_json::json!({"mode": "rule"})).unwrap(),
        );
        let mut graph = ConfigSnapshotsBuilder::new_root(value.clone(), OperatorTag::BareRoot);
        graph
            .push(
                OperatorTag::BuiltinStep {
                    selected_profile_id: None,
                    step: BuiltinStepKind::Defaults,
                },
                value,
            )
            .unwrap();
        let mut generated = snapshot();
        let (graph, final_node) = graph.build_stored_with_current().unwrap();
        generated.inspection = Arc::new(RuntimeInspectionData {
            graph,
            final_node,
            step_logs: vec![],
        });
        let revision = nyanpasu_ipc::api::status::ConfigRevisionInfo {
            epoch: 1,
            generation: 1,
            source_hash: "source".into(),
            effective_hash: "effective".into(),
        };
        generated.applied_binding = Some(crate::actor_v2::facade::AppliedConfigBinding {
            revision: revision.clone(),
            host: nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
            generation: 1,
        });
        let stamped = generated
            .with_effective_config(
                nyanpasu_ipc::api::core::v2::CoreEffectiveConfig {
                    instance_id: "instance-1".into(),
                    revision,
                    config: "mode: global\n".into(),
                },
                nyanpasu_runtime_values::execution_host::ExecutionHost::Local,
                1,
            )
            .unwrap();
        let copy = stamped.clone();
        assert!(Arc::ptr_eq(&copy.config_text, &stamped.config_text));
        assert!(Arc::ptr_eq(&copy.inspection, &stamped.inspection));
        assert!(Arc::ptr_eq(
            copy.effective.as_ref().unwrap(),
            stamped.effective.as_ref().unwrap()
        ));
    }

    #[test]
    fn inspection_projects_metadata_and_selected_content() {
        let snapshot = snapshot();
        let summary = snapshot.inspection_summary();
        assert_eq!(summary.root_id, 0);
        assert_eq!(summary.final_id, 0);
        assert_eq!(summary.revision, "1");
        assert_eq!(summary.nodes.len(), 1);
        assert_eq!(summary.nodes[0].tag, OperatorTag::BareRoot);
        assert_eq!(summary.nodes[0].changed_fields, None);
        assert!(summary.nodes[0].has_logs);
        assert_eq!(summary.nodes[0].max_log_level, Some(StepLogLevel::Info));
        let content = snapshot
            .inspection_content(&summary.snapshot_id, 0)
            .unwrap();
        assert_eq!(
            yaml_serde::from_str::<serde_json::Value>(&content.yaml).unwrap(),
            serde_json::json!({"mode": "rule"})
        );
        assert_eq!(content.logs[0].message, "built");
        assert!(content.diff.is_none());
    }

    #[test]
    fn inspection_preserves_branch_links_and_change_baselines() {
        use nyanpasu_config::{
            profile::ProfileId,
            runtime::snapshot::{BuiltinStepKind, ConfigExecutionRole},
        };
        let value = |mode| {
            Arc::new(
                serde_json::from_value::<ConfigValue>(serde_json::json!({"mode": mode})).unwrap(),
            )
        };
        let mut builder = ConfigSnapshotsBuilder::new_root(value("rule"), OperatorTag::BareRoot);
        builder
            .attach_independent_branch(
                builder.root_node_id(),
                ConfigSnapshotsBuilder::new_root(
                    value("direct"),
                    OperatorTag::FileConfigRoot {
                        profile_id: ProfileId("source".into()),
                        role: ConfigExecutionRole::CompositionContributor {
                            composition_id: ProfileId("combined".into()),
                            contributor_index: 0,
                        },
                    },
                ),
            )
            .unwrap();
        builder
            .push(
                OperatorTag::BuiltinStep {
                    selected_profile_id: None,
                    step: BuiltinStepKind::Defaults,
                },
                value("global"),
            )
            .unwrap();
        let mut snapshot = snapshot();
        let (graph, final_node) = builder.build_stored_with_current().unwrap();
        snapshot.inspection = Arc::new(RuntimeInspectionData {
            graph,
            final_node,
            step_logs: Vec::new(),
        });
        let summary = snapshot.inspection_summary();
        let root = &summary.nodes[summary.root_id as usize];
        assert_eq!(root.next.len(), 2);
        for child in &root.next {
            let node = &summary.nodes[*child as usize];
            let content = snapshot
                .inspection_content(&summary.snapshot_id, *child)
                .unwrap();
            let config: serde_json::Value = yaml_serde::from_str(&content.yaml).unwrap();
            assert!(content.logs.is_empty());
            assert!(!node.has_logs);
            assert_eq!(node.max_log_level, None);
            match node.tag {
                OperatorTag::FileConfigRoot { .. } => {
                    assert_eq!(node.changed_fields, None);
                    assert_eq!(config["mode"], "direct");
                    assert!(content.diff.is_none());
                }
                OperatorTag::BuiltinStep { .. } => {
                    assert_eq!(node.changed_fields, Some(vec!["mode".to_string()]));
                    assert_eq!(config["mode"], "global");
                    let diff = content.diff.unwrap();
                    assert_eq!(diff.parent_id, summary.root_id);
                    assert_eq!(diff.hunks[0].lines, ["-mode: rule", "+mode: global"]);
                }
                _ => panic!("unexpected child"),
            }
        }
    }

    #[test]
    fn inspection_does_not_count_empty_log_entries_as_activity() {
        let mut snapshot = snapshot();
        let mut data = inspection_data();
        data.step_logs[0].entries.clear();
        data.step_logs.push(StepLog {
            key: nyanpasu_config::runtime::snapshot::SnapshotNodeKey::Builtin {
                selected_profile_id: None,
                step: nyanpasu_config::runtime::snapshot::BuiltinStepKind::Defaults,
            },
            entries: vec![StepLogEntry::new(StepLogLevel::Info, "another step")],
        });
        snapshot.inspection = Arc::new(data);
        let summary = snapshot.inspection_summary();
        assert!(!summary.nodes[0].has_logs);
        assert_eq!(summary.nodes[0].max_log_level, None);
    }

    #[test]
    fn inspection_reports_the_highest_log_level_per_node() {
        let mut snapshot = snapshot();
        let mut data = inspection_data();
        data.step_logs[0].entries = vec![
            StepLogEntry::new(StepLogLevel::Warn, "slow"),
            StepLogEntry::new(StepLogLevel::Error, "failed"),
            StepLogEntry::new(StepLogLevel::Info, "after"),
        ];
        snapshot.inspection = Arc::new(data);
        let node = &snapshot.inspection_summary().nodes[0];
        assert_eq!(node.max_log_level, Some(StepLogLevel::Error));
        assert!(node.has_logs);

        let mut data = inspection_data();
        data.step_logs[0].entries = vec![
            StepLogEntry::new(StepLogLevel::Log, "trace"),
            StepLogEntry::new(StepLogLevel::Info, "built"),
        ];
        snapshot.inspection = Arc::new(data);
        assert_eq!(
            snapshot.inspection_summary().nodes[0].max_log_level,
            Some(StepLogLevel::Info)
        );
    }

    #[test]
    fn inspection_rejects_replaced_snapshot_and_missing_node() {
        let first = snapshot();
        let second = snapshot();
        // Even identical products/revisions from different lifetimes cannot alias.
        assert!(second.inspection_content(&first.inspection_id, 0).is_err());
        assert!(
            first
                .inspection_content(&first.inspection_id, u32::MAX)
                .is_err()
        );
    }
}
