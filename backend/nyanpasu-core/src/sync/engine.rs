//! One sync cycle: scan, fetch, plan, download, validate, snapshot, upload, commit, confirm, apply, finalize.
//!
//! The engine is a value, not an actor: the actor owns the settings, the
//! status and the one-cycle-at-a-time rule, and calls this with them. Every
//! phase is safe to abandon because planning is by content, not by remembered
//! intent, so a crash simply replans on the next cycle.

use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

use nyanpasu_config::sync::{
    ConflictKind, ConflictSide, ObjectId, PortableDocument, advance_agreed, catalog_entries,
    copy_unit, portable_profile_files, project_application, project_clash, project_profiles,
};
use nyanpasu_contracts::sync::{
    JoinStrategy, MAX_OBJECT_BYTES, PutCondition, RemoteError, RemoteStore, RemoteStoreFactory,
};
use nyanpasu_paths::{ItemCodec, LogicalPath};
use nyanpasu_runtime_values::sync::{
    BlockedItem, SyncBlockedReason, SyncChanges, SyncConflict, SyncConflictKind, SyncError,
    SyncOutcome, SyncPhase, SyncProgress, SyncStatus,
};
use nyanpasu_state_engine::Version;
use snafu::ResultExt as _;

use super::{
    commit::{
        ChangedAt, CommitCodec, CommitDevice, CommitError, CommitId, CommitItem, CommitManifest,
        CommitNaming, DeviceId, LiveItem, VaultEncryption, VaultFormat, VaultId,
    },
    plan::{self, ItemAction, Plan, PortableState, SideItem, remote_state},
    ports::{
        APPLICATION_ITEM, ApplyError, ApplyOutcome, CLASH_ITEM, FileChange, PROFILES_ITEM,
        ProfileCapture, ProfileFiles, ScannedFile, SyncPorts,
    },
    state::{BaselineItem, SyncMeta, baseline_state},
};

mod error;
mod local;
mod replica;
mod restore;
pub(super) use replica::{check_promotion, copy_head};

pub use error::{
    ApplySnafu, CancelledSnafu, CommitSnafu, CycleError, DocumentSnafu, ObjectIdSnafu, PlanSnafu,
    RemoteSnafu, StateSnafu, VaultMismatchSnafu, VaultTooNewSnafu,
};
use local::{FileObjects, blocks, fixed_key, read_disk_items, scanned_file, stage_profile_files};
pub use restore::RestoreReport;
pub(super) use restore::restore_snapshot;

/// The directory a vault occupies below the provider root.
const VAULT_DIRECTORY: &str = "nyanpasu-sync";
const FORMAT_KEY: &str = "format.json";
const COMMITS_PREFIX: &str = "commits/";
const OBJECTS_PREFIX: &str = "objects/";
pub(super) const MAX_HISTORY: usize = 1024;

/// What one cycle did, for the report and the status.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CycleReport {
    pub outcome: Option<SyncOutcome>,
    pub pushed: u32,
    pub pulled: u32,
    pub merged: u32,
    pub blocked: Vec<BlockedItem>,
    pub conflicts: Vec<SyncConflict>,
    pub head: Option<nyanpasu_runtime_values::sync::SyncHead>,
    pub(super) confirmed: Option<(VaultId, super::commit::CommitId)>,
    /// Another device wrote this generation first; the cycle must replan.
    pub contended: bool,
    /// The head diverged from this device's baseline; the two were merged.
    pub diverged: bool,
    /// An owner moved during the cycle; a fresh cycle must replan.
    pub replan: bool,
}

/// A completed backup authorizes only this rejoin target and strategy.
pub struct Rejoin {
    pub target: SyncError,
    pub strategy: JoinStrategy,
}

pub struct CycleApproval {
    pub rejoin: Option<Rejoin>,
    pub deletion: Option<String>,
}

/// One cycle's inputs, all owned by the actor that calls it.
pub struct CycleInput<'a> {
    pub ports: &'a SyncPorts,
    pub store: Arc<dyn RemoteStore>,
    pub settings: &'a nyanpasu_contracts::sync::SyncSettings,
    pub status: &'a mut SyncStatus,
    /// A manual trigger retries candidates the core refused.
    pub retry_blocked: bool,
    pub approval: Option<&'a CycleApproval>,
}

/// Runs one cycle and returns what it did.
///
/// # Errors
///
/// [`CycleError`] when a phase cannot complete; the caller reports it as the
/// cycle's failure and leaves the baseline untouched.
pub async fn run_cycle(input: CycleInput<'_>) -> Result<CycleReport, CycleError> {
    let CycleInput {
        ports,
        store,
        settings,
        status,
        retry_blocked,
        approval,
    } = input;
    if ports.shutdown.is_cancelled() {
        return Err(CycleError::Cancelled);
    }
    enter(ports, status, SyncPhase::Scanning);
    let mut report = CycleReport::default();
    let state_store = Arc::clone(&ports.state);
    let mut loaded = nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || state_store.load()).await,
    )
    .context(StateSnafu)?;
    let mut scan = scan(ports).await?;
    report.blocked.clone_from(&scan.blocked);
    status.blocked_items.clone_from(&report.blocked);

    enter(ports, status, SyncPhase::Fetching);
    let rejoin = approval.and_then(|approval| approval.rejoin.as_ref());
    let (history, previous) = fetch_for_cycle(store.as_ref(), &mut loaded, rejoin).await?;
    // Preserve pre-V3 vault identities on upgrade. A new vault or a copied
    // baseline gets a fresh author id, independent of the installation id.
    let machine = &ports.machine;
    if loaded.meta.device_id.is_none()
        || loaded
            .meta
            .machine_id
            .as_ref()
            .map_or(machine.cloned_from.is_some(), |id| id != &machine.id)
    {
        loaded.meta.device_id = Some(DeviceId::new(&nanoid::nanoid!()));
    }
    loaded.meta.machine_id = Some(machine.id.clone());
    loaded.meta.primary_id.clone_from(&settings.primary_id);
    loaded.meta.primary_fingerprint = settings
        .provider
        .as_ref()
        .and_then(|provider| super::settings::fingerprint(provider, settings.network));
    let rebuild = rejoin.is_some() && loaded.meta.vault_id.is_none();
    let diverged =
        resolve_base_documents(store.as_ref(), &mut loaded, &history.commits, &scan).await?;
    let head = history.commits.into_iter().next();
    expire_unapplied(&mut loaded, head.as_ref());
    let remote_head = remote_state(head.as_ref());
    let mut remote = remote_head.clone();
    // A document merge needs both projections, including the remote one. A
    // device joining a vault has no baseline document, so it must fetch the
    // head's documents here rather than treat them as opaque files.
    let RemoteDocuments {
        decoded,
        unreadable,
    } = fetch_remote_documents(store.as_ref(), head.as_ref()).await?;
    let documents = pair_documents(&scan, &mut remote, decoded);

    report.diverged = diverged;
    status.diverged = diverged;

    enter(ports, status, SyncPhase::Planning);
    let mut baseline_state = baseline_state(&loaded.baseline);
    // A tombstone alone is not a common base, even when its last hash
    // matches a local icon. Only a trusted baseline can establish a deletion.
    scan.exclude_unreadable(&mut baseline_state, &mut remote);
    let states = [&mut baseline_state, &mut scan.local, &mut remote];
    report.blocked.extend(hold_unreadable(
        &unreadable,
        states,
        &mut loaded.meta.unapplied,
    ));
    status.blocked_items.clone_from(&report.blocked);
    let skipped: BTreeSet<_> = scan
        .blocked
        .iter()
        .filter_map(|item| item.item.strip_prefix("profiles/"))
        .collect();
    let pinned = pinned();
    let policy = if loaded.meta.baseline_commit.is_none() {
        use nyanpasu_config::sync::ConflictPolicy;
        match rejoin.map_or(settings.join_strategy, |review| review.strategy) {
            JoinStrategy::PreferLocal => ConflictPolicy::LocalWins,
            JoinStrategy::PreferRemote => ConflictPolicy::RemoteWins,
            JoinStrategy::Review => ConflictPolicy::Manual,
        }
    } else {
        settings.conflict_policy
    };
    let pending = loaded.conflicts.iter().map(unit_key).collect();
    let input = plan::PlanInput {
        baseline: &baseline_state,
        local: &scan.local,
        remote: &remote,
        documents: &documents,
        base_documents: &loaded.baseline_documents,
        policy,
        pinned: &pinned,
        resolutions: &BTreeMap::new(),
        active_dependencies: &scan.active_dependencies,
        pending: &pending,
    };
    let resolutions = current_resolutions(&loaded.conflicts, &input, &skipped)?;
    let plan = plan::plan_excluding(
        plan::PlanInput {
            resolutions: &resolutions,
            ..input
        },
        &skipped,
    )
    .context(PlanSnafu)?;
    check_deletions(
        &plan,
        &scan,
        head.as_ref(),
        loaded.meta.vault_id.as_ref(),
        approval,
    )?;
    report.conflicts = conflicts_from(&plan);
    report.conflicts.extend(
        loaded
            .conflicts
            .iter()
            .filter(|old| {
                unreadable
                    .iter()
                    .any(|(document, _)| local::held_by(document, &old.item))
            })
            .cloned(),
    );
    status.open_conflicts = report.conflicts.len() as u32;
    if plan.items.is_empty() {
        if rebuild {
            enter(ports, status, SyncPhase::Committing);
            prepare_marker(store.as_ref(), &mut loaded.meta, true).await?;
        }
        finish_unchanged(
            ports,
            status,
            &mut loaded,
            previous.as_ref(),
            head.as_ref(),
            &mut report,
        )
        .await?;
        return Ok(report);
    }
    status.progress = Some(SyncProgress {
        done: 0,
        total: plan.items.len() as u32,
    });

    enter(ports, status, SyncPhase::Downloading);
    let downloaded = download(store.as_ref(), &plan, &remote_head, &scan.local).await?;

    enter(ports, status, SyncPhase::Validating);
    let input = ApplyInput {
        plan: &plan,
        scan: &scan,
        downloaded: &downloaded,
        loaded: &loaded,
        retry_blocked,
    };
    let failure = validate_candidates(ports, &input, &remote_head, &mut report).await;
    let paused = failure.is_some();
    // Planning consumes matching choices, but none has taken effect yet.
    if paused || report.replan {
        if rejoin.is_some() {
            // The persisted identity still points at the previous vault.
            report
                .conflicts
                .clone_from(&previous.as_ref().unwrap_or(&loaded).conflicts);
        } else {
            retain_choices(&mut report, &loaded.conflicts, &resolutions, None);
        }
        status.open_conflicts = report
            .conflicts
            .iter()
            .filter(|conflict| conflict.resolution.is_none())
            .count() as u32;
    }
    if let Some((path, reason)) = failure {
        if rejoin.is_some() {
            report.blocked.push(BlockedItem {
                item: path.to_string(),
                reason,
            });
        } else {
            record_preflight_block(ports, &input, &mut report, path, reason).await?;
        }
        status.blocked_items.clone_from(&report.blocked);
    }
    if report.replan || paused {
        status.progress = None;
        let outcome = graded(&report, SyncOutcome::UpToDate);
        finish(&mut report, status, outcome, SyncChanges::default());
        return Ok(report);
    }

    enter(ports, status, SyncPhase::Snapshotting);
    // A pre-image must be a pair that actually existed: file bytes come from
    // the guarded capture, and the documents are read now. Profiles keeps the
    // catalog bytes captured under the same guard as its files.
    capture_and_store_snapshot(ports, &plan, &scan, loaded.meta.vault_id.clone()).await?;

    let merged = merged_objects(&plan, &scan);

    enter(ports, status, SyncPhase::Uploading);
    upload(store.as_ref(), &plan, &scan.objects, &merged).await?;

    enter(ports, status, SyncPhase::Committing);
    let naming = prepare_marker(store.as_ref(), &mut loaded.meta, rebuild).await?;
    // No remote waits between this version check and the manifest write.
    if ports.portable.versions() != scan.versions() {
        report.replan = true;
        status.progress = None;
        finish(
            &mut report,
            status,
            SyncOutcome::Failed,
            SyncChanges::default(),
        );
        return Ok(report);
    }
    let proposed = commit(
        store.as_ref(),
        &loaded.meta,
        settings,
        CommitInput {
            naming,
            plan: &plan,
            objects: &scan.objects,
            merged: &merged,
            head: head.as_ref(),
            torn: &history.torn,
        },
    )
    .await?;

    enter(ports, status, SyncPhase::Confirming);
    let confirmed = fetch_head(store.as_ref(), &loaded.meta).await?;
    report.head = confirmed.as_ref().map(super::status::summarize_head);
    status.head = report.head.clone();
    let Some(commit) = proposed.filter(|candidate| {
        confirmed
            .as_ref()
            .is_some_and(|head| head.is_ancestor_of(&candidate.id))
    }) else {
        report.contended = true;
        report.conflicts = previous.unwrap_or(loaded).conflicts;
        status.open_conflicts = report.conflicts.len() as u32;
        status.progress = None;
        status.last_error = Some(SyncError::Storage {
            reason: "another device committed concurrently; sync again".to_owned(),
        });
        finish(
            &mut report,
            status,
            SyncOutcome::Failed,
            SyncChanges::default(),
        );
        return Ok(report);
    };
    let extended = confirmed.is_some_and(|head| head.id != commit.id);
    let outcomes = if extended {
        report.replan = true;
        plan.items
            .iter()
            .filter(|item| item.local_change(&scan.local).is_some())
            .map(|item| (item.logical.clone(), ApplyOutcome::VersionConflict))
            .collect()
    } else {
        enter(ports, status, SyncPhase::Applying);
        apply_local(
            ports,
            ApplyInput {
                plan: &plan,
                downloaded: &downloaded,
                scan: &scan,
                loaded: &loaded,
                retry_blocked,
            },
            &mut report,
        )
        .await?
    };

    enter(ports, status, SyncPhase::Finalizing);
    retain_choices(
        &mut report,
        &loaded.conflicts,
        &resolutions,
        Some(&outcomes),
    );
    advance_baseline(&mut loaded, &plan, &scan, &outcomes)?;
    let blocked = if extended {
        loaded.blocked.clone()
    } else {
        refusals(&plan, &scan, &downloaded, &outcomes)
    };
    persist_cycle(
        ports,
        &mut loaded,
        previous.as_ref(),
        &commit,
        &report,
        &blocked,
    )
    .await?;
    report.confirmed = loaded
        .meta
        .vault_id
        .clone()
        .zip(loaded.meta.baseline_commit.clone());
    status.last_success_at = loaded.meta.last_success_at;
    // The status carries the refusals and unavailable checks this cycle found.
    status.blocked_items.clone_from(&report.blocked);

    status.progress = None;
    let committed = if outcomes
        .values()
        .any(|outcome| matches!(outcome, ApplyOutcome::Committed { deferred: true }))
    {
        SyncOutcome::Degraded
    } else {
        SyncOutcome::Synced
    };
    let outcome = graded(&report, committed);
    if report.replan {
        status.last_error = Some(SyncError::Storage {
            reason: "local configuration changed during sync; sync again".to_owned(),
        });
    }
    let changes = completed_changes(&plan, &outcomes);
    finish(&mut report, status, outcome, changes);
    Ok(report)
}

fn enter(ports: &SyncPorts, status: &mut SyncStatus, phase: SyncPhase) {
    status.phase = phase;
    ports.status.progress(status);
}

fn expire_unapplied(loaded: &mut super::state::LoadedState, head: Option<&CommitManifest>) {
    let Some(head) = head else {
        loaded.meta.unapplied.clear();
        return;
    };
    loaded.meta.unapplied.retain(|path, _| {
        let remote = head.items.get(path).and_then(CommitItem::sha256);
        remote != loaded.baseline.get(path).map(|item| &item.sha256)
    });
}

fn pair_documents(
    scan: &Scan,
    remote: &mut PortableState,
    documents: BTreeMap<LogicalPath, PortableDocument>,
) -> BTreeMap<LogicalPath, (PortableDocument, PortableDocument)> {
    let mut pairs = BTreeMap::new();
    for (logical, document) in documents {
        if let Some(local) = scan.documents.get(&logical) {
            pairs.insert(logical.clone(), (local.clone(), document.clone()));
        }
        if let Some(side) = remote.get_mut(&logical) {
            side.document = Some(document);
        }
    }
    pairs
}

fn current_resolutions(
    conflicts: &[SyncConflict],
    input: &plan::PlanInput<'_>,
    skipped: &BTreeSet<&str>,
) -> Result<BTreeMap<String, ConflictSide>, CycleError> {
    let mut resolutions = resolution_map(conflicts);
    if resolutions.is_empty() {
        return Ok(resolutions);
    }
    let undecided = plan::PlanInput {
        policy: nyanpasu_config::sync::ConflictPolicy::Manual,
        ..*input
    };
    let pending = plan::plan_excluding(undecided, skipped).context(PlanSnafu)?;
    let current = conflicts_from(&pending);
    resolutions.retain(|id, _| {
        conflicts
            .iter()
            .any(|old| unit_key(old) == *id && current.iter().any(|new| same_conflict(old, new)))
    });
    Ok(resolutions)
}

fn incomplete(outcomes: &BTreeMap<LogicalPath, ApplyOutcome>, path: &LogicalPath) -> bool {
    outcomes
        .get(path)
        .is_some_and(|result| !matches!(result, ApplyOutcome::Committed { .. }))
}

fn retain_choices(
    report: &mut CycleReport,
    conflicts: &[SyncConflict],
    resolutions: &BTreeMap<String, ConflictSide>,
    outcomes: Option<&BTreeMap<LogicalPath, ApplyOutcome>>,
) {
    for old in conflicts {
        if resolutions.contains_key(&unit_key(old))
            && outcomes.is_none_or(|outcomes| {
                LogicalPath::parse(&old.item).is_ok_and(|path| incomplete(outcomes, &path))
                    || (old.unit == "owner" && incomplete(outcomes, &fixed_key(PROFILES_ITEM)))
            })
            && !report.conflicts.iter().any(|new| new.id == old.id)
        {
            report.conflicts.push(old.clone());
        }
    }
}

fn completed_changes(plan: &Plan, outcomes: &BTreeMap<LogicalPath, ApplyOutcome>) -> SyncChanges {
    let count = |action| {
        plan.with_action(action)
            .filter(|item| !incomplete(outcomes, &item.logical))
            .count() as u32
    };
    SyncChanges {
        pushed: count(ItemAction::Push),
        pulled: count(ItemAction::Pull),
        merged: count(ItemAction::Merge),
    }
}

fn graded(report: &CycleReport, clean: SyncOutcome) -> SyncOutcome {
    match (report.replan, report.blocked.is_empty()) {
        (true, _) => SyncOutcome::Failed,
        (false, true) => clean,
        (false, false) => SyncOutcome::Degraded,
    }
}

async fn finish_unchanged(
    ports: &SyncPorts,
    status: &mut SyncStatus,
    loaded: &mut super::state::LoadedState,
    previous: Option<&super::state::LoadedState>,
    head: Option<&CommitManifest>,
    report: &mut CycleReport,
) -> Result<(), CycleError> {
    if let Some(head) = head {
        persist_cycle(ports, loaded, previous, head, report, &[]).await?;
        report.confirmed = loaded
            .meta
            .vault_id
            .clone()
            .zip(loaded.meta.baseline_commit.clone());
        status.last_success_at = loaded.meta.last_success_at;
    }
    report.diverged = false;
    status.diverged = false;
    report.head = head.map(super::status::summarize_head);
    status.head = report.head.clone();
    let outcome = graded(report, SyncOutcome::UpToDate);
    finish(report, status, outcome, SyncChanges::default());
    Ok(())
}

fn finish(
    report: &mut CycleReport,
    status: &mut SyncStatus,
    outcome: SyncOutcome,
    changes: SyncChanges,
) {
    report.outcome = Some(outcome);
    report.pushed = changes.pushed;
    report.pulled = changes.pulled;
    report.merged = changes.merged;
    status.phase = SyncPhase::Idle;
    status.last_result = report.outcome;
    if outcome != SyncOutcome::Failed {
        status.last_error = None;
    }
    status.last_changes = Some(changes);
}

fn same_conflict(old: &SyncConflict, new: &SyncConflict) -> bool {
    old.item == new.item
        && old.unit == new.unit
        && old.local == new.local
        && old.remote == new.remote
        && old.kind == new.kind
}

struct Scan {
    local: PortableState,
    application_version: Version,
    clash_version: Version,
    profiles_version: Version,
    active_profile: Option<String>,
    active_dependencies: indexmap::IndexSet<nyanpasu_config::profile::ProfileId>,
    profile_files: BTreeSet<String>,
    /// The full on-disk catalog bytes captured under the same guard as the
    /// profile files, so a pre-image is a pair that existed.
    profile_document: Vec<u8>,
    /// Every document this device holds, keyed by logical path.
    documents: BTreeMap<LogicalPath, PortableDocument>,
    /// The canonical bytes of every local item, keyed by logical path.
    objects: BTreeMap<LogicalPath, Vec<u8>>,
    blocked: Vec<BlockedItem>,
}

impl Scan {
    fn versions(&self) -> [Version; 3] {
        [
            self.application_version,
            self.clash_version,
            self.profiles_version,
        ]
    }

    fn file(&self, logical: &LogicalPath) -> ScannedFile<'_> {
        scanned_file(&self.objects, &self.profile_files, logical)
    }

    fn exclude_unreadable(&self, baseline: &mut PortableState, remote: &mut PortableState) {
        for item in &self.blocked {
            let Ok(key) = LogicalPath::parse(&item.item) else {
                continue;
            };
            if item.reason == SyncBlockedReason::CaseCollision {
                for state in [&mut *baseline, &mut *remote] {
                    state.retain(|path, _| !blocks(item, path));
                }
            } else {
                baseline.remove(&key);
                remote.remove(&key);
            }
        }
    }

    fn blocks(&self, path: &LogicalPath) -> bool {
        self.blocked.iter().any(|item| blocks(item, path))
    }
}

async fn scan(ports: &SyncPorts) -> Result<Scan, CycleError> {
    let application = ports.portable.application().await.context(ApplySnafu)?;
    let clash = ports.portable.clash().await.context(ApplySnafu)?;
    // One guarded read yields the committed catalog, its version and the bytes
    // of the files it names, so a promoted file can never be paired with the
    // catalog that preceded it.
    let profiles = ports
        .portable
        .profiles(ProfileCapture::Sync)
        .await
        .context(ApplySnafu)?;
    let (mut blocked, disk) = read_disk_items(ports, None).await?;

    let mut local = PortableState::new();
    let mut documents = BTreeMap::new();
    let mut objects = BTreeMap::new();
    let projections = [
        (
            APPLICATION_ITEM,
            project_application(&application.state).context(DocumentSnafu)?,
        ),
        (
            CLASH_ITEM,
            project_clash(&clash.state).context(DocumentSnafu)?,
        ),
        (
            PROFILES_ITEM,
            project_profiles(&profiles.state).context(DocumentSnafu)?,
        ),
    ];
    for (key, document) in projections {
        let logical = fixed_key(key);
        let bytes = document.to_canonical_bytes();
        objects.insert(logical.clone(), bytes);
        local.insert(logical.clone(), SideItem::document(document.clone()));
        documents.insert(logical, document);
    }
    let profile_objects = FileObjects::from_capture(profiles.files);
    blocked.extend(profile_objects.blocked);
    blocked.extend(disk.blocked);
    for (logical, bytes) in profile_objects.objects.into_iter().chain(disk.objects) {
        local.insert(
            logical.clone(),
            SideItem::present(ObjectId::of(&bytes).as_str()),
        );
        objects.insert(logical, bytes);
    }
    let active = profiles.state.current.as_ref();
    Ok(Scan {
        local,
        application_version: application.version,
        clash_version: clash.version,
        profiles_version: profiles.version,
        active_profile: active.map(|id| id.0.clone()),
        active_dependencies: profiles.state.runtime_profile_dependencies(active),
        profile_files: portable_profile_files(&profiles.state),
        documents,
        objects,
        blocked,
        profile_document: profiles.document,
    })
}

pub(super) async fn fetch_head(
    store: &dyn RemoteStore,
    meta: &SyncMeta,
) -> Result<Option<CommitManifest>, CycleError> {
    let (_, history) = fetch_history(store, meta).await?;
    Ok(history.commits.into_iter().next())
}

async fn fetch_for_cycle(
    store: &dyn RemoteStore,
    loaded: &mut super::state::LoadedState,
    rejoin: Option<&Rejoin>,
) -> Result<(History, Option<super::state::LoadedState>), CycleError> {
    let (id, mut history) = fetch_history(store, &SyncMeta::default()).await?;
    let target = rejoin.map(|review| &review.target);
    let mut reset = false;
    match (&loaded.meta.vault_id, &id) {
        (Some(expected), Some(found)) if expected != found => {
            if !matches!(target, Some(SyncError::VaultMismatch { found: reviewed }) if reviewed == found.as_str())
            {
                return Err(CycleError::VaultMismatch {
                    found: found.as_str().to_owned(),
                    expected: expected.as_str().to_owned(),
                });
            }
            reset = true;
        }
        (Some(_), None) => {
            history = read_history(store).await?;
            let head = history.commits.first().map(|commit| commit.id.to_string());
            let shared = history.commits.iter().any(|commit| {
                loaded.meta.baseline_commit.as_ref() == Some(&commit.id)
                    || loaded.meta.baseline_ancestors.contains(&commit.id)
            });
            if !matches!(target, Some(SyncError::VaultCleared { head: reviewed, shared: common }) if reviewed == &head && *common == shared)
            {
                return Err(CycleError::VaultCleared { head, shared });
            }
            reset = !shared;
        }
        _ if rejoin.is_some() => return Err(CycleError::PlanChanged),
        _ => {}
    }
    // Plan against a fresh baseline without losing the state that is
    // still on disk until the replacement vault commits successfully.
    let previous = reset.then(|| std::mem::take(loaded));
    if let Some(previous) = &previous {
        loaded.meta.targets.clone_from(&previous.meta.targets);
        loaded
            .meta
            .target_fingerprints
            .clone_from(&previous.meta.target_fingerprints);
    }
    loaded.meta.vault_id = id;
    Ok((history, previous))
}

async fn prepare_marker(
    store: &dyn RemoteStore,
    meta: &mut SyncMeta,
    rebuild: bool,
) -> Result<CommitNaming, CycleError> {
    let new_id = meta
        .vault_id
        .is_none()
        .then(|| VaultId::new(&nanoid::nanoid!()));
    let vault = ensure_vault(store, new_id.as_ref()).await?;
    if rebuild && new_id.as_ref() != Some(&vault.vault_id) {
        return Err(CycleError::PlanChanged);
    }
    check_vault(meta, &vault)?;
    meta.vault_id = Some(vault.vault_id);
    Ok(vault.commit_naming)
}

async fn fetch_history(
    store: &dyn RemoteStore,
    meta: &SyncMeta,
) -> Result<(Option<VaultId>, History), CycleError> {
    let bytes = match store.get(FORMAT_KEY).await {
        Ok(bytes) => bytes,
        Err(RemoteError::NotFound { .. }) if meta.vault_id.is_some() => {
            return Err(CycleError::PlanChanged);
        }
        Err(RemoteError::NotFound { .. }) => return Ok((None, History::default())),
        Err(source) => return Err(CycleError::Remote { source }),
    };
    let format = VaultFormat::parse(&bytes).context(CommitSnafu)?;
    check_vault(meta, &format)?;
    Ok((Some(format.vault_id), read_history(store).await?))
}

fn check_vault(meta: &SyncMeta, format: &VaultFormat) -> Result<(), CycleError> {
    if let Some(expected) = &meta.vault_id
        && expected != &format.vault_id
    {
        return Err(CycleError::VaultMismatch {
            found: format.vault_id.as_str().to_owned(),
            expected: expected.as_str().to_owned(),
        });
    }
    if format.format > super::commit::COMMIT_FORMAT {
        return Err(CycleError::VaultTooNew {
            found: format.format,
            supported: super::commit::COMMIT_FORMAT,
        });
    }
    Ok(())
}

/// The pre-image of every item the cycle will change locally.
///
/// The bytes are the ones the cycle already captured, so a pre-image is a pair
/// that actually existed; only the Application and Clash documents, which have
/// no shared lock, are read here.
async fn capture_and_store_snapshot(
    ports: &SyncPorts,
    plan: &Plan,
    scan: &Scan,
    vault: Option<VaultId>,
) -> Result<(), CycleError> {
    let mut targets = Vec::new();
    for item in &plan.items {
        if item.local_change(&scan.local).is_none() {
            continue;
        }
        let source = match item.logical.as_str() {
            PROFILES_ITEM => PreImage::Captured(Some(scan.profile_document.clone())),
            APPLICATION_ITEM | CLASH_ITEM => PreImage::Document,
            _ => PreImage::Captured(scan.objects.get(&item.logical).cloned()),
        };
        targets.push((item.logical.clone(), source));
    }
    store_snapshot(ports, targets, None, vault).await
}

/// Where the current bytes of one item come from.
enum PreImage {
    /// Already read under its owner's guard; `None` when it does not exist.
    Captured(Option<Vec<u8>>),
    /// A configuration document, read from disk.
    Document,
}

/// Snapshots the current bytes of `targets`, keeping the snapshot `keep`.
async fn store_snapshot(
    ports: &SyncPorts,
    targets: Vec<(LogicalPath, PreImage)>,
    keep: Option<String>,
    vault: Option<VaultId>,
) -> Result<(), CycleError> {
    if targets.is_empty() {
        return Ok(());
    }
    let files = Arc::clone(&ports.files);
    let snapshots = Arc::clone(&ports.snapshots);
    nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || {
            let mut pre_images = BTreeMap::new();
            for (logical, source) in targets {
                let bytes = match source {
                    PreImage::Captured(bytes) => bytes,
                    PreImage::Document => Some(
                        files
                            .read_document(&logical)
                            .context(ApplySnafu)?
                            .unwrap_or_default(),
                    ),
                };
                if let Some(bytes) = bytes {
                    pre_images.insert(logical, bytes);
                }
            }
            if !pre_images.is_empty() {
                snapshots
                    .capture_for(
                        &pre_images,
                        keep.as_deref(),
                        vault.as_ref().map(VaultId::as_str),
                    )
                    .context(ApplySnafu)?;
            }
            Ok::<_, CycleError>(())
        })
        .await,
    )
}

/// Only follow links from the selected head. A manifest merely appearing in the
/// listing may belong to a competing branch at the same generation.
fn history_includes(history: &[CommitManifest], ancestor: &CommitId) -> bool {
    let Some(head) = history.first() else {
        return false;
    };
    let mut reachable = std::collections::BTreeSet::from([&head.id]);
    for commit in history {
        if reachable.remove(&commit.id) {
            if commit.is_ancestor_of(ancestor) {
                return true;
            }
            reachable.extend(&commit.ancestors);
        }
    }
    false
}

async fn resolve_base_documents(
    store: &dyn RemoteStore,
    loaded: &mut super::state::LoadedState,
    history: &[CommitManifest],
    scan: &Scan,
) -> Result<bool, CycleError> {
    let (Some(head), Some(baseline)) = (history.first(), &loaded.meta.baseline_commit) else {
        loaded.baseline.retain(|path, _| scan.blocks(path));
        loaded.baseline_documents.clear();
        return Ok(false);
    };
    if history_includes(history, baseline) {
        return Ok(false);
    }

    let common = std::iter::once(&head.id)
        .chain(&head.ancestors)
        .find(|id| loaded.meta.baseline_ancestors.contains(id));
    let ancestor = common.and_then(|id| history.iter().find(|commit| &commit.id == id));
    let (mut items, mut documents) = match ancestor {
        Some(ancestor) => (
            live_baseline(ancestor)?,
            fetch_remote_documents(store, Some(ancestor)).await?.decoded,
        ),
        None => shared_baseline(loaded, head, scan),
    };
    keep_open_units(loaded, &mut items, &mut documents);
    // Keep each unreadable file at its last locally agreed revision.
    items.retain(|path, _| !scan.blocks(path));
    items.extend(
        loaded
            .baseline
            .iter()
            .filter(|(path, _)| scan.blocks(path))
            .map(|(path, item)| (path.clone(), item.clone())),
    );
    loaded.baseline = items;
    loaded.baseline_documents = documents;
    Ok(true)
}

fn live_baseline(
    commit: &CommitManifest,
) -> Result<BTreeMap<LogicalPath, BaselineItem>, CycleError> {
    let mut items = BTreeMap::new();
    for (path, item) in &commit.items {
        if let CommitItem::Live(live) = item {
            let codec = live.codec.into_item_codec(path).context(CommitSnafu)?;
            let sha256 = live.sha256.clone();
            items.insert(path.clone(), BaselineItem { sha256, codec });
        }
    }
    Ok(items)
}

fn shared_baseline(
    loaded: &super::state::LoadedState,
    head: &CommitManifest,
    scan: &Scan,
) -> (
    BTreeMap<LogicalPath, BaselineItem>,
    BTreeMap<LogicalPath, PortableDocument>,
) {
    let mut items = loaded.baseline.clone();
    items.retain(|path, item| {
        let remote = head.items.get(path).and_then(CommitItem::sha256);
        scan.local.contains_key(path) && remote == Some(&item.sha256)
    });
    let mut documents = loaded.baseline_documents.clone();
    documents.retain(|path, _| items.contains_key(path));
    (items, documents)
}

fn keep_open_units(
    loaded: &super::state::LoadedState,
    items: &mut BTreeMap<LogicalPath, BaselineItem>,
    documents: &mut BTreeMap<LogicalPath, PortableDocument>,
) {
    let catalog = fixed_key(PROFILES_ITEM);
    let saved = loaded
        .baseline_documents
        .get(&catalog)
        .map_or_else(BTreeMap::new, catalog_entries);
    let mut units = Vec::new();
    for (path, pending) in &loaded.meta.unapplied {
        if pending.is_empty() {
            match loaded.baseline.get(path) {
                Some(item) => items.insert(path.clone(), item.clone()),
                None => items.remove(path),
            };
            match loaded.baseline_documents.get(path) {
                Some(document) => documents.insert(path.clone(), document.clone()),
                None => documents.remove(path),
            };
        } else {
            units.extend(pending.iter().map(|unit| (path.clone(), unit.clone())));
        }
    }
    for conflict in &loaded.conflicts {
        let Ok(path) = LogicalPath::parse(&conflict.item) else {
            continue;
        };
        if document_keys().contains(&path) {
            units.push((path, conflict.unit.clone()));
            continue;
        }
        match loaded.baseline.get(&path) {
            Some(item) => items.insert(path.clone(), item.clone()),
            None => items.remove(&path),
        };
        let Some(name) = path.as_str().strip_prefix("profiles/") else {
            continue;
        };
        let recovered = documents
            .get(&catalog)
            .map_or_else(BTreeMap::new, catalog_entries);
        for (uid, entry) in &saved {
            if entry.file.as_deref() == Some(name)
                && recovered
                    .get(uid)
                    .is_none_or(|other| other.file != entry.file)
            {
                units.push((catalog.clone(), format!("items/{uid}")));
            }
        }
    }
    for (path, unit) in units {
        let Some(saved) = loaded.baseline_documents.get(&path) else {
            continue;
        };
        let document = unit_base(documents, &path, saved);
        copy_unit(document, saved, &unit);
        let sha256 = ObjectId::of(&document.to_canonical_bytes());
        let codec = scan_codec(&path);
        items.insert(path, BaselineItem { sha256, codec });
    }
}

fn unit_base<'a>(
    documents: &'a mut BTreeMap<LogicalPath, PortableDocument>,
    path: &LogicalPath,
    like: &PortableDocument,
) -> &'a mut PortableDocument {
    documents
        .entry(path.clone())
        .or_insert_with(|| PortableDocument {
            payload: serde_json::Map::new(),
            ..like.clone()
        })
}

#[derive(Default)]
struct RemoteDocuments {
    decoded: BTreeMap<LogicalPath, PortableDocument>,
    unreadable: Vec<(LogicalPath, SyncBlockedReason)>,
}

fn hold_unreadable(
    unreadable: &[(LogicalPath, SyncBlockedReason)],
    [baseline, local, remote]: [&mut PortableState; 3],
    unapplied: &mut BTreeMap<LogicalPath, Vec<String>>,
) -> Vec<BlockedItem> {
    let mut blocked = Vec::new();
    for (document, reason) in unreadable {
        let held = |path: &LogicalPath| local::held_by(document, path.as_str());
        local.retain(|path, _| !held(path));
        let paths: BTreeSet<LogicalPath> = baseline
            .keys()
            .chain(remote.keys())
            .filter(|path| held(path))
            .cloned()
            .collect();
        for path in paths {
            let agreed = baseline.remove(&path).and_then(|side| side.sha256);
            let offered = remote.remove(&path).and_then(|side| side.sha256);
            if agreed != offered {
                unapplied.insert(path, Vec::new());
            }
        }
        blocked.push(BlockedItem {
            item: document.to_string(),
            reason: reason.clone(),
        });
    }
    blocked
}

async fn fetch_remote_documents(
    store: &dyn RemoteStore,
    head: Option<&CommitManifest>,
) -> Result<RemoteDocuments, CycleError> {
    let mut documents = RemoteDocuments::default();
    let Some(head) = head else {
        return Ok(documents);
    };
    for logical in document_keys() {
        let Some(CommitItem::Live(item)) = head.items.get(&logical) else {
            continue;
        };
        if !matches!(item.codec, CommitCodec::Document) {
            continue;
        }
        let bytes = store
            .get(&object_key(item.sha256.as_str()))
            .await
            .map_err(|source| CycleError::Remote { source })?;
        if ObjectId::of(&bytes) != item.sha256 {
            return Err(CycleError::Remote {
                source: RemoteError::Other {
                    source: std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        format!("the remote object for {logical} does not match its manifest"),
                    )
                    .into(),
                },
            });
        }
        match PortableDocument::from_bytes(&bytes) {
            Ok(document) => {
                documents.decoded.insert(logical, document);
            }
            Err(error) => {
                tracing::warn!(item = %logical, %error, "holding a document this build cannot read");
                let reason = match error {
                    nyanpasu_config::sync::DocumentError::SchemaTooNew { remote, supported } => {
                        SyncBlockedReason::SchemaTooNew {
                            remote_revision: remote,
                            supported,
                        }
                    }
                    _ => SyncBlockedReason::RuntimeUnavailable {
                        reason: "the remote document could not be decoded".to_owned(),
                    },
                };
                documents.unreadable.push((logical, reason));
            }
        }
    }
    Ok(documents)
}

#[derive(Default)]
struct History {
    commits: Vec<CommitManifest>,
    torn: BTreeSet<u64>,
}

fn history_exhausted() -> CycleError {
    CycleError::Remote {
        source: RemoteError::Other {
            source: std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "no verified head within the sync history limits",
            )
            .into(),
        },
    }
}

pub(super) async fn list_commits(
    store: &dyn RemoteStore,
) -> Result<Vec<CommitManifest>, CycleError> {
    Ok(read_history(store).await?.commits)
}

fn commit_position(key: &str) -> Option<(std::cmp::Reverse<u64>, Option<&str>)> {
    let name = key.strip_prefix(COMMITS_PREFIX)?.strip_suffix(".json")?;
    let (number, id) = match name.split_once('-') {
        Some((number, id)) => {
            super::commit::CommitId::parse(id).ok()?;
            (number, Some(id))
        }
        None => (name, None),
    };
    let generation = number.parse::<u64>().ok()?;
    (number == format!("{generation:012}")).then_some((std::cmp::Reverse(generation), id))
}

async fn read_history(store: &dyn RemoteStore) -> Result<History, CycleError> {
    let entries = store.list(COMMITS_PREFIX).await.context(RemoteSnafu)?;
    let mut candidates: Vec<_> = entries
        .iter()
        .filter_map(|entry| Some((commit_position(&entry.key)?, entry)))
        .collect();
    candidates.sort_unstable_by_key(|(position, _)| *position);
    let mut history = History::default();
    let mut remaining = MAX_OBJECT_BYTES;
    for (index, ((std::cmp::Reverse(generation), id), entry)) in candidates.into_iter().enumerate()
    {
        let bytes = if index == MAX_HISTORY || remaining == 0 {
            None
        } else {
            store
                .get_fitting(&entry.key, remaining)
                .await
                .context(RemoteSnafu)?
        };
        let Some(bytes) = bytes else {
            if history.commits.is_empty() {
                return Err(history_exhausted());
            }
            break;
        };
        remaining -= bytes.len();
        match CommitManifest::parse(&bytes) {
            Ok(commit)
                if commit.generation == generation
                    && id.is_none_or(|id| id == commit.id.as_str()) =>
            {
                history.commits.push(commit);
            }
            Err(CommitError::FormatTooNew { found, supported }) => {
                return Err(CycleError::VaultTooNew { found, supported });
            }
            Err(CommitError::Decode { .. } | CommitError::IdMismatch { .. }) | Ok(_) => {
                if id.is_none() {
                    history.torn.insert(generation);
                }
            }
            Err(source) => return Err(CycleError::Commit { source }),
        }
    }
    Ok(history)
}

async fn download(
    store: &dyn RemoteStore,
    plan: &Plan,
    remote_head: &PortableState,
    local: &PortableState,
) -> Result<BTreeMap<LogicalPath, Vec<u8>>, CycleError> {
    let mut downloaded: BTreeMap<LogicalPath, Vec<u8>> = BTreeMap::new();
    for item in &plan.items {
        let Some(target) = item.local_change(local) else {
            continue;
        };
        if !target.is_present() || target.document.is_some() {
            continue;
        }
        // The object to fetch is what the head holds, not a merge result this
        // device has not uploaded yet.
        let Some(sha) = remote_head
            .get(&item.logical)
            .and_then(|side| side.sha256.as_ref())
        else {
            continue;
        };
        let bytes = match store.get(&object_key(sha)).await {
            Ok(bytes) => bytes,
            Err(RemoteError::TooLarge { .. }) => continue,
            Err(source) => return Err(CycleError::Remote { source }),
        };
        if target.sha256.as_ref() != Some(sha) || ObjectId::of(&bytes).as_str() != sha {
            continue;
        }
        downloaded.insert(item.logical.clone(), bytes.to_vec());
    }
    Ok(downloaded)
}

fn check_deletions(
    plan: &Plan,
    scan: &Scan,
    head: Option<&CommitManifest>,
    vault_id: Option<&VaultId>,
    approval: Option<&CycleApproval>,
) -> Result<(), CycleError> {
    let items: Vec<_> = plan
        .items
        .iter()
        .filter(|item| {
            scan.objects.contains_key(&item.logical)
                && !scan.documents.contains_key(&item.logical)
                && item
                    .local_change(&scan.local)
                    .is_some_and(|target| !target.is_present())
        })
        .map(|item| item.logical.to_string())
        .collect();
    let total = scan
        .objects
        .keys()
        .filter(|key| !scan.documents.contains_key(*key))
        .count();
    let approved = approval.and_then(|approval| approval.deletion.as_deref());
    if approved.is_none() && items.len() <= total / 2 {
        return Ok(());
    }
    // A new head or a local edit invalidates the exact plan the user saw.
    let local: Vec<_> = scan
        .local
        .iter()
        .map(|(path, value)| (path.as_str(), &value.sha256))
        .collect();
    let identity =
        serde_json::json!([vault_id, head.map(|commit| &commit.id), local, items, total]);
    let plan_id = ObjectId::of(identity.to_string().as_bytes()).to_string();
    if let Some(approved) = approved {
        if approved == plan_id {
            return Ok(());
        }
        // A rejoin backup covers only the reviewed plan. Changed content
        // needs a fresh review of the vault before another deletion review.
        if approval.is_some_and(|approval| approval.rejoin.is_some()) || items.len() <= total / 2 {
            return Err(CycleError::PlanChanged);
        }
    }
    Err(CycleError::MassDeletion {
        items,
        total_files: total as u32,
        plan_id,
    })
}

fn merged_objects(plan: &Plan, scan: &Scan) -> BTreeMap<LogicalPath, Vec<u8>> {
    let mut merged = BTreeMap::new();
    for item in plan.with_action(ItemAction::Merge) {
        if let Some(document) = &item.remote.document {
            merged.insert(item.logical.clone(), document.to_canonical_bytes());
        } else if let Some(local) = scan.local.get(&item.logical)
            && local.sha256 == item.remote.sha256
            && let Some(bytes) = scan.objects.get(&item.logical)
        {
            merged.insert(item.logical.clone(), bytes.clone());
        }
    }
    merged
}

struct ApplyInput<'a> {
    plan: &'a Plan,
    downloaded: &'a BTreeMap<LogicalPath, Vec<u8>>,
    scan: &'a Scan,
    loaded: &'a super::state::LoadedState,
    retry_blocked: bool,
}

fn validate_remote(document: &PortableDocument) -> Result<(), String> {
    use nyanpasu_config::sync::{
        DocumentKind, apply_application, apply_clash, document::decode_profiles,
    };
    match document.document {
        DocumentKind::Application => apply_application(&Default::default(), document).map(|_| ()),
        DocumentKind::Clash => apply_clash(&Default::default(), document).map(|_| ()),
        DocumentKind::Profiles => {
            let profiles = decode_profiles(&Default::default(), document)
                .map_err(|error| error.to_string())?;
            return profiles.validate().map_err(|errors| format!("{errors:?}"));
        }
    }
    .map_err(|error| error.to_string())
}

/// Conflicting units can leave different local and published projections.
/// Only the local one depends on this device's active profile and runtime.
async fn validate_candidates(
    ports: &SyncPorts,
    input: &ApplyInput<'_>,
    head: &PortableState,
    report: &mut CycleReport,
) -> Option<(LogicalPath, SyncBlockedReason)> {
    let scan = input.scan;
    if ports.portable.versions() != scan.versions() {
        report.replan = true;
        return None;
    }
    for item in &input.plan.items {
        let change = item.local_change(&scan.local);
        // An unchanged catalog entry can still require a new file. The
        // existing file is not a substitute for a failed download.
        if item.logical.as_str().starts_with("profiles/")
            && change.is_some_and(|target| target.is_present() && target.document.is_none())
            && !input.downloaded.contains_key(&item.logical)
        {
            return Some((
                item.logical.clone(),
                SyncBlockedReason::RuntimeUnavailable {
                    reason: "the managed profile could not be downloaded and verified".to_owned(),
                },
            ));
        }
        let local = change.and_then(|change| change.document.as_ref());
        if let Some(remote) = &item.remote.document
            && item.remote.sha256 != item.local.sha256
            && !head
                .get(&item.logical)
                .is_some_and(|old| old.sha256 == item.remote.sha256)
            && let Err(reason) = validate_remote(remote)
        {
            return Some((
                item.logical.clone(),
                SyncBlockedReason::RuntimeRefused { reason },
            ));
        }
        let Some(document) = local else { continue };
        if let Some(record) = input.refusal(item) {
            return Some((
                item.logical.clone(),
                SyncBlockedReason::RuntimeRefused {
                    reason: record.reason.clone(),
                },
            ));
        }
        let (version, files) = match item.logical.as_str() {
            APPLICATION_ITEM => (scan.application_version, ProfileFiles::default()),
            CLASH_ITEM => (scan.clash_version, ProfileFiles::default()),
            PROFILES_ITEM => (scan.profiles_version, profile_files(scan, input.downloaded)),
            _ => continue,
        };
        let outcome = match ports
            .portable
            .validate_merge(version, document, files)
            .await
        {
            Ok(
                ApplyOutcome::Validated
                | ApplyOutcome::Committed { .. }
                | ApplyOutcome::ProfilesCommitted { .. },
            ) => continue,
            Ok(ApplyOutcome::VersionConflict) | Err(ApplyError::VersionConflict { .. }) => {
                report.replan = true;
                return None;
            }
            Ok(ApplyOutcome::Refused { reason }) | Err(ApplyError::Rejected { reason, .. }) => {
                SyncBlockedReason::RuntimeRefused { reason }
            }
            Ok(ApplyOutcome::Unavailable { reason }) => {
                SyncBlockedReason::RuntimeUnavailable { reason }
            }
            Err(error) => SyncBlockedReason::RuntimeUnavailable {
                reason: error.to_string(),
            },
        };
        return Some((item.logical.clone(), outcome));
    }
    None
}

async fn record_preflight_block(
    ports: &SyncPorts,
    input: &ApplyInput<'_>,
    report: &mut CycleReport,
    path: LogicalPath,
    reason: SyncBlockedReason,
) -> Result<(), CycleError> {
    let mut blocked = input.loaded.blocked.clone();
    blocked.retain(|record| record.logical != path);
    if let SyncBlockedReason::RuntimeRefused { reason } = &reason {
        let outcomes = BTreeMap::from([(
            path.clone(),
            ApplyOutcome::Refused {
                reason: reason.clone(),
            },
        )]);
        blocked.extend(refusals(
            input.plan,
            input.scan,
            input.downloaded,
            &outcomes,
        ));
    }
    report.blocked.push(BlockedItem {
        item: path.to_string(),
        reason,
    });
    let store = Arc::clone(&ports.state);
    let conflicts = report.conflicts.clone();
    nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || {
            store.save_conflicts(&conflicts)?;
            store.save_blocked(&blocked)
        })
        .await,
    )
    .context(StateSnafu)
}

impl ApplyInput<'_> {
    fn refusal(&self, item: &super::plan::PlannedItem) -> Option<&super::state::BlockedRecord> {
        self.loaded.blocked.iter().find(|record| {
            !self.retry_blocked
                && record.logical == item.logical
                && record.local == scanned_id(item, self.scan)
                && record.remote == offered(item, self.scan, self.downloaded)
        })
    }
}

async fn apply_local(
    ports: &SyncPorts,
    input: ApplyInput<'_>,
    report: &mut CycleReport,
) -> Result<BTreeMap<LogicalPath, ApplyOutcome>, CycleError> {
    let ApplyInput {
        plan,
        downloaded,
        scan,
        ..
    } = input;
    let mut outcomes = BTreeMap::new();
    let mut promoted = BTreeSet::new();
    let catalog = fixed_key(PROFILES_ITEM);
    for item in &plan.items {
        let Some(target) = item.local_change(&scan.local) else {
            continue;
        };
        if item.logical.as_str().starts_with("profiles/")
            && let Some(outcome) = outcomes.get(&catalog)
            && !matches!(outcome, ApplyOutcome::Committed { .. })
        {
            outcomes.insert(item.logical.clone(), ApplyOutcome::VersionConflict);
            continue;
        }
        if item
            .logical
            .as_str()
            .strip_prefix("profiles/")
            .is_some_and(|name| promoted.contains(name))
        {
            outcomes.insert(
                item.logical.clone(),
                ApplyOutcome::Committed { deferred: false },
            );
            continue;
        }
        let bytes = downloaded.get(&item.logical);
        if target.is_present() && target.document.is_none() && bytes.is_none() {
            let reason = "the remote object exceeds the size limit or does not match its manifest"
                .to_owned();
            report.blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason: SyncBlockedReason::RuntimeUnavailable {
                    reason: reason.clone(),
                },
            });
            outcomes.insert(item.logical.clone(), ApplyOutcome::Unavailable { reason });
            continue;
        }
        // A candidate the core already refused is not retried unchanged: it
        // waits until either side's content moves, or the user retries.
        if let Some(record) = input.refusal(item) {
            report.blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason: SyncBlockedReason::RuntimeRefused {
                    reason: record.reason.clone(),
                },
            });
            outcomes.insert(
                item.logical.clone(),
                ApplyOutcome::Refused {
                    reason: record.reason.clone(),
                },
            );
            continue;
        }
        let applied = match (item.logical.as_str(), target.document.as_ref()) {
            (APPLICATION_ITEM, Some(document)) => {
                ports
                    .portable
                    .apply_application(scan.application_version, document)
                    .await
            }
            (CLASH_ITEM, Some(document)) => {
                ports
                    .portable
                    .apply_clash(scan.clash_version, document)
                    .await
            }
            (PROFILES_ITEM, Some(document)) => {
                let mut files = profile_files(scan, downloaded);
                for item in &plan.items {
                    if let Some(name) = item.logical.as_str().strip_prefix("profiles/")
                        && input.refusal(item).is_some()
                    {
                        files.arriving.remove(name);
                    }
                }
                ports
                    .portable
                    .apply_profiles(scan.profiles_version, document, files)
                    .await
            }
            (APPLICATION_ITEM | CLASH_ITEM | PROFILES_ITEM, None) => {
                report.blocked.push(BlockedItem {
                    item: item.logical.to_string(),
                    reason: SyncBlockedReason::SchemaTooNew {
                        remote_revision: 0,
                        supported: nyanpasu_config::sync::document::PORTABLE_REVISION,
                    },
                });
                // A document this build cannot read is not applied and its
                // baseline stays where it was.
                outcomes.insert(
                    item.logical.clone(),
                    ApplyOutcome::Refused {
                        reason: "the remote document needs a newer application".to_owned(),
                    },
                );
                continue;
            }
            (key, _) => {
                let change = FileChange {
                    logical: &item.logical,
                    scanned: scan.file(&item.logical),
                    replacement: bytes.map(Vec::as_slice),
                };
                if key.starts_with("profiles/") {
                    let active = scan.active_profile.as_deref();
                    ports
                        .portable
                        .apply_profile_file(ports.files.as_ref(), change, active)
                        .await
                } else {
                    local::apply_file_blocking(&ports.files, change).await
                }
            }
        };
        let mut outcome = applied.unwrap_or_else(|error| {
            let reason = error.to_string();
            match error {
                ApplyError::Rejected { .. } => ApplyOutcome::Refused { reason },
                _ => ApplyOutcome::Unavailable { reason },
            }
        });
        match &mut outcome {
            ApplyOutcome::ProfilesCommitted { deferred, files } => {
                promoted = std::mem::take(files);
                outcome = ApplyOutcome::Committed {
                    deferred: *deferred,
                };
            }
            ApplyOutcome::VersionConflict => {
                // A local edit landed during the cycle; replanning is safe and
                // the item does not advance the baseline this time.
                report.replan = true;
            }
            ApplyOutcome::Refused { reason } => report.blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason: SyncBlockedReason::RuntimeRefused {
                    reason: reason.clone(),
                },
            }),
            ApplyOutcome::Unavailable { reason } => report.blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason: SyncBlockedReason::RuntimeUnavailable {
                    reason: reason.clone(),
                },
            }),
            ApplyOutcome::Validated | ApplyOutcome::Committed { .. } => {}
        }
        outcomes.insert(item.logical.clone(), outcome);
    }
    Ok(outcomes)
}

fn profile_files(scan: &Scan, downloaded: &BTreeMap<LogicalPath, Vec<u8>>) -> ProfileFiles {
    let scanned = scan
        .local
        .iter()
        .filter_map(|(logical, item)| {
            let name = logical.as_str().strip_prefix("profiles/")?;
            Some((
                name.to_owned(),
                ObjectId::parse(item.sha256.as_deref()?).ok()?,
            ))
        })
        .collect();
    stage_profile_files(scanned, downloaded)
}

fn scanned_id(item: &super::plan::PlannedItem, scan: &Scan) -> Option<ObjectId> {
    scan.local
        .get(&item.logical)?
        .sha256
        .as_deref()
        .and_then(|sha| ObjectId::parse(sha).ok())
}

fn offered(
    item: &super::plan::PlannedItem,
    scan: &Scan,
    downloaded: &BTreeMap<LogicalPath, Vec<u8>>,
) -> Option<ObjectId> {
    let remote = ObjectId::parse(item.remote.sha256.as_deref()?).ok()?;
    let target = item.local_change(&scan.local)?.sha256.as_deref()?;
    let offered = if target == remote.as_str() {
        remote
    } else {
        ObjectId::of(format!("{remote} {target}").as_bytes())
    };
    if item.logical.as_str() != PROFILES_ITEM {
        return Some(offered);
    }
    let files: BTreeMap<_, _> = scan
        .objects
        .iter()
        .chain(downloaded)
        .filter(|(logical, _)| logical.as_str().starts_with("profiles/"))
        .collect();
    let offered =
        ObjectId::of(format!("{offered} {:?}", scan.active_profile.as_deref()).as_bytes());
    Some(files.into_iter().fold(offered, |id, (logical, bytes)| {
        ObjectId::of(format!("{id} {logical} {}", ObjectId::of(bytes)).as_bytes())
    }))
}

async fn upload(
    store: &dyn RemoteStore,
    plan: &Plan,
    objects: &BTreeMap<LogicalPath, Vec<u8>>,
    merged: &BTreeMap<LogicalPath, Vec<u8>>,
) -> Result<(), CycleError> {
    for item in &plan.items {
        let bytes = match item.action {
            ItemAction::Push => objects.get(&item.logical),
            ItemAction::Merge => merged.get(&item.logical),
            ItemAction::Pull | ItemAction::None => None,
        };
        // A push uploads the local value; a merge uploads the merged value.
        let sha = match item.action {
            ItemAction::Push => item.local.sha256.as_ref(),
            ItemAction::Merge => item.remote.sha256.as_ref(),
            ItemAction::Pull | ItemAction::None => None,
        };
        let (Some(bytes), Some(sha)) = (bytes, sha) else {
            continue;
        };
        let key = object_key(sha);
        if store
            .get(&key)
            .await
            .is_ok_and(|stored| ObjectId::of(&stored).as_str() == sha)
        {
            continue;
        }
        match store
            .put(&key, bytes.clone().into(), PutCondition::Any)
            .await
        {
            Ok(()) | Err(RemoteError::AlreadyExists { .. }) => {}
            Err(source) => return Err(CycleError::Remote { source }),
        }
    }
    Ok(())
}

struct CommitInput<'a> {
    naming: CommitNaming,
    plan: &'a Plan,
    objects: &'a BTreeMap<LogicalPath, Vec<u8>>,
    merged: &'a BTreeMap<LogicalPath, Vec<u8>>,
    head: Option<&'a CommitManifest>,
    torn: &'a BTreeSet<u64>,
}

async fn commit(
    store: &dyn RemoteStore,
    meta: &SyncMeta,
    settings: &nyanpasu_contracts::sync::SyncSettings,
    input: CommitInput<'_>,
) -> Result<Option<CommitManifest>, CycleError> {
    let CommitInput {
        naming,
        plan,
        objects,
        merged,
        head,
        torn,
    } = input;
    let device = CommitDevice {
        machine_id: meta.machine_id.clone(),
        id: meta
            .device_id
            .clone()
            .unwrap_or_else(|| DeviceId::new("local")),
        name: settings.device_name.clone(),
    };
    let mut generation = head.map_or(1, CommitManifest::next_generation);
    if naming == CommitNaming::Exclusive {
        while torn.contains(&generation) {
            generation = generation.checked_add(1).ok_or_else(history_exhausted)?;
        }
    }

    // Start from the head's table so an item this cycle did not touch keeps
    // its row, then overwrite the items the plan decided.
    let mut items: BTreeMap<LogicalPath, CommitItem> =
        head.map(|head| head.items.clone()).unwrap_or_default();
    for item in &plan.items {
        let next = match item.action {
            ItemAction::Push => &item.local,
            ItemAction::Merge => &item.remote,
            ItemAction::Pull | ItemAction::None => continue,
        };
        let previous = items.get(&item.logical).and_then(CommitItem::sha256);
        if previous.map(ObjectId::as_str) == next.sha256.as_deref() {
            continue;
        }
        match &next.sha256 {
            Some(sha) => {
                let size = merged
                    .get(&item.logical)
                    .or_else(|| objects.get(&item.logical))
                    .map_or(0, |bytes| bytes.len() as u64);
                let revision = next
                    .document
                    .as_ref()
                    .map(|document| document.portable_revision)
                    .or_else(|| {
                        item.local
                            .document
                            .as_ref()
                            .map(|document| document.portable_revision)
                    });
                items.insert(
                    item.logical.clone(),
                    CommitItem::Live(LiveItem {
                        codec: CommitCodec::from(scan_codec(&item.logical)),
                        sha256: ObjectId::parse(sha).context(ObjectIdSnafu)?,
                        size,
                        portable_revision: revision,
                        changed: ChangedAt {
                            generation,
                            device: device.id.clone(),
                        },
                    }),
                );
            }
            None => {
                if let Some(previous) = previous.cloned() {
                    items.insert(
                        item.logical.clone(),
                        CommitItem::Deleted(super::commit::Tombstone {
                            deleted: super::commit::TombstoneBody {
                                generation,
                                device: device.id.clone(),
                                at: super::clock::now_iso8601(),
                                last_sha256: previous,
                            },
                        }),
                    );
                }
            }
        }
    }
    if let Some(head) = head
        && meta.baseline_commit.is_some()
        && items == head.items
    {
        return Ok(Some(head.clone()));
    }
    let manifest = CommitManifest::new(
        generation,
        head.map(|head| head.id.clone()),
        head.map(CommitManifest::child_ancestors)
            .unwrap_or_default(),
        device,
        super::clock::now_iso8601(),
        None,
        items,
    )
    .context(CommitSnafu)?;
    if publish_manifest(store, &manifest, naming).await? {
        Ok(Some(manifest))
    } else {
        Ok(None)
    }
}

async fn publish_manifest(
    store: &dyn RemoteStore,
    manifest: &CommitManifest,
    naming: CommitNaming,
) -> Result<bool, CycleError> {
    let generation = manifest.generation;
    let bytes = manifest.to_bytes().context(CommitSnafu)?.into();
    // `content` names the commit after its id, so a fork is visible; `exclusive`
    // claims the generation with a conditional create, so exactly one device
    // wins and history stays linear.
    let (key, condition) = match naming {
        CommitNaming::Content => (
            format!("{COMMITS_PREFIX}{generation:012}-{}.json", manifest.id),
            PutCondition::Any,
        ),
        CommitNaming::Exclusive => (exclusive_key(generation), PutCondition::IfAbsent),
    };
    match store.put(&key, bytes, condition).await {
        Ok(()) => Ok(true),
        Err(RemoteError::AlreadyExists { .. }) if condition == PutCondition::IfAbsent => Ok(false),
        Err(source) => Err(CycleError::Remote { source }),
    }
}

fn exclusive_key(generation: u64) -> String {
    format!("{COMMITS_PREFIX}{generation:012}.json")
}

async fn ensure_vault(
    store: &dyn RemoteStore,
    new_id: Option<&VaultId>,
) -> Result<VaultFormat, CycleError> {
    match store.get(FORMAT_KEY).await {
        Ok(bytes) => VaultFormat::parse(&bytes).context(CommitSnafu),
        Err(RemoteError::NotFound { .. }) => {
            let format = VaultFormat {
                format: super::commit::COMMIT_FORMAT,
                vault_id: new_id.ok_or(CycleError::PlanChanged)?.clone(),
                created_at: super::clock::now_iso8601(),
                commit_naming: capability_self_test(store).await?,
                encryption: VaultEncryption::None,
            };
            let condition = if format.commit_naming == CommitNaming::Content {
                match store.get(FORMAT_KEY).await {
                    Ok(bytes) => return VaultFormat::parse(&bytes).context(CommitSnafu),
                    Err(RemoteError::NotFound { .. }) => PutCondition::Any,
                    Err(source) => return Err(CycleError::Remote { source }),
                }
            } else {
                PutCondition::IfAbsent
            };
            let bytes = format.to_bytes().context(CommitSnafu)?;
            match store.put(FORMAT_KEY, bytes.into(), condition).await {
                Ok(()) | Err(RemoteError::AlreadyExists { .. }) => {
                    let bytes = store
                        .get(FORMAT_KEY)
                        .await
                        .map_err(|source| CycleError::Remote { source })?;
                    VaultFormat::parse(&bytes).context(CommitSnafu)
                }
                Err(source) => Err(CycleError::Remote { source }),
            }
        }
        Err(source) => Err(CycleError::Remote { source }),
    }
}

/// Decides the vault's commit naming by writing a probe twice with
/// `IfAbsent`.
///
/// A provider may advertise create-if-absent and still overwrite; the probe
/// is what is trusted, not the flag. A second successful create means forks
async fn capability_self_test(store: &dyn RemoteStore) -> Result<CommitNaming, CycleError> {
    let nonce = nanoid::nanoid!();
    let key = format!("probe/{nonce}");
    let first = store
        .put(&key, b"probe".to_vec().into(), PutCondition::IfAbsent)
        .await;
    let naming = match first {
        Ok(()) => match store
            .put(&key, b"probe-2".to_vec().into(), PutCondition::IfAbsent)
            .await
        {
            // The second create succeeded: the condition is not honoured.
            Ok(()) => CommitNaming::Content,
            Err(RemoteError::AlreadyExists { .. }) => CommitNaming::Exclusive,
            Err(RemoteError::Unsupported { .. }) => CommitNaming::Content,
            Err(source) => return Err(CycleError::Remote { source }),
        },
        Err(RemoteError::Unsupported { .. }) => CommitNaming::Content,
        Err(source) => return Err(CycleError::Remote { source }),
    };
    let _ = store.delete(&key).await;
    Ok(naming)
}

fn open_profile_units(item: &plan::PlannedItem) -> Option<Vec<String>> {
    if item.action != ItemAction::Merge || item.baseline.sha256 == item.remote.sha256 {
        return None;
    }
    if item.logical.as_str().starts_with("profiles/") {
        return Some(Vec::new());
    }
    if item.logical.as_str() != PROFILES_ITEM {
        return None;
    }
    let base = catalog_entries(item.baseline.document.as_ref()?);
    let remote = catalog_entries(item.remote.document.as_ref()?);
    let owners: BTreeSet<_> = base.keys().chain(remote.keys()).collect();
    let pending: Vec<_> = owners
        .into_iter()
        .filter(|uid| base.get(*uid) != remote.get(*uid))
        .map(|uid| format!("items/{uid}"))
        .collect();
    (!pending.is_empty()).then_some(pending)
}

fn advance_baseline(
    loaded: &mut super::state::LoadedState,
    plan: &Plan,
    scan: &Scan,
    outcomes: &BTreeMap<LogicalPath, ApplyOutcome>,
) -> Result<(), CycleError> {
    let baseline = &mut loaded.baseline;
    let documents = &mut loaded.baseline_documents;
    for item in &plan.items {
        // A unit advances only after its apply and commit are confirmed. A
        // refused or transiently failed apply keeps the affected unit at its
        // old base, so a later one-sided change to a sibling unit is not read
        // as a conflict against a stale base.
        if let Some(outcome) = outcomes.get(&item.logical)
            && !matches!(outcome, ApplyOutcome::Committed { .. })
        {
            if let Some(local) = scan.documents.get(&item.logical)
                && let Some(remote) = &item.remote.document
            {
                let base = unit_base(documents, &item.logical, remote);
                let pending = advance_agreed(base, local, remote);
                loaded.meta.unapplied.insert(item.logical.clone(), pending);
                let sha256 = ObjectId::of(&base.to_canonical_bytes());
                let codec = scan_codec(&item.logical);
                baseline.insert(item.logical.clone(), BaselineItem { sha256, codec });
            } else {
                loaded
                    .meta
                    .unapplied
                    .insert(item.logical.clone(), Vec::new());
            }
            continue;
        }
        loaded.meta.unapplied.remove(&item.logical);
        if let Some(pending) = open_profile_units(item) {
            loaded.meta.unapplied.insert(item.logical.clone(), pending);
        }
        match &item.baseline.sha256 {
            Some(sha) => {
                baseline.insert(
                    item.logical.clone(),
                    BaselineItem {
                        sha256: ObjectId::parse(sha).context(ObjectIdSnafu)?,
                        codec: scan_codec(&item.logical),
                    },
                );
                if let Some(document) = &item.baseline.document {
                    documents.insert(item.logical.clone(), document.clone());
                }
            }
            None => {
                baseline.remove(&item.logical);
                documents.remove(&item.logical);
            }
        }
    }
    Ok(())
}

fn refusals(
    plan: &Plan,
    scan: &Scan,
    downloaded: &BTreeMap<LogicalPath, Vec<u8>>,
    outcomes: &BTreeMap<LogicalPath, ApplyOutcome>,
) -> Vec<super::state::BlockedRecord> {
    plan.items
        .iter()
        .filter_map(|item| {
            let ApplyOutcome::Refused { reason } = outcomes.get(&item.logical)? else {
                return None;
            };
            Some(super::state::BlockedRecord {
                logical: item.logical.clone(),
                local: scanned_id(item, scan),
                remote: offered(item, scan, downloaded),
                reason: reason.clone(),
                at: super::clock::now_iso8601(),
            })
        })
        .collect()
}

async fn persist_cycle(
    ports: &SyncPorts,
    loaded: &mut super::state::LoadedState,
    previous: Option<&super::state::LoadedState>,
    head: &CommitManifest,
    report: &CycleReport,
    blocked: &[super::state::BlockedRecord],
) -> Result<(), CycleError> {
    loaded.meta.last_head = Some(super::status::summarize_head(head));
    loaded.meta.baseline_generation = head.generation;
    loaded.meta.baseline_commit = Some(head.id.clone());
    loaded.meta.baseline_ancestors = head.child_ancestors();
    if !report.replan {
        loaded.meta.last_success_at = Some(super::clock::now_unix());
    }
    let state_store = Arc::clone(&ports.state);
    let before = previous.unwrap_or(loaded);
    let snapshot = super::state::LoadedState {
        meta: loaded.meta.clone(),
        baseline: loaded.baseline.clone(),
        baseline_documents: loaded.baseline_documents.clone(),
        conflicts: before.conflicts.clone(),
        blocked: before.blocked.clone(),
    };
    let conflicts = report.conflicts.clone();
    let blocked = blocked.to_vec();
    nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || {
            state_store.save_cycle(&snapshot, &conflicts, &blocked)
        })
        .await,
    )
    .context(StateSnafu)
}

fn scan_codec(logical: &LogicalPath) -> ItemCodec {
    match logical.as_str() {
        APPLICATION_ITEM => ItemCodec::Document(nyanpasu_paths::SyncDocumentKind::Application),
        CLASH_ITEM => ItemCodec::Document(nyanpasu_paths::SyncDocumentKind::Clash),
        PROFILES_ITEM => ItemCodec::Document(nyanpasu_paths::SyncDocumentKind::Profiles),
        key if key.starts_with("icons/") => ItemCodec::Binary,
        _ => ItemCodec::Text,
    }
}

fn object_key(sha: &str) -> String {
    format!("{OBJECTS_PREFIX}{}/{}", &sha[..2], sha)
}

fn unit_key(conflict: &SyncConflict) -> String {
    format!("{}#{}", conflict.item, conflict.unit)
}

fn resolution_map(conflicts: &[SyncConflict]) -> BTreeMap<String, ConflictSide> {
    conflicts
        .iter()
        .filter_map(|conflict| {
            use nyanpasu_runtime_values::sync::ConflictChoice;
            let side = match conflict.resolution? {
                ConflictChoice::Local => ConflictSide::Local,
                ConflictChoice::Remote => ConflictSide::Remote,
                ConflictChoice::KeepBoth => return None,
            };
            Some((unit_key(conflict), side))
        })
        .collect()
}

fn pinned() -> BTreeSet<LogicalPath> {
    document_keys().into_iter().collect()
}

fn conflicts_from(plan: &Plan) -> Vec<SyncConflict> {
    plan.conflicts
        .iter()
        .map(|conflict| {
            let (item, unit) = conflict
                .unit
                .split_once('#')
                .map_or((conflict.unit.as_str(), ""), |(item, unit)| (item, unit));
            let id = if matches!(conflict.kind, ConflictKind::DeleteActive)
                && conflict.remote.is_none()
            {
                conflict.unit.clone()
            } else {
                let pair = serde_json::json!([conflict.local, conflict.remote]);
                let version = ObjectId::of(pair.to_string().as_bytes());
                format!("{}@{version}", conflict.unit)
            };
            SyncConflict {
                id,
                item: item.to_owned(),
                unit: unit.to_owned(),
                kind: match conflict.kind {
                    ConflictKind::ModifyModify => SyncConflictKind::ModifyModify,
                    ConflictKind::ModifyDelete { .. } => SyncConflictKind::ModifyDelete,
                    ConflictKind::DeleteActive => SyncConflictKind::DeleteActive,
                },
                local: conflict.local.as_ref().map(serde_json::Value::to_string),
                remote: conflict.remote.as_ref().map(serde_json::Value::to_string),
                resolution: None,
            }
        })
        .collect()
}

/// Opens the configured provider's store.
///
/// # Errors
///
/// [`CycleError::Remote`] when no provider is configured or the factory refuses it.
pub fn open_store(
    factory: &Arc<dyn RemoteStoreFactory>,
    settings: &nyanpasu_contracts::sync::SyncSettings,
    secrets: &nyanpasu_contracts::sync::ProviderSecrets,
) -> Result<Arc<dyn RemoteStore>, CycleError> {
    let provider = settings
        .provider
        .as_ref()
        .ok_or_else(|| CycleError::Remote {
            source: RemoteError::MissingSetting { field: "provider" },
        })?;
    factory
        .open(provider, secrets, settings.network)
        .map_err(|source| CycleError::Remote { source })
}

/// The remote directory name of the vault.
#[must_use]
pub fn vault_name() -> &'static str {
    VAULT_DIRECTORY
}

/// The three document logical paths.
#[must_use]
pub fn document_keys() -> [LogicalPath; super::ports::PORTABLE_ITEMS] {
    [
        fixed_key(APPLICATION_ITEM),
        fixed_key(CLASH_ITEM),
        fixed_key(PROFILES_ITEM),
    ]
}
