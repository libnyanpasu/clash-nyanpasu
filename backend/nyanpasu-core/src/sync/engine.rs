//! One sync cycle: scan, fetch, plan, download, upload, commit, confirm, apply.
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
    ConflictKind, ConflictSide, ObjectId, PortableDocument, advance_agreed, canonical_text,
    catalog_entries, copy_unit, portable_profile_files, project_application, project_clash,
    project_profiles,
};
use nyanpasu_contracts::sync::{PutCondition, RemoteError, RemoteStore, RemoteStoreFactory};
use nyanpasu_paths::{ItemCodec, LogicalPath, SyncEnumeration, SyncItem};
use nyanpasu_runtime_values::sync::{
    BlockedItem, SyncBlockedReason, SyncChanges, SyncConflict, SyncConflictKind, SyncOutcome,
    SyncPhase, SyncProgress, SyncStatus,
};
use nyanpasu_state_engine::Version;
use snafu::{ResultExt as _, Snafu};

use super::{
    commit::{
        ChangedAt, CommitCodec, CommitDevice, CommitItem, CommitManifest, CommitNaming, DeviceId,
        LiveItem, VaultEncryption, VaultFormat, VaultId,
    },
    plan::{self, ItemAction, Plan, PortableState, SideItem, remote_state},
    ports::{
        APPLICATION_ITEM, ApplyError, ApplyOutcome, CLASH_ITEM, FileChange, PROFILES_ITEM,
        ScannedFile, SyncPorts, apply_file,
    },
    state::{BaselineItem, SyncMeta, baseline_state},
};

/// The directory a vault occupies below the provider root.
const VAULT_DIRECTORY: &str = "nyanpasu-sync";
const FORMAT_KEY: &str = "format.json";
const COMMITS_PREFIX: &str = "commits/";
const OBJECTS_PREFIX: &str = "objects/";

#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum CycleError {
    #[snafu(display("the remote is unreachable"))]
    Remote { source: RemoteError },
    #[snafu(display("failed to read or write the sync baseline"))]
    State { source: super::state::StateError },
    #[snafu(display("failed to read or apply a local item"))]
    Apply { source: ApplyError },
    #[snafu(display("failed to plan the cycle"))]
    Plan { source: super::plan::PlanError },
    #[snafu(display("the vault was written by a newer protocol"))]
    VaultTooNew { found: u32, supported: u32 },
    #[snafu(display("the vault belongs to a different baseline"))]
    VaultMismatch { found: String, expected: String },
    #[snafu(display("failed to read or write a commit"))]
    Commit { source: super::commit::CommitError },
    #[snafu(display("the cycle was cancelled"))]
    Cancelled,
    #[snafu(display("failed to project or parse a configuration document"))]
    Document {
        source: nyanpasu_config::sync::DocumentError,
    },
    #[snafu(display("failed to read or write an object id"))]
    ObjectId {
        source: nyanpasu_config::sync::CanonicalError,
    },
}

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
    /// Another device wrote this generation first; the cycle must replan.
    pub contended: bool,
    /// The head diverged from this device's baseline; the two were merged.
    pub diverged: bool,
    /// An owner moved during the cycle; a fresh cycle must replan.
    pub replan: bool,
}

/// One cycle's inputs, all owned by the actor that calls it.
pub struct CycleInput<'a> {
    pub ports: &'a SyncPorts,
    pub store: Arc<dyn RemoteStore>,
    pub settings: &'a nyanpasu_contracts::sync::SyncSettings,
    pub status: &'a mut SyncStatus,
    /// A manual trigger retries candidates the core refused.
    pub retry_blocked: bool,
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
    } = input;
    if ports.shutdown.is_cancelled() {
        return Err(CycleError::Cancelled);
    }
    let policy = settings.conflict_policy;
    enter(ports, status, SyncPhase::Scanning);
    let mut report = CycleReport::default();
    let mut loaded = ports.state.load().context(StateSnafu)?;
    // A device names itself on its first cycle; the id is saved with the
    // baseline, so every later commit carries the same one.
    loaded
        .meta
        .device_id
        .get_or_insert_with(|| DeviceId::new(&nanoid::nanoid!()));
    let scan = scan(ports).await?;
    report.blocked.clone_from(&scan.blocked);
    status.blocked_items.clone_from(&report.blocked);

    enter(ports, status, SyncPhase::Fetching);
    let (vault_id, history) = fetch_history(store.as_ref(), &loaded.meta).await?;
    loaded.meta.vault_id = vault_id;
    let diverged = resolve_base_documents(store.as_ref(), &mut loaded, &history, &scan).await?;
    let head = history.into_iter().next();
    expire_unapplied(&mut loaded, head.as_ref());
    let remote_head = remote_state(head.as_ref());
    let mut remote = remote_head.clone();
    // A document merge needs both projections, including the remote one. A
    // device joining a vault has no baseline document, so it must fetch the
    // head's documents here rather than treat them as opaque files.
    let remote_documents = fetch_remote_documents(store.as_ref(), head.as_ref()).await?;
    let documents = pair_documents(&scan, &mut remote, remote_documents);

    report.diverged = diverged;
    status.diverged = diverged;

    enter(ports, status, SyncPhase::Planning);
    let mut baseline_state = baseline_state(&loaded.baseline);
    if (diverged || loaded.meta.baseline_commit.is_none())
        && let Some(head) = &head
    {
        agree_on_deleted_icons(&mut baseline_state, head, &scan);
    }
    scan.exclude_unreadable(&mut baseline_state, &mut remote);
    let skipped: BTreeSet<_> = scan
        .blocked
        .iter()
        .filter_map(|item| item.item.strip_prefix("profiles/"))
        .collect();
    let pinned = pinned();
    let input = plan::PlanInput {
        baseline: &baseline_state,
        local: &scan.local,
        remote: &remote,
        documents: &documents,
        base_documents: &loaded.baseline_documents,
        policy,
        pinned: &pinned,
        resolutions: &BTreeMap::new(),
        active_profile: scan.active_profile.as_deref(),
        joining: loaded.meta.baseline_commit.is_none(),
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
    report.conflicts = conflicts_from(&plan);
    status.open_conflicts = report.conflicts.len() as u32;
    // The next commit would repeat the head's items, so a file the scan skipped
    // is reported without writing one.
    if plan.items.is_empty() {
        finish_unchanged(ports, status, &mut loaded, head.as_ref(), &mut report)?;
        return Ok(report);
    }
    status.progress = Some(SyncProgress {
        done: 0,
        total: plan.items.len() as u32,
    });

    enter(ports, status, SyncPhase::Snapshotting);
    // A pre-image must be a pair that actually existed: file bytes come from
    // the guarded capture, and the documents are read now. Profiles keeps the
    // catalog bytes captured under the same guard as its files.
    let pre_images = capture_pre_images(ports, &plan, &scan)?;
    if !pre_images.is_empty() {
        ports.snapshots.capture(&pre_images).context(ApplySnafu)?;
    }

    enter(ports, status, SyncPhase::Downloading);
    let downloaded = download(
        store.as_ref(),
        &plan,
        &remote_head,
        &scan.local,
        &mut report,
    )
    .await?;

    // Upload the remote projection. Local apply uses its own projection.
    let merged = merged_objects(&plan, &scan);

    // Applying a pull before confirmation would replay it as a local edit on a lost race.
    enter(ports, status, SyncPhase::Uploading);
    upload(store.as_ref(), &plan, &scan.objects, &merged).await?;

    enter(ports, status, SyncPhase::Committing);
    let proposed = commit(
        store.as_ref(),
        &mut loaded.meta,
        settings,
        CommitInput {
            plan: &plan,
            objects: &scan.objects,
            merged: &merged,
            codecs: &scan.codecs,
            head: head.as_ref(),
        },
    )
    .await?;

    enter(ports, status, SyncPhase::Confirming);
    let confirmed = fetch_head(store.as_ref(), &loaded.meta).await?;
    report.head = confirmed.as_ref().map(super::status::head_of);
    status.head = report.head.clone();
    // An exclusive loser wrote nothing. A content-named loser is visible
    // but did not become the head. Neither plan is an agreed baseline.
    let Some(commit) = proposed.filter(|candidate| {
        confirmed
            .as_ref()
            .is_some_and(|head| head.is_ancestor_of(&candidate.id))
    }) else {
        report.contended = true;
        report.conflicts = loaded.conflicts;
        status.open_conflicts = report.conflicts.len() as u32;
        status.progress = None;
        finish(
            &mut report,
            status,
            SyncOutcome::Failed,
            SyncChanges::default(),
        );
        return Ok(report);
    };
    // A descendant acknowledges this publication but may already have reverted
    // it. Keep the published base without applying a stale pull.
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
    reopen_incomplete(&mut report, &loaded.conflicts, &resolutions, &outcomes);
    advance_baseline(&mut loaded, &plan, &scan, &outcomes)?;
    let blocked = if extended {
        loaded.blocked.clone()
    } else {
        refusals(&plan, &scan, &downloaded, &outcomes)
    };
    persist_cycle(ports, &mut loaded, &commit, &report, &blocked)?;
    status.last_success_at = loaded.meta.last_success_at;
    // The status carries the refusals and unavailable checks this cycle found.
    status.blocked_items.clone_from(&report.blocked);

    status.progress = None;
    let outcome = graded(&report, SyncOutcome::Synced);
    let changes = completed_changes(&plan, &outcomes);
    finish(&mut report, status, outcome, changes);
    Ok(report)
}

/// Publishes a phase before its work starts.
fn enter(ports: &SyncPorts, status: &mut SyncStatus, phase: SyncPhase) {
    status.phase = phase;
    ports.status.progress(status);
}

/// Forgets each unapplied row whose head content is the baseline again.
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

/// Adds the head's documents to `remote` and pairs them with the local ones.
fn pair_documents(
    scan: &Scan,
    remote: &mut PortableState,
    documents: BTreeMap<LogicalPath, PortableDocument>,
) -> BTreeMap<LogicalPath, (PortableDocument, PortableDocument)> {
    let mut pairs = BTreeMap::new();
    for (logical, document) in documents {
        // A pair is needed for every document both sides hold; an item only one
        // side holds is a plain push or pull and needs no merge.
        if let Some(local) = scan.documents.get(&logical) {
            pairs.insert(logical.clone(), (local.clone(), document.clone()));
        }
        if let Some(side) = remote.get_mut(&logical) {
            side.document = Some(document);
        }
    }
    pairs
}

/// Treats an icon the head deleted as agreed while this device still holds it.
///
/// A tombstone identifies the deleted icon even after its common base
/// expires. Profile files follow their catalog and documents stay pinned.
fn agree_on_deleted_icons(baseline: &mut PortableState, head: &CommitManifest, scan: &Scan) {
    for (path, row) in &head.items {
        if let CommitItem::Deleted(tombstone) = row
            && path.as_str().starts_with("icons/")
            && let Some(local) = scan.local.get(path)
            && local.sha256.as_deref() == Some(tombstone.deleted.last_sha256.as_str())
        {
            baseline
                .entry(path.clone())
                .or_insert_with(|| local.clone());
        }
    }
}

/// The recorded choices whose conflict still has the inputs the user saw.
///
/// A stable unit id can refer to a new pair of edits after a delayed retry.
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

/// Keeps a resolved conflict open while a row its choice affects is not applied.
fn reopen_incomplete(
    report: &mut CycleReport,
    conflicts: &[SyncConflict],
    resolutions: &BTreeMap<String, ConflictSide>,
    outcomes: &BTreeMap<LogicalPath, ApplyOutcome>,
) {
    for old in conflicts {
        if resolutions.contains_key(&unit_key(old))
            && (LogicalPath::parse(&old.item).is_ok_and(|path| incomplete(outcomes, &path))
                || (old.unit == "owner" && incomplete(outcomes, &fixed_key(PROFILES_ITEM))))
            && !report.conflicts.iter().any(|new| new.id == old.id)
        {
            report.conflicts.push(old.clone());
        }
    }
}

/// What the cycle moved, without the rows it could not apply.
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

/// `clean`, unless an owner moved during the cycle or an item is blocked.
fn graded(report: &CycleReport, clean: SyncOutcome) -> SyncOutcome {
    match (report.replan, report.blocked.is_empty()) {
        (true, _) => SyncOutcome::Failed,
        (false, true) => clean,
        (false, false) => SyncOutcome::Degraded,
    }
}

/// Ends a cycle that found nothing to transfer.
fn finish_unchanged(
    ports: &SyncPorts,
    status: &mut SyncStatus,
    loaded: &mut super::state::LoadedState,
    head: Option<&CommitManifest>,
    report: &mut CycleReport,
) -> Result<(), CycleError> {
    if let Some(head) = head {
        persist_cycle(ports, loaded, head, report, &[])?;
        status.last_success_at = loaded.meta.last_success_at;
    }
    report.diverged = false;
    status.diverged = false;
    report.head = head.map(super::status::head_of);
    status.head = report.head.clone();
    let outcome = graded(report, SyncOutcome::UpToDate);
    finish(report, status, outcome, SyncChanges::default());
    Ok(())
}

/// Leaves the status idle with the same outcome and counts as the report.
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
    status.last_changes = Some(changes);
}

pub(super) fn same_conflict(old: &SyncConflict, new: &SyncConflict) -> bool {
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
    /// The files the local catalog names as portable content.
    profile_files: BTreeSet<String>,
    /// The full on-disk catalog bytes captured under the same guard as the
    /// profile files, so a pre-image is a pair that existed.
    profile_document: Vec<u8>,
    /// Every document this device holds, keyed by logical path.
    documents: BTreeMap<LogicalPath, PortableDocument>,
    /// The canonical bytes of every local item, keyed by logical path.
    objects: BTreeMap<LogicalPath, Vec<u8>>,
    /// The codec of every enumerated file, for commit and baseline rows.
    codecs: BTreeMap<LogicalPath, ItemCodec>,
    blocked: Vec<BlockedItem>,
}

impl Scan {
    fn file(&self, logical: &LogicalPath) -> ScannedFile<'_> {
        if let Some(bytes) = self.objects.get(logical) {
            return ScannedFile::Content(bytes);
        }
        match logical.as_str().strip_prefix("profiles/") {
            Some(name) if !self.profile_files.contains(name) => ScannedFile::Unmanaged,
            _ => ScannedFile::Absent,
        }
    }

    fn exclude_unreadable(&self, baseline: &mut PortableState, remote: &mut PortableState) {
        // An omitted file otherwise looks like a deletion here or an addition on the peer.
        for item in &self.blocked {
            let Ok(key) = LogicalPath::parse(&item.item) else {
                continue;
            };
            if item.reason == SyncBlockedReason::CaseCollision {
                for state in [&mut *baseline, &mut *remote] {
                    state.retain(|path, _| !path.as_str().eq_ignore_ascii_case(key.as_str()));
                }
            } else {
                baseline.remove(&key);
                remote.remove(&key);
            }
        }
    }
}

async fn scan(ports: &SyncPorts) -> Result<Scan, CycleError> {
    let application = ports.portable.application().await.context(ApplySnafu)?;
    let clash = ports.portable.clash().await.context(ApplySnafu)?;
    // One guarded read yields the committed catalog, its version and the bytes
    // of the files it names, so a promoted file can never be paired with the
    // catalog that preceded it.
    let profiles = ports.portable.profiles().await.context(ApplySnafu)?;
    // Only the non-profile portable rows are enumerated from disk; the profile
    // files come from the guarded capture below.
    let enumeration: SyncEnumeration =
        ports
            .paths
            .enumerate_sync_items(&BTreeSet::new())
            .map_err(|error| CycleError::Apply {
                source: ApplyError::File {
                    path: String::new(),
                    reason: error.to_string(),
                },
            })?;

    let mut local = PortableState::new();
    let mut documents = BTreeMap::new();
    let mut objects = BTreeMap::new();
    let mut codecs = BTreeMap::new();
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
        codecs.insert(logical.clone(), scan_codec(&logical));
        local.insert(logical.clone(), SideItem::document(document.clone()));
        documents.insert(logical, document);
    }
    let mut blocked = blocked_from(&enumeration);
    // The captured profile bytes are canonicalized and validated exactly as an
    // enumerated file would be, but they cannot change under us.
    for (name, bytes) in &profiles.files {
        let Ok(logical) = LogicalPath::parse("profiles").and_then(|base| base.join(name)) else {
            blocked.push(BlockedItem {
                item: format!("profiles/{name}"),
                reason: SyncBlockedReason::UnportableName,
            });
            continue;
        };
        let canonical = canonical_text(bytes)
            .map_err(|_| SyncBlockedReason::NotUtf8)
            .map_err(|reason| {
                blocked.push(BlockedItem {
                    item: logical.to_string(),
                    reason,
                });
            });
        let Ok(canonical) = canonical else { continue };
        local.insert(
            logical.clone(),
            SideItem::present(ObjectId::of(&canonical).as_str()),
        );
        codecs.insert(logical.clone(), ItemCodec::Text);
        objects.insert(logical.clone(), canonical);
    }
    for item in &enumeration.items {
        match read_item(ports, item) {
            Ok(Some(bytes)) => {
                local.insert(
                    item.logical.clone(),
                    SideItem::present(ObjectId::of(&bytes).as_str()),
                );
                codecs.insert(item.logical.clone(), item.codec);
                objects.insert(item.logical.clone(), bytes);
            }
            Ok(None) => {}
            Err(reason) => blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason,
            }),
        }
    }
    let active = profiles.state.current.as_ref();
    Ok(Scan {
        local,
        application_version: application.version,
        clash_version: clash.version,
        profiles_version: profiles.version,
        active_profile: active.map(|id| id.0.clone()),
        profile_files: portable_profile_files(&profiles.state),
        documents,
        objects,
        codecs,
        blocked,
        profile_document: profiles.document,
    })
}

/// The canonical bytes of one local file, or `None` when it is absent.
///
/// A document row is not a file: its bytes come from the projection in `scan`,
/// so it answers `None` and the loop skips the row.
fn read_item(ports: &SyncPorts, item: &SyncItem) -> Result<Option<Vec<u8>>, SyncBlockedReason> {
    match item.codec {
        ItemCodec::Text => ports
            .files
            .read_text(&item.logical)
            .map_err(|_| SyncBlockedReason::UnportableName)?
            .map(|bytes| canonical_text(&bytes).map_err(|_| SyncBlockedReason::NotUtf8))
            .transpose(),
        ItemCodec::Binary => ports
            .files
            .read_binary(&item.logical)
            .map_err(|_| SyncBlockedReason::UnportableName),
        ItemCodec::Document(_) => Ok(None),
    }
}

pub(super) async fn fetch_head(
    store: &dyn RemoteStore,
    meta: &SyncMeta,
) -> Result<Option<CommitManifest>, CycleError> {
    let (_, commits) = fetch_history(store, meta).await?;
    Ok(commits.into_iter().next())
}

async fn fetch_history(
    store: &dyn RemoteStore,
    meta: &SyncMeta,
) -> Result<(Option<VaultId>, Vec<CommitManifest>), CycleError> {
    let bytes = match store.get(FORMAT_KEY).await {
        Ok(bytes) => bytes,
        Err(RemoteError::NotFound { .. }) => return Ok((None, Vec::new())),
        Err(source) => return Err(CycleError::Remote { source }),
    };
    let format = VaultFormat::parse(&bytes).context(CommitSnafu)?;
    if let Err(error) = check_vault(meta, &format) {
        let (Some(previous), Some(baseline)) = (&meta.vault_id, &meta.baseline_commit) else {
            return Err(error);
        };
        if format.commit_naming != CommitNaming::Content
            || !registered_creator(store, previous).await?
            || !registered_creator(store, &format.vault_id).await?
        {
            return Err(error);
        }
        let history = list_commits(store).await?;
        if !history.iter().any(|commit| &commit.id == baseline) {
            return Err(error);
        }
        return Ok((Some(format.vault_id), history));
    }
    Ok((Some(format.vault_id), list_commits(store).await?))
}

// A vault id read from format.json must not supply path segments to the store.
fn creator_key(id: &VaultId) -> String {
    format!("bootstrap/{}", ObjectId::of(id.as_str().as_bytes()))
}

async fn registered_creator(store: &dyn RemoteStore, id: &VaultId) -> Result<bool, CycleError> {
    match store.get(&creator_key(id)).await {
        Ok(bytes) => Ok(bytes.as_ref() == id.as_str().as_bytes()),
        Err(RemoteError::NotFound { .. }) => Ok(false),
        Err(source) => Err(CycleError::Remote { source }),
    }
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
fn capture_pre_images(
    ports: &SyncPorts,
    plan: &Plan,
    scan: &Scan,
) -> Result<BTreeMap<LogicalPath, Vec<u8>>, CycleError> {
    let mut pre_images = BTreeMap::new();
    for item in &plan.items {
        if !matches!(item.action, ItemAction::Pull | ItemAction::Merge) {
            continue;
        }
        let bytes = match item.logical.as_str() {
            PROFILES_ITEM => Some(scan.profile_document.clone()),
            APPLICATION_ITEM | CLASH_ITEM => ports
                .files
                .read_document(&item.logical)
                .context(ApplySnafu)?,
            _ => scan.objects.get(&item.logical).cloned(),
        };
        if let Some(bytes) = bytes {
            pre_images.insert(item.logical.clone(), bytes);
        }
    }
    Ok(pre_images)
}

/// Selects the cycle's in-memory base for both item comparison and field merges.
/// Only a confirmed cycle persists it. Returns whether the branches diverged.
async fn resolve_base_documents(
    store: &dyn RemoteStore,
    loaded: &mut super::state::LoadedState,
    history: &[CommitManifest],
    scan: &Scan,
) -> Result<bool, CycleError> {
    let (Some(head), Some(baseline)) = (history.first(), &loaded.meta.baseline_commit) else {
        // An empty vault has never agreed to any of this device's files.
        loaded.baseline.clear();
        loaded.baseline_documents.clear();
        return Ok(false);
    };
    if head.is_ancestor_of(baseline) {
        return Ok(false);
    }

    // Use the verified listing: both naming modes include the generation,
    // and a content-named generation can contain more than one manifest.
    let common = std::iter::once(&head.id)
        .chain(&head.ancestors)
        .find(|id| loaded.meta.baseline_ancestors.contains(id));
    let ancestor = common.and_then(|id| history.iter().find(|commit| &commit.id == id));
    let (mut items, mut documents) = match ancestor {
        Some(ancestor) => (
            live_baseline(ancestor)?,
            fetch_remote_documents(store, Some(ancestor)).await?,
        ),
        None => shared_baseline(loaded, head, scan),
    };
    keep_open_units(loaded, &mut items, &mut documents);
    loaded.baseline = items;
    loaded.baseline_documents = documents;
    Ok(true)
}

/// The baseline a device would hold had it last agreed on `commit`.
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

/// The part of the old baseline that still holds without a common ancestor.
///
/// An unchanged remote hash still identifies a one-sided edit. Missing history
/// must never turn either side's absence into a deletion.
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

/// Carries the base of every open conflict into a recovered one.
///
/// The recovered base can already hold the remote value, which would settle the
/// conflict for the local side. Only the open units are carried over: the lost
/// branch can hold sibling edits the winner never received.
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
        // A catalog entry follows the choice made for its file, so only the file
        // is on record.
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

/// The base `path` advances from unit by unit, empty when nothing was agreed.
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

/// The documents a head commit references, decoded.
async fn fetch_remote_documents(
    store: &dyn RemoteStore,
    head: Option<&CommitManifest>,
) -> Result<BTreeMap<LogicalPath, PortableDocument>, CycleError> {
    let mut documents = BTreeMap::new();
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
        if let Ok(document) = PortableDocument::from_bytes(&bytes) {
            documents.insert(logical, document);
        }
    }
    Ok(documents)
}

pub(super) async fn list_commits(
    store: &dyn RemoteStore,
) -> Result<Vec<CommitManifest>, CycleError> {
    let entries = store
        .list(COMMITS_PREFIX)
        .await
        .map_err(|source| CycleError::Remote { source })?;
    let mut commits = Vec::new();
    for entry in entries {
        let bytes = store
            .get(&entry.key)
            .await
            .map_err(|source| CycleError::Remote { source })?;
        // A torn or foreign object fails verification and is ignored.
        if let Ok(commit) = CommitManifest::parse(&bytes) {
            commits.push(commit);
        }
    }
    commits.sort_by(|left, right| {
        right
            .generation
            .cmp(&left.generation)
            .then_with(|| left.id.cmp(&right.id))
    });
    Ok(commits)
}

async fn download(
    store: &dyn RemoteStore,
    plan: &Plan,
    remote_head: &PortableState,
    local: &PortableState,
    report: &mut CycleReport,
) -> Result<BTreeMap<LogicalPath, Vec<u8>>, CycleError> {
    let mut downloaded: BTreeMap<LogicalPath, Vec<u8>> = BTreeMap::new();
    for item in &plan.items {
        if !item.local_change(local).is_some_and(SideItem::is_present) {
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
        let bytes = store
            .get(&object_key(sha))
            .await
            .map_err(|source| CycleError::Remote { source })?;
        if ObjectId::of(&bytes).as_str() != sha {
            report.blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason: SyncBlockedReason::NotUtf8,
            });
            continue;
        }
        downloaded.insert(item.logical.clone(), bytes.to_vec());
    }
    Ok(downloaded)
}

/// A file merge can only publish the captured file or keep the head's
/// object. Never upload downloaded bytes under the captured file's id.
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

async fn apply_local(
    ports: &SyncPorts,
    input: ApplyInput<'_>,
    report: &mut CycleReport,
) -> Result<BTreeMap<LogicalPath, ApplyOutcome>, CycleError> {
    let ApplyInput {
        plan,
        downloaded,
        scan,
        loaded,
        retry_blocked,
    } = input;
    let refused: BTreeMap<LogicalPath, &super::state::BlockedRecord> = loaded
        .blocked
        .iter()
        .map(|record| (record.logical.clone(), record))
        .collect();
    let mut outcomes = BTreeMap::new();
    let catalog = fixed_key(PROFILES_ITEM);
    for item in &plan.items {
        let Some(target) = item.local_change(&scan.local) else {
            continue;
        };
        // The planner orders app/profiles before its files. A rejected or stale
        // catalog cannot authorize a write or deletion of those files. An upload
        // changes nothing here, so its confirmed commit still advances the base.
        if item.logical.as_str().starts_with("profiles/")
            && let Some(outcome) = outcomes.get(&catalog)
            && !matches!(outcome, ApplyOutcome::Committed { .. })
        {
            outcomes.insert(item.logical.clone(), ApplyOutcome::VersionConflict);
            continue;
        }
        let bytes = downloaded.get(&item.logical);
        if target.is_present() && bytes.is_none() {
            // Download already reported the rejected object. It is not a
            // deletion, and the baseline must not advance past it.
            outcomes.insert(
                item.logical.clone(),
                ApplyOutcome::Unavailable {
                    reason: "the remote object failed verification".to_owned(),
                },
            );
            continue;
        }
        // A candidate the core already refused is not retried unchanged: it
        // waits until either side's content moves, or the user retries.
        if !retry_blocked
            && let Some(record) = refused.get(&item.logical)
            && record.local == scanned_id(item, scan)
            && record.remote == offered(item, scan, downloaded)
        {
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
        let outcome = match (item.logical.as_str(), target.document.as_ref()) {
            (APPLICATION_ITEM, Some(document)) => ports
                .portable
                .apply_application(scan.application_version, document)
                .await
                .context(ApplySnafu)?,
            (CLASH_ITEM, Some(document)) => ports
                .portable
                .apply_clash(scan.clash_version, document)
                .await
                .context(ApplySnafu)?,
            (PROFILES_ITEM, Some(document)) => ports
                .portable
                .apply_profiles(scan.profiles_version, document, arriving(scan, downloaded))
                .await
                .context(ApplySnafu)?,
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
                let files = ports.files.as_ref();
                let result = if key.starts_with("profiles/") {
                    let active = scan.active_profile.as_deref();
                    ports
                        .portable
                        .apply_profile_file(files, change, active)
                        .await
                } else {
                    apply_file(files, change)
                };
                match result {
                    Ok(outcome) => outcome,
                    Err(error) => ApplyOutcome::Unavailable {
                        reason: error.to_string(),
                    },
                }
            }
        };
        match &outcome {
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
            ApplyOutcome::Committed { .. } => {}
        }
        outcomes.insert(item.logical.clone(), outcome);
    }
    Ok(outcomes)
}

/// The identities captured before planning and the verified incoming content.
fn arriving(
    scan: &Scan,
    downloaded: &BTreeMap<LogicalPath, Vec<u8>>,
) -> super::ports::ProfileFiles {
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
    let arriving = downloaded
        .iter()
        .filter_map(|(logical, bytes)| {
            let name = logical.as_str().strip_prefix("profiles/")?;
            Some((name.to_owned(), String::from_utf8(bytes.clone()).ok()?))
        })
        .collect();
    super::ports::ProfileFiles { scanned, arriving }
}

// A refused merge can become a pull when the agreed fields advance.
fn scanned_id(item: &super::plan::PlannedItem, scan: &Scan) -> Option<ObjectId> {
    scan.local
        .get(&item.logical)?
        .sha256
        .as_deref()
        .and_then(|sha| ObjectId::parse(sha).ok())
}

/// The remote content a refusal is about. The owner checks the catalog together
/// with its files, so a corrected file makes the same catalog a new candidate.
fn offered(
    item: &super::plan::PlannedItem,
    scan: &Scan,
    downloaded: &BTreeMap<LogicalPath, Vec<u8>>,
) -> Option<ObjectId> {
    let remote = ObjectId::parse(item.remote.sha256.as_deref()?).ok()?;
    // A new choice can change one field of the candidate without changing
    // either input. The same target must still match after a merge becomes a pull.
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
        if store.get(&key).await.is_ok() {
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

/// Writes the complete portable state at the next generation.
///
/// The manifest is a full table, not a delta: a device that reads it needs no
/// history to know what the vault holds.
struct CommitInput<'a> {
    plan: &'a Plan,
    objects: &'a BTreeMap<LogicalPath, Vec<u8>>,
    merged: &'a BTreeMap<LogicalPath, Vec<u8>>,
    codecs: &'a BTreeMap<LogicalPath, ItemCodec>,
    head: Option<&'a CommitManifest>,
}

/// A local-only update can reuse the current head; a lost conditional create has no id to confirm.
async fn commit(
    store: &dyn RemoteStore,
    meta: &mut SyncMeta,
    settings: &nyanpasu_contracts::sync::SyncSettings,
    input: CommitInput<'_>,
) -> Result<Option<CommitManifest>, CycleError> {
    let CommitInput {
        plan,
        objects,
        merged,
        codecs,
        head,
    } = input;
    let device = CommitDevice {
        id: meta
            .device_id
            .clone()
            .unwrap_or_else(|| DeviceId::new("local")),
        name: settings.device_name.clone(),
    };
    let vault = ensure_vault(store).await?;
    check_vault(meta, &vault)?;
    meta.vault_id = Some(vault.vault_id);
    let generation = head.map_or(1, CommitManifest::next_generation);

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
                        codec: CommitCodec::from(
                            codecs
                                .get(&item.logical)
                                .copied()
                                .unwrap_or_else(|| scan_codec(&item.logical)),
                        ),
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
    // A joining device announces itself via its first commit. Subsequent local-only
    // work, including a repeated refusal, must not manufacture a new generation.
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
    let bytes = manifest.to_bytes().context(CommitSnafu)?.into();
    // `content` names the commit after its id, so a fork is visible; `exclusive`
    // claims the generation with a conditional create, so exactly one device
    // wins and history stays linear.
    let (key, condition) = match vault.commit_naming {
        CommitNaming::Content => (
            format!("{COMMITS_PREFIX}{generation:012}-{}.json", manifest.id),
            PutCondition::Any,
        ),
        CommitNaming::Exclusive => (
            format!("{COMMITS_PREFIX}{generation:012}.json"),
            PutCondition::IfAbsent,
        ),
    };
    match store.put(&key, bytes, condition).await {
        Ok(()) => Ok(Some(manifest)),
        Err(RemoteError::AlreadyExists { .. }) if condition == PutCondition::IfAbsent => Ok(None),
        Err(source) => Err(CycleError::Remote { source }),
    }
}

async fn ensure_vault(store: &dyn RemoteStore) -> Result<VaultFormat, CycleError> {
    match store.get(FORMAT_KEY).await {
        Ok(bytes) => VaultFormat::parse(&bytes).context(CommitSnafu),
        Err(RemoteError::NotFound { .. }) => {
            let format = VaultFormat {
                format: super::commit::COMMIT_FORMAT,
                vault_id: VaultId::new(&nanoid::nanoid!()),
                created_at: super::clock::now_iso8601(),
                commit_naming: capability_self_test(store).await?,
                encryption: VaultEncryption::None,
            };
            let condition = if format.commit_naming == CommitNaming::Content {
                // A second creator can replace format.json after our confirmation.
                // Keep both creation ids so a later cycle can verify the race.
                let id = &format.vault_id;
                store
                    .put(
                        &creator_key(id),
                        id.as_str().as_bytes().to_vec().into(),
                        PutCondition::Any,
                    )
                    .await
                    .map_err(|source| CycleError::Remote { source })?;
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
/// are possible, so the vault uses content-named commits. The probe is
/// removed afterwards and is never left behind on a failure path that matters.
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
    // Best effort: a leftover probe is collected, not fatal.
    let _ = store.delete(&key).await;
    Ok(naming)
}

// A path conflict can cover several owners, including a subscription with no
// file row. The single displayed conflict cannot recover all their bases.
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
            // The vault confirmed the units this device already holds. Left at the
            // old base, the next edit to one of them reads as a conflict.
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
                        codec: scan
                            .codecs
                            .get(&item.logical)
                            .copied()
                            .unwrap_or_else(|| scan_codec(&item.logical)),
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
    // An unchanged refusal appears in outcomes too. A transient retry must not resurrect it.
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

fn persist_cycle(
    ports: &SyncPorts,
    loaded: &mut super::state::LoadedState,
    head: &CommitManifest,
    report: &CycleReport,
    blocked: &[super::state::BlockedRecord],
) -> Result<(), CycleError> {
    // Even unchanged content can fall out of the remote ancestor window.
    loaded.meta.baseline_generation = head.generation;
    loaded.meta.baseline_commit = Some(head.id.clone());
    loaded.meta.baseline_ancestors = head.child_ancestors();
    if !report.replan {
        loaded.meta.last_success_at = Some(super::clock::now_unix());
    }
    ports
        .state
        .save_cycle(loaded, &report.conflicts, blocked)
        .context(StateSnafu)
}

fn fixed_key(key: &str) -> LogicalPath {
    LogicalPath::parse(key).expect("a fixed key is valid")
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

// The planner addresses a logical unit; a displayed choice addresses one pair of values.
fn unit_key(conflict: &SyncConflict) -> String {
    format!("{}#{}", conflict.item, conflict.unit)
}

fn resolution_map(conflicts: &[SyncConflict]) -> BTreeMap<String, ConflictSide> {
    conflicts
        .iter()
        .filter_map(|conflict| {
            conflict.resolution.map(|choice| {
                (
                    unit_key(conflict),
                    match choice {
                        nyanpasu_runtime_values::sync::ConflictChoice::Local => ConflictSide::Local,
                        nyanpasu_runtime_values::sync::ConflictChoice::Remote
                        | nyanpasu_runtime_values::sync::ConflictChoice::KeepBoth => {
                            ConflictSide::Remote
                        }
                    },
                )
            })
        })
        .collect()
}

/// The three configuration documents always exist on every device, so a remote
/// tombstone for one is not a deletion this device can apply: the local
/// projection is pushed back instead.
fn pinned() -> BTreeSet<LogicalPath> {
    document_keys().into_iter().collect()
}

fn blocked_from(enumeration: &SyncEnumeration) -> Vec<BlockedItem> {
    enumeration
        .skipped
        .iter()
        .filter_map(|skipped| match skipped {
            nyanpasu_paths::Skipped::UnportableName { physical } => Some(BlockedItem {
                item: physical.to_string(),
                reason: SyncBlockedReason::UnportableName,
            }),
            nyanpasu_paths::Skipped::CaseCollision { logical, .. } => Some(BlockedItem {
                item: logical.to_string(),
                reason: SyncBlockedReason::CaseCollision,
            }),
            nyanpasu_paths::Skipped::Link { .. } | nyanpasu_paths::Skipped::NotSelected { .. } => {
                None
            }
        })
        .collect()
}

fn conflicts_from(plan: &Plan) -> Vec<SyncConflict> {
    plan.conflicts
        .iter()
        .map(|conflict| {
            let (item, unit) = conflict
                .unit
                .split_once('#')
                .map_or((conflict.unit.as_str(), ""), |(item, unit)| (item, unit));
            // A plain active deletion only permits restoration. A competing owner
            // or any other two-sided choice must expire when its inputs change.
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
                // A fresh plan carries no choice; the actor merges recorded ones.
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
        .open(provider, secrets)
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
