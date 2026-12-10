//! One sync cycle: scan, fetch, plan, download, apply, upload, commit.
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
    ConflictKind, DocumentError, ObjectId, PortableDocument, canonical_text, project_application,
    project_clash, project_profiles,
};
use nyanpasu_contracts::sync::{
    JoinStrategy, PutCondition, RemoteError, RemoteStore, RemoteStoreFactory,
};
use nyanpasu_paths::{ItemCodec, LogicalPath, SyncEnumeration, SyncItem};
use nyanpasu_runtime_values::sync::{
    BlockedItem, SyncBlockedReason, SyncConflict, SyncConflictKind, SyncDeletionApproval,
    SyncOutcome, SyncPhase, SyncProgress, SyncStatus,
};
use snafu::{ResultExt as _, Snafu};

use super::{
    commit::{
        ChangedAt, CommitCodec, CommitDevice, CommitId, CommitItem, CommitManifest, CommitNaming,
        DeviceId, LiveItem, VaultEncryption, VaultFormat, VaultId,
    },
    plan::{ItemAction, Plan, PortableState, SideItem, plan, remote_state},
    ports::{APPLICATION_ITEM, ApplyError, ApplyOutcome, CLASH_ITEM, PROFILES_ITEM, SyncPorts},
    state::{BaselineItem, LoadedState, SyncMeta, baseline_state},
};

/// The directory a vault occupies below the provider root.
const VAULT_DIRECTORY: &str = "nyanpasu-sync";
const FORMAT_KEY: &str = "format.json";
const COMMITS_PREFIX: &str = "commits/";
const OBJECTS_PREFIX: &str = "objects/";
/// Require approval if a cycle deletes strictly more than this share of local files.
const DELETE_APPROVAL_THRESHOLD_PERCENT: usize = 50;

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
    #[snafu(display("the planned object for {item} has no matching bytes"))]
    ObjectMismatch { item: LogicalPath },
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
    /// The remote is no longer the vault this device last synchronized with.
    pub vault_changed: bool,
    pub pending_deletions: Option<SyncDeletionApproval>,
    /// An owner moved during the cycle; a fresh cycle must replan.
    pub replan: bool,
}

/// One cycle's inputs, all owned by the actor that calls it.
pub struct CycleInput<'a> {
    pub ports: &'a SyncPorts,
    pub store: Arc<dyn RemoteStore>,
    pub meta: &'a SyncMeta,
    pub settings: &'a nyanpasu_contracts::sync::SyncSettings,
    pub status: &'a mut SyncStatus,
    /// A manual trigger retries candidates the core refused.
    pub retry_blocked: bool,
    /// Approval for the exact pending deletion plan, not a general bypass.
    pub approved_deletions: Option<&'a str>,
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
        meta,
        settings,
        status,
        retry_blocked,
        approved_deletions,
    } = input;
    if ports.shutdown.is_cancelled() {
        return Err(CycleError::Cancelled);
    }
    status.phase = SyncPhase::Scanning;
    status.pending_deletions = None;
    let mut report = CycleReport::default();
    let mut loaded = ports.state.load().context(StateSnafu)?;
    let scan = scan(ports).await?;
    report.blocked.clone_from(&scan.blocked);
    status.blocked_items.clone_from(&report.blocked);

    status.phase = SyncPhase::Fetching;
    let history = fetch_history(store.as_ref()).await?;
    let head = history.commits.first();
    let remote_head = remote_state(head);
    let mut remote = remote_head.clone();
    // A document merge needs both projections, including the remote one. A
    // device joining a vault has no baseline document, so it must fetch the
    // head's documents here rather than treat them as opaque files.
    let mut remote_blocked = Vec::new();
    let remote_documents =
        fetch_remote_documents(store.as_ref(), head, &mut remote_blocked).await?;
    for (logical, document) in &remote_documents {
        if let Some(side) = remote.get_mut(logical) {
            side.document = Some(document.clone());
        }
    }
    // A pair is needed for every document both sides hold; an item only one
    // side holds is a plain push or pull and needs no merge.
    let documents = scan
        .documents
        .iter()
        .filter_map(|(logical, local)| {
            remote_documents
                .get(logical)
                .map(|remote| (logical.clone(), (local.clone(), remote.clone())))
        })
        .collect::<BTreeMap<_, _>>();

    // The merge base must be what this device and the head last agreed on.
    // Using this device's own baseline when the head belongs to another branch
    // would read the sibling's lack of this device's changes as a revert.
    let joining = select_base(
        store.as_ref(),
        &history,
        &mut loaded,
        &mut remote_blocked,
        &mut report,
    )
    .await?;
    status.diverged = report.diverged;
    loaded.meta.vault_change_pending |= report.vault_changed;
    status.vault_changed = loaded.meta.vault_change_pending;
    let resolutions = resolution_map(&loaded.conflicts);
    let reviewing = loaded
        .conflicts
        .iter()
        .filter_map(|conflict| LogicalPath::parse(&conflict.item).ok())
        .collect::<BTreeSet<_>>();
    let policy = if joining {
        match settings.join_strategy.unwrap_or_default() {
            JoinStrategy::PreferRemote => nyanpasu_config::sync::ConflictPolicy::RemoteWins,
            JoinStrategy::PreferLocal => nyanpasu_config::sync::ConflictPolicy::LocalWins,
            JoinStrategy::Review => nyanpasu_config::sync::ConflictPolicy::Manual,
        }
    } else {
        settings.conflict_policy
    };
    // Defaults are only comparison values for known, shared document units
    // on a join. They are never item-level deletion evidence.
    let defaults = if joining {
        join_defaults(&documents)?
    } else {
        BTreeMap::new()
    };

    status.phase = SyncPhase::Planning;
    let baseline_state = baseline_state(&loaded.baseline);
    let pinned = pinned(&documents);
    let mut plan = plan(super::plan::PlanInput {
        baseline: &baseline_state,
        local: &scan.local,
        remote: &remote,
        documents: &documents,
        base_documents: if joining {
            &defaults
        } else {
            &loaded.baseline_documents
        },
        policy,
        pinned: &pinned,
        resolutions: &resolutions,
        reviewing: &reviewing,
    })
    .context(PlanSnafu)?;
    // A failed local observation is not evidence of absence. A document
    // already projected through its owner does not depend on a disk read.
    let mut unavailable = scan
        .blocked
        .iter()
        .filter_map(|item| LogicalPath::parse(&item.item).ok())
        .filter(|logical| !scan.local.contains_key(logical))
        .collect::<BTreeSet<_>>();
    unavailable.extend(
        remote_blocked
            .iter()
            .filter_map(|item| LogicalPath::parse(&item.item).ok()),
    );
    report.blocked.append(&mut remote_blocked);
    exclude_unavailable(&mut plan, &unavailable);
    report.conflicts = conflicts_preserving_unavailable(&plan, &loaded.conflicts, &unavailable);
    status.open_conflicts = report.conflicts.len() as u32;
    if let Some(approval) = deletion_approval(&plan, &scan, head, history.vault.as_ref())
        && approved_deletions != Some(approval.id.as_str())
    {
        report.pending_deletions = Some(approval.clone());
        status.pending_deletions = Some(approval);
        report.outcome = Some(SyncOutcome::Degraded);
        status.last_result = report.outcome;
        status.phase = SyncPhase::Idle;
        status.progress = None;
        return Ok(report);
    }
    if plan.items.is_empty() && report.blocked.is_empty() {
        if let (Some(head), Some(vault)) = (head, &history.vault)
            && (loaded.meta.vault_id.as_ref() != Some(&vault.vault_id)
                || loaded.meta.baseline_commit.as_ref() != Some(&head.id))
        {
            advance_baseline(
                ports,
                &plan,
                head,
                &loaded,
                &vault.vault_id,
                &scan.codecs,
                &BTreeMap::new(),
            )?;
        }
        if loaded.conflicts != report.conflicts {
            ports
                .state
                .save_conflicts(&report.conflicts)
                .context(StateSnafu)?;
        }
        report.outcome = Some(SyncOutcome::UpToDate);
        status.phase = SyncPhase::Idle;
        status.last_result = report.outcome;
        return Ok(report);
    }
    status.progress = Some(SyncProgress {
        done: 0,
        total: plan.items.len() as u32,
    });

    status.phase = SyncPhase::Snapshotting;
    if joining {
        ports.snapshots.backup_join().await.context(ApplySnafu)?;
    }
    // A pre-image must be a pair that actually existed: file bytes come from
    // the guarded capture, and the documents are read now. Profiles keeps the
    // catalog bytes captured under the same guard as its files.
    let pre_images = capture_pre_images(ports, &plan, &scan)?;
    if !pre_images.is_empty() {
        ports.snapshots.capture(&pre_images).context(ApplySnafu)?;
    }

    status.phase = SyncPhase::Downloading;
    let incoming = download(store.as_ref(), &plan, &mut remote_blocked).await?;
    // Downloads may fail integrity checks after planning. An unavailable
    // item must take no part in apply, upload, commit or baseline advancement.
    unavailable.extend(
        remote_blocked
            .iter()
            .filter_map(|item| LogicalPath::parse(&item.item).ok()),
    );
    report.blocked.append(&mut remote_blocked);
    exclude_unavailable(&mut plan, &unavailable);
    report.conflicts = conflicts_preserving_unavailable(&plan, &loaded.conflicts, &unavailable);
    status.open_conflicts = report.conflicts.len() as u32;

    // Each side has its own target value. An unresolved conflict is not a
    // single merged object that can be applied to both sides.
    let outgoing = outgoing_objects(&plan, &scan)?;

    status.phase = SyncPhase::Applying;
    let outcomes = apply_local(
        ports,
        ApplyInput {
            plan: &plan,
            incoming: &incoming,
            scan: &scan,
            remote: &remote_head,
            loaded: &loaded,
            retry_blocked,
        },
        &mut report,
    )
    .await?;

    let committed = if plan.changes_remote() {
        status.phase = SyncPhase::Uploading;
        upload(store.as_ref(), &plan, &outgoing).await?;
        status.phase = SyncPhase::Committing;
        Some(
            commit(
                store.as_ref(),
                meta,
                settings,
                CommitInput {
                    plan: &plan,
                    objects: &outgoing,
                    codecs: &scan.codecs,
                    head,
                    expected_vault: history.vault.as_ref().map(|vault| &vault.vault_id),
                },
            )
            .await?,
        )
    } else if let Some(head) = head {
        let vault = match history.vault {
            Some(vault) => vault,
            None => ensure_vault(store.as_ref()).await?,
        };
        Some(Committed {
            manifest: head.clone(),
            vault_id: vault.vault_id,
            contended: false,
        })
    } else {
        None
    };
    if let Some(committed) = committed {
        let commit = committed.manifest;
        report.contended = committed.contended;
        status.phase = SyncPhase::Confirming;
        let confirmed = list_commits(store.as_ref()).await?;
        report.head = confirmed.first().map(super::status::head_of);
        status.head = report.head.clone();
        // A proposed commit is not agreement. A lost generation claim or a commit
        // not yet visible must leave the previous baseline intact for replanning.
        let settled =
            !committed.contended && confirmed.iter().any(|candidate| candidate.id == commit.id);
        report.replan |= !settled;
        status.phase = SyncPhase::Finalizing;
        if settled {
            advance_baseline(
                ports,
                &plan,
                &commit,
                &loaded,
                &committed.vault_id,
                &scan.codecs,
                &outcomes,
            )?;
            ports
                .state
                .save_conflicts(&report.conflicts)
                .context(StateSnafu)?;
            save_blocked(ports, &loaded, &plan, &scan.local, &remote_head, &outcomes)?;
        }
    }
    // The status carries the refusals and unavailable checks this cycle found.
    status.blocked_items.clone_from(&report.blocked);

    report.pushed = count(&plan, ItemAction::Push);
    report.pulled = count(&plan, ItemAction::Pull);
    report.merged = count(&plan, ItemAction::Merge);
    report.outcome = Some(if report.blocked.is_empty() {
        SyncOutcome::Synced
    } else {
        SyncOutcome::Degraded
    });
    status.phase = SyncPhase::Idle;
    status.progress = None;
    status.last_result = report.outcome;
    Ok(report)
}

fn count(plan: &Plan, action: ItemAction) -> u32 {
    plan.items
        .iter()
        .filter(|item| item.action == action)
        .count() as u32
}

fn deletion_approval(
    plan: &Plan,
    scan: &Scan,
    head: Option<&CommitManifest>,
    vault: Option<&VaultFormat>,
) -> Option<SyncDeletionApproval> {
    let files = scan
        .codecs
        .iter()
        .filter(|(_, codec)| matches!(codec, ItemCodec::Text | ItemCodec::Binary))
        .count();
    let deleted: Vec<_> = plan
        .items
        .iter()
        .filter(|item| {
            item.local_changed
                && !item.local.is_present()
                && scan
                    .codecs
                    .get(&item.logical)
                    .is_some_and(|codec| matches!(codec, ItemCodec::Text | ItemCodec::Binary))
        })
        .map(|item| {
            (
                item.logical.as_str(),
                scan.local
                    .get(&item.logical)
                    .and_then(|side| side.sha256.as_deref()),
            )
        })
        .collect();
    if deleted.len() * 100 <= files * DELETE_APPROVAL_THRESHOLD_PERCENT {
        return None;
    }
    let content = serde_json::json!({
        "head": head.map(|head| head.id.as_str()),
        "vault": vault.map(|vault| vault.vault_id.as_str()),
        "files": files,
        "deleted": deleted,
    });
    Some(SyncDeletionApproval {
        id: ObjectId::of(&nyanpasu_config::sync::canonical_json(&content))
            .as_str()
            .to_owned(),
        items: deleted.iter().map(|(path, _)| (*path).to_owned()).collect(),
        total_files: files as u32,
    })
}

fn exclude_unavailable(plan: &mut Plan, unavailable: &BTreeSet<LogicalPath>) {
    plan.items
        .retain(|item| !unavailable.contains(&item.logical));
    plan.conflicts.retain(|conflict| {
        !conflict
            .unit
            .split_once('#')
            .and_then(|(logical, _)| LogicalPath::parse(logical).ok())
            .is_some_and(|logical| unavailable.contains(&logical))
    });
}

fn conflicts_preserving_unavailable(
    plan: &Plan,
    previous: &[SyncConflict],
    unavailable: &BTreeSet<LogicalPath>,
) -> Vec<SyncConflict> {
    let mut conflicts = conflicts_from(plan);
    conflicts.extend(
        previous
            .iter()
            .filter(|conflict| {
                LogicalPath::parse(&conflict.item)
                    .ok()
                    .is_some_and(|logical| unavailable.contains(&logical))
            })
            .cloned()
            .map(|mut conflict| {
                if conflict.resolution
                    == Some(nyanpasu_runtime_values::sync::ConflictChoice::KeepBoth)
                {
                    conflict.resolution = None;
                }
                conflict
            }),
    );
    conflicts
}

struct Scan {
    local: PortableState,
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
    // The guarded capture enumerates files from the committed catalog. A
    // referenced file missing from the capture could not be read; only an
    // item no longer named by the catalog is evidence of removal.
    for name in nyanpasu_config::sync::portable_profile_files(&profiles.state) {
        if profiles.files.contains_key(&name) {
            continue;
        }
        blocked.push(BlockedItem {
            item: format!("profiles/{name}"),
            reason: SyncBlockedReason::RuntimeUnavailable {
                reason: "the managed profile file could not be read".to_owned(),
            },
        });
    }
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
            Ok(None) => blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason: SyncBlockedReason::RuntimeUnavailable {
                    reason: "the enumerated file could not be read".to_owned(),
                },
            }),
            Err(reason) => blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason,
            }),
        }
    }
    Ok(Scan {
        local,
        documents,
        objects,
        codecs,
        blocked,
        profile_document: profiles.document,
    })
}

/// The canonical bytes of one local file, or `None` when it is absent.
fn read_item(ports: &SyncPorts, item: &SyncItem) -> Result<Option<Vec<u8>>, SyncBlockedReason> {
    let bytes = match item.codec {
        ItemCodec::Text => ports.files.read_text(&item.logical),
        ItemCodec::Binary | ItemCodec::Document(_) => ports.files.read_binary(&item.logical),
    }
    .map_err(|_| SyncBlockedReason::UnportableName)?;
    let Some(bytes) = bytes else {
        return Ok(None);
    };
    match item.codec {
        ItemCodec::Text => canonical_text(&bytes)
            .map(Some)
            .map_err(|_| SyncBlockedReason::NotUtf8),
        ItemCodec::Binary | ItemCodec::Document(_) => Ok(Some(bytes)),
    }
}

struct RemoteHistory {
    vault: Option<VaultFormat>,
    commits: Vec<CommitManifest>,
}

async fn fetch_history(store: &dyn RemoteStore) -> Result<RemoteHistory, CycleError> {
    let vault = match store.get(FORMAT_KEY).await {
        Ok(bytes) => {
            let format = VaultFormat::parse(&bytes).context(CommitSnafu)?;
            if format.format > super::commit::COMMIT_FORMAT {
                return Err(CycleError::VaultTooNew {
                    found: format.format,
                    supported: super::commit::COMMIT_FORMAT,
                });
            }
            Some(format)
        }
        Err(RemoteError::NotFound { .. }) => None,
        Err(source) => return Err(CycleError::Remote { source }),
    };
    // The format may have been removed independently of the objects. Observe
    // any remaining manifests but do not trust them as this device's base.
    Ok(RemoteHistory {
        vault,
        commits: list_commits(store).await?,
    })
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
        if !item.local_changed {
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

/// Select the evidence for both item hashes and document units. The ancestor
/// cache is not a history limit: walk the parents of the listed manifests.
async fn select_base(
    store: &dyn RemoteStore,
    history: &RemoteHistory,
    loaded: &mut LoadedState,
    blocked: &mut Vec<BlockedItem>,
    report: &mut CycleReport,
) -> Result<bool, CycleError> {
    let head = history.commits.first();
    let previous = loaded.meta.baseline_commit.is_some() || loaded.meta.vault_id.is_some();
    let same_vault = history.vault.as_ref().is_some_and(|vault| {
        loaded
            .meta
            .vault_id
            .as_ref()
            .is_none_or(|id| id == &vault.vault_id)
    });
    report.vault_changed = previous && (!same_vault || head.is_none());

    if same_vault && let (Some(head), Some(baseline)) = (head, loaded.meta.baseline_commit.as_ref())
    {
        let by_id: BTreeMap<_, _> = history
            .commits
            .iter()
            .map(|commit| (&commit.id, commit))
            .collect();
        let head_ancestors = ancestry(&head.id, &by_id);
        if head_ancestors.contains(baseline) {
            return Ok(false);
        }
        report.diverged = true;
        let local_ancestors = ancestry(baseline, &by_id);
        if let Some(common) = history.commits.iter().find(|commit| {
            head_ancestors.contains(&commit.id) && local_ancestors.contains(&commit.id)
        }) {
            let mut baseline = BTreeMap::new();
            for (logical, item) in &common.items {
                if let CommitItem::Live(item) = item {
                    baseline.insert(
                        logical.clone(),
                        BaselineItem {
                            sha256: item.sha256.clone(),
                            codec: item.codec.into_item_codec(logical).context(CommitSnafu)?,
                        },
                    );
                }
            }
            loaded.baseline = baseline;
            loaded.baseline_documents =
                fetch_remote_documents(store, Some(common), blocked).await?;
            return Ok(false);
        }
    }
    // A first join, an unrelated vault or a history with no provable base
    // supplies no evidence of deletion. Do not carry an old conflict choice or
    // refusal into the unrelated state, either.
    loaded.baseline.clear();
    loaded.baseline_documents.clear();
    loaded.conflicts.clear();
    loaded.blocked.clear();
    Ok(true)
}

fn join_defaults(
    documents: &BTreeMap<LogicalPath, (PortableDocument, PortableDocument)>,
) -> Result<BTreeMap<LogicalPath, PortableDocument>, CycleError> {
    use nyanpasu_config::{
        application::NyanpasuAppConfig, clash::config::ClashConfig, profile::Profiles,
    };
    let defaults = [
        (
            fixed_key(APPLICATION_ITEM),
            project_application(&NyanpasuAppConfig::default()).context(DocumentSnafu)?,
        ),
        (
            fixed_key(CLASH_ITEM),
            project_clash(&ClashConfig::default()).context(DocumentSnafu)?,
        ),
        (
            fixed_key(PROFILES_ITEM),
            project_profiles(&Profiles::default()).context(DocumentSnafu)?,
        ),
    ];
    Ok(defaults
        .into_iter()
        .filter_map(|(logical, mut default)| {
            let (local, remote) = documents.get(&logical)?;
            default.payload.retain(|key, _| {
                local.payload.contains_key(key) && remote.payload.contains_key(key)
            });
            if logical.as_str() == CLASH_ITEM
                && let Some(defaults) = default
                    .payload
                    .get_mut("overrides")
                    .and_then(serde_json::Value::as_object_mut)
                && let (Some(local), Some(remote)) = (
                    local
                        .payload
                        .get("overrides")
                        .and_then(serde_json::Value::as_object),
                    remote
                        .payload
                        .get("overrides")
                        .and_then(serde_json::Value::as_object),
                )
            {
                defaults.retain(|key, _| local.contains_key(key) && remote.contains_key(key));
            }
            Some((logical, default))
        })
        .collect())
}

fn ancestry<'a>(
    start: &'a CommitId,
    by_id: &BTreeMap<&'a CommitId, &'a CommitManifest>,
) -> BTreeSet<&'a CommitId> {
    let mut ids = BTreeSet::new();
    let mut next = Some(start);
    while let Some(id) = next {
        if !ids.insert(id) {
            break;
        }
        next = by_id.get(id).and_then(|commit| commit.parent.as_ref());
    }
    ids
}

/// The documents a head commit references, decoded.
async fn fetch_remote_documents(
    store: &dyn RemoteStore,
    head: Option<&CommitManifest>,
    blocked: &mut Vec<BlockedItem>,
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
            blocked.push(integrity_failure(&logical));
            continue;
        }
        match PortableDocument::from_bytes(&bytes) {
            Ok(document) => {
                documents.insert(logical, document);
            }
            Err(DocumentError::SchemaTooNew { remote, supported }) => {
                blocked.push(BlockedItem {
                    item: logical.to_string(),
                    reason: SyncBlockedReason::SchemaTooNew {
                        remote_revision: remote,
                        supported,
                    },
                });
            }
            Err(error) => blocked.push(BlockedItem {
                item: logical.to_string(),
                reason: SyncBlockedReason::RuntimeUnavailable {
                    reason: error.to_string(),
                },
            }),
        }
    }
    Ok(documents)
}

async fn list_commits(store: &dyn RemoteStore) -> Result<Vec<CommitManifest>, CycleError> {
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
    blocked: &mut Vec<BlockedItem>,
) -> Result<BTreeMap<LogicalPath, Vec<u8>>, CycleError> {
    let mut downloaded: BTreeMap<LogicalPath, Vec<u8>> = BTreeMap::new();
    for item in &plan.items {
        if !item.local_changed {
            continue;
        }
        // A document target is already the verified, decoded merge result.
        if let Some(document) = &item.local.document {
            downloaded.insert(item.logical.clone(), document.to_canonical_bytes());
            continue;
        }
        let Some(sha) = &item.local.sha256 else {
            continue;
        };
        let bytes = store
            .get(&object_key(sha))
            .await
            .map_err(|source| CycleError::Remote { source })?;
        if ObjectId::of(&bytes).as_str() != sha {
            blocked.push(integrity_failure(&item.logical));
            continue;
        }
        downloaded.insert(item.logical.clone(), bytes.to_vec());
    }
    Ok(downloaded)
}

fn integrity_failure(logical: &LogicalPath) -> BlockedItem {
    BlockedItem {
        item: logical.to_string(),
        reason: SyncBlockedReason::RuntimeUnavailable {
            reason: "the downloaded object does not match its content hash".to_owned(),
        },
    }
}

/// The bytes for the remote targets, independently of the local targets.
fn outgoing_objects(
    plan: &Plan,
    scan: &Scan,
) -> Result<BTreeMap<LogicalPath, Vec<u8>>, CycleError> {
    let mut outgoing = BTreeMap::new();
    for item in &plan.items {
        if !item.remote_changed {
            continue;
        }
        let Some(sha) = &item.remote.sha256 else {
            continue;
        };
        let bytes = item
            .remote
            .document
            .as_ref()
            .map(PortableDocument::to_canonical_bytes)
            .or_else(|| scan.objects.get(&item.logical).cloned())
            .filter(|bytes| ObjectId::of(bytes).as_str() == sha)
            .ok_or_else(|| CycleError::ObjectMismatch {
                item: item.logical.clone(),
            })?;
        outgoing.insert(item.logical.clone(), bytes);
    }
    Ok(outgoing)
}

struct ApplyInput<'a> {
    plan: &'a Plan,
    incoming: &'a BTreeMap<LogicalPath, Vec<u8>>,
    scan: &'a Scan,
    remote: &'a PortableState,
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
        incoming,
        scan,
        remote,
        loaded,
        retry_blocked,
    } = input;
    let application = ports.portable.application().await.context(ApplySnafu)?;
    let clash = ports.portable.clash().await.context(ApplySnafu)?;
    let profiles = ports.portable.profiles().await.context(ApplySnafu)?;
    let refused: BTreeMap<LogicalPath, &super::state::BlockedRecord> = loaded
        .blocked
        .iter()
        .map(|record| (record.logical.clone(), record))
        .collect();
    let mut outcomes = BTreeMap::new();
    // A document item is applied from its merged projection; a file from the
    // downloaded bytes. A merge that changed nothing local is not applied.
    for item in &plan.items {
        let Some(bytes) = incoming.get(&item.logical) else {
            continue;
        };
        // A candidate the core already refused is not retried unchanged: it
        // waits until either side's content moves, or the user retries.
        if !retry_blocked
            && let Some(record) = refused.get(&item.logical)
            && record.local == observed_id(&scan.local, &item.logical)
            && record.remote == observed_id(remote, &item.logical)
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
        let document = PortableDocument::from_bytes(bytes);
        let outcome = match (item.logical.as_str(), document) {
            (APPLICATION_ITEM, Ok(document)) => ports
                .portable
                .apply_application(application.version, &document)
                .await
                .context(ApplySnafu)?,
            (CLASH_ITEM, Ok(document)) => ports
                .portable
                .apply_clash(clash.version, &document)
                .await
                .context(ApplySnafu)?,
            (PROFILES_ITEM, Ok(document)) => ports
                .portable
                .apply_profiles(profiles.version, &document)
                .await
                .context(ApplySnafu)?,
            (APPLICATION_ITEM | CLASH_ITEM | PROFILES_ITEM, Err(_)) => {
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
            _ => {
                let result = if item.logical.as_str().starts_with("profiles/") {
                    ports.files.write_text(&item.logical, bytes)
                } else {
                    ports.files.write_binary(&item.logical, bytes)
                };
                match result {
                    Ok(()) => ApplyOutcome::Committed { deferred: false },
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
    // A remote deletion applies only to a file, and only when the plan chose it.
    for item in &plan.items {
        if !item.local_changed || item.local.is_present() {
            continue;
        }
        if scan.local.contains_key(&item.logical) {
            let result = if item.logical.as_str().starts_with("profiles/") {
                ports.files.remove_text(&item.logical)
            } else {
                ports.files.remove_binary(&item.logical)
            };
            let outcome = match result {
                Ok(()) => ApplyOutcome::Committed { deferred: false },
                Err(error) => ApplyOutcome::Unavailable {
                    reason: error.to_string(),
                },
            };
            outcomes.insert(item.logical.clone(), outcome);
        }
    }
    Ok(outcomes)
}

/// The identity observed before applying the plan.
fn observed_id(state: &PortableState, logical: &LogicalPath) -> Option<ObjectId> {
    state
        .get(logical)
        .and_then(|item| item.sha256.as_deref())
        .and_then(|sha| ObjectId::parse(sha).ok())
}

async fn upload(
    store: &dyn RemoteStore,
    plan: &Plan,
    objects: &BTreeMap<LogicalPath, Vec<u8>>,
) -> Result<(), CycleError> {
    for item in &plan.items {
        let (Some(bytes), Some(sha)) = (objects.get(&item.logical), item.remote.sha256.as_ref())
        else {
            continue;
        };
        let key = object_key(sha);
        match store.get(&key).await {
            Ok(existing) if ObjectId::of(&existing).as_str() == sha => continue,
            Ok(_) => {
                return Err(CycleError::ObjectMismatch {
                    item: item.logical.clone(),
                });
            }
            Err(RemoteError::NotFound { .. }) => {}
            Err(source) => return Err(CycleError::Remote { source }),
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
    codecs: &'a BTreeMap<LogicalPath, ItemCodec>,
    head: Option<&'a CommitManifest>,
    expected_vault: Option<&'a VaultId>,
}

struct Committed {
    manifest: CommitManifest,
    vault_id: VaultId,
    /// `true` when an exclusive create found the generation taken.
    contended: bool,
}

async fn commit(
    store: &dyn RemoteStore,
    meta: &SyncMeta,
    settings: &nyanpasu_contracts::sync::SyncSettings,
    input: CommitInput<'_>,
) -> Result<Committed, CycleError> {
    let CommitInput {
        plan,
        objects,
        codecs,
        head,
        expected_vault,
    } = input;
    let device = CommitDevice {
        id: meta
            .device_id
            .clone()
            .unwrap_or_else(|| DeviceId::new("local")),
        name: settings.device_name.clone(),
    };
    let vault = ensure_vault(store).await?;
    if let Some(expected) = expected_vault
        && expected != &vault.vault_id
    {
        return Err(CycleError::VaultMismatch {
            found: vault.vault_id.as_str().to_owned(),
            expected: expected.as_str().to_owned(),
        });
    }
    let generation = head.map_or(1, CommitManifest::next_generation);

    // Start from the head's table so an item this cycle did not touch keeps
    // its row, then overwrite the items the plan decided.
    let mut items: BTreeMap<LogicalPath, CommitItem> =
        head.map(|head| head.items.clone()).unwrap_or_default();
    for item in &plan.items {
        if !item.remote_changed {
            continue;
        }
        let next = &item.remote;
        match &next.sha256 {
            Some(sha) => {
                let size = objects
                    .get(&item.logical)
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
                items.remove(&item.logical);
            }
        }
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
    match vault.commit_naming {
        CommitNaming::Content => {
            let key = format!("{COMMITS_PREFIX}{:012}-{}.json", generation, manifest.id);
            match store.put(&key, bytes, PutCondition::Any).await {
                Ok(()) => Ok(Committed {
                    manifest,
                    vault_id: vault.vault_id,
                    contended: false,
                }),
                Err(source) => Err(CycleError::Remote { source }),
            }
        }
        CommitNaming::Exclusive => {
            let key = format!("{COMMITS_PREFIX}{generation:012}.json");
            match store.put(&key, bytes, PutCondition::IfAbsent).await {
                Ok(()) => Ok(Committed {
                    manifest,
                    vault_id: vault.vault_id,
                    contended: false,
                }),
                // Another device claimed the generation. The caller replans
                // against the new head without discarding anything local.
                Err(RemoteError::AlreadyExists { .. }) => Ok(Committed {
                    manifest,
                    vault_id: vault.vault_id,
                    contended: true,
                }),
                Err(source) => Err(CycleError::Remote { source }),
            }
        }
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
            let bytes = format.to_bytes().context(CommitSnafu)?;
            // A provider that cannot create conditionally still needs a vault.
            // A racing creator may win; read back whichever record landed so
            // every device settles on one vault id.
            let created = match store
                .put(FORMAT_KEY, bytes.clone().into(), PutCondition::IfAbsent)
                .await
            {
                Ok(()) => true,
                Err(RemoteError::Unsupported { .. }) => {
                    store
                        .put(FORMAT_KEY, bytes.into(), PutCondition::Any)
                        .await
                        .map_err(|source| CycleError::Remote { source })?;
                    true
                }
                Err(RemoteError::AlreadyExists { .. }) => false,
                Err(source) => return Err(CycleError::Remote { source }),
            };
            if created {
                Ok(format)
            } else {
                let bytes = store
                    .get(FORMAT_KEY)
                    .await
                    .map_err(|source| CycleError::Remote { source })?;
                VaultFormat::parse(&bytes).context(CommitSnafu)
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

fn advance_baseline(
    ports: &SyncPorts,
    plan: &Plan,
    commit: &CommitManifest,
    loaded: &super::state::LoadedState,
    vault_id: &VaultId,
    codecs: &BTreeMap<LogicalPath, ItemCodec>,
    outcomes: &BTreeMap<LogicalPath, ApplyOutcome>,
) -> Result<(), CycleError> {
    let mut baseline: BTreeMap<LogicalPath, BaselineItem> = loaded.baseline.clone();
    let mut documents = loaded.baseline_documents.clone();
    for item in &plan.items {
        // A unit advances only after its apply and commit are confirmed. A
        // refused or transiently failed apply keeps the affected unit at its
        // old base, so a later one-sided change to a sibling unit is not read
        // as a conflict against a stale base.
        if let Some(outcome) = outcomes.get(&item.logical)
            && !matches!(outcome, ApplyOutcome::Committed { .. })
        {
            continue;
        }
        match &item.baseline.sha256 {
            Some(sha) => {
                baseline.insert(
                    item.logical.clone(),
                    BaselineItem {
                        sha256: ObjectId::parse(sha).context(ObjectIdSnafu)?,
                        codec: codecs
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
    let meta = SyncMeta {
        vault_id: Some(vault_id.clone()),
        baseline_generation: commit.generation,
        baseline_commit: Some(commit.id.clone()),
        baseline_ancestors: commit.child_ancestors(),
        last_success_at: Some(super::clock::now_unix()),
        ..loaded.meta.clone()
    };
    ports
        .state
        .save_baseline(&meta, &baseline, &documents)
        .context(StateSnafu)
}

/// Persists the refusals from this cycle, dropping records whose candidate is
/// no longer the one that was refused.
fn save_blocked(
    ports: &SyncPorts,
    loaded: &super::state::LoadedState,
    plan: &Plan,
    local: &PortableState,
    remote: &PortableState,
    outcomes: &BTreeMap<LogicalPath, ApplyOutcome>,
) -> Result<(), CycleError> {
    let mut records: BTreeMap<LogicalPath, super::state::BlockedRecord> = loaded
        .blocked
        .iter()
        .map(|record| (record.logical.clone(), record.clone()))
        .collect();
    for item in &plan.items {
        let outcome = outcomes.get(&item.logical);
        match outcome {
            Some(ApplyOutcome::Committed { .. }) | None => {
                records.remove(&item.logical);
            }
            Some(ApplyOutcome::Refused { reason }) => {
                records.insert(
                    item.logical.clone(),
                    super::state::BlockedRecord {
                        logical: item.logical.clone(),
                        local: observed_id(local, &item.logical),
                        remote: observed_id(remote, &item.logical),
                        reason: reason.clone(),
                        at: super::clock::now_iso8601(),
                    },
                );
            }
            // A transient failure is retried next cycle, so it keeps no record.
            Some(ApplyOutcome::Unavailable { .. }) | Some(ApplyOutcome::VersionConflict) => {}
        }
    }
    // Preserve only items the plan mentioned this cycle; anything else is stale.
    let active: BTreeSet<&LogicalPath> = plan.items.iter().map(|item| &item.logical).collect();
    records.retain(|logical, _| active.contains(logical));
    let values: Vec<super::state::BlockedRecord> = records.into_values().collect();
    ports.state.save_blocked(&values).context(StateSnafu)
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

/// Recorded resolutions, keyed by conflict id, as the planner consumes them.
fn resolution_map(
    conflicts: &[SyncConflict],
) -> BTreeMap<String, nyanpasu_config::sync::ConflictSide> {
    conflicts
        .iter()
        .filter_map(|conflict| {
            let side = match conflict.resolution? {
                nyanpasu_runtime_values::sync::ConflictChoice::Local => {
                    nyanpasu_config::sync::ConflictSide::Local
                }
                nyanpasu_runtime_values::sync::ConflictChoice::Remote => {
                    nyanpasu_config::sync::ConflictSide::Remote
                }
                // Older stores may contain this choice. It never meant a
                // safe copy, so reopen the conflict rather than preferring remote.
                nyanpasu_runtime_values::sync::ConflictChoice::KeepBoth => return None,
            };
            Some((conflict.id.clone(), side))
        })
        .collect()
}

fn pinned(
    documents: &BTreeMap<LogicalPath, (PortableDocument, PortableDocument)>,
) -> BTreeSet<LogicalPath> {
    documents.keys().cloned().collect()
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
            SyncConflict {
                id: conflict.unit.clone(),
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
