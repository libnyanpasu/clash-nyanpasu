//! ProfilesActor: single owner of the profiles document.
//! Tauri-free; every filesystem/network effect goes through the ports.

use std::{
    collections::{BTreeMap, HashMap},
    sync::Arc,
};

use nyanpasu_config::sync::{ObjectId, canonical_text, portable_profile_files};

use nyanpasu_config::profile::{
    ConfigDefinition, ExternalMode, ExternalProfilePath, FileConfig, FolderId, LocalBinding,
    ManagedProfilePath, MaterializedFile, NewProfileRequest, OverlayTransform, ProfileDefinition,
    ProfileDependencyIndex, ProfileFolder, ProfileId, ProfileItem, ProfileLayout, ProfileMetadata,
    ProfileMetadataPatch, ProfileSource, ProfileValidationError, Profiles, ProxyGroupFolder,
    ProxyGroupLayout, RemoteProfileOptions, RemoteProfileOptionsPatch, RemoteSyncInterval,
    ScriptRuntime, ScriptTransform, SubscriptionInfo, TransformDefinition, TransformKind,
};
use nyanpasu_contracts::profiles::{
    error::ProfileFileError,
    ports::{
        MaterializationReconcileReport, MaterializationResource, PreparedCleanup,
        PreparedMaterialization, ProfileDegradation, ProfileDegradationCode,
        ProfileDegradationPhase, ProfileFsPort, ProfileMaterializationPort, SubscriptionFetcher,
    },
};
use nyanpasu_migration::modules::profiles::ProfilesFormat;
use nyanpasu_runtime_values::{
    configuration::{SourceOrigin, SourceOutcome},
    mutation::CommitAborted,
};
use nyanpasu_state_engine::{
    PersistentStateManager, ReplaceIfVersionError, ReplaceIfVersionResult, Version,
};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use snafu::{IntoError, OptionExt, ResultExt, ensure};

use crate::state::mutation::{
    DomainChange, MutationCoordinator, ProfileContentLock, ProfileRecoveryRequired, impact,
    ports::{Attribution, CheckPass, RuntimeCandidate},
};
use nyanpasu_core_manager::OperationId;
use nyanpasu_runtime_values::profiles::{
    BlockingTaskCancelledSnafu, EmptyScriptSnafu, FetchSubscriptionSnafu,
    FingerprintDefinitionSnafu, MaterializationOperation, MissingProxiesSnafu,
    NotARemoteProfileSnafu, NotYamlMappingSnafu, ProfileChangedDuringRefreshSnafu,
    ProfileContentError, ProfileContentRejectedSnafu, ProfileDeletedDuringRefreshSnafu,
    ProfileFileNotWritableSnafu, ProfileHasNoFileSnafu, ProfileIdCollisionSnafu, ProfileInUseSnafu,
    ProfileNotFoundSnafu, ProfilesError, ReadExternalProfileSnafu, RefreshInProgressSnafu,
    ReorderListDuplicateSnafu, ReorderListSizeMismatchSnafu, ValidationFailedSnafu,
};
use tokio::{sync::watch, task::JoinHandle};
use tokio_util::sync::CancellationToken;

use super::{
    jobs::{ProfileJobs, ProfileSyncContext},
    scheduler::ExternalWatchers,
    sources::{SourceLedger, SourcesSnapshot},
};

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct CommitReport {
    pub snapshot: Arc<Profiles>,
    pub(crate) version: Version,
    pub(crate) reaches_runtime: bool,
    /// Crate-internal detail for committed mutations that left maintenance work.
    pub degradations: Vec<ProfileDegradation>,
    pub(crate) receipt: nyanpasu_runtime_values::runtime::CommitReceipt,
    pub(crate) runtime_degradations: Vec<nyanpasu_runtime_values::runtime::Degradation>,
    /// Server-generated uid (D13); set by Add / import commit, consumed by
    /// facade auto-activation (design §9).
    pub created: Option<ProfileId>,
    /// The checked candidate of a change committed while its file was not
    /// completed; the deferred materialization names it.
    pub(crate) deferred_candidate: Option<nyanpasu_runtime_values::candidate::CandidateSnapshotId>,
    pub(crate) synced_files: std::collections::BTreeSet<String>,
}

#[derive(Debug, Clone)]
pub enum ReorderOp {
    Move { active: ProfileId, over: ProfileId },
    ByList(Vec<ProfileId>),
}

pub struct ProfilesActorArgs {
    pub(crate) bindings: super::bindings::Bindings,
    pub(crate) mutations: MutationCoordinator,
    pub(crate) content_lock: ProfileContentLock,
    pub manager: PersistentStateManager<Profiles, ProfilesFormat>,
    pub fs: Arc<dyn ProfileFsPort>,
    pub fetcher: Arc<dyn SubscriptionFetcher>,
    pub(crate) materialization: Arc<dyn ProfileMaterializationPort>,
    pub(crate) sources: watch::Sender<SourcesSnapshot>,
    pub(crate) source_observer: Option<Arc<dyn super::sources::SourceObserver>>,
    pub(crate) jobs: ProfileJobs,
    /// Whether `LocalBinding::External` filesystem-path profiles are permitted on this host.
    pub(crate) allow_external_profiles: bool,
    /// Once cancelled, every write and every producer is refused.
    pub shutdown: CancellationToken,
}

pub struct ProfilesActorState {
    bindings: super::bindings::Bindings,
    mutations: MutationCoordinator,
    content_lock: ProfileContentLock,
    manager: PersistentStateManager<Profiles, ProfilesFormat>,
    index: ProfileDependencyIndex,
    fs: Arc<dyn ProfileFsPort>,
    fetcher: Arc<dyn SubscriptionFetcher>,
    outcomes: crate::state::mutation::ports::OwnerOutcomes,
    materialization: Arc<dyn ProfileMaterializationPort>,
    pending_refresh: HashMap<ProfileId, PendingRefresh>,
    next_refresh_token: u64,
    pending_imports: HashMap<ImportOperationToken, PendingImport>,
    pending_link_changes: HashMap<ImportOperationToken, PendingLinkChange>,
    next_import_token: u64,
    gate: ProducerGate,
    jobs: ProfileJobs,
    jobs_revision: u64,
    allow_external_profiles: bool,
    external_watchers: ExternalWatchers,
    reconcile_task: Option<JoinHandle<()>>,
    sources: SourceLedger,
    shutdown: CancellationToken,
}

/// Whether background producers may run (T10 §2.2). Setup holds them until
/// StartupReconcile has proven the runtime; the shutdown token stops them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ProducerGate {
    Held,
    Running,
}

/// Names one refresh download, so a completion can only settle the attempt
/// that started it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RefreshAttemptToken(u64);

#[cfg(test)]
impl RefreshAttemptToken {
    /// The token of the `n`th refresh an actor starts, counting from 1.
    pub(crate) fn nth(n: u64) -> Self {
        Self(n)
    }
}

struct PendingRefresh {
    context: Option<nyanpasu_jobs::JobContext>,
    token: RefreshAttemptToken,
    origin: RefreshOrigin,
    reply: Option<RpcReplyPort<Result<CommitReport, ProfilesError>>>,
    task: JoinHandle<()>,
}

/// A changed subscription link whose download must succeed before the
/// definition is replaced. Never durable.
struct PendingLinkChange {
    uid: ProfileId,
    definition: ProfileDefinition,
    /// [`ProfilesActor::edit_fingerprint`] of the definition being replaced.
    base_fingerprint: String,
    reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    task: JoinHandle<()>,
}

/// In-memory handle for one fetch-before-commit import. Never durable.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ImportOperationToken(u64);

struct PendingImport {
    reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    metadata: ProfileMetadata,
    url: url::Url,
    transform: Option<TransformKind>,
    option: RemoteProfileOptions,
    update_interval_explicit: bool,
    folder: Option<FolderId>,
    task: JoinHandle<()>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshOrigin {
    Manual,
    Scheduled,
}

impl RefreshOrigin {
    fn source(self) -> SourceOrigin {
        match self {
            Self::Manual => SourceOrigin::ManualRefresh,
            Self::Scheduled => SourceOrigin::ScheduledRefresh,
        }
    }
}

/// How a refresh attempt that reached its commit handler ended.
enum RefreshConclusion {
    Committed(CommitReport),
    Superseded(ProfilesError),
    Failed(ProfilesError),
    Rejected(ProfilesError),
}

#[derive(Debug)]
pub enum RefreshOutcome {
    Succeeded {
        subscription: nyanpasu_config::profile::SubscriptionInfo,
        suggested_update_interval_minutes: Option<u64>,
        /// Validated payload; written to the materialized file inside the
        /// commit handler so a stale download can be fenced before any write.
        content: String,
        /// Server-provided display name (`profile-title` / `Content-Disposition`),
        /// applied to a non-user-named profile by name-sync in the commit handler.
        filename: Option<String>,
    },
    Failed {
        error: ProfilesError,
    },
}

/// Decide the profile name to apply after a refresh. Returns `Some(name)` only
/// when the profile is not user-named and the server supplied a non-blank name;
/// otherwise the current name is kept. Pure so the provenance rule is unit-tested
/// without spawning the actor.
fn synced_name(custom_name: bool, filename: &Option<String>) -> Option<String> {
    if custom_name {
        return None;
    }
    filename
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_string)
}

/// A synced profile file change and the local state observed when planning it.
#[derive(Debug)]
pub struct ApplySyncedFileRequest {
    pub(crate) path: ManagedProfilePath,
    pub(crate) expected_active: Option<String>,
    /// `None` skips the content check, `Some(None)` expects an absent file,
    /// and `Some(Some(bytes))` expects the observed bytes.
    pub(crate) expected: Option<Option<Vec<u8>>>,
    pub(crate) replacement: Option<String>,
    pub(crate) attribution: Attribution,
}

#[derive(Debug)]
#[allow(dead_code)]
pub enum ProfilesActorMessage {
    SaveFile {
        uid: ProfileId,
        content: String,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    SetCurrent {
        current: Option<ProfileId>,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    /// Activate `uid` only if nothing is currently selected. The reply is
    /// `Some(report)` when it activated, `None` when a current already existed.
    SetCurrentIfNone {
        uid: ProfileId,
        reply: RpcReplyPort<Result<Option<CommitReport>, ProfilesError>>,
    },
    SetGlobalTransforms {
        ids: Vec<ProfileId>,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    SetValidFields {
        fields: Vec<String>,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    RestoreProfiles {
        profiles: Profiles,
        expected: Version,
        files: crate::sync::ports::ProfileFiles,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    ValidateSync {
        profiles: Profiles,
        expected: Version,
        files: crate::sync::ports::ProfileFiles,
        reply: RpcReplyPort<Result<(), ProfilesError>>,
    },
    Replace {
        profiles: Profiles,
        expected: Option<Version>,
        staged: BTreeMap<String, String>,
        scanned: BTreeMap<String, ObjectId>,
        attribution: crate::state::mutation::ports::Attribution,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    Add {
        request: NewProfileRequest,
        initial_file: Option<String>,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    Delete {
        uid: ProfileId,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    Reorder {
        op: ReorderOp,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    /// Replace the folders and the display order in one commit.
    SetLayout {
        layout: ProfileLayout,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    /// Create a folder holding `members`, which leave the folders they were in.
    /// The reply carries the minted folder id.
    CreateFolder {
        name: String,
        members: Vec<ProfileId>,
        reply: RpcReplyPort<Result<(CommitReport, FolderId), ProfilesError>>,
    },
    /// Replace how `profile`'s proxy groups are arranged. An empty layout removes
    /// the arrangement.
    SetProxyGroupLayout {
        profile: ProfileId,
        layout: ProxyGroupLayout,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    /// Create a proxy group folder in `profile`'s layout around `members`, which
    /// leave the places they were in. The reply carries the minted folder id.
    CreateProxyGroupFolder {
        profile: ProfileId,
        name: String,
        members: Vec<String>,
        reply: RpcReplyPort<Result<(CommitReport, FolderId), ProfilesError>>,
    },
    PatchMetadata {
        uid: ProfileId,
        patch: ProfileMetadataPatch,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    PatchRemoteOptions {
        uid: ProfileId,
        patch: RemoteProfileOptionsPatch,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    SetScriptOptions {
        uid: ProfileId,
        expected: Version,
        options: std::collections::BTreeMap<String, serde_json::Value>,
        reply: RpcReplyPort<Result<Option<CommitReport>, ProfilesError>>,
    },
    SyncRemote {
        uid: ProfileId,
        patch: Option<RemoteProfileOptionsPatch>,
        context: ProfileSyncContext,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    RefreshRemote {
        uid: ProfileId,
        patch: Option<RemoteProfileOptionsPatch>,
        origin: RefreshOrigin,
        reply: Option<RpcReplyPort<Result<CommitReport, ProfilesError>>>,
    },
    CommitRefreshed {
        uid: ProfileId,
        token: RefreshAttemptToken,
        /// The URL and serialized definition fingerprint the download started
        /// for. Commit is discarded if either stale fence changed in flight.
        url: url::Url,
        definition_fingerprint: String,
        outcome: RefreshOutcome,
    },
    /// Fetch-before-commit remote import. No durable placeholder is written
    /// until download + validation succeed and the caller is still live.
    ImportRemote {
        url: url::Url,
        /// `None` imports a Config File; `Some` imports a Transform of that kind.
        transform: Option<TransformKind>,
        metadata: ProfileMetadata,
        option: RemoteProfileOptions,
        update_interval_explicit: bool,
        /// Folder the imported Config joins in the same commit.
        folder: Option<FolderId>,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    CommitImported {
        token: ImportOperationToken,
        outcome: RefreshOutcome,
    },
    CommitLinkChange {
        token: ImportOperationToken,
        outcome: RefreshOutcome,
    },
    ExternalFileChanged {
        uid: ProfileId,
    },
    ApplySyncedFile {
        request: ApplySyncedFileRequest,
        reply: RpcReplyPort<Result<crate::sync::ports::ApplyOutcome, ProfilesError>>,
    },
    ChangeBinding {
        review: nyanpasu_config::profile::BindingReview,
        takeover: Option<ExternalProfilePath>,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    ReplaceDefinition {
        uid: ProfileId,
        definition: ProfileDefinition,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    },
    /// Recover durable materialization/cleanup journals against the committed
    /// profiles snapshot. Cast-only from the actor-owned periodic task and
    /// handled serially with all other mutations.
    ReconcileMaterializations,
    /// Arms the refresh scheduler (with catch-up), the external watchers and
    /// the materialization ticker. Only the first one after Held counts.
    StartProducers,
}

impl ProfilesActorMessage {
    /// Refuses a new command and drops producer input. Pending completions
    /// are settled by their handlers or by `post_stop` during shutdown.
    fn refuse(self, error: ProfilesError) {
        match self {
            Self::SaveFile { reply, .. }
            | Self::SetCurrent { reply, .. }
            | Self::SetGlobalTransforms { reply, .. }
            | Self::SetValidFields { reply, .. }
            | Self::RestoreProfiles { reply, .. }
            | Self::Replace { reply, .. }
            | Self::Add { reply, .. }
            | Self::Delete { reply, .. }
            | Self::Reorder { reply, .. }
            | Self::SetLayout { reply, .. }
            | Self::SetProxyGroupLayout { reply, .. }
            | Self::PatchMetadata { reply, .. }
            | Self::PatchRemoteOptions { reply, .. }
            | Self::ImportRemote { reply, .. }
            | Self::ChangeBinding { reply, .. }
            | Self::ReplaceDefinition { reply, .. } => {
                let _ = reply.send(Err(error));
            }
            Self::SetCurrentIfNone { reply, .. } | Self::SetScriptOptions { reply, .. } => {
                let _ = reply.send(Err(error));
            }
            Self::CreateFolder { reply, .. } | Self::CreateProxyGroupFolder { reply, .. } => {
                let _ = reply.send(Err(error));
            }
            Self::ValidateSync { reply, .. } => {
                let _ = reply.send(Err(error));
            }
            Self::SyncRemote { reply, .. } => {
                let _ = reply.send(Err(error));
            }
            Self::ApplySyncedFile { reply, .. } => {
                let _ = reply.send(Err(error));
            }
            Self::RefreshRemote { reply, .. } => {
                if let Some(reply) = reply {
                    let _ = reply.send(Err(error));
                }
            }
            Self::CommitRefreshed { .. }
            | Self::CommitImported { .. }
            | Self::CommitLinkChange { .. }
            | Self::ExternalFileChanged { .. }
            | Self::ReconcileMaterializations
            | Self::StartProducers => {}
        }
    }
}

pub struct ProfilesActor;

/// The profile a change is about and its file, as a failed commit names them.
type CommitSubject = (Option<ProfileId>, Option<ManagedProfilePath>);

pub(super) enum AffectsRule {
    Never,
    CurrentChanged,
    GlobalChanged,
    Touched(ProfileId),
    Always,
}

enum FileResource {
    Single(ManagedProfilePath, MaterializationResource),
    SyncedFile {
        attribution: Attribution,
        path: ManagedProfilePath,
        expected: Option<Option<Vec<u8>>>,
        content: String,
    },
    Synced {
        restore: bool,
        staged: BTreeMap<String, String>,
        scanned: BTreeMap<String, ObjectId>,
        attribution: Attribution,
    },
}

impl FileResource {
    fn content(path: ManagedProfilePath, content: String) -> Self {
        Self::Single(path, MaterializationResource::File { content })
    }
}

#[derive(Default)]
struct FileChanges {
    writes: Vec<(ManagedProfilePath, MaterializationResource)>,
    cleanups: Vec<ManagedProfilePath>,
}

#[derive(Debug)]
struct PreparedChanges {
    writes: Vec<PreparedMaterialization>,
    cleanups: Vec<PreparedCleanup>,
}

#[derive(Default)]
struct ProfileCandidateContent {
    touched: Vec<ManagedProfilePath>,
    staged_content: BTreeMap<String, String>,
}

impl ProfilesActor {
    fn current_state(state: &ProfilesActorState) -> Profiles {
        state.manager.snapshot_handle().load().state.clone()
    }

    pub fn current_closure(profiles: &Profiles) -> indexmap::IndexSet<ProfileId> {
        let mut closure: indexmap::IndexSet<ProfileId> =
            profiles.effective_global_transforms().cloned().collect();
        let Some(current) = &profiles.current else {
            return closure;
        };

        closure.insert(current.clone());
        let mut configs = vec![current.clone()];
        if let Some(item) = profiles.items.get(current)
            && let ProfileDefinition::Config {
                config: ConfigDefinition::Composition(composition),
            } = &item.definition
        {
            if let Some(base) = &composition.base {
                closure.insert(base.clone());
                configs.push(base.clone());
            }
            for member in &composition.extend_proxies_from {
                closure.insert(member.profile.clone());
                configs.push(member.profile.clone());
            }
        }

        for config in configs {
            if let Some(item) = profiles.items.get(&config)
                && let ProfileDefinition::Config { config } = &item.definition
            {
                for transform in config.transforms() {
                    closure.insert(transform.clone());
                }
            }
        }

        closure
    }

    fn prepare_candidate(
        before: &Profiles,
        mut next: Profiles,
        allow_external_profiles: bool,
    ) -> Result<Profiles, ProfilesError> {
        if let Err(errors) = next.validate() {
            return ValidationFailedSnafu { errors }.fail();
        }
        // Journals address exact paths. Do not let one transaction write and
        // retire two spellings of the same slot on a case-insensitive volume.
        let previous: HashMap<_, _> = before
            .items
            .iter()
            .filter_map(|(uid, item)| {
                let path = item.definition.source()?.reserved_file();
                Some((path.slot_key(), (uid, path)))
            })
            .collect();
        for (uid, item) in &next.items {
            let Some(source) = item.definition.source() else {
                continue;
            };
            let file = source.reserved_file();
            if let Some(&(first, old)) = previous.get(&file.slot_key())
                && old != file
            {
                return ValidationFailedSnafu {
                    errors: vec![ProfileValidationError::DuplicateMaterializedFile {
                        file: file.clone(),
                        first: first.clone(),
                        second: uid.clone(),
                    }],
                }
                .fail();
            }
        }
        let mut forbidden = indexmap::IndexSet::new();
        if !allow_external_profiles {
            for (uid, item) in &next.items {
                let Some(source) = item
                    .definition
                    .source()
                    .filter(|source| source.external().is_some())
                else {
                    continue;
                };
                if !before
                    .items
                    .get(uid)
                    .and_then(|item| item.definition.source())
                    .is_some_and(|prev| {
                        prev.external() == source.external()
                            && prev.reserved_file() == source.reserved_file()
                    })
                {
                    forbidden.insert(uid.clone());
                }
            }
        }
        for uid in next.external_profiles_in_graph(None) {
            if !allow_external_profiles
                || next.items[&uid]
                    .definition
                    .source()
                    .is_some_and(ProfileSource::inactive)
            {
                forbidden.insert(uid);
            }
        }
        if !forbidden.is_empty() {
            let mut sorted: Vec<ProfileId> = forbidden.into_iter().collect();
            sorted.sort_by(|a, b| a.0.cmp(&b.0));
            return ValidationFailedSnafu {
                errors: sorted
                    .into_iter()
                    .map(|profile| {
                        if next.items[&profile]
                            .definition
                            .source()
                            .is_some_and(|source| source.inactive())
                        {
                            ProfileValidationError::ExternalProfileInactive { profile }
                        } else {
                            ProfileValidationError::ExternalProfileDisabled { profile }
                        }
                    })
                    .collect::<Vec<_>>(),
            }
            .fail();
        }
        next.bump_revision()?;
        Ok(next)
    }

    async fn check_candidate(
        state: &ProfilesActorState,
        before: &Profiles,
        candidate: &Profiles,
        hints: &ProfileCandidateContent,
        subject: &CommitSubject,
        background: Option<ProfileId>,
    ) -> Result<(bool, CheckPass), ProfilesError> {
        state.mutations.ensure_ready()?;
        let reaches = impact::reaches_runtime(before, candidate, &hints.touched);
        if !reaches {
            return Ok((false, CheckPass::default()));
        }
        let pass = state
            .mutations
            .runtime()
            .check(RuntimeCandidate {
                change: DomainChange::Profiles {
                    candidate: Arc::new(candidate.clone()),
                },
                staged: hints.staged_content.clone(),
                background,
            })
            .await
            .map_err(|error| {
                use nyanpasu_runtime_values::{
                    mutation::CommitAborted, runtime_error::RuntimeError,
                };
                let source = Box::new(error.clone()) as nyanpasu_contracts::BoxedCause;
                let errors = vec![error.clone()];

                let source = if matches!(error.as_ref(), RuntimeError::CheckUnavailable { .. }) {
                    CommitAborted::RuntimeFailed { errors, source }
                } else {
                    CommitAborted::RuntimeRefused { errors, source }
                };
                ProfilesError::Commit {
                    uid: subject.0.clone(),
                    path: subject.1.clone(),
                    cleanup_failures: Vec::new(),
                    source,
                }
            })?;
        Ok((true, pass))
    }

    fn notify_runtime(state: &ProfilesActorState, version: Version) {
        state.mutations.runtime().committed(
            nyanpasu_runtime_values::mutation::ConfigDomain::Profiles,
            version,
        );
    }

    fn committed_report(
        state: &ProfilesActorState,
        snapshot: Profiles,
        reaches_runtime: bool,
        operation: Option<OperationId>,
        created: Option<ProfileId>,
    ) -> CommitReport {
        let version = state.manager.snapshot_handle().load().version;
        if reaches_runtime {
            Self::notify_runtime(state, version);
        }
        CommitReport {
            snapshot: Arc::new(snapshot),
            version,
            reaches_runtime,
            degradations: Vec::new(),
            receipt: nyanpasu_runtime_values::runtime::CommitReceipt {
                operation_id: operation.map(|id| id.to_string()),
                domain: "profiles".into(),
                source_version: *version.as_ref(),
                runtime: nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Unchanged,
            },
            runtime_degradations: Vec::new(),
            created,
            deferred_candidate: None,
            synced_files: Default::default(),
        }
    }

    /// Persists an already validated, revision-bumped candidate before notifying runtime.
    async fn persist_candidate(
        state: &mut ProfilesActorState,
        expected_version: Version,
        before: &Profiles,
        next: Profiles,
        hints: ProfileCandidateContent,
        subject: CommitSubject,
    ) -> Result<CommitReport, ProfilesError> {
        let (reaches, pass) =
            Self::check_candidate(state, before, &next, &hints, &subject, None).await?;
        let operation = reaches.then(OperationId::generate);
        let mut guard = state.content_lock.write().await;
        let result = state
            .manager
            .replace_if_version(expected_version, next.clone())
            .await;
        if let Err(error) = &result {
            Self::fence_commit_failure(&mut guard, error);
        }
        drop(guard);
        match result {
            Ok(ReplaceIfVersionResult::Replaced) => {
                state.mutations.effects().profiles_committed(
                    Attribution::default(),
                    Self::changed_files(&subject, before, &next),
                );
                Ok(Self::committed_report(
                    state, next, reaches, operation, None,
                ))
            }
            Ok(ReplaceIfVersionResult::Conflict { actual_version }) => Err(pass
                .keep_for(Self::version_conflict(
                    expected_version,
                    actual_version,
                    Vec::new(),
                ))
                .await),
            Err(error) => Err(pass
                .keep_for(Self::commit_failure(error, subject, Vec::new()))
                .await),
        }
    }

    fn fence_commit_failure(
        fence: &mut Option<ProfileRecoveryRequired>,
        error: &ReplaceIfVersionError,
    ) {
        match error {
            ReplaceIfVersionError::ResourceRecovery { .. } => {
                *fence = Some(ProfileRecoveryRequired::Journal);
            }
            ReplaceIfVersionError::PublicationUncertain(_) => {
                *fence = Some(ProfileRecoveryRequired::Catalog);
            }
            _ => {}
        }
    }

    pub(crate) fn recovery_required(error: ProfileRecoveryRequired) -> ProfilesError {
        ProfilesError::Commit {
            uid: None,
            path: None,
            source: CommitAborted::recovery_failed(Box::new(error)),
            cleanup_failures: Vec::new(),
        }
    }

    fn version_conflict(
        expected: Version,
        actual: Version,
        cleanup_failures: Vec<ProfilesError>,
    ) -> ProfilesError {
        ProfilesError::VersionConflict {
            expected: *expected.as_ref(),
            actual: *actual.as_ref(),
            cleanup_failures,
            candidate_snapshot_id: None,
        }
    }

    /// The one place an engine persistence error becomes a profiles error.
    fn commit_failure(
        error: ReplaceIfVersionError,
        (uid, path): CommitSubject,
        cleanup_failures: Vec<ProfilesError>,
    ) -> ProfilesError {
        let source = match error {
            error @ (ReplaceIfVersionError::WriteConfig(_)
            | ReplaceIfVersionError::LocalWrite(_)) => CommitAborted::write_failed(Box::new(error)),
            error @ (ReplaceIfVersionError::ResourceRecovery { .. }
            | ReplaceIfVersionError::PublicationUncertain(_)) => {
                CommitAborted::recovery_failed(Box::new(error))
            }
        };
        ProfilesError::Commit {
            uid,
            path,
            source,
            cleanup_failures,
        }
    }

    /// The profile a change is about, and its file in `candidate`, so a
    /// change that does not commit can name them.
    fn commit_subject(
        affects: &AffectsRule,
        created: Option<&ProfileId>,
        candidate: &Profiles,
    ) -> CommitSubject {
        let uid = match affects {
            AffectsRule::Touched(uid) => Some(uid),
            AffectsRule::CurrentChanged => candidate.current.as_ref(),
            AffectsRule::Never | AffectsRule::GlobalChanged | AffectsRule::Always => created,
        };
        let path = uid
            .and_then(|uid| candidate.items.get(uid))
            .and_then(|item| item.definition.source())
            .map(|source| source.materialized().file.clone());
        (uid.cloned(), path)
    }

    /// The profiles whose file content a commit may have changed or removed:
    /// the one it is about, and every one it removed.
    fn changed_files(
        subject: &CommitSubject,
        before: &Profiles,
        next: &Profiles,
    ) -> Vec<ProfileId> {
        let removed = before
            .items
            .keys()
            .filter(|uid| !next.items.contains_key(*uid));
        subject.0.iter().chain(removed).cloned().collect()
    }

    async fn remember_bindings(
        state: &mut ProfilesActorState,
        snapshot: &Profiles,
    ) -> Option<ProfileDegradation> {
        state
            .bindings
            .remember(snapshot)
            .await
            .err()
            .map(|error| ProfileDegradation {
                phase: ProfileDegradationPhase::Reconcile,
                code: ProfileDegradationCode::MaterializationDeferred,
                message: format!("profile authorization persistence deferred: {error}"),
            })
    }

    async fn reconcile_committed(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        snapshot: &Profiles,
    ) {
        state.index = ProfileDependencyIndex::build(snapshot);
        state.sources.reconcile(snapshot);
        state.jobs_revision += 1;
        if let Err(error) = state
            .jobs
            .reconcile(
                snapshot,
                myself,
                state.jobs_revision,
                state.gate == ProducerGate::Running,
            )
            .await
        {
            tracing::error!(%error, "failed to reconcile profile jobs");
        }
        if state.gate == ProducerGate::Running && state.allow_external_profiles {
            state.external_watchers.reconcile(snapshot, myself);
        }
    }

    async fn start_producers(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
    ) {
        if state.gate != ProducerGate::Held {
            return;
        }
        state.gate = ProducerGate::Running;
        let snapshot = Self::current_state(state);
        Self::reconcile_committed(myself, state, &snapshot).await;
        state.jobs.catch_up(&snapshot).await;
        match state.content_lock.ensure_available().await {
            Err(ProfileRecoveryRequired::Journal) => {
                let _ = myself.cast(ProfilesActorMessage::ReconcileMaterializations);
            }
            Ok(()) if state.allow_external_profiles => {
                Self::catch_up_external_files(myself, state, &snapshot).await;
                Self::retry_bindings(myself, state).await;
            }
            _ => {}
        }
        let actor = myself.clone();
        state.reconcile_task = Some(tokio::spawn(async move {
            let mut ticker = tokio::time::interval(std::time::Duration::from_secs(5 * 60));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            ticker.tick().await;
            loop {
                ticker.tick().await;
                if actor
                    .cast(ProfilesActorMessage::ReconcileMaterializations)
                    .is_err()
                {
                    break;
                }
            }
        }));
    }

    /// Recover changes missed before a watcher attached or while the link was broken.
    async fn catch_up_external_files(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        snapshot: &Profiles,
    ) {
        for (uid, item) in &snapshot.items {
            let Some(source) = item.definition.source() else {
                continue;
            };
            let Some((target, mode)) = source.external() else {
                continue;
            };
            let materialized = source.materialized();
            if mode == ExternalMode::Symlink {
                let file = materialized.file.clone();
                let target = target.clone();
                let fs = state.fs.clone();
                let guard = state.content_lock.write().await;
                if guard.is_some() {
                    return;
                }
                let repair = Self::blocking(tokio::task::spawn_blocking(move || {
                    fs.ensure_symlink(&file, &target)
                }))
                .await;
                match repair {
                    Ok(Ok(repaired)) => {
                        let attached = state.external_watchers.take_initial_check(uid);
                        if !repaired && !attached {
                            continue;
                        }
                    }
                    error => {
                        tracing::warn!(?error, "external link repair deferred");
                        continue;
                    }
                }
            } else if Self::mirror_is_current(state, target, &materialized.file).await {
                continue;
            }
            if myself
                .cast(ProfilesActorMessage::ExternalFileChanged { uid: uid.clone() })
                .is_err()
            {
                break;
            }
        }
    }

    async fn mirror_is_current(
        state: &ProfilesActorState,
        target: &ExternalProfilePath,
        managed: &ManagedProfilePath,
    ) -> bool {
        let Ok(external) = Self::read_external(&state.fs, target).await else {
            return false;
        };
        let fs = Arc::clone(&state.fs);
        let managed = managed.clone();
        let copy = Self::blocking(tokio::task::spawn_blocking(move || fs.read(&managed))).await;
        matches!(copy, Ok(Ok(content)) if content == external)
    }

    /// Downloads and validates on a task the pending entry owns; the file is
    /// written by the commit handler, after its stale-download fence. An
    /// abort settles nothing: whoever aborts has already removed the entry.
    fn spawn_download(
        fetcher: Arc<dyn SubscriptionFetcher>,
        url: url::Url,
        option: RemoteProfileOptions,
        definition: ProfileDefinition,
        context: Option<nyanpasu_jobs::JobContext>,
        settle: impl FnOnce(RefreshOutcome) + Send + 'static,
    ) -> JoinHandle<()> {
        let download = async move {
            let fetch = async {
                tracing::info!(target: "nyanpasu::profile_sync", stage = "download", "Downloading profile");
                let fetched = fetcher
                    .fetch(&url, &option)
                    .await
                    .context(FetchSubscriptionSnafu { url: url.clone() })?;
                Self::validate_fetched_content(&definition, &fetched.content)
                    .context(ProfileContentRejectedSnafu)?;
                tracing::info!(target: "nyanpasu::profile_sync", stage = "validated", "Profile content validated");
                Ok::<_, ProfilesError>(fetched)
            };
            let outcome = match fetch.await {
                Ok(fetched) => RefreshOutcome::Succeeded {
                    subscription: fetched.subscription,
                    suggested_update_interval_minutes: fetched.suggested_update_interval_minutes,
                    content: fetched.content,
                    filename: fetched.filename,
                },
                Err(error) => RefreshOutcome::Failed { error },
            };
            settle(outcome);
        };
        match context {
            Some(context) => context
                .spawn(download)
                .expect("the running sync owns an open child scope"),
            None => tokio::spawn(download),
        }
    }

    fn record_source(
        state: &mut ProfilesActorState,
        uid: &ProfileId,
        origin: SourceOrigin,
        outcome: SourceOutcome,
    ) {
        let versioned = state.manager.snapshot_handle().load();
        state.sources.record(&versioned.state, uid, origin, outcome);
    }

    /// Reads a changed Mirror target and commits its managed copy.
    async fn sync_mirror(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        uid: &ProfileId,
        expected_target: ExternalProfilePath,
        expected_path: ManagedProfilePath,
        definition: ProfileDefinition,
    ) -> SourceOutcome {
        let expected_fingerprint = match Self::fingerprint(uid, &definition) {
            Ok(fingerprint) => fingerprint,
            Err(error) => return SourceOutcome::failed(&error),
        };
        let content = match Self::read_external(&state.fs, &expected_target).await {
            Ok(content) => content,
            Err(error) => return SourceOutcome::failed(&error),
        };
        if let Err(error) = Self::validate_fetched_content(&definition, &content) {
            return SourceOutcome::rejected(
                SourceOutcome::EXTERNAL_SOURCE_REJECTED,
                snafu::Report::from_error(error),
            );
        }

        let versioned = state.manager.snapshot_handle().load();
        let expected_version = versioned.version;
        let before = versioned.state.clone();
        drop(versioned);
        let still_current = before.items.get(uid).is_some_and(|current| {
            current.definition.source().is_some_and(|source| {
                source.external() == Some((&expected_target, ExternalMode::Mirror))
                    && source.reserved_file() == &expected_path
            }) && yaml_serde::to_string(&current.definition)
                .is_ok_and(|fingerprint| fingerprint == expected_fingerprint)
        });
        if !still_current {
            return SourceOutcome::Superseded {
                reason: "external profile definition changed while it was read".into(),
            };
        }
        let mut next = before.clone();
        let item = next
            .items
            .get_mut(uid)
            .expect("fenced external profile remains in the candidate snapshot");
        let Some(ProfileSource::Local {
            binding: LocalBinding::External { materialized, .. },
        }) = item.definition.source_mut()
        else {
            return SourceOutcome::Superseded {
                reason: "external profile definition changed while it was read".into(),
            };
        };
        materialized.updated_at = Some(jiff::Timestamp::now());
        match Self::commit_file_first(
            myself,
            state,
            expected_version,
            before,
            next,
            AffectsRule::Touched(uid.clone()),
            expected_path,
            content,
            Some(uid.clone()),
        )
        .await
        {
            Ok(report) => committed_receipt(&report),
            Err(error) => SourceOutcome::refused(SourceOutcome::EXTERNAL_SOURCE_REJECTED, &error),
        }
    }

    /// Fences a finished download against the live definition and commits it.
    async fn conclude_refresh(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        uid: &ProfileId,
        url: url::Url,
        definition_fingerprint: String,
        outcome: RefreshOutcome,
        origin: RefreshOrigin,
    ) -> RefreshConclusion {
        let versioned = state.manager.snapshot_handle().load();
        let expected_version = versioned.version;
        let before = versioned.state.clone();
        drop(versioned);
        let changed = || {
            RefreshConclusion::Superseded(
                ProfileChangedDuringRefreshSnafu { uid: uid.clone() }.build(),
            )
        };
        let Some(current) = before.items.get(uid) else {
            return RefreshConclusion::Superseded(
                ProfileDeletedDuringRefreshSnafu { uid: uid.clone() }.build(),
            );
        };
        let current_fingerprint = match Self::fingerprint(uid, &current.definition) {
            Ok(fingerprint) => fingerprint,
            Err(error) => return RefreshConclusion::Failed(error),
        };
        let path = match current.definition.source() {
            Some(ProfileSource::Remote {
                url: current_url,
                materialized,
                ..
            }) if current_fingerprint == definition_fingerprint && *current_url == url => {
                materialized.file.clone()
            }
            _ => return changed(),
        };
        // Fenced first: a download that failed for a definition that no
        // longer exists says nothing about the current one.
        let (subscription, content, filename) = match outcome {
            RefreshOutcome::Failed { error } => return RefreshConclusion::Failed(error),
            RefreshOutcome::Succeeded {
                subscription,
                suggested_update_interval_minutes: _,
                content,
                filename,
            } => (subscription, content, filename),
        };
        if let Err(error) = Self::validate_fetched_content(&current.definition, &content) {
            return RefreshConclusion::Superseded(ProfileContentRejectedSnafu.into_error(error));
        }
        let mut next = before.clone();
        let item = next
            .items
            .get_mut(uid)
            .expect("fenced profile remains in the candidate snapshot");
        if let Some(name) = synced_name(item.metadata.custom_name, &filename) {
            item.metadata.name = name;
        }
        let Some(ProfileSource::Remote {
            materialized,
            subscription: slot,
            ..
        }) = item.definition.source_mut()
        else {
            return changed();
        };
        materialized.updated_at = Some(jiff::Timestamp::now());
        *slot = subscription;
        // Manual/scheduled refresh never adopts server interval suggestions;
        // import applies them only on first commit.
        match Self::commit_file_first(
            myself,
            state,
            expected_version,
            before,
            next,
            AffectsRule::Touched(uid.clone()),
            path,
            content,
            // A scheduled refresh can fail the same way on every tick; one a
            // user asked for keeps its own candidate for the dialog it shows.
            (origin == RefreshOrigin::Scheduled).then(|| uid.clone()),
        )
        .await
        {
            Ok(report) => RefreshConclusion::Committed(report),
            Err(error) => RefreshConclusion::Rejected(error),
        }
    }

    /// Whether `definition` points an existing subscription at another link.
    fn changes_link(
        state: &ProfilesActorState,
        uid: &ProfileId,
        definition: &ProfileDefinition,
    ) -> bool {
        let snapshot = state.manager.snapshot_handle().load();
        let previous = snapshot
            .state
            .items
            .get(uid)
            .and_then(|item| item.definition.source());
        matches!(
            (previous, definition.source()),
            (
                Some(ProfileSource::Remote { url: previous, .. }),
                Some(ProfileSource::Remote { url: next, .. }),
            ) if previous != next
        )
    }

    /// The fingerprint of what a user edits. A refresh of the old link that
    /// finishes meanwhile changes only the download's own fields.
    fn edit_fingerprint(
        uid: &ProfileId,
        definition: &ProfileDefinition,
    ) -> Result<String, ProfilesError> {
        let mut definition = definition.clone();
        if let Some(source) = definition.source_mut() {
            source.materialized_mut().updated_at = None;
            if let ProfileSource::Remote { subscription, .. } = source {
                *subscription = SubscriptionInfo::default();
            }
        }
        Self::fingerprint(uid, &definition)
    }

    /// Downloads the new link first; the saved link and file stay until it
    /// succeeds.
    fn start_link_change(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        uid: ProfileId,
        definition: ProfileDefinition,
        reply: RpcReplyPort<Result<CommitReport, ProfilesError>>,
    ) {
        let current = Self::current_state(state);
        let base_fingerprint = match current
            .items
            .get(&uid)
            .ok_or_else(|| ProfileNotFoundSnafu { uid: uid.clone() }.build())
            .and_then(|item| Self::edit_fingerprint(&uid, &item.definition))
        {
            Ok(fingerprint) => fingerprint,
            Err(error) => {
                let _ = reply.send(Err(error));
                return;
            }
        };
        let Some(ProfileSource::Remote { url, option, .. }) = definition.source() else {
            let _ = reply.send(NotARemoteProfileSnafu { uid }.fail());
            return;
        };
        let token = ImportOperationToken(state.next_import_token);
        state.next_import_token = state.next_import_token.wrapping_add(1).max(1);
        let actor = myself.clone();
        let task = Self::spawn_download(
            Arc::clone(&state.fetcher),
            url.clone(),
            option.clone(),
            definition.clone(),
            None,
            move |outcome| {
                let _ = actor.cast(ProfilesActorMessage::CommitLinkChange { token, outcome });
            },
        );
        state.pending_link_changes.insert(
            token,
            PendingLinkChange {
                uid,
                definition,
                base_fingerprint,
                reply,
                task,
            },
        );
    }

    /// Commits the new link with what it downloaded, unless the profile was
    /// edited meanwhile.
    async fn conclude_link_change(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        uid: &ProfileId,
        mut definition: ProfileDefinition,
        base_fingerprint: String,
        outcome: RefreshOutcome,
    ) -> Result<CommitReport, ProfilesError> {
        let versioned = state.manager.snapshot_handle().load();
        let expected_version = versioned.version;
        let before = versioned.state.clone();
        drop(versioned);
        let Some(current) = before.items.get(uid) else {
            return ProfileDeletedDuringRefreshSnafu { uid: uid.clone() }.fail();
        };
        ensure!(
            Self::edit_fingerprint(uid, &current.definition)? == base_fingerprint,
            ProfileChangedDuringRefreshSnafu { uid: uid.clone() }
        );
        let (subscription, content, filename) = match outcome {
            RefreshOutcome::Failed { error } => return Err(error),
            RefreshOutcome::Succeeded {
                subscription,
                suggested_update_interval_minutes: _,
                content,
                filename,
            } => (subscription, content, filename),
        };
        let ext = Self::canonical_extension(&definition);
        let canonical = ManagedProfilePath::new(format!("{uid}.{ext}"))
            .expect("uid-derived path is always a valid managed path");
        let cleanup_path = current
            .definition
            .source()
            .map(|source| source.materialized().file.clone())
            .filter(|old| *old != canonical);
        if let Some(source) = definition.source_mut() {
            let materialized = source.materialized_mut();
            materialized.file = canonical.clone();
            materialized.updated_at = Some(jiff::Timestamp::now());
            if let ProfileSource::Remote {
                subscription: slot, ..
            } = source
            {
                *slot = subscription;
            }
        }
        let mut next = before.clone();
        let item = next
            .items
            .get_mut(uid)
            .expect("fenced profile remains in the candidate snapshot");
        if let Some(name) = synced_name(item.metadata.custom_name, &filename) {
            item.metadata.name = name;
        }
        item.set_definition(definition);
        Self::commit_with_resources(
            myself,
            state,
            expected_version,
            &before,
            next,
            AffectsRule::Touched(uid.clone()),
            Some(FileResource::content(canonical, content)),
            cleanup_path,
            None,
            None,
        )
        .await
    }

    async fn run_state_write<F>(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        mutate: F,
    ) -> Result<CommitReport, ProfilesError>
    where
        F: FnOnce(&mut Profiles) -> Result<AffectsRule, ProfilesError>,
    {
        let before = state.manager.snapshot_handle().load();
        let mut next = before.state.clone();
        let affects = mutate(&mut next)?;
        let candidate =
            Self::prepare_candidate(&before.state, next, state.allow_external_profiles)?;
        let subject = Self::commit_subject(&affects, None, &candidate);
        let hints = Self::candidate_content(&affects, &candidate);
        let mut report = Self::persist_candidate(
            state,
            before.version,
            &before.state,
            candidate,
            hints,
            subject,
        )
        .await?;
        Self::reconcile_committed(myself, state, &report.snapshot).await;
        report
            .degradations
            .extend(Self::remember_bindings(state, &report.snapshot).await);
        Ok(report)
    }

    fn stage_managed_files(
        candidate: &Profiles,
        staged: &mut BTreeMap<String, String>,
        hints: &mut ProfileCandidateContent,
    ) -> Vec<ProfileId> {
        let mut synced_profiles = Vec::new();
        for (uid, item) in &candidate.items {
            let Some(ProfileSource::Local {
                binding: LocalBinding::Managed { materialized },
            }) = item.definition.source()
            else {
                continue;
            };
            let path = &materialized.file;
            if let Some(content) = staged.remove(path.as_str()) {
                hints.staged_content.insert(path.to_string(), content);
                hints.touched.push(path.clone());
                synced_profiles.push(uid.clone());
            }
        }

        synced_profiles
    }

    // A disconnected volume is not a catalog error. Only the private ledger
    // retains the grant until reconciliation can materialize the file again.
    async fn resolve_available(
        state: &ProfilesActorState,
        before: &Profiles,
        next: &mut Profiles,
        restore: bool,
    ) -> bool {
        let mut recovered = false;
        for (uid, item) in &mut next.items {
            let Some(source) = item.definition.source_mut() else {
                continue;
            };
            let Some((target, mode)) = source.external() else {
                continue;
            };
            if !restore
                && before
                    .items
                    .get(uid)
                    .and_then(|item| item.definition.source())
                    .is_some_and(|old| {
                        old.external() == Some((target, mode))
                            && old.reserved_file() == source.reserved_file()
                    })
            {
                continue;
            }
            if state.allow_external_profiles
                && target.as_path().is_absolute()
                && Self::read_external(&state.fs, target).await.is_ok()
            {
                recovered = true;
            } else if let ProfileSource::Local {
                binding:
                    LocalBinding::External {
                        bound,
                        materialized,
                    },
            } = source
            {
                bound.value.local = None;
                materialized.updated_at = None;
            }
        }
        recovered
    }

    async fn validate_sync(
        state: &ProfilesActorState,
        next: Profiles,
        expected: Version,
        files: crate::sync::ports::ProfileFiles,
    ) -> Result<(), ProfilesError> {
        let before = state.manager.snapshot_handle().load();
        if expected != before.version {
            return Err(Self::version_conflict(expected, before.version, Vec::new()));
        }
        state
            .content_lock
            .ensure_available()
            .await
            .map_err(Self::recovery_required)?;
        let mut next = next;
        if state.allow_external_profiles && state.bindings.reconnect(&mut next) {
            Self::resolve_available(state, &before.state, &mut next, false).await;
        }
        let mut candidate =
            Self::prepare_candidate(&before.state, next, state.allow_external_profiles)?;
        let mut hints = ProfileCandidateContent::default();
        let mut staged = files.arriving;
        Self::stage_managed_files(&candidate, &mut staged, &mut hints);
        Self::external_changes(state, &before.state, &mut candidate, &mut hints, false).await?;
        // Use the same read-only file plan as commit, including inactive entries.
        Self::synced_resources(
            state,
            &before.state,
            &candidate,
            files.scanned,
            hints.staged_content.clone(),
        )
        .await?;
        let subject = Self::commit_subject(&AffectsRule::Always, None, &candidate);
        let _ =
            Self::check_candidate(state, &before.state, &candidate, &hints, &subject, None).await?;
        Ok(())
    }

    async fn restore_profiles(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        expected: Version,
        next: Profiles,
        files: crate::sync::ports::ProfileFiles,
    ) -> Result<CommitReport, ProfilesError> {
        let before = state.manager.snapshot_handle().load();
        if expected != before.version {
            return Err(Self::version_conflict(expected, before.version, Vec::new()));
        }
        let mut available = next.clone();
        Self::resolve_available(state, &before.state, &mut available, true).await;
        if available.current.is_some()
            && available
                .external_profiles_in_graph(None)
                .iter()
                .any(|uid| {
                    available.items[uid]
                        .definition
                        .source()
                        .is_some_and(ProfileSource::inactive)
                })
        {
            available.current = None;
        }
        let mut report = Self::commit_with_resources(
            myself,
            state,
            expected,
            &before.state,
            available,
            AffectsRule::Always,
            Some(FileResource::Synced {
                restore: true,
                staged: files.arriving,
                scanned: files.scanned,
                attribution: Attribution::default(),
            }),
            None,
            None,
            None,
        )
        .await?;
        if state.allow_external_profiles {
            report
                .degradations
                .extend(Self::remember_bindings(state, &next).await);
        }
        Ok(report)
    }

    async fn retry_bindings(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
    ) {
        let before = state.manager.snapshot_handle().load();
        if !before.state.items.values().any(|item| {
            item.definition
                .source()
                .is_some_and(ProfileSource::inactive)
        }) {
            return;
        }
        let mut next = before.state.clone();
        if state.bindings.reconnect(&mut next)
            && Self::resolve_available(state, &before.state, &mut next, false).await
            && let Err(error) = Self::commit_with_resources(
                myself,
                state,
                before.version,
                &before.state,
                next,
                AffectsRule::Always,
                Some(FileResource::Synced {
                    restore: false,
                    staged: Default::default(),
                    scanned: Default::default(),
                    attribution: Attribution::default(),
                }),
                None,
                None,
                None,
            )
            .await
        {
            tracing::warn!(%error,"external profile remains unavailable");
        }
    }

    async fn replace(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        next: Profiles,
        expected: Option<Version>,
        staged: BTreeMap<String, String>,
        scanned: BTreeMap<String, ObjectId>,
        attribution: Attribution,
    ) -> Result<CommitReport, ProfilesError> {
        let mut next = next;
        if expected.is_some()
            && state.allow_external_profiles
            && state.bindings.reconnect(&mut next)
        {
            Self::resolve_available(
                state,
                &state.manager.snapshot_handle().load().state,
                &mut next,
                false,
            )
            .await;
        }
        let replace = move |profiles: &mut Profiles| {
            profiles.current = next.current;
            profiles.global_transforms = next.global_transforms;
            profiles.valid = next.valid;
            profiles.folders = next.folders;
            profiles.proxy_group_layouts = next.proxy_group_layouts;
            profiles.items = next.items;
            Ok(AffectsRule::Always)
        };
        let Some(expected) = expected else {
            return Self::run_state_write(myself, state, replace).await;
        };
        let before = state.manager.snapshot_handle().load();
        if expected != before.version {
            return Err(Self::version_conflict(expected, before.version, Vec::new()));
        }
        let mut candidate = before.state.clone();
        let affects = replace(&mut candidate)?;
        Self::commit_with_resources(
            myself,
            state,
            expected,
            &before.state,
            candidate,
            affects,
            Some(FileResource::Synced {
                restore: false,
                staged,
                scanned,
                attribution,
            }),
            None,
            None,
            None,
        )
        .await
    }

    /// Awaits a blocking task. A panic in it is resumed, never turned into an
    /// error; the join only fails otherwise when the runtime cancelled the task.
    async fn blocking<T>(task: JoinHandle<T>) -> Result<T, ProfilesError> {
        match task.await {
            Ok(value) => Ok(value),
            Err(error) => match error.try_into_panic() {
                Ok(panic) => std::panic::resume_unwind(panic),
                Err(error) => Err(BlockingTaskCancelledSnafu.into_error(error)),
            },
        }
    }

    async fn materialization_call<T, F>(
        materialization: &Arc<dyn ProfileMaterializationPort>,
        operation: MaterializationOperation,
        call: F,
    ) -> Result<T, ProfilesError>
    where
        T: Send + 'static,
        F: FnOnce(&dyn ProfileMaterializationPort) -> Result<T, ProfileFileError> + Send + 'static,
    {
        let materialization = Arc::clone(materialization);
        Self::blocking(tokio::task::spawn_blocking(move || {
            call(materialization.as_ref())
        }))
        .await?
        .map_err(|source| ProfilesError::Materialization {
            operation,
            source,
            candidate_snapshot_id: None,
        })
    }

    async fn read_external(
        fs: &Arc<dyn ProfileFsPort>,
        target: &ExternalProfilePath,
    ) -> Result<String, ProfilesError> {
        let fs = Arc::clone(fs);
        let read_target = target.clone();
        Self::blocking(tokio::task::spawn_blocking(move || {
            fs.read_external(&read_target)
        }))
        .await?
        .context(ReadExternalProfileSnafu {
            target: target.clone(),
        })
    }

    fn fingerprint(
        uid: &ProfileId,
        definition: &ProfileDefinition,
    ) -> Result<String, ProfilesError> {
        yaml_serde::to_string(definition).context(FingerprintDefinitionSnafu { uid: uid.clone() })
    }

    async fn change_binding(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        review: nyanpasu_config::profile::BindingReview,
        takeover: Option<ExternalProfilePath>,
    ) -> Result<CommitReport, ProfilesError> {
        let before = state.manager.snapshot_handle().load();
        let uid = review.uid;
        let mut candidate = before.state.clone();
        let Some(ProfileSource::Local { binding }) = candidate
            .items
            .get_mut(&uid)
            .and_then(|item| item.definition.source_mut())
        else {
            return Err(ProfilesError::ProfileFileNotWritable { uid });
        };
        let (
            LocalBinding::External {
                bound,
                materialized,
            },
            LocalBinding::External {
                bound: seen,
                materialized: slot,
            },
        ) = (&mut *binding, review.binding)
        else {
            return Err(ProfilesError::ProfileFileNotWritable { uid });
        };
        if review.revision != before.state.revision()
            || *bound != seen
            || materialized.file != slot.file
        {
            return Err(Self::version_conflict(
                Version::new(review.revision),
                Version::new(before.state.revision()),
                Vec::new(),
            ));
        }
        if !state.allow_external_profiles {
            return ValidationFailedSnafu {
                errors: vec![ProfileValidationError::ExternalProfileDisabled { profile: uid }],
            }
            .fail();
        }
        let path = materialized.file.clone();
        let resource = match (takeover, bound.value.local.as_ref()) {
            (Some(target), None) if target.as_path().is_absolute() => {
                bound.machine_id = Some(state.bindings.machine.id.clone());
                bound.value.local = Some(target);
                materialized.updated_at = None;
                Self::resource_for_definition(state, &uid, &candidate.items[&uid].definition, None)
                    .await?
            }
            (None, Some(target))
                if bound.machine_id.as_ref() == Some(&state.bindings.machine.id) =>
            {
                let content = Self::read_external(&state.fs, target).await?;
                *binding = LocalBinding::Managed {
                    materialized: materialized.clone(),
                };
                Some(FileResource::content(path, content))
            }
            _ => return Err(ProfilesError::ProfileFileNotWritable { uid }),
        };
        Self::commit_with_resources(
            myself,
            state,
            before.version,
            &before.state,
            candidate,
            AffectsRule::Touched(uid),
            resource,
            None,
            None,
            None,
        )
        .await
    }

    async fn resource_for_definition(
        state: &ProfilesActorState,
        uid: &ProfileId,
        definition: &ProfileDefinition,
        initial_file: Option<String>,
    ) -> Result<Option<FileResource>, ProfilesError> {
        let Some(source) = definition.source() else {
            return Ok(None);
        };
        if !state.allow_external_profiles
            && matches!(
                source,
                ProfileSource::Local {
                    binding: LocalBinding::External { .. }
                }
            )
        {
            return ValidationFailedSnafu {
                errors: vec![ProfileValidationError::ExternalProfileDisabled {
                    profile: uid.clone(),
                }],
            }
            .fail();
        }
        let resource = match source {
            ProfileSource::Local {
                binding: LocalBinding::Managed { .. },
            } => MaterializationResource::File {
                content: initial_file.unwrap_or_default(),
            },
            ProfileSource::Local {
                binding: LocalBinding::External { .. },
            } => {
                let Some((target, mode)) = source
                    .external()
                    .filter(|(target, _)| target.as_path().is_absolute())
                else {
                    return Err(ProfilesError::ProfileFileNotWritable { uid: uid.clone() });
                };
                match mode {
                    ExternalMode::Symlink => MaterializationResource::Symlink {
                        target: target.clone(),
                    },
                    ExternalMode::Mirror => {
                        let content = Self::read_external(&state.fs, target).await?;
                        Self::validate_fetched_content(definition, &content)
                            .context(ProfileContentRejectedSnafu)?;
                        MaterializationResource::File { content }
                    }
                }
            }
            ProfileSource::Remote { .. } => MaterializationResource::File {
                // Direct Add of a remote source still stages an empty file.
                // Remote *import* never uses this path: it fetch-before-commits
                // real bytes through ImportRemote / CommitImported.
                content: String::new(),
            },
        };
        let path = source.materialized().file.clone();
        Ok(Some(FileResource::Single(path, resource)))
    }

    pub(crate) fn remote_import_definition(
        url: url::Url,
        transform: Option<TransformKind>,
        option: RemoteProfileOptions,
        file: ManagedProfilePath,
        subscription: SubscriptionInfo,
        updated_at: Option<jiff::Timestamp>,
    ) -> ProfileDefinition {
        let source = ProfileSource::Remote {
            materialized: MaterializedFile { file, updated_at },
            url,
            option,
            subscription,
        };
        match transform {
            None => ProfileDefinition::Config {
                config: ConfigDefinition::File(FileConfig {
                    source,
                    transforms: vec![],
                }),
            },
            Some(TransformKind::Overlay) => ProfileDefinition::Transform {
                transform: TransformDefinition::Overlay(OverlayTransform { source }),
            },
            Some(TransformKind::Script { runtime }) => ProfileDefinition::Transform {
                transform: TransformDefinition::Script(ScriptTransform {
                    source,
                    runtime,
                    options: Default::default(),
                }),
            },
        }
    }

    /// Validate URL/options against the live document without writing state/files.
    fn validate_import_request(
        before: &Profiles,
        metadata: &ProfileMetadata,
        url: url::Url,
        transform: Option<TransformKind>,
        option: RemoteProfileOptions,
        folder: Option<&FolderId>,
    ) -> Result<(), ProfilesError> {
        let definition = Self::remote_import_definition(
            url,
            transform,
            option,
            ManagedProfilePath::new("pending.yaml").expect("static managed path is valid"),
            SubscriptionInfo::default(),
            None,
        );
        let uid = Self::generate_uid(&definition, before);
        let mut next = before.clone();
        let mut definition = definition;
        let ext = Self::canonical_extension(&definition);
        if let Some(source) = definition.source_mut() {
            source.materialized_mut().file = ManagedProfilePath::new(format!("{uid}.{ext}"))
                .expect("uid-derived path is always a valid managed path");
        }
        let collision = uid.clone();
        ensure!(
            next.append_item(ProfileItem {
                uid: uid.clone(),
                metadata: metadata.clone(),
                definition,
            }),
            ProfileIdCollisionSnafu { uid: collision }
        );
        Self::join_folder(&mut next, &uid, folder)?;
        if let Err(errors) = next.validate() {
            return ValidationFailedSnafu { errors }.fail();
        }
        Ok(())
    }

    async fn finish_cleanup(
        state: &ProfilesActorState,
        cleanup: PreparedCleanup,
        snapshot: &Profiles,
    ) -> Vec<ProfileDegradation> {
        let _guard = state.content_lock.write().await;
        let retry = cleanup.clone();
        if let Err(error) = Self::materialization_call(
            &state.materialization,
            MaterializationOperation::ActivateCleanup,
            move |port| port.activate_cleanup(&cleanup),
        )
        .await
        {
            return vec![ProfileDegradation {
                phase: ProfileDegradationPhase::Cleanup,
                code: ProfileDegradationCode::CleanupDeferred,
                message: format!("profile cleanup activation deferred: {}", error.report()),
            }];
        }
        let profiles = snapshot.clone();
        if let Err(error) = Self::materialization_call(
            &state.materialization,
            MaterializationOperation::RetryCleanup,
            move |port| port.retry_cleanup(&retry, &profiles),
        )
        .await
        {
            return vec![ProfileDegradation {
                phase: ProfileDegradationPhase::Cleanup,
                code: ProfileDegradationCode::CleanupDeferred,
                message: format!("profile cleanup retry deferred: {}", error.report()),
            }];
        }
        Vec::new()
    }

    fn candidate_content(affects: &AffectsRule, candidate: &Profiles) -> ProfileCandidateContent {
        let mut hints = ProfileCandidateContent::default();
        if let AffectsRule::Touched(uid) = affects {
            if let Some(source) = candidate
                .items
                .get(uid)
                .and_then(|item| item.definition.source())
            {
                hints.touched.push(source.materialized().file.clone());
            }
        }
        hints
    }

    /// Plan local file operations separately from the managed bytes in a vault.
    async fn external_changes(
        state: &ProfilesActorState,
        before: &Profiles,
        candidate: &mut Profiles,
        hints: &mut ProfileCandidateContent,
        restore: bool,
    ) -> Result<FileChanges, ProfilesError> {
        let mut changes = FileChanges::default();
        let active = candidate.active_materialized_slots();
        for item in before.items.values() {
            let Some(source) = item
                .definition
                .source()
                .filter(|source| source.external().is_some() || source.is_remote())
            else {
                continue;
            };
            if !active.contains(&source.reserved_file().slot_key()) {
                changes.cleanups.push(source.reserved_file().clone());
            }
        }
        for (uid, item) in &mut candidate.items {
            let Some(source) = item
                .definition
                .source_mut()
                .filter(|source| source.is_remote())
            else {
                continue;
            };
            let path = source.reserved_file();
            let previous = before
                .items
                .get(uid)
                .and_then(|item| item.definition.source());
            if source.continues_remote(previous) {
                let fs = state.fs.clone();
                let file = path.clone();
                if Self::blocking(tokio::task::spawn_blocking(move || {
                    Self::ensure_no_symlink_chain(fs.as_ref(), &file).is_ok()
                        && fs
                            .read(&file)
                            .is_ok_and(|content| !content.trim().is_empty())
                }))
                .await?
                {
                    continue;
                }
            }
            // Mask the old file during candidate checks and replace the leaf itself.
            hints.touched.push(path.clone());
            hints.staged_content.insert(path.to_string(), String::new());
            changes.writes.push((
                path.clone(),
                MaterializationResource::File {
                    content: String::new(),
                },
            ));
            source.materialized_mut().updated_at = None;
        }
        if restore {
            nyanpasu_config::sync::restore::select_restored_profile(candidate, None);
        }
        for (uid, item) in &candidate.items {
            let Some(source) = item.definition.source() else {
                continue;
            };
            let path = source.reserved_file();
            let Some((target, mode)) = source.external() else {
                continue;
            };
            if !restore
                && before
                    .items
                    .get(uid)
                    .and_then(|item| item.definition.source())
                    .is_some_and(|prev| {
                        prev.reserved_file() == path && prev.external() == source.external()
                    })
            {
                continue;
            }
            hints.touched.push(path.clone());
            let resource = if mode == ExternalMode::Symlink
                && !Self::current_closure(candidate).contains(uid)
            {
                MaterializationResource::Symlink {
                    target: target.clone(),
                }
            } else {
                let content = Self::read_external(&state.fs, target).await?;
                Self::validate_fetched_content(&item.definition, &content)
                    .context(ProfileContentRejectedSnafu)?;
                hints
                    .staged_content
                    .insert(path.to_string(), content.clone());
                match mode {
                    ExternalMode::Symlink => MaterializationResource::Symlink {
                        target: target.clone(),
                    },
                    ExternalMode::Mirror => MaterializationResource::File { content },
                }
            };
            changes.writes.push((path.clone(), resource));
        }
        Ok(changes)
    }

    async fn synced_resources(
        state: &ProfilesActorState,
        before: &Profiles,
        candidate: &Profiles,
        scanned: BTreeMap<String, ObjectId>,
        mut staged: BTreeMap<String, String>,
    ) -> Result<FileChanges, ProfilesError> {
        enum Change {
            Depart { cleanup: bool },
            Retain,
            Transfer,
            Arrive,
        }
        let old = portable_profile_files(before);
        let holders: HashMap<_, _> = candidate
            .items
            .iter()
            .filter_map(|(uid, item)| {
                let source = item.definition.source()?;
                Some((&source.materialized().file, (uid, source)))
            })
            .collect();
        let mut changes = Vec::new();
        for (uid, item) in &before.items {
            let Some(source) = item
                .definition
                .source()
                .filter(|s| s.portable_file().is_some())
            else {
                continue;
            };
            let path = &source.materialized().file;
            let change = match holders.get(path) {
                Some((next, source)) if source.portable_file().is_some() => {
                    if *next == uid {
                        if !staged.contains_key(path.as_str()) {
                            continue;
                        }
                        Change::Retain
                    } else {
                        Change::Transfer
                    }
                }
                holder => Change::Depart {
                    cleanup: holder.is_none_or(|(_, source)| source.inactive()),
                },
            };
            changes.push((uid.clone(), path.clone(), change));
        }
        for (path, (uid, source)) in holders {
            if source.portable_file().is_some() && !old.contains(path.as_str()) {
                changes.push((uid.clone(), path.clone(), Change::Arrive));
            }
        }
        let version = state.manager.snapshot_handle().load().version;
        let fs = state.fs.clone();
        Self::blocking(tokio::task::spawn_blocking(move || {
            let mut resources = FileChanges::default();
            for (uid, path, change) in changes {
                if matches!(change, Change::Arrive) && !staged.contains_key(path.as_str()) {
                    return Err(ProfilesError::ProfileFileMissing {
                        uid,
                        path: (&path).into(),
                    });
                }
                if matches!(change, Change::Retain) {
                    Self::ensure_no_symlink_chain(fs.as_ref(), &path).map_err(|source| {
                        ProfilesError::Materialization {
                            operation: MaterializationOperation::PrepareFileFirst,
                            source,
                            candidate_snapshot_id: None,
                        }
                    })?;
                }
                // Arrivals replace a slot and must never follow a former external link.
                if matches!(change, Change::Arrive) {
                    let content = staged
                        .remove(path.as_str())
                        .expect("arrival requires staged bytes");
                    resources
                        .writes
                        .push((path, MaterializationResource::File { content }));
                    continue;
                }
                let current = match fs.read(&path) {
                    Ok(text) => Some(text),
                    Err(ProfileFileError::ReadFile { source, .. })
                        if source.kind() == std::io::ErrorKind::NotFound =>
                    {
                        None
                    }
                    Err(ProfileFileError::ReadFile { source, .. })
                        if matches!(change, Change::Retain)
                            && source.kind() == std::io::ErrorKind::InvalidData =>
                    {
                        return Err(Self::version_conflict(version, version, Vec::new()));
                    }
                    Err(source) => return Err(ProfilesError::ReadProfileFile { uid, source }),
                };
                if !matches!(change, Change::Arrive) {
                    let actual = current.as_ref().map(|text| {
                        let bytes = canonical_text(text.as_bytes()).expect("String is UTF-8");
                        ObjectId::of(&bytes)
                    });
                    if actual.as_ref() != scanned.get(path.as_str()) {
                        return Err(Self::version_conflict(version, version, Vec::new()));
                    }
                }
                match change {
                    Change::Depart { cleanup } => {
                        if cleanup && current.is_some() {
                            resources.cleanups.push(path);
                        }
                        continue;
                    }
                    Change::Transfer
                        if current.is_some() && !staged.contains_key(path.as_str()) =>
                    {
                        continue;
                    }
                    Change::Retain | Change::Transfer | Change::Arrive => {}
                }
                let content = staged.remove(path.as_str()).ok_or_else(|| {
                    ProfilesError::ProfileFileMissing {
                        uid,
                        path: (&path).into(),
                    }
                })?;
                resources
                    .writes
                    .push((path, MaterializationResource::File { content }));
            }
            Ok(resources)
        }))
        .await?
    }

    fn cancel_cleanups(
        port: &dyn ProfileMaterializationPort,
        cleanups: &[PreparedCleanup],
    ) -> Result<(), ProfileFileError> {
        let mut result = Ok(());
        for cleanup in cleanups {
            result = result.and(port.cancel_cleanup(cleanup));
        }
        result
    }

    fn compensate_files(
        port: &dyn ProfileMaterializationPort,
        prepared: &[PreparedMaterialization],
    ) -> Result<(), ProfileFileError> {
        let mut result = Ok(());
        for file in prepared.iter().rev() {
            result = result.and(port.compensate(file));
        }
        result
    }

    async fn checked_content(
        state: &ProfilesActorState,
        candidate: &Profiles,
        path: &ManagedProfilePath,
        resource: &MaterializationResource,
    ) -> Result<Option<String>, ProfilesError> {
        let target = match resource {
            MaterializationResource::File { content } => return Ok(Some(content.clone())),
            MaterializationResource::Symlink { target } => target,
        };
        let is_read = Self::current_closure(candidate).iter().any(|uid| {
            candidate
                .items
                .get(uid)
                .and_then(|item| item.definition.source())
                .is_some_and(|source| source.materialized().file == *path)
        });
        if !is_read {
            return Ok(None);
        }
        Self::read_external(&state.fs, target).await.map(Some)
    }

    async fn prepare_changes(
        materialization: &Arc<dyn ProfileMaterializationPort>,
        changes: FileChanges,
        revision: u64,
    ) -> Result<PreparedChanges, ProfilesError> {
        let prepared = if changes.writes.is_empty() {
            Vec::new()
        } else {
            Self::materialization_call(
                materialization,
                MaterializationOperation::PrepareFileFirst,
                move |port| {
                    let mut prepared = Vec::new();
                    for (path, resource) in changes.writes {
                        match port.prepare_file_first(&path, resource, revision) {
                            Ok(file) => prepared.push(file),
                            Err(error) => {
                                Self::compensate_files(port, &prepared)?;
                                return Err(error);
                            }
                        }
                    }
                    Ok(prepared)
                },
            )
            .await?
        };
        let mut cleanups = Vec::new();
        for path in changes.cleanups {
            match Self::materialization_call(
                materialization,
                MaterializationOperation::PrepareCleanup,
                move |port| port.prepare_cleanup(&path, revision),
            )
            .await
            {
                Ok(cleanup) => cleanups.push(cleanup),
                Err(error) => {
                    let recovered = Self::materialization_call(
                        materialization,
                        MaterializationOperation::Compensate,
                        move |port| {
                            Self::compensate_files(port, &prepared)
                                .and(Self::cancel_cleanups(port, &cleanups))
                        },
                    )
                    .await;
                    return Err(recovered.err().unwrap_or(error));
                }
            }
        }
        Ok(PreparedChanges {
            writes: prepared,
            cleanups,
        })
    }

    async fn discard_prepared(
        materialization: &Arc<dyn ProfileMaterializationPort>,
        prepared: PreparedChanges,
    ) -> Vec<ProfilesError> {
        let mut failures = Vec::new();
        if !prepared.writes.is_empty() {
            let compensated = Self::materialization_call(
                materialization,
                MaterializationOperation::Compensate,
                move |port| Self::compensate_files(port, &prepared.writes),
            )
            .await;
            failures.extend(compensated.err());
        }
        for cleanup in prepared.cleanups {
            let cancelled = Self::materialization_call(
                materialization,
                MaterializationOperation::CancelCleanup,
                move |port| port.cancel_cleanup(&cleanup),
            )
            .await;
            failures.extend(cancelled.err());
        }
        failures
    }

    async fn commit_prepared(
        manager: &mut PersistentStateManager<Profiles, ProfilesFormat>,
        materialization: &Arc<dyn ProfileMaterializationPort>,
        expected_version: Version,
        candidate: Profiles,
        subject: &CommitSubject,
        prepared: PreparedChanges,
        fence: &mut Option<ProfileRecoveryRequired>,
    ) -> Result<PreparedChanges, ProfilesError> {
        let write_port = Arc::clone(materialization);
        let write_resource = prepared.writes.clone();
        let recover_port = Arc::clone(materialization);
        let recover_resource = prepared.writes.clone();
        let recover_cleanups = prepared.cleanups.clone();
        // nyanpasu-core's local write and recovery steps return anyhow; the typed
        // port error is kept as their source and shows in the abort's detail.
        let write = move || async move {
            tokio::task::spawn_blocking(move || {
                for prepared in write_resource {
                    write_port.promote(&prepared)?;
                }
                anyhow::Ok(())
            })
            .await
            .map_err(|error| match error.try_into_panic() {
                Ok(panic) => std::panic::resume_unwind(panic),
                Err(error) => error,
            })?
        };
        let recover = move || async move {
            tokio::task::spawn_blocking(move || {
                let resource = Self::compensate_files(recover_port.as_ref(), &recover_resource);
                let cleanup = Self::cancel_cleanups(recover_port.as_ref(), &recover_cleanups);
                match (resource, cleanup) {
                    (Ok(_), Ok(_)) => Ok(()),
                    (resource, cleanup) => anyhow::bail!(
                        "resource recovery: {resource:?}; cleanup recovery: {cleanup:?}"
                    ),
                }
            })
            .await
            .map_err(|error| match error.try_into_panic() {
                Ok(panic) => std::panic::resume_unwind(panic),
                Err(error) => error,
            })?
        };
        match manager
            .replace_if_version_with_local_write(expected_version, candidate, write, recover)
            .await
        {
            Ok(ReplaceIfVersionResult::Replaced) => Ok(prepared),
            Ok(ReplaceIfVersionResult::Conflict { actual_version }) => {
                let failures = Self::discard_prepared(materialization, prepared).await;
                Err(Self::version_conflict(
                    expected_version,
                    actual_version,
                    failures,
                ))
            }
            Err(error) => {
                Self::fence_commit_failure(fence, &error);
                Err(Self::commit_failure(error, subject.clone(), Vec::new()))
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn commit_with_resources(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        expected_version: Version,
        before: &Profiles,
        next: Profiles,
        affects: AffectsRule,
        resource: Option<FileResource>,
        cleanup_path: Option<ManagedProfilePath>,
        created: Option<ProfileId>,
        background: Option<ProfileId>,
    ) -> Result<CommitReport, ProfilesError> {
        state
            .content_lock
            .ensure_available()
            .await
            .map_err(Self::recovery_required)?;
        let mut candidate = Self::prepare_candidate(before, next, state.allow_external_profiles)?;
        let expected_revision = candidate.revision();
        state.mutations.ensure_ready()?;
        let mut hints = Self::candidate_content(&affects, &candidate);
        let attribution = match &resource {
            Some(
                FileResource::Synced { attribution, .. }
                | FileResource::SyncedFile { attribution, .. },
            ) => *attribution,
            _ => Attribution::default(),
        };
        let mut resource = resource;
        let mut synced_profiles = Vec::new();
        let mut external = FileChanges::default();
        if let Some(FileResource::Synced {
            staged, restore, ..
        }) = &mut resource
        {
            synced_profiles = Self::stage_managed_files(&candidate, staged, &mut hints);
            external =
                Self::external_changes(state, before, &mut candidate, &mut hints, *restore).await?;
        }
        let subject = Self::commit_subject(&affects, created.as_ref(), &candidate);
        if let Some(FileResource::SyncedFile { path, content, .. }) = &resource {
            hints.touched.push(path.clone());
            hints
                .staged_content
                .insert(path.to_string(), content.clone());
        }
        if let Some(FileResource::Single(path, resource)) = &resource {
            let content = Self::checked_content(state, &candidate, path, resource).await?;
            hints.touched.push(path.clone());
            if let Some(content) = content {
                hints.staged_content.insert(path.to_string(), content);
            }
        }
        let (reaches, pass) =
            Self::check_candidate(state, before, &candidate, &hints, &subject, background).await?;
        let operation = reaches.then(OperationId::generate);
        let mut guard = state.content_lock.write().await;
        let mut changes = match resource {
            Some(FileResource::Synced { scanned, .. }) => {
                match Self::synced_resources(
                    state,
                    before,
                    &candidate,
                    scanned,
                    hints.staged_content,
                )
                .await
                {
                    Ok(resources) => resources,
                    Err(error) => {
                        drop(guard);
                        return Err(pass.keep_for(error).await);
                    }
                }
            }
            Some(FileResource::SyncedFile {
                path,
                expected,
                content,
                ..
            }) => {
                let checked = Self::verify_synced_file_target(
                    &state.fs,
                    expected_version,
                    &path,
                    expected.as_ref(),
                    Some(content.as_bytes()),
                )
                .await;
                if let Err(error) = checked {
                    drop(guard);
                    return Err(pass.keep_for(error).await);
                }
                FileChanges {
                    writes: vec![(path, MaterializationResource::File { content })],
                    ..Default::default()
                }
            }
            Some(FileResource::Single(path, resource)) => FileChanges {
                writes: vec![(path, resource)],
                ..Default::default()
            },
            None => FileChanges::default(),
        };
        let synced_files = changes
            .writes
            .iter()
            .map(|(path, _)| path)
            .chain(&changes.cleanups)
            .map(ToString::to_string)
            .collect();
        changes.writes.extend(external.writes);
        changes.cleanups.extend(external.cleanups);
        changes.cleanups.extend(cleanup_path);
        let prepared =
            match Self::prepare_changes(&state.materialization, changes, expected_revision).await {
                Ok(prepared) => prepared,
                Err(error) => {
                    drop(guard);
                    return Err(pass.keep_for(error).await);
                }
            };
        let result = Self::commit_prepared(
            &mut state.manager,
            &state.materialization,
            expected_version,
            candidate.clone(),
            &subject,
            prepared,
            &mut guard,
        )
        .await;
        let retry_journal = *guard == Some(ProfileRecoveryRequired::Journal);
        drop(guard);
        if retry_journal {
            let _ = myself.cast(ProfilesActorMessage::ReconcileMaterializations);
        }
        let prepared = match result {
            Ok(prepared) => prepared,
            Err(error) => return Err(pass.keep_for(error).await),
        };
        let mut changed_files = Self::changed_files(&subject, before, &candidate);
        changed_files.extend(synced_profiles);
        state
            .mutations
            .effects()
            .profiles_committed(attribution, changed_files);
        let mut report = Self::committed_report(state, candidate, reaches, operation, created);
        report.synced_files = synced_files;
        let snapshot = &report.snapshot;
        Self::reconcile_committed(myself, state, snapshot).await;
        let mut degradations = Vec::new();
        degradations.extend(Self::remember_bindings(state, snapshot).await);
        for file in prepared.writes {
            if let Err(error) = Self::materialization_call(
                &state.materialization,
                MaterializationOperation::Complete,
                move |port| port.complete(&file),
            )
            .await
            {
                degradations.push(ProfileDegradation {
                    phase: ProfileDegradationPhase::Reconcile,
                    code: ProfileDegradationCode::MaterializationDeferred,
                    message: format!("materialization completion deferred: {}", error.report()),
                });
            }
        }
        if !degradations.is_empty() {
            report.deferred_candidate = pass.keep().await;
        }
        for cleanup in prepared.cleanups {
            degradations.extend(Self::finish_cleanup(state, cleanup, snapshot).await);
        }
        report.degradations = degradations;
        Ok(report)
    }

    #[allow(clippy::too_many_arguments)]
    async fn commit_file_first(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        expected_version: Version,
        before: Profiles,
        next: Profiles,
        affects: AffectsRule,
        path: ManagedProfilePath,
        content: String,
        background: Option<ProfileId>,
    ) -> Result<CommitReport, ProfilesError> {
        Self::commit_with_resources(
            myself,
            state,
            expected_version,
            &before,
            next,
            affects,
            Some(FileResource::content(path, content)),
            None,
            None,
            background,
        )
        .await
    }

    fn ensure_no_symlink_chain(
        fs: &dyn ProfileFsPort,
        path: &ManagedProfilePath,
    ) -> Result<(), ProfileFileError> {
        for ancestor in path.as_path().ancestors() {
            if ancestor.as_os_str().is_empty() {
                continue;
            }
            let Some(text) = ancestor.to_str() else {
                continue;
            };
            if let Ok(managed) = ManagedProfilePath::new(text) {
                fs.ensure_not_symlink(&managed)?;
            }
        }
        Ok(())
    }

    async fn verify_synced_file_target(
        fs: &Arc<dyn ProfileFsPort>,
        version: Version,
        path: &ManagedProfilePath,
        expected: Option<&Option<Vec<u8>>>,
        replacement: Option<&[u8]>,
    ) -> Result<Option<Vec<u8>>, ProfilesError> {
        let fs = Arc::clone(fs);
        let path = path.clone();
        let expected = expected.cloned();
        let replacement = replacement.map(|bytes| bytes.to_vec());
        Self::blocking(tokio::task::spawn_blocking(move || {
            Self::ensure_no_symlink_chain(fs.as_ref(), &path).map_err(|source| {
                ProfilesError::Materialization {
                    operation: MaterializationOperation::PrepareFileFirst,
                    source,
                    candidate_snapshot_id: None,
                }
            })?;
            let current = match fs.read(&path) {
                Ok(text) => Some(canonical_text(text.as_bytes()).expect("String is UTF-8")),
                Err(ProfileFileError::ReadFile { source, .. })
                    if source.kind() == std::io::ErrorKind::NotFound =>
                {
                    None
                }
                Err(ProfileFileError::ReadFile { source, .. })
                    if source.kind() == std::io::ErrorKind::InvalidData && expected.is_some() =>
                {
                    return Err(Self::version_conflict(version, version, Vec::new()));
                }
                Err(source) => {
                    return Err(ProfilesError::Materialization {
                        operation: MaterializationOperation::PrepareFileFirst,
                        source,
                        candidate_snapshot_id: None,
                    });
                }
            };
            if let Some(expected) = &expected
                && current.as_deref() != expected.as_deref()
                && current.as_deref() != replacement.as_deref()
            {
                return Err(Self::version_conflict(version, version, Vec::new()));
            }
            Ok(current)
        }))
        .await?
    }

    async fn apply_synced_file(
        myself: &ActorRef<ProfilesActorMessage>,
        state: &mut ProfilesActorState,
        request: ApplySyncedFileRequest,
    ) -> Result<crate::sync::ports::ApplyOutcome, ProfilesError> {
        use crate::sync::ports::ApplyOutcome;
        use nyanpasu_runtime_values::{mutation::CommitAborted, runtime::DegradationReason};

        let ApplySyncedFileRequest {
            path,
            expected_active,
            expected,
            replacement,
            attribution,
        } = request;
        let versioned = state.manager.snapshot_handle().load();
        let expected_version = versioned.version;
        let before = versioned.state.clone();
        drop(versioned);

        if before.current.as_ref().map(|id| id.0.as_str()) != expected_active.as_deref() {
            return Ok(ApplyOutcome::VersionConflict);
        }
        let slot = path.slot_key();
        let holder = before.items.iter().find_map(|(uid, item)| {
            let source = item.definition.source()?;
            (source.reserved_file().slot_key() == slot).then_some((uid.clone(), source))
        });
        if holder
            .as_ref()
            .is_some_and(|(_, source)| source.reserved_file() != &path)
        {
            return Ok(if replacement.is_none() {
                ApplyOutcome::Committed { deferred: false }
            } else {
                ApplyOutcome::VersionConflict
            });
        }
        if replacement.is_none() && holder.as_ref().is_some_and(|(_, source)| source.inactive()) {
            return Ok(ApplyOutcome::Committed { deferred: false });
        }
        if matches!(
            holder,
            Some((
                _,
                ProfileSource::Local {
                    binding: LocalBinding::External { .. },
                }
            ))
        ) {
            return Ok(ApplyOutcome::Refused {
                reason:
                    "Sync cannot change an externally bound profile. This device keeps its content."
                        .to_owned(),
            });
        }
        let update = match (
            replacement,
            holder.map(|(uid, source)| (uid, source.is_remote())),
        ) {
            (Some(_), None | Some((_, true))) | (None, Some((_, false))) => {
                return Ok(ApplyOutcome::VersionConflict);
            }
            (None, Some((_, true))) => return Ok(ApplyOutcome::Committed { deferred: false }),
            (None, None) => None,
            (Some(content), Some((uid, false))) => Some((content, uid)),
        };

        let (content, uid) = {
            let _guard = state.content_lock.write().await;
            let replacement = update.as_ref().map(|(content, _)| content.as_bytes());
            match Self::verify_synced_file_target(
                &state.fs,
                expected_version,
                &path,
                expected.as_ref(),
                replacement,
            )
            .await
            {
                Ok(current) if current.as_deref() == replacement => {
                    return Ok(ApplyOutcome::Committed { deferred: false });
                }
                Ok(_) => {}
                Err(ProfilesError::VersionConflict { .. }) => {
                    return Ok(ApplyOutcome::VersionConflict);
                }
                Err(error) => {
                    return Ok(ApplyOutcome::Unavailable {
                        reason: error.to_string(),
                    });
                }
            }
            let Some(update) = update else {
                let fs = Arc::clone(&state.fs);
                let removed = Self::blocking(tokio::task::spawn_blocking(move || {
                    Self::ensure_no_symlink_chain(fs.as_ref(), &path)?;
                    fs.remove(&path)
                }))
                .await?;
                return Ok(match removed {
                    Ok(()) => ApplyOutcome::Committed { deferred: false },
                    Err(error) => ApplyOutcome::Unavailable {
                        reason: error.to_string(),
                    },
                });
            };
            update
        };

        let result = Self::commit_with_resources(
            myself,
            state,
            expected_version,
            &before,
            before.clone(),
            AffectsRule::Touched(uid),
            Some(FileResource::SyncedFile {
                attribution,
                path,
                expected,
                content,
            }),
            None,
            None,
            None,
        )
        .await;
        if state.mutations.ensure_ready().is_ok() {
            let record = state.mutations.outcomes();
            match &result {
                Ok(report) => {
                    state
                        .outcomes
                        .committed(record.as_ref(), attribution, None, report.version)
                }
                Err(error) => state.outcomes.failed(
                    record.as_ref(),
                    attribution,
                    state.manager.snapshot_handle().load().version,
                    error,
                    error.candidate_snapshot_id(),
                ),
            }
        }
        Ok(match result {
            Ok(report) => {
                let deferred = !report.degradations.is_empty()
                    || report.runtime_degradations.iter().any(|degradation| {
                        matches!(
                            degradation.reason,
                            DegradationReason::RuntimeDeferred { .. }
                        )
                    });
                ApplyOutcome::Committed { deferred }
            }
            Err(ProfilesError::VersionConflict { .. }) => ApplyOutcome::VersionConflict,
            Err(ProfilesError::Commit { source, .. }) => match source {
                CommitAborted::RuntimeRefused { .. } => ApplyOutcome::Refused {
                    reason: source.to_string(),
                },
                CommitAborted::RuntimeFailed { .. }
                | CommitAborted::WriteConfig { .. }
                | CommitAborted::RecoverAfterWriteFailure { .. } => ApplyOutcome::Unavailable {
                    reason: source.to_string(),
                },
            },
            Err(error @ ProfilesError::ValidationFailed { .. }) => ApplyOutcome::Refused {
                reason: error.to_string(),
            },
            Err(error) => ApplyOutcome::Unavailable {
                reason: error.to_string(),
            },
        })
    }

    async fn reconcile_materializations(
        state: &ProfilesActorState,
    ) -> Result<Option<MaterializationReconcileReport>, ProfilesError> {
        let mut guard = state.content_lock.write().await;
        match *guard {
            // The cached catalog cannot decide whether to complete or compensate.
            Some(ProfileRecoveryRequired::Catalog) => return Ok(None),
            None if state.gate != ProducerGate::Running => return Ok(None),
            Some(ProfileRecoveryRequired::Journal) | None => {}
        };
        let snapshot = Self::current_state(state);
        let report = Self::materialization_call(
            &state.materialization,
            MaterializationOperation::Reconcile,
            move |port| port.reconcile(&snapshot),
        )
        .await?;
        *guard = report
            .content_recovery_pending()
            .then_some(ProfileRecoveryRequired::Journal);
        Ok(Some(report))
    }

    pub(crate) fn log_reconcile_report(report: &MaterializationReconcileReport) {
        for degradation in &report.degradations {
            tracing::warn!(
                phase = ?degradation.phase,
                code = ?degradation.code,
                retryable = degradation.code.retryable(),
                message = %degradation.message,
                "profile materialization reconcile degradation"
            );
        }
        if report.discarded
            + report.promoted
            + report.completed
            + report.compensated
            + report.cleanups_completed
            + report.cleanups_fenced
            > 0
        {
            tracing::info!(
                discarded = report.discarded,
                promoted = report.promoted,
                completed = report.completed,
                compensated = report.compensated,
                cleanups_completed = report.cleanups_completed,
                cleanups_fenced = report.cleanups_fenced,
                "profile materialization reconcile advanced journals"
            );
        }
    }

    fn generate_uid(definition: &ProfileDefinition, existing: &Profiles) -> ProfileId {
        let prefix = match definition {
            ProfileDefinition::Config { .. } => 'c',
            ProfileDefinition::Transform { .. } => 't',
        };
        loop {
            let candidate = ProfileId(format!("{prefix}{}", nanoid::nanoid!(11)));
            if existing.items.get(&candidate).is_none() {
                return candidate;
            }
        }
    }

    fn generate_folder_id(existing: &Profiles) -> FolderId {
        loop {
            let candidate = FolderId(format!("f{}", nanoid::nanoid!(11)));
            if existing.folders.iter().all(|folder| folder.id != candidate) {
                return candidate;
            }
        }
    }

    fn generate_proxy_group_folder_id(layout: &ProxyGroupLayout) -> FolderId {
        loop {
            let candidate = FolderId(format!("f{}", nanoid::nanoid!(11)));
            if layout.folders.iter().all(|folder| folder.id != candidate) {
                return candidate;
            }
        }
    }

    /// Appends a freshly added profile to `folder`. A Transform in a folder is
    /// rejected by the document validation that every commit runs.
    fn join_folder(
        profiles: &mut Profiles,
        uid: &ProfileId,
        folder: Option<&FolderId>,
    ) -> Result<(), ProfilesError> {
        let Some(id) = folder else {
            return Ok(());
        };
        let Some(folder) = profiles.folders.iter_mut().find(|folder| &folder.id == id) else {
            return ValidationFailedSnafu {
                errors: vec![ProfileValidationError::FolderNotFound { id: id.clone() }],
            }
            .fail();
        };
        folder.members.push(uid.clone());
        Ok(())
    }

    fn canonical_extension(definition: &ProfileDefinition) -> &'static str {
        match definition {
            ProfileDefinition::Config { .. } => "yaml",
            ProfileDefinition::Transform { transform } => match transform {
                TransformDefinition::Overlay(_) => "yaml",
                TransformDefinition::Script(script) => match script.runtime {
                    ScriptRuntime::JavaScript => "js",
                    ScriptRuntime::Lua => "lua",
                },
            },
        }
    }

    pub(crate) fn validate_fetched_content(
        definition: &ProfileDefinition,
        content: &str,
    ) -> Result<(), ProfileContentError> {
        let needs_yaml = match definition {
            ProfileDefinition::Config { .. } => true,
            ProfileDefinition::Transform { transform } => {
                matches!(transform, TransformDefinition::Overlay(_))
            }
        };
        if needs_yaml {
            let mapping = yaml_serde::from_str::<yaml_serde::Mapping>(content)
                .context(NotYamlMappingSnafu)?;
            // Legacy subscription semantics (remote.rs BC): a Config
            // subscription must actually carry proxies, otherwise arbitrary
            // mappings (e.g. `{}`) get persisted and can be auto-activated.
            ensure!(
                !matches!(definition, ProfileDefinition::Config { .. })
                    || mapping.contains_key("proxies")
                    || mapping.contains_key("proxy-providers"),
                MissingProxiesSnafu
            );
            Ok(())
        } else {
            ensure!(!content.trim().is_empty(), EmptyScriptSnafu);
            Ok(())
        }
    }

    /// Item-level referrers plus the document-level `global_transforms` flag so
    /// the IPC layer can render an unambiguous message even when the referrer
    /// list is empty. The active `current` selection is not a delete blocker:
    /// deleting the active profile clears `current` to `None`.
    fn referrers_of(state: &ProfilesActorState, uid: &ProfileId) -> Option<(Vec<ProfileId>, bool)> {
        let mut referrers: indexmap::IndexSet<ProfileId> = Default::default();
        if let Some(set) = state.index.composition_base_dependents.get(uid) {
            referrers.extend(set.iter().cloned());
        }
        if let Some(set) = state.index.extend_proxies_dependents.get(uid) {
            referrers.extend(set.iter().cloned());
        }
        if let Some(set) = state.index.transform_dependents.get(uid) {
            referrers.extend(set.iter().cloned());
        }

        let global_transforms = state.index.global_transform_ids.contains(uid);
        if referrers.is_empty() && !global_transforms {
            None
        } else {
            Some((referrers.into_iter().collect(), global_transforms))
        }
    }

    fn retains_materialization(
        previous: &ProfileSource,
        next: &ProfileSource,
        canonical: &ManagedProfilePath,
    ) -> bool {
        previous.materialized().file == *canonical
            && match (previous, next) {
                (
                    ProfileSource::Local {
                        binding: LocalBinding::Managed { .. },
                    },
                    ProfileSource::Local {
                        binding: LocalBinding::Managed { .. },
                    },
                ) => true,
                (
                    ProfileSource::Local {
                        binding:
                            LocalBinding::External {
                                bound: previous, ..
                            },
                    },
                    ProfileSource::Local {
                        binding: LocalBinding::External { bound: next, .. },
                    },
                ) => previous == next,
                (
                    ProfileSource::Remote {
                        url: previous_url, ..
                    },
                    ProfileSource::Remote { url: next_url, .. },
                ) => previous_url == next_url,
                _ => false,
            }
    }
}

impl Actor for ProfilesActor {
    type Msg = ProfilesActorMessage;
    type State = ProfilesActorState;
    type Arguments = ProfilesActorArgs;

    async fn pre_start(
        &self,
        myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        args.jobs
            .reconcile(
                &args.manager.snapshot_handle().load().state,
                &myself,
                1,
                false,
            )
            .await?;
        let index = ProfileDependencyIndex::build(&args.manager.snapshot_handle().load().state);
        Ok(ProfilesActorState {
            mutations: args.mutations,
            content_lock: args.content_lock,
            bindings: args.bindings,
            manager: args.manager,
            index,
            fs: args.fs,
            fetcher: args.fetcher,
            outcomes: Default::default(),
            materialization: args.materialization,
            pending_refresh: HashMap::new(),
            next_refresh_token: 1,
            pending_imports: HashMap::new(),
            pending_link_changes: HashMap::new(),
            next_import_token: 1,
            gate: ProducerGate::Held,
            jobs: args.jobs,
            jobs_revision: 1,
            allow_external_profiles: args.allow_external_profiles,
            external_watchers: ExternalWatchers::default(),
            reconcile_task: None,
            sources: SourceLedger::new(args.sources, args.source_observer),
            shutdown: args.shutdown,
        })
    }

    async fn handle(
        &self,
        myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        if state.shutdown.is_cancelled() {
            message.refuse(ProfilesError::ShuttingDown);
            return Ok(());
        }
        if !matches!(
            message,
            ProfilesActorMessage::ReconcileMaterializations
                | ProfilesActorMessage::StartProducers
                | ProfilesActorMessage::CommitRefreshed { .. }
                | ProfilesActorMessage::CommitImported { .. }
                | ProfilesActorMessage::CommitLinkChange { .. }
        ) && let Err(error) = state.content_lock.ensure_available().await
        {
            message.refuse(Self::recovery_required(error));
            return Ok(());
        }
        let (message, job_context) = match message {
            ProfilesActorMessage::SyncRemote {
                uid,
                patch,
                context,
                reply,
            } => {
                let origin = if context.0.trigger == nyanpasu_jobs::Trigger::Manual {
                    RefreshOrigin::Manual
                } else {
                    RefreshOrigin::Scheduled
                };
                (
                    ProfilesActorMessage::RefreshRemote {
                        uid,
                        patch,
                        origin,
                        reply: Some(reply),
                    },
                    Some(context.0),
                )
            }
            message => (message, None),
        };
        match message {
            ProfilesActorMessage::SyncRemote { .. } => unreachable!(),
            ProfilesActorMessage::SaveFile {
                uid,
                content,
                reply,
            } => {
                let result = async {
                    let versioned = state.manager.snapshot_handle().load();
                    let before = versioned.state.clone();
                    let item = before
                        .items
                        .get(&uid)
                        .context(ProfileNotFoundSnafu { uid: uid.clone() })?;
                    if !state.allow_external_profiles && Profiles::is_external_item(item) {
                        return ValidationFailedSnafu {
                            errors: vec![ProfileValidationError::ExternalProfileDisabled {
                                profile: uid,
                            }],
                        }
                        .fail();
                    }
                    let source = item
                        .definition
                        .source()
                        .context(ProfileHasNoFileSnafu { uid: uid.clone() })?;
                    let path = match source {
                        ProfileSource::Local {
                            binding: LocalBinding::Managed { materialized },
                        } => materialized.file.clone(),
                        _ => return ProfileFileNotWritableSnafu { uid }.fail(),
                    };
                    Self::commit_file_first(
                        &myself,
                        state,
                        versioned.version,
                        before.clone(),
                        before,
                        AffectsRule::Touched(uid),
                        path,
                        content,
                        None,
                    )
                    .await
                }
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::SetCurrent { current, reply } => {
                let result = Self::run_state_write(&myself, state, |profiles| {
                    profiles.set_current(current);
                    Ok(AffectsRule::CurrentChanged)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::SetCurrentIfNone { uid, reply } => {
                // Atomic conditional activation: select `uid` only when nothing
                // is currently selected. Serialized actor message handling makes
                // this read-then-write race-free without a second RPC, so a
                // concurrent SetCurrent cannot be silently overwritten.
                if Self::current_state(state).current.is_some() {
                    let _ = reply.send(Ok(None));
                } else {
                    let result = Self::run_state_write(&myself, state, |profiles| {
                        profiles.set_current(Some(uid));
                        Ok(AffectsRule::CurrentChanged)
                    })
                    .await;
                    let _ = reply.send(result.map(Some));
                }
            }
            ProfilesActorMessage::SetGlobalTransforms { ids, reply } => {
                let result = Self::run_state_write(&myself, state, |profiles| {
                    profiles.global_transforms = ids;
                    Ok(AffectsRule::GlobalChanged)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::SetValidFields { fields, reply } => {
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    profiles.valid = fields;
                    // Whitelist changes reshape runtime extraction for the active
                    // config, so a rebuild is always required.
                    Ok(AffectsRule::Always)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::ValidateSync {
                profiles,
                expected,
                files,
                reply,
            } => {
                let _ = reply.send(Self::validate_sync(state, profiles, expected, files).await);
            }
            ProfilesActorMessage::RestoreProfiles {
                profiles,
                expected,
                files,
                reply,
            } => {
                let _ = reply
                    .send(Self::restore_profiles(&myself, state, expected, profiles, files).await);
            }
            ProfilesActorMessage::Replace {
                profiles: next,
                expected,
                staged,
                scanned,
                attribution,
                reply,
            } => {
                let result =
                    Self::replace(&myself, state, next, expected, staged, scanned, attribution)
                        .await;
                // Reported before anyone hears of it, in this owner's order.
                if state.mutations.ensure_ready().is_ok() {
                    let record = state.mutations.outcomes();
                    match &result {
                        Ok(report) => state.outcomes.committed(
                            record.as_ref(),
                            attribution,
                            None,
                            report.version,
                        ),
                        Err(error) => state.outcomes.failed(
                            record.as_ref(),
                            attribution,
                            state.manager.snapshot_handle().load().version,
                            error,
                            error.candidate_snapshot_id(),
                        ),
                    }
                }
                let _ = reply.send(result);
            }
            ProfilesActorMessage::Add {
                request,
                initial_file,
                reply,
            } => {
                let versioned = state.manager.snapshot_handle().load();
                let expected_version = versioned.version;
                let before = versioned.state.clone();
                drop(versioned);
                let uid = Self::generate_uid(&request.definition, &before);
                let ext = Self::canonical_extension(&request.definition);
                let canonical = ManagedProfilePath::new(format!("{uid}.{ext}"))
                    .expect("uid-derived path is always a valid managed path");
                let mut definition = request.definition;
                if let Some(source) = definition.source_mut() {
                    if let ProfileSource::Local {
                        binding: LocalBinding::External { bound, .. },
                    } = source
                    {
                        bound.machine_id = Some(state.bindings.machine.id.clone());
                    }
                    let materialized = source.materialized_mut();
                    materialized.file = canonical.clone();
                    materialized.updated_at = None;
                    if let ProfileSource::Remote { subscription, .. } = source {
                        *subscription = SubscriptionInfo::default();
                    }
                }
                let result =
                    match Self::resource_for_definition(state, &uid, &definition, initial_file)
                        .await
                    {
                        Ok(resource) => {
                            let item = ProfileItem {
                                uid: uid.clone(),
                                metadata: request.metadata,
                                definition,
                            };
                            let mut next = before.clone();
                            if !next.append_item(item) {
                                ProfileIdCollisionSnafu { uid }.fail()
                            } else if let Err(error) =
                                Self::join_folder(&mut next, &uid, request.folder.as_ref())
                            {
                                Err(error)
                            } else {
                                Self::commit_with_resources(
                                    &myself,
                                    state,
                                    expected_version,
                                    &before,
                                    next,
                                    AffectsRule::Never,
                                    resource,
                                    None,
                                    Some(uid),
                                    None,
                                )
                                .await
                            }
                        }
                        Err(error) => Err(error),
                    };
                let _ = reply.send(result);
            }
            ProfilesActorMessage::Delete { uid, reply } => {
                let versioned = state.manager.snapshot_handle().load();
                let expected_version = versioned.version;
                let before = versioned.state.clone();
                drop(versioned);
                let result = if before.items.get(&uid).is_none() {
                    ProfileNotFoundSnafu { uid: uid.clone() }.fail()
                } else if let Some((referrers, global_transforms)) = Self::referrers_of(state, &uid)
                {
                    ProfileInUseSnafu {
                        uid: uid.clone(),
                        referrers,
                        global_transforms,
                    }
                    .fail()
                } else {
                    let cleanup_path = before
                        .items
                        .get(&uid)
                        .and_then(|item| item.definition.source())
                        .map(|source| source.materialized().file.clone());
                    let was_current = before.current.as_ref() == Some(&uid);
                    let mut next = before.clone();
                    if was_current {
                        next.clear_current();
                    }
                    next.remove_item_unchecked(&uid);
                    for folder in &mut next.folders {
                        folder.members.retain(|member| member != &uid);
                    }
                    next.proxy_group_layouts.shift_remove(&uid);
                    let affects = if was_current {
                        AffectsRule::CurrentChanged
                    } else {
                        AffectsRule::Never
                    };
                    Self::commit_with_resources(
                        &myself,
                        state,
                        expected_version,
                        &before,
                        next,
                        affects,
                        None,
                        cleanup_path,
                        None,
                        None,
                    )
                    .await
                };
                let _ = reply.send(result);
            }
            ProfilesActorMessage::Reorder { op, reply } => {
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    match op {
                        ReorderOp::Move { active, over } => {
                            if profiles.items.get(&active).is_none() {
                                return ProfileNotFoundSnafu { uid: active }.fail();
                            }
                            if profiles.items.get(&over).is_none() {
                                return ProfileNotFoundSnafu { uid: over }.fail();
                            }
                            profiles.reorder(&active, &over);
                        }
                        ReorderOp::ByList(list) => {
                            ensure!(
                                list.len() == profiles.items.len(),
                                ReorderListSizeMismatchSnafu {
                                    expected: profiles.items.len(),
                                    got: list.len()
                                }
                            );
                            let mut seen = indexmap::IndexSet::with_capacity(list.len());
                            for uid in &list {
                                ensure!(
                                    seen.insert(uid.clone()),
                                    ReorderListDuplicateSnafu { uid: uid.clone() }
                                );
                                ensure!(
                                    profiles.items.get(uid).is_some(),
                                    ProfileNotFoundSnafu { uid: uid.clone() }
                                );
                            }
                            let mut reordered = indexmap::IndexMap::with_capacity(list.len());
                            for uid in list {
                                let item = profiles
                                    .items
                                    .shift_remove(&uid)
                                    .context(ProfileNotFoundSnafu { uid: uid.clone() })?;
                                reordered.insert(uid, item);
                            }
                            profiles.items = reordered;
                        }
                    }
                    Ok(AffectsRule::Never)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::SetLayout { layout, reply } => {
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    profiles
                        .apply_layout(layout)
                        .map_err(|errors| ValidationFailedSnafu { errors }.build())?;
                    Ok(AffectsRule::Never)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::CreateFolder {
                name,
                members,
                reply,
            } => {
                // The actor is the only writer, so an id unused now stays
                // unused until the commit below.
                let id = Self::generate_folder_id(&Self::current_state(state));
                let folder_id = id.clone();
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    let mut folders = profiles.folders.clone();
                    for folder in &mut folders {
                        folder.members.retain(|member| !members.contains(member));
                    }
                    folders.push(ProfileFolder { id, name, members });
                    let placed: indexmap::IndexSet<&ProfileId> =
                        folders.iter().flat_map(|folder| &folder.members).collect();
                    let ungrouped = profiles
                        .items
                        .iter()
                        .filter(|(uid, item)| item.definition.is_config() && !placed.contains(uid))
                        .map(|(uid, _)| uid.clone())
                        .collect();
                    profiles
                        .apply_layout(ProfileLayout { folders, ungrouped })
                        .map_err(|errors| ValidationFailedSnafu { errors }.build())?;
                    Ok(AffectsRule::Never)
                })
                .await
                .map(|report| (report, folder_id));
                let _ = reply.send(result);
            }
            ProfilesActorMessage::SetProxyGroupLayout {
                profile,
                layout,
                reply,
            } => {
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    if layout.is_empty() {
                        profiles.proxy_group_layouts.shift_remove(&profile);
                    } else {
                        profiles.proxy_group_layouts.insert(profile, layout);
                    }
                    Ok(AffectsRule::Never)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::CreateProxyGroupFolder {
                profile,
                name,
                members,
                reply,
            } => {
                // The actor is the only writer, so an id unused now stays
                // unused until the commit below.
                let id = Self::generate_proxy_group_folder_id(
                    Self::current_state(state)
                        .proxy_group_layouts
                        .get(&profile)
                        .unwrap_or(&ProxyGroupLayout::default()),
                );
                let folder_id = id.clone();
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    let mut layout = profiles
                        .proxy_group_layouts
                        .get(&profile)
                        .cloned()
                        .unwrap_or_default();
                    layout.ungrouped.retain(|group| !members.contains(group));
                    for folder in &mut layout.folders {
                        folder.members.retain(|group| !members.contains(group));
                    }
                    layout.folders.push(ProxyGroupFolder { id, name, members });
                    profiles.proxy_group_layouts.insert(profile, layout);
                    Ok(AffectsRule::Never)
                })
                .await
                .map(|report| (report, folder_id));
                let _ = reply.send(result);
            }
            ProfilesActorMessage::PatchMetadata { uid, patch, reply } => {
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    let Some(item) = profiles.items.get_mut(&uid) else {
                        return ProfileNotFoundSnafu { uid }.fail();
                    };
                    item.apply_metadata_patch(patch);
                    Ok(AffectsRule::Never)
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::SetScriptOptions {
                uid,
                expected,
                options,
                reply,
            } => {
                let current = state.manager.snapshot_handle().load();
                let allow_external = state.allow_external_profiles;
                let result = if current.version != expected {
                    Err(Self::version_conflict(
                        expected,
                        current.version,
                        Vec::new(),
                    ))
                } else if current.state.items.get(&uid).is_some_and(|item| {
                    !matches!(
                        item.definition,
                        ProfileDefinition::Transform {
                            transform: TransformDefinition::Script(_)
                        }
                    )
                }) {
                    Ok(None)
                } else {
                    Self::run_state_write(&myself, state, move |profiles| {
                        let Some(item) = profiles.items.get_mut(&uid) else {
                            return ProfileNotFoundSnafu { uid }.fail();
                        };
                        let ProfileDefinition::Transform {
                            transform: TransformDefinition::Script(script),
                        } = &mut item.definition
                        else {
                            return ProfileHasNoFileSnafu { uid }.fail();
                        };
                        if script.source.inactive()
                            || (!allow_external && script.source.external().is_some())
                        {
                            return ProfileHasNoFileSnafu { uid }.fail();
                        }
                        script.options = options;
                        Ok(AffectsRule::Never)
                    })
                    .await
                    .map(Some)
                };
                let _ = reply.send(result);
            }
            ProfilesActorMessage::PatchRemoteOptions { uid, patch, reply } => {
                let result = Self::run_state_write(&myself, state, move |profiles| {
                    let Some(item) = profiles.items.get_mut(&uid) else {
                        return ProfileNotFoundSnafu { uid }.fail();
                    };
                    match item.definition.source_mut() {
                        Some(ProfileSource::Remote { option, .. }) => {
                            use struct_patch::Patch as _;
                            option.apply(patch);
                            Ok(AffectsRule::Never)
                        }
                        _ => NotARemoteProfileSnafu { uid }.fail(),
                    }
                })
                .await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::RefreshRemote {
                uid,
                patch,
                origin,
                reply,
            } => {
                if origin == RefreshOrigin::Scheduled && state.gate == ProducerGate::Held {
                    return Ok(());
                }
                if state.pending_refresh.contains_key(&uid) {
                    // A tick folds into the download in flight without a receipt
                    // of its own: that download reports the outcome, and a
                    // healthy row now would hide the last failure until then.
                    if let Some(reply) = reply {
                        let _ = reply.send(RefreshInProgressSnafu { uid }.fail());
                    }
                    return Ok(());
                }

                if let Some(patch) = patch {
                    let patched = Self::run_state_write(&myself, state, {
                        let uid = uid.clone();
                        move |profiles| {
                            let Some(item) = profiles.items.get_mut(&uid) else {
                                return ProfileNotFoundSnafu { uid }.fail();
                            };
                            match item.definition.source_mut() {
                                Some(ProfileSource::Remote { option, .. }) => {
                                    use struct_patch::Patch as _;
                                    option.apply(patch);
                                    Ok(AffectsRule::Never)
                                }
                                _ => NotARemoteProfileSnafu { uid }.fail(),
                            }
                        }
                    })
                    .await;
                    if let Err(err) = patched {
                        if let Some(reply) = reply {
                            let _ = reply.send(Err(err));
                        }
                        return Ok(());
                    }
                }

                let snapshot = Self::current_state(state);
                let Some(item) = snapshot.items.get(&uid) else {
                    if let Some(reply) = reply {
                        let _ = reply.send(ProfileNotFoundSnafu { uid }.fail());
                    }
                    return Ok(());
                };
                let Some(ProfileSource::Remote { url, option, .. }) = item.definition.source()
                else {
                    if let Some(reply) = reply {
                        let _ = reply.send(NotARemoteProfileSnafu { uid }.fail());
                    }
                    return Ok(());
                };

                let definition = item.definition.clone();
                let definition_fingerprint = match Self::fingerprint(&uid, &definition) {
                    Ok(fingerprint) => fingerprint,
                    Err(error) => {
                        Self::record_source(
                            state,
                            &uid,
                            origin.source(),
                            SourceOutcome::failed(&error),
                        );
                        if let Some(reply) = reply {
                            let _ = reply.send(Err(error));
                        }
                        return Ok(());
                    }
                };
                let url = url.clone();
                let option = option.clone();
                let token = RefreshAttemptToken(state.next_refresh_token);
                state.next_refresh_token += 1;
                let actor = myself.clone();
                let settle_uid = uid.clone();
                let settle_url = url.clone();
                let task = Self::spawn_download(
                    Arc::clone(&state.fetcher),
                    url,
                    option,
                    definition,
                    job_context.clone(),
                    move |outcome| {
                        let _ = actor.cast(ProfilesActorMessage::CommitRefreshed {
                            uid: settle_uid,
                            token,
                            url: settle_url,
                            definition_fingerprint,
                            outcome,
                        });
                    },
                );
                state.pending_refresh.insert(
                    uid,
                    PendingRefresh {
                        context: job_context,
                        token,
                        origin,
                        reply,
                        task,
                    },
                );
            }
            ProfilesActorMessage::CommitRefreshed {
                uid,
                token,
                url,
                definition_fingerprint,
                outcome,
            } => {
                // Only the attempt that started this download may settle it. A
                // completion whose entry was aborted, or replaced by a newer
                // attempt, commits nothing and leaves that entry alone.
                if state
                    .pending_refresh
                    .get(&uid)
                    .is_none_or(|pending| pending.token != token)
                {
                    return Ok(());
                }
                let Some(pending) = state.pending_refresh.remove(&uid) else {
                    return Ok(());
                };
                let conclude = Self::conclude_refresh(
                    &myself,
                    state,
                    &uid,
                    url,
                    definition_fingerprint,
                    outcome,
                    pending.origin,
                );
                let conclusion = match &pending.context {
                    Some(context) => context.instrument(conclude).await,
                    None => conclude.await,
                };
                let (outcome, result) = match conclusion {
                    RefreshConclusion::Committed(report) => {
                        (committed_receipt(&report), Ok(report))
                    }
                    RefreshConclusion::Superseded(error) => (
                        SourceOutcome::Superseded {
                            reason: error.report(),
                        },
                        Err(error),
                    ),
                    RefreshConclusion::Failed(error) => (SourceOutcome::failed(&error), Err(error)),
                    RefreshConclusion::Rejected(error) => (
                        SourceOutcome::refused(SourceOutcome::SUBSCRIPTION_REJECTED, &error),
                        Err(error),
                    ),
                };
                Self::record_source(state, &uid, pending.origin.source(), outcome);
                if let Some(reply) = pending.reply {
                    let _ = reply.send(result);
                }
            }
            ProfilesActorMessage::ImportRemote {
                url,
                transform,
                metadata,
                option,
                update_interval_explicit,
                folder,
                reply,
            } => {
                let before = Self::current_state(state);
                if let Err(error) = Self::validate_import_request(
                    &before,
                    &metadata,
                    url.clone(),
                    transform,
                    option.clone(),
                    folder.as_ref(),
                ) {
                    let _ = reply.send(Err(error));
                    return Ok(());
                }

                let token = ImportOperationToken(state.next_import_token);
                state.next_import_token = state.next_import_token.wrapping_add(1).max(1);
                let actor = myself.clone();
                let definition_for_validation = Self::remote_import_definition(
                    url.clone(),
                    transform,
                    option.clone(),
                    ManagedProfilePath::new("pending.yaml").expect("static managed path is valid"),
                    SubscriptionInfo::default(),
                    None,
                );
                let task = Self::spawn_download(
                    Arc::clone(&state.fetcher),
                    url.clone(),
                    option.clone(),
                    definition_for_validation,
                    None,
                    move |outcome| {
                        let _ = actor.cast(ProfilesActorMessage::CommitImported { token, outcome });
                    },
                );
                state.pending_imports.insert(
                    token,
                    PendingImport {
                        reply,
                        metadata,
                        url,
                        transform,
                        option,
                        update_interval_explicit,
                        folder,
                        task,
                    },
                );
            }
            ProfilesActorMessage::CommitImported { token, outcome } => {
                let Some(pending) = state.pending_imports.remove(&token) else {
                    // Actor restart / late completion: nothing durable was written.
                    return Ok(());
                };
                // Cancellation before durable commit begins: discard fetch result.
                if pending.reply.is_closed() {
                    return Ok(());
                }

                let result = match outcome {
                    RefreshOutcome::Failed { error } => Err(error),
                    RefreshOutcome::Succeeded {
                        subscription,
                        suggested_update_interval_minutes,
                        content,
                        filename,
                    } => {
                        let versioned = state.manager.snapshot_handle().load();
                        let expected_version = versioned.version;
                        let before = versioned.state.clone();
                        drop(versioned);

                        let mut option = pending.option;
                        if !pending.update_interval_explicit
                            && let Some(minutes) = suggested_update_interval_minutes
                        {
                            option.update_interval_minutes =
                                RemoteSyncInterval::from_minutes(minutes);
                        }
                        let mut metadata = pending.metadata;
                        if let Some(name) = synced_name(metadata.custom_name, &filename) {
                            metadata.name = name;
                        }

                        let mut definition = Self::remote_import_definition(
                            pending.url,
                            pending.transform,
                            option,
                            ManagedProfilePath::new("pending.yaml")
                                .expect("static managed path is valid"),
                            subscription,
                            Some(jiff::Timestamp::now()),
                        );
                        if let Err(error) = Self::validate_fetched_content(&definition, &content) {
                            Err(ProfileContentRejectedSnafu.into_error(error))
                        } else {
                            let uid = Self::generate_uid(&definition, &before);
                            let ext = Self::canonical_extension(&definition);
                            let canonical = ManagedProfilePath::new(format!("{uid}.{ext}"))
                                .expect("uid-derived path is always a valid managed path");
                            if let Some(source) = definition.source_mut() {
                                source.materialized_mut().file = canonical.clone();
                            }
                            let mut next = before.clone();
                            if !next.append_item(ProfileItem {
                                uid: uid.clone(),
                                metadata,
                                definition,
                            }) {
                                ProfileIdCollisionSnafu { uid }.fail()
                            } else if let Err(error) =
                                Self::join_folder(&mut next, &uid, pending.folder.as_ref())
                            {
                                Err(error)
                            } else {
                                // If the caller closed between the pre-check and
                                // the first durable step, a complete valid profile
                                // may still remain — never an empty shell.
                                Self::commit_with_resources(
                                    &myself,
                                    state,
                                    expected_version,
                                    &before,
                                    next,
                                    AffectsRule::Never,
                                    Some(FileResource::content(canonical, content)),
                                    None,
                                    Some(uid),
                                    None,
                                )
                                .await
                            }
                        }
                    }
                };
                let _ = pending.reply.send(result);
            }
            ProfilesActorMessage::ExternalFileChanged { uid } => {
                if state.gate != ProducerGate::Running || !state.allow_external_profiles {
                    return Ok(());
                }
                let snapshot = Self::current_state(state);
                let Some(item) = snapshot.items.get(&uid) else {
                    return Ok(());
                };
                let Some(source) = item.definition.source() else {
                    return Ok(());
                };
                let Some((target, mode)) = source.external() else {
                    return Ok(());
                };
                let materialized = source.materialized();
                // External content that cannot be accepted is reported, never
                // written back: the user's file stays as they left it (V33).
                let outcome = if mode == ExternalMode::Mirror {
                    let expected_target = target.clone();
                    let expected_path = materialized.file.clone();
                    let definition = item.definition.clone();
                    Self::sync_mirror(
                        &myself,
                        state,
                        &uid,
                        expected_target,
                        expected_path,
                        definition,
                    )
                    .await
                } else {
                    let result = Self::run_state_write(&myself, state, {
                        let uid = uid.clone();
                        move |profiles| {
                            let Some(item) = profiles.items.get_mut(&uid) else {
                                return ProfileNotFoundSnafu { uid }.fail();
                            };
                            match item.definition.source_mut() {
                                Some(ProfileSource::Local {
                                    binding: LocalBinding::External { materialized, .. },
                                }) => {
                                    materialized.updated_at = Some(jiff::Timestamp::now());
                                    Ok(AffectsRule::Touched(uid))
                                }
                                _ => ProfileNotFoundSnafu { uid }.fail(),
                            }
                        }
                    })
                    .await;
                    match result {
                        Ok(report) => committed_receipt(&report),
                        Err(error) => {
                            SourceOutcome::refused(SourceOutcome::EXTERNAL_SOURCE_REJECTED, &error)
                        }
                    }
                };
                if let SourceOutcome::Failed { message, .. }
                | SourceOutcome::Rejected { message, .. } = &outcome
                {
                    tracing::warn!(uid = %uid, error = %message, "external profile change not applied");
                }
                Self::record_source(state, &uid, SourceOrigin::ExternalFile, outcome);
            }
            ProfilesActorMessage::ChangeBinding {
                review,
                takeover,
                reply,
            } => {
                let result = Self::change_binding(&myself, state, review, takeover).await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::ReplaceDefinition {
                uid,
                definition,
                reply,
            } if Self::changes_link(state, &uid, &definition) => {
                Self::start_link_change(&myself, state, uid, definition, reply);
            }
            ProfilesActorMessage::CommitLinkChange { token, outcome } => {
                let Some(pending) = state.pending_link_changes.remove(&token) else {
                    return Ok(());
                };
                let result = Self::conclude_link_change(
                    &myself,
                    state,
                    &pending.uid,
                    pending.definition,
                    pending.base_fingerprint,
                    outcome,
                )
                .await;
                // A failure says nothing about the profile, which kept its link.
                if let Ok(report) = &result {
                    Self::record_source(
                        state,
                        &pending.uid,
                        SourceOrigin::ManualRefresh,
                        committed_receipt(report),
                    );
                }
                let _ = pending.reply.send(result);
            }
            ProfilesActorMessage::ReplaceDefinition {
                uid,
                definition,
                reply,
            } => {
                let versioned = state.manager.snapshot_handle().load();
                let expected_version = versioned.version;
                let before = versioned.state.clone();
                drop(versioned);
                let result = match before.items.get(&uid) {
                    None => ProfileNotFoundSnafu { uid: uid.clone() }.fail(),
                    Some(previous_item) => {
                        let previous_source = previous_item.definition.source().cloned();
                        let mut definition = definition;
                        let ext = Self::canonical_extension(&definition);
                        let mut canonical = ManagedProfilePath::new(format!("{uid}.{ext}"))
                            .expect("uid-derived path is always a valid managed path");
                        // Ordinary definition edits cannot grant access or turn a
                        // local authorization into portable bytes.
                        match (previous_source.as_ref(), definition.source_mut()) {
                            (
                                Some(
                                    old @ ProfileSource::Local {
                                        binding: LocalBinding::External { .. },
                                    },
                                ),
                                Some(
                                    next @ ProfileSource::Local {
                                        binding: LocalBinding::External { .. },
                                    },
                                ),
                            ) => {
                                canonical = old.reserved_file().clone();
                                *next = old.clone();
                            }
                            (
                                Some(ProfileSource::Local {
                                    binding: LocalBinding::External { .. },
                                }),
                                _,
                            )
                            | (
                                _,
                                Some(ProfileSource::Local {
                                    binding: LocalBinding::External { .. },
                                }),
                            ) => {
                                let _ =
                                    reply.send(Err(ProfilesError::ProfileFileNotWritable { uid }));
                                return Ok(());
                            }
                            _ => {}
                        }
                        let same_slot = match (&previous_source, definition.source()) {
                            (Some(previous), Some(next)) => {
                                Self::retains_materialization(previous, next, &canonical)
                            }
                            _ => false,
                        };
                        if let Some(source) = definition.source_mut() {
                            let materialized = source.materialized_mut();
                            materialized.file = canonical.clone();
                            materialized.updated_at = if same_slot {
                                previous_source
                                    .as_ref()
                                    .and_then(|source| source.materialized().updated_at)
                            } else {
                                None
                            };
                            if let ProfileSource::Remote { subscription, .. } = source {
                                *subscription = match (same_slot, previous_source.as_ref()) {
                                    (
                                        true,
                                        Some(ProfileSource::Remote {
                                            subscription: previous,
                                            ..
                                        }),
                                    ) => previous.clone(),
                                    _ => SubscriptionInfo::default(),
                                };
                            }
                        }
                        let cleanup_path = previous_source.as_ref().and_then(|previous| {
                            let old_path = previous.materialized().file.clone();
                            (definition.source().is_none() || old_path != canonical)
                                .then_some(old_path)
                        });
                        // A definition that becomes remote receives a durable
                        // empty placeholder instead of retaining stale bytes. Its
                        // next refresh replaces it through the file-first
                        // protocol. A changed link is downloaded first instead.
                        let resource = if same_slot {
                            Ok(None)
                        } else {
                            Self::resource_for_definition(state, &uid, &definition, None).await
                        };
                        match resource {
                            Err(error) => Err(error),
                            Ok(resource) => {
                                let mut next = before.clone();
                                let item = next
                                    .items
                                    .get_mut(&uid)
                                    .expect("replacement target remains in the candidate snapshot");
                                item.set_definition(definition);
                                Self::commit_with_resources(
                                    &myself,
                                    state,
                                    expected_version,
                                    &before,
                                    next,
                                    AffectsRule::Touched(uid),
                                    resource,
                                    cleanup_path,
                                    None,
                                    None,
                                )
                                .await
                            }
                        }
                    }
                };
                let _ = reply.send(result);
            }
            ProfilesActorMessage::ApplySyncedFile { request, reply } => {
                let result = Self::apply_synced_file(&myself, state, request).await;
                let _ = reply.send(result);
            }
            ProfilesActorMessage::ReconcileMaterializations => {
                match Self::reconcile_materializations(state).await {
                    Ok(Some(report)) => {
                        Self::log_reconcile_report(&report);
                        // A clean pass leaves no file deferred.
                        if report.degradations.is_empty() {
                            state.sources.complete_deferred();
                        }
                        if !report.content_recovery_pending()
                            && state.gate == ProducerGate::Running
                            && state.allow_external_profiles
                        {
                            if let Err(error) = state.bindings.flush().await {
                                tracing::warn!(%error, "profile authorization persistence still deferred");
                            }
                            Self::retry_bindings(&myself, state).await;
                            let snapshot = Self::current_state(state);
                            state.external_watchers.reconcile(&snapshot, &myself);
                            Self::catch_up_external_files(&myself, state, &snapshot).await;
                        }
                    }
                    Ok(None) => {}
                    Err(error) => {
                        tracing::warn!(
                            error = %error.report(),
                            "profile materialization reconcile failed"
                        );
                    }
                }
            }
            ProfilesActorMessage::StartProducers => Self::start_producers(&myself, state).await,
        }
        Ok(())
    }

    async fn post_stop(
        &self,
        _myself: ActorRef<Self::Msg>,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        if let Some(timer) = state.reconcile_task.take() {
            timer.abort();
        }
        state.external_watchers.shutdown();
        // The downloads are cut short and awaited, so none outlives the actor;
        // their callers learn that the application is shutting down.
        let mut downloads = Vec::new();
        for (_, pending) in state.pending_refresh.drain() {
            pending.task.abort();
            downloads.push((pending.task, pending.reply));
        }
        for (_, pending) in state.pending_imports.drain() {
            pending.task.abort();
            downloads.push((pending.task, Some(pending.reply)));
        }
        for (_, pending) in state.pending_link_changes.drain() {
            pending.task.abort();
            downloads.push((pending.task, Some(pending.reply)));
        }
        for (task, reply) in downloads {
            if let Err(error) = task.await
                && let Ok(panic) = error.try_into_panic()
            {
                std::panic::resume_unwind(panic);
            }
            if let Some(reply) = reply {
                let _ = reply.send(Err(ProfilesError::ShuttingDown));
            }
        }
        Ok(())
    }
}

/// The receipt of a committed source, naming the checked candidate when its
/// file could not be completed yet.
fn committed_receipt(report: &CommitReport) -> SourceOutcome {
    let deferred = report
        .degradations
        .iter()
        .find(|degradation| degradation.code == ProfileDegradationCode::MaterializationDeferred)
        .map(
            |degradation| nyanpasu_runtime_values::configuration::DeferredCompletion {
                message: degradation.message.clone(),
                candidate_snapshot_id: report.deferred_candidate.clone(),
            },
        );
    SourceOutcome::Committed {
        operation_id: report.receipt.operation_id.clone(),
        deferred,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boxed_commit_cause_preserves_display_and_source_chain() {
        use std::error::Error as _;

        use nyanpasu_runtime_values::mutation::CommitAborted;

        let yaml = yaml_serde::from_str::<yaml_serde::Value>("[").unwrap_err();
        let causes = [
            ReplaceIfVersionError::WriteConfig(std::io::Error::other("disk full").into()),
            ReplaceIfVersionError::LocalWrite(yaml.into()),
        ];
        for cause in causes {
            let display = cause.to_string();
            let is_io = matches!(cause, ReplaceIfVersionError::WriteConfig(_));
            let error = ProfilesActor::commit_failure(cause, (None, None), Vec::new());
            assert_eq!(error.to_string(), "the profiles change was not committed");
            let aborted = error
                .source()
                .unwrap()
                .downcast_ref::<CommitAborted>()
                .unwrap();
            assert!(matches!(aborted, CommitAborted::WriteConfig { .. }));
            assert_eq!(aborted.to_string(), "failed to write the config");
            let engine = aborted
                .source()
                .unwrap()
                .downcast_ref::<ReplaceIfVersionError>()
                .unwrap();
            assert_eq!(engine.to_string(), display);
            let original = engine.source().unwrap();
            if is_io {
                assert_eq!(
                    original
                        .downcast_ref::<std::io::Error>()
                        .unwrap()
                        .to_string(),
                    "disk full"
                );
            } else {
                assert!(original.downcast_ref::<yaml_serde::Error>().is_some());
            }
        }

        let error = ProfilesActor::commit_failure(
            ReplaceIfVersionError::ResourceRecovery {
                cause: std::io::Error::other("write failed").into(),
                recovery_error: std::io::Error::other("recovery failed").into(),
            },
            (None, None),
            Vec::new(),
        );
        let ProfilesError::Commit {
            source: recovery, ..
        } = error
        else {
            panic!("expected a commit error");
        };
        assert!(matches!(
            recovery,
            CommitAborted::RecoverAfterWriteFailure { .. }
        ));
        assert_eq!(
            recovery.to_string(),
            "failed to write the config and failed to recover afterwards"
        );
        let Some(ReplaceIfVersionError::ResourceRecovery {
            cause,
            recovery_error,
        }) = recovery
            .source()
            .unwrap()
            .downcast_ref::<ReplaceIfVersionError>()
        else {
            panic!("{recovery:?}");
        };
        assert_eq!(
            cause.downcast_ref::<std::io::Error>().unwrap().to_string(),
            "write failed"
        );
        assert_eq!(
            recovery_error
                .downcast_ref::<std::io::Error>()
                .unwrap()
                .to_string(),
            "recovery failed"
        );
    }

    #[test]
    fn uncertain_publication_fences_the_cached_catalog() {
        let error = ReplaceIfVersionError::PublicationUncertain(
            std::io::Error::other("simulated publication failure").into(),
        );
        let mut fence = None;
        ProfilesActor::fence_commit_failure(&mut fence, &error);
        assert_eq!(fence, Some(ProfileRecoveryRequired::Catalog));
        assert!(matches!(
            ProfilesActor::commit_failure(error, (None, None), Vec::new()),
            ProfilesError::Commit {
                source: CommitAborted::RecoverAfterWriteFailure { .. },
                ..
            }
        ));
    }

    /// Runtime checks follow changed build inputs and touched closure files.
    #[test]
    fn profiles_operations_reach_the_runtime_by_diff_and_content() {
        use nyanpasu_profile_transform::test_support::{file_config, metadata, overlay};

        // current -> `sel` with its scoped transform `scoped`; `global` is a
        // document-level transform; `spare` is reachable from neither.
        let mut base = Profiles::default();
        base.append_item(file_config("sel", "sel.yaml", &["scoped"]));
        base.append_item(overlay("scoped", "scoped.yaml"));
        base.append_item(overlay("global", "global.yaml"));
        base.append_item(file_config("spare", "spare.yaml", &[]));
        base.current = Some(ProfileId("sel".into()));
        base.global_transforms = vec![ProfileId("global".into())];

        // The same document with a remote profile as the current one.
        let mut remote = base.clone();
        remote.append_item(ProfileItem {
            uid: ProfileId("remote".into()),
            metadata: metadata("remote"),
            definition: ProfilesActor::remote_import_definition(
                "https://example.com/sub".parse().unwrap(),
                None,
                RemoteProfileOptions::default(),
                ManagedProfilePath::new("remote.yaml").unwrap(),
                SubscriptionInfo::default(),
                None,
            ),
        });
        remote.current = Some(ProfileId("remote".into()));

        let id = |uid: &str| ProfileId(uid.into());
        let with = |from: &Profiles, change: &dyn Fn(&mut Profiles)| {
            let mut next = from.clone();
            change(&mut next);
            next
        };
        let reconcile = true;
        let cases: Vec<(&str, AffectsRule, Profiles, Profiles, bool)> = vec![
            (
                "select another profile",
                AffectsRule::CurrentChanged,
                base.clone(),
                with(&base, &|p| p.current = Some(id("spare"))),
                reconcile,
            ),
            (
                "delete the current profile",
                AffectsRule::CurrentChanged,
                base.clone(),
                with(&base, &|p| {
                    p.clear_current();
                    p.remove_item_unchecked(&id("sel"));
                }),
                reconcile,
            ),
            (
                "select the current profile again",
                AffectsRule::CurrentChanged,
                base.clone(),
                base.clone(),
                false,
            ),
            (
                "change the global transforms",
                AffectsRule::GlobalChanged,
                base.clone(),
                with(&base, &|p| p.global_transforms.clear()),
                reconcile,
            ),
            (
                "set the same global transforms",
                AffectsRule::GlobalChanged,
                base.clone(),
                base.clone(),
                false,
            ),
            (
                "change the valid fields",
                AffectsRule::Always,
                base.clone(),
                with(&base, &|p| p.valid = vec!["dns".into()]),
                reconcile,
            ),
            (
                "set the same valid fields",
                AffectsRule::Always,
                base.clone(),
                base.clone(),
                false,
            ),
            (
                "save the current profile's file",
                AffectsRule::Touched(id("sel")),
                base.clone(),
                base.clone(),
                reconcile,
            ),
            (
                "save a scoped transform's file",
                AffectsRule::Touched(id("scoped")),
                base.clone(),
                base.clone(),
                reconcile,
            ),
            (
                "save an unrelated profile's file",
                AffectsRule::Touched(id("spare")),
                base.clone(),
                base.clone(),
                false,
            ),
            (
                "patch the options of the current remote profile",
                AffectsRule::Never,
                remote.clone(),
                with(&remote, &|p| {
                    let item = p.items.get_mut(&id("remote")).unwrap();
                    let Some(ProfileSource::Remote { option, .. }) = item.definition.source_mut()
                    else {
                        unreachable!("the fixture is remote")
                    };
                    option.update_interval_minutes = RemoteSyncInterval::DISABLED;
                }),
                reconcile,
            ),
            (
                "patch the options of an unrelated remote profile",
                AffectsRule::Never,
                with(&remote, &|p| p.current = Some(id("sel"))),
                with(&remote, &|p| {
                    p.current = Some(id("sel"));
                    let item = p.items.get_mut(&id("remote")).unwrap();
                    let Some(ProfileSource::Remote { option, .. }) = item.definition.source_mut()
                    else {
                        unreachable!("the fixture is remote")
                    };
                    option.update_interval_minutes = RemoteSyncInterval::DISABLED;
                }),
                false,
            ),
            (
                "rename the current profile",
                AffectsRule::Never,
                base.clone(),
                with(&base, &|p| {
                    p.items.get_mut(&id("sel")).unwrap().metadata.name = "renamed".into()
                }),
                false,
            ),
            (
                "add a profile",
                AffectsRule::Never,
                base.clone(),
                with(&base, &|p| {
                    p.append_item(file_config("added", "added.yaml", &[]));
                }),
                false,
            ),
            (
                "move the current profile into a new folder",
                AffectsRule::Never,
                base.clone(),
                with(&base, &|p| {
                    p.apply_layout(ProfileLayout {
                        folders: vec![ProfileFolder {
                            id: FolderId("f1".into()),
                            name: "Work".into(),
                            members: vec![id("sel")],
                        }],
                        ungrouped: vec![id("spare")],
                    })
                    .unwrap();
                }),
                false,
            ),
            (
                "reorder the profiles inside a folder",
                AffectsRule::Never,
                with(&base, &|p| {
                    p.apply_layout(ProfileLayout {
                        folders: vec![ProfileFolder {
                            id: FolderId("f1".into()),
                            name: "Work".into(),
                            members: vec![id("sel"), id("spare")],
                        }],
                        ungrouped: vec![],
                    })
                    .unwrap();
                }),
                with(&base, &|p| {
                    p.apply_layout(ProfileLayout {
                        folders: vec![ProfileFolder {
                            id: FolderId("f1".into()),
                            name: "Work".into(),
                            members: vec![id("spare"), id("sel")],
                        }],
                        ungrouped: vec![],
                    })
                    .unwrap();
                }),
                false,
            ),
        ];
        for (case, rule, before, after, expected) in cases {
            let hints = ProfilesActor::candidate_content(&rule, &after);
            assert_eq!(
                impact::reaches_runtime(&before, &after, &hints.touched),
                expected,
                "{case}"
            );
        }
    }

    /// Round-2 review fix regression pins: Config subscriptions must carry
    /// proxies (legacy remote.rs semantics); overlays only need a mapping.
    #[test]
    fn config_content_requires_proxies_key() {
        let config = nyanpasu_profile_transform::test_support::file_config("p1", "p1.yaml", &[]);
        assert!(ProfilesActor::validate_fetched_content(&config.definition, "{}\n").is_err());
        assert!(
            ProfilesActor::validate_fetched_content(&config.definition, "proxies: []\n").is_ok()
        );
        assert!(
            ProfilesActor::validate_fetched_content(&config.definition, "proxy-providers: {}\n")
                .is_ok()
        );
    }

    #[test]
    fn overlay_content_needs_only_a_mapping() {
        let overlay = nyanpasu_profile_transform::test_support::overlay("t1", "t1.yaml");
        assert!(ProfilesActor::validate_fetched_content(&overlay.definition, "a: 1\n").is_ok());
    }

    #[test]
    fn synced_name_syncs_only_unpinned_profiles_with_a_server_name() {
        // Not user-named + server name present -> adopt it.
        assert_eq!(
            synced_name(false, &Some("Server Name".into())),
            Some("Server Name".into())
        );
        // User-named -> never overwritten, even with a server name.
        assert_eq!(synced_name(true, &Some("Server Name".into())), None);
        // No server name / blank server name -> keep the current name.
        assert_eq!(synced_name(false, &None), None);
        assert_eq!(synced_name(false, &Some("   ".into())), None);
    }
}

#[cfg(test)]
mod runtime_gate_tests;
