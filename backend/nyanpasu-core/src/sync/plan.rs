//! The pure change-detection planner.
//!
//! It compares the last agreed baseline, this device's current portable state
//! and the remote head, and decides what each side should do. It touches no
//! IO, owns no state and is deterministic, so re-running it after a crash
//! reproduces the same actions.

use std::collections::{BTreeMap, BTreeSet};

use nyanpasu_config::{
    profile::ProfileItem,
    sync::{
        CatalogEntry, ConflictKind, ConflictPolicy, ConflictSide, MergeError, MergeInput,
        PortableDocument, UnitConflict, catalog_entries, merge_document,
    },
};
use nyanpasu_paths::LogicalPath;

use super::{
    commit::{CommitItem, CommitManifest},
    ports::PROFILES_ITEM,
};

/// One item as one side sees it.
///
/// `sha256` is the canonical content hash; `None` means the item is absent or
/// deleted. `document` holds the decoded projection when the caller had to
/// decode it, which a document merge needs.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SideItem {
    pub sha256: Option<String>,
    pub document: Option<PortableDocument>,
}

impl SideItem {
    #[must_use]
    pub fn absent() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn present(sha256: impl Into<String>) -> Self {
        Self {
            sha256: Some(sha256.into()),
            document: None,
        }
    }

    #[must_use]
    pub fn document(document: PortableDocument) -> Self {
        Self {
            sha256: Some(document.object_id().as_str().to_owned()),
            document: Some(document),
        }
    }

    #[must_use]
    pub fn is_present(&self) -> bool {
        self.sha256.is_some()
    }
}

/// A device's whole portable state: one [`SideItem`] per logical path.
pub type PortableState = BTreeMap<LogicalPath, SideItem>;

/// What one item needs this cycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemAction {
    /// The sides already agree, or only the baseline differs.
    None,
    /// Upload the local bytes as a new object.
    Push,
    /// Download the remote object and apply it locally.
    Pull,
    /// Both sides changed; settle it per unit.
    Merge,
}

/// One planned item and the state each side should reach.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannedItem {
    pub logical: LogicalPath,
    pub action: ItemAction,
    pub local: SideItem,
    pub remote: SideItem,
    pub baseline: SideItem,
}

impl PlannedItem {
    /// A pull takes the head as-is. A merge can leave different values on
    /// each side, including an absence on just one of them.
    pub(super) fn local_change(&self, scanned: &PortableState) -> Option<&SideItem> {
        let target = match self.action {
            ItemAction::Pull => &self.remote,
            ItemAction::Merge => &self.local,
            ItemAction::None | ItemAction::Push => return None,
        };
        let current = scanned
            .get(&self.logical)
            .and_then(|side| side.sha256.as_ref());
        (target.sha256.as_ref() != current).then_some(target)
    }
}

/// Everything one cycle plans.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Plan {
    pub items: Vec<PlannedItem>,
    pub conflicts: Vec<UnitConflict>,
}

impl Plan {
    pub fn with_action(&self, action: ItemAction) -> impl Iterator<Item = &PlannedItem> {
        self.items.iter().filter(move |item| item.action == action)
    }

    /// Whether the local side must change at all.
    #[must_use]
    pub fn changes_local(&self) -> bool {
        self.items
            .iter()
            .any(|item| matches!(item.action, ItemAction::Pull | ItemAction::Merge))
    }

    /// Whether the next commit differs from the remote head.
    #[must_use]
    pub fn changes_remote(&self) -> bool {
        self.items
            .iter()
            .any(|item| matches!(item.action, ItemAction::Push | ItemAction::Merge))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, snafu::Snafu)]
pub enum PlanError {
    #[snafu(display("failed to merge {logical}"))]
    Merge {
        logical: LogicalPath,
        source: MergeError,
    },
}

/// The live items of a head commit.
#[must_use]
pub fn remote_state(head: Option<&CommitManifest>) -> PortableState {
    let mut state = PortableState::new();
    let Some(head) = head else {
        return state;
    };
    for (logical, item) in &head.items {
        if let CommitItem::Live(live) = item {
            state.insert(logical.clone(), SideItem::present(live.sha256.as_str()));
        }
    }
    state
}

/// Plans one cycle.
///
/// `baseline` is empty for a device joining a vault. `documents` supplies the
/// decoded projection of each item whose units may need merging; a file item
/// needs no entry and is settled as a whole.
///
/// # Errors
///
/// [`PlanError::Merge`] when two projections of different documents are compared.
pub struct PlanInput<'a> {
    pub baseline: &'a PortableState,
    pub local: &'a PortableState,
    pub remote: &'a PortableState,
    /// The local and remote projection of each document both sides hold.
    pub documents: &'a BTreeMap<LogicalPath, (PortableDocument, PortableDocument)>,
    /// The last agreed projection, the merge base.
    pub base_documents: &'a BTreeMap<LogicalPath, PortableDocument>,
    pub policy: ConflictPolicy,
    /// Units the remote must not delete on this device.
    pub pinned: &'a BTreeSet<LogicalPath>,
    /// Recorded resolutions, keyed by conflict id.
    pub resolutions: &'a BTreeMap<String, ConflictSide>,
    /// The id of the profile this device runs.
    pub active_profile: Option<&'a str>,
    /// Whether this device has never agreed on a commit. An empty baseline is no
    /// substitute: a device whose history expired can have lost all of its base.
    pub joining: bool,
}

pub fn plan(input: PlanInput<'_>) -> Result<Plan, PlanError> {
    plan_excluding(input, &BTreeSet::new())
}

pub(super) fn plan_excluding(
    input: PlanInput<'_>,
    skipped: &BTreeSet<&str>,
) -> Result<Plan, PlanError> {
    let PlanInput {
        baseline,
        local,
        remote,
        ..
    } = input;
    let keys: BTreeSet<&LogicalPath> = baseline
        .keys()
        .chain(local.keys())
        .chain(remote.keys())
        .collect();
    let ownership = ownership(&input, skipped);
    let hold_initial_catalog = !skipped.is_empty()
        && !input
            .documents
            .keys()
            .any(|key| key.as_str() == PROFILES_ITEM);
    let mut plan = Plan::default();
    for logical in keys {
        if hold_initial_catalog
            && (logical.as_str() == PROFILES_ITEM || logical.as_str().starts_with("profiles/"))
        {
            continue;
        }
        let base = baseline.get(logical).cloned().unwrap_or_default();
        let local_side = local.get(logical).cloned().unwrap_or_default();
        let remote_side = remote.get(logical).cloned().unwrap_or_default();
        let (item, conflicts) = plan_item(
            logical,
            [&base, &local_side, &remote_side],
            &input,
            &ownership,
        )?;
        plan.conflicts.extend(conflicts);
        // A converged item transfers nothing, but its baseline still advances.
        // Compare content hashes: a side may or may not carry a decoded
        // projection, which is not part of the agreed state.
        if item.action != ItemAction::None || item.baseline.sha256 != base.sha256 {
            plan.items.push(item);
        }
    }
    plan.conflicts.extend(ownership.conflicts);
    Ok(plan)
}

/// What settles the row of one profile file.
#[derive(Clone, Copy)]
enum FileRule {
    Follow(ConflictSide),
    /// An ownership conflict already represents this row.
    Open,
    /// No profile names the file, and this device never agreed on it.
    Ignore,
}

/// One outcome for each set of profiles that disagree about file ownership.
///
/// The catalog entry and the file are separate rows. Settled apart, they leave
/// an entry without its content, or content no entry names.
#[derive(Default)]
struct Ownership {
    files: BTreeMap<LogicalPath, FileRule>,
    /// Catalog units that follow a conflict in the file.
    decided: BTreeMap<String, Option<ConflictSide>>,
    /// A catalog conflict that also decides which file survives must use the
    /// file policy even when joining a vault.
    file_choices: BTreeMap<String, Option<ConflictSide>>,
    pinned: BTreeSet<String>,
    active_claims: Option<(serde_json::Value, serde_json::Value)>,
    conflicts: Vec<UnitConflict>,
}

impl Ownership {
    /// Gives the catalog units of `uids` one choice; `None` holds them.
    fn decide<'a>(
        &mut self,
        uids: impl IntoIterator<Item = &'a str>,
        choice: Option<ConflictSide>,
    ) {
        for uid in uids {
            self.decided.insert(catalog_unit(uid), choice);
        }
    }

    /// Reports an unsettled outcome as an open conflict and answers its choice.
    fn record(&mut self, outcome: Result<ConflictSide, Box<UnitConflict>>) -> Option<ConflictSide> {
        match outcome {
            Ok(side) => Some(side),
            Err(conflict) => {
                self.conflicts.push(*conflict);
                None
            }
        }
    }
}

type Catalog = BTreeMap<String, CatalogEntry>;

/// The catalog one side holds, together with that side's files.
struct CatalogSide<'a> {
    document: &'a PortableDocument,
    entries: Catalog,
    state: &'a PortableState,
}

impl CatalogSide<'_> {
    fn file(&self, uid: &str) -> Option<LogicalPath> {
        self.entries.get(uid).and_then(file_of)
    }
}

/// The last agreed catalog and the one each side holds now.
struct Catalogs<'a> {
    base: Catalog,
    local: CatalogSide<'a>,
    remote: CatalogSide<'a>,
}

impl<'a> Catalogs<'a> {
    /// `None` unless both sides hold a catalog.
    fn new(input: &PlanInput<'a>) -> Option<Self> {
        let is_catalog = |key: &LogicalPath| key.as_str() == PROFILES_ITEM;
        let (_, (local, remote)) = input.documents.iter().find(|(key, _)| is_catalog(key))?;
        let base = input.base_documents.iter().find(|(key, _)| is_catalog(key));
        let side = |document, state| CatalogSide {
            document,
            entries: catalog_entries(document),
            state,
        };
        Some(Self {
            base: base.map_or_else(BTreeMap::new, |(_, document)| catalog_entries(document)),
            local: side(local, input.local),
            remote: side(remote, input.remote),
        })
    }
}

fn catalog_unit(uid: &str) -> String {
    format!("items/{uid}")
}

/// Subscriptions reserve a materialized path even though their bytes never sync.
fn owners<'a>(side: &'a CatalogSide<'_>) -> BTreeMap<LogicalPath, &'a str> {
    side.entries
        .iter()
        .filter_map(|(uid, entry)| {
            let path = file_of(entry).or_else(|| {
                let raw = side.document.payload.get("items")?.get(uid)?;
                let item = serde_json::from_value::<ProfileItem>(raw.clone()).ok()?;
                let file = &item.definition.source()?.materialized().file;
                LogicalPath::parse(&format!("profiles/{}", file.as_str())).ok()
            })?;
            Some((path, uid.as_str()))
        })
        .collect()
}

/// A move can hand one path to another profile and claim a third profile's path.
/// Keep the whole chain on one side, leaving unrelated profiles free to merge.
fn competing_owners<'a>(
    local: BTreeMap<LogicalPath, &'a str>,
    remote: BTreeMap<LogicalPath, &'a str>,
) -> Vec<(LogicalPath, BTreeSet<&'a str>)> {
    let mut links = BTreeMap::<_, Vec<_>>::new();
    let destinations: BTreeMap<_, _> = remote.iter().map(|(path, uid)| (*uid, path)).collect();
    for (path, mine) in local {
        // A move alone can conflict with an edit. Its choice must expire if
        // either path changes, even when the owner id stays the same.
        if destinations.get(mine).is_some_and(|other| **other != path) {
            links.entry(mine).or_default().push((path.clone(), mine));
        }
        if let Some(&theirs) = remote.get(&path)
            && mine != theirs
        {
            links.entry(mine).or_default().push((path.clone(), theirs));
            links.entry(theirs).or_default().push((path, mine));
        }
    }
    let mut groups = Vec::new();
    while let Some((&first, edges)) = links.first_key_value() {
        let path = edges[0].0.clone();
        let mut group = BTreeSet::new();
        let mut pending = vec![first];
        while let Some(uid) = pending.pop() {
            if let Some(edges) = links.remove(uid) {
                group.insert(uid);
                pending.extend(edges.into_iter().map(|(_, other)| other));
            }
        }
        groups.push((path, group));
    }
    groups
}

fn content_changed(input: &PlanInput<'_>, state: &PortableState, path: &LogicalPath) -> bool {
    let base = input
        .baseline
        .get(path)
        .and_then(|item| item.sha256.as_ref());
    state
        .get(path)
        .is_some_and(|item| item.sha256.as_ref() != base)
}

// Include the owners even for identical bytes, and the hashes so that a
// delayed resolution cannot silently discard a subsequent file edit.
fn owner_claims(group: &BTreeSet<&str>, side: &CatalogSide<'_>) -> serde_json::Value {
    let claims = group.iter().filter_map(|&uid| {
        let entry = side.entries.get(uid)?;
        let raw = side.document.payload.get("items")?.get(uid)?;
        let identity =
            nyanpasu_config::sync::ObjectId::of(&nyanpasu_config::sync::canonical_json(raw));
        let item = file_of(entry).and_then(|file| side.state.get(&file));
        Some(serde_json::json!({
            "uid": uid,
            "entry": identity.as_str(),
            "file": entry.file,
            "sha256": item.and_then(|item| item.sha256.as_ref()),
        }))
    });
    serde_json::Value::Array(claims.collect())
}

fn claims_conflict(
    unit: String,
    group: &BTreeSet<&str>,
    catalogs: &Catalogs<'_>,
) -> Box<UnitConflict> {
    Box::new(UnitConflict {
        unit,
        kind: ConflictKind::ModifyModify,
        local: Some(owner_claims(group, &catalogs.local)),
        remote: Some(owner_claims(group, &catalogs.remote)),
    })
}

fn ownership(input: &PlanInput<'_>, skipped: &BTreeSet<&str>) -> Ownership {
    let Some(catalogs) = Catalogs::new(input) else {
        return Ownership::default();
    };
    let Catalogs {
        base,
        local,
        remote,
    } = &catalogs;
    let mut rules = Ownership {
        files: unnamed_files(input, &catalogs),
        ..Ownership::default()
    };
    // A skipped file must not be handed to another profile under its old hash.
    let held = profiles_naming(skipped, &catalogs);
    rules.decide(held.iter().copied(), None);

    // An active profile without an agreed entry is a first publication, not a
    // deletion. A real deletion needs explicit restoration even on a path handoff.
    let active = input
        .active_profile
        .filter(|uid| !remote.entries.contains_key(*uid));
    let pinned = active.filter(|uid| base.contains_key(*uid));
    rules.pinned.extend(pinned.map(catalog_unit));

    for (path, group) in competing_owners(owners(local), owners(remote)) {
        // An active restore also needs every competing file. Otherwise UID
        // order can let its rule overwrite the hold on a shared path.
        if !group.is_disjoint(&held) {
            rules.decide(group, None);
            continue;
        }
        let choice = if let Some(uid) = pinned.filter(|uid| group.contains(uid)) {
            let claims = (owner_claims(&group, local), owner_claims(&group, remote));
            rules.active_claims = Some(claims);
            restore_choice(input, &catalog_unit(uid))
        } else {
            let protects_active = active.is_some_and(|uid| group.contains(uid));
            rules.record(group_choice(
                input,
                &catalogs,
                &path,
                &group,
                protects_active,
            ))
        };
        // The merger reports DeleteActive on the pinned unit itself.
        let followers = group.into_iter().filter(|uid| pinned != Some(*uid));
        rules.decide(followers, choice);
    }
    let uids: BTreeSet<&String> = local.entries.keys().chain(remote.entries.keys()).collect();
    for uid in uids {
        settle_files(&mut rules, input, &catalogs, uid);
    }
    rules
}

/// The rules for remote files that neither catalog names.
fn unnamed_files(
    input: &PlanInput<'_>,
    catalogs: &Catalogs<'_>,
) -> BTreeMap<LogicalPath, FileRule> {
    let Catalogs { local, remote, .. } = catalogs;
    let named: BTreeSet<LogicalPath> = local
        .entries
        .values()
        .chain(remote.entries.values())
        .filter_map(file_of)
        .collect();
    let unnamed = input
        .remote
        .keys()
        .filter(|path| path.as_str().starts_with("profiles/") && !named.contains(*path));
    unnamed
        .map(|path| {
            let rule = if input.baseline.contains_key(path) {
                FileRule::Follow(ConflictSide::Local)
            } else {
                FileRule::Ignore
            };
            (path.clone(), rule)
        })
        .collect()
}

/// The profiles whose entry on either side names one of `files`.
fn profiles_naming<'a>(files: &BTreeSet<&str>, catalogs: &'a Catalogs<'_>) -> BTreeSet<&'a str> {
    let Catalogs { local, remote, .. } = catalogs;
    local
        .entries
        .iter()
        .chain(&remote.entries)
        .filter(|(_, entry)| {
            entry
                .file
                .as_deref()
                .is_some_and(|file| files.contains(file))
        })
        .map(|(uid, _)| uid.as_str())
        .collect()
}

/// A recorded decision for one conflict, consulted before the policy.
fn recorded_or_policy(input: &PlanInput<'_>, conflict: &str) -> Option<ConflictSide> {
    input
        .resolutions
        .get(conflict)
        .copied()
        .or_else(|| policy_side(input.policy))
}

/// A deleted active profile only accepts a recorded choice to restore it.
fn restore_choice(input: &PlanInput<'_>, unit: &str) -> Option<ConflictSide> {
    input
        .resolutions
        .get(&format!("{PROFILES_ITEM}#{unit}"))
        .copied()
        .filter(|side| *side == ConflictSide::Local)
}

/// Whether one side left the entries of `group` and their files as agreed.
fn unchanged(
    input: &PlanInput<'_>,
    base: &Catalog,
    side: &CatalogSide<'_>,
    group: &BTreeSet<&str>,
) -> bool {
    group.iter().all(|&uid| {
        side.entries.get(uid) == base.get(uid)
            && !side
                .file(uid)
                .is_some_and(|file| content_changed(input, side.state, &file))
    })
}

/// The side a whole group of competing owners follows, or the conflict it leaves open.
fn group_choice(
    input: &PlanInput<'_>,
    catalogs: &Catalogs<'_>,
    path: &LogicalPath,
    group: &BTreeSet<&str>,
    protects_active: bool,
) -> Result<ConflictSide, Box<UnitConflict>> {
    if unchanged(input, &catalogs.base, &catalogs.local, group) {
        return Ok(ConflictSide::Remote);
    }
    if unchanged(input, &catalogs.base, &catalogs.remote, group) {
        return Ok(ConflictSide::Local);
    }
    let unit = format!("{path}#owner");
    recorded_or_policy(input, &unit)
        .filter(|side| !protects_active || *side == ConflictSide::Local)
        .ok_or_else(|| claims_conflict(unit, group, catalogs))
}

/// Settles every file row one profile names, on either side, the same way.
fn settle_files(rules: &mut Ownership, input: &PlanInput<'_>, catalogs: &Catalogs<'_>, uid: &str) {
    let (my_file, their_file) = (catalogs.local.file(uid), catalogs.remote.file(uid));
    if my_file == their_file {
        // Deleting a profile removes its entry, so a file only one side holds
        // is missing from the other and is restored there.
        if let Some(path) = my_file
            && let Some(side) = only_holder(input, &path)
        {
            rules.files.insert(path, FileRule::Follow(side));
        }
        return;
    }
    let choice = entry_choice(rules, input, catalogs, uid);
    let rule = choice.map_or(FileRule::Open, FileRule::Follow);
    for path in [my_file, their_file].into_iter().flatten() {
        rules.files.insert(path, rule);
    }
}

fn only_holder(input: &PlanInput<'_>, path: &LogicalPath) -> Option<ConflictSide> {
    match (
        input.local.contains_key(path),
        input.remote.contains_key(path),
    ) {
        (true, false) => Some(ConflictSide::Local),
        (false, true) => Some(ConflictSide::Remote),
        _ => None,
    }
}

/// The side that places a profile's file when the two catalogs disagree on it.
fn entry_choice(
    rules: &mut Ownership,
    input: &PlanInput<'_>,
    catalogs: &Catalogs<'_>,
    uid: &str,
) -> Option<ConflictSide> {
    let Catalogs {
        base,
        local,
        remote,
    } = catalogs;
    let unit = catalog_unit(uid);
    if let Some(choice) = rules.decided.get(&unit) {
        return *choice;
    }
    if rules.pinned.contains(&unit) {
        return restore_choice(input, &unit);
    }
    let (mine, agreed) = (local.entries.get(uid), base.get(uid));
    if mine != agreed && remote.entries.get(uid) != agreed {
        let choice = recorded_or_policy(input, &format!("{PROFILES_ITEM}#{unit}"));
        rules.file_choices.insert(unit, choice);
        return choice;
    }
    // Only one side changed the entry. It decides, unless the other side
    // edited the content that decision would discard.
    let (side, other) = if mine == agreed {
        (ConflictSide::Remote, local)
    } else {
        (ConflictSide::Local, remote)
    };
    let kept = other.file(uid);
    let Some(path) = kept.filter(|path| content_changed(input, other.state, path)) else {
        return Some(side);
    };
    let contested = format!("{path}#file");
    let outcome = recorded_or_policy(input, &contested)
        .ok_or_else(|| claims_conflict(contested, &BTreeSet::from([uid]), catalogs));
    let choice = rules.record(outcome);
    rules.decided.insert(unit, choice);
    choice
}

// A catalog choice can discard file changes made after the conflict was shown.
fn bind_file_identity(value: &mut Option<serde_json::Value>, state: &PortableState) {
    let Some(raw) = value else { return };
    let Ok(item) = serde_json::from_value::<ProfileItem>(raw.clone()) else {
        return;
    };
    let Some(source) = item
        .definition
        .source()
        .filter(|source| !source.is_remote())
    else {
        return;
    };
    let name = source.materialized().file.as_str();
    let Ok(path) = LogicalPath::parse(&format!("profiles/{name}")) else {
        return;
    };
    let sha = state.get(&path).and_then(|side| side.sha256.as_ref());
    *raw = serde_json::json!({"item": raw, "sha256": sha});
}

fn file_of(entry: &CatalogEntry) -> Option<LogicalPath> {
    LogicalPath::parse(&format!("profiles/{}", entry.file.as_ref()?)).ok()
}

/// A fresh device adopts the vault's document fields. Files still require a
/// choice, as do conflicting edits after the first sync.
fn document_choice(input: &PlanInput<'_>) -> Option<ConflictSide> {
    match input.policy {
        ConflictPolicy::Manual if input.joining => Some(ConflictSide::Remote),
        policy => policy_side(policy),
    }
}

fn policy_side(policy: ConflictPolicy) -> Option<ConflictSide> {
    match policy {
        ConflictPolicy::Manual => None,
        ConflictPolicy::LocalWins => Some(ConflictSide::Local),
        ConflictPolicy::RemoteWins => Some(ConflictSide::Remote),
    }
}

type Planned = (PlannedItem, Vec<UnitConflict>);

fn plan_item(
    logical: &LogicalPath,
    sides: [&SideItem; 3],
    input: &PlanInput<'_>,
    ownership: &Ownership,
) -> Result<Planned, PlanError> {
    let [base, local, remote] = sides;
    // After a successful cycle the baseline is the state both sides agree on.
    let keep = |action, baseline: &SideItem| {
        (
            PlannedItem {
                logical: logical.clone(),
                action,
                local: local.clone(),
                remote: remote.clone(),
                baseline: baseline.clone(),
            },
            Vec::new(),
        )
    };
    let rule = ownership.files.get(logical).copied();
    if let Some((action, baseline)) = ruled_action(rule, sides) {
        return Ok(keep(action, baseline));
    }
    // A pinned item the remote deleted is settled before the ordinary
    // one-sided cases: the local side never applies that deletion. The base
    // must have held the item, or a device joining an empty vault would read
    // its own first push as a deletion. The push restores the item in this
    // cycle, so no choice is left to offer as a conflict.
    if input.pinned.contains(logical)
        && base.is_present()
        && local.is_present()
        && !remote.is_present()
    {
        let (mut item, conflicts) = keep(ItemAction::Push, local);
        item.remote = local.clone();
        return Ok((item, conflicts));
    }
    let none = Ownership::default();
    let units = if logical.as_str() == PROFILES_ITEM {
        ownership
    } else {
        &none
    };
    if local.sha256 == base.sha256 && units.pinned.is_empty() && units.decided.is_empty() {
        return Ok(keep(ItemAction::Pull, remote));
    }
    if remote.sha256 == base.sha256 && units.decided.is_empty() {
        return Ok(keep(ItemAction::Push, local));
    }
    match input.documents.get(logical) {
        Some(pair) => merge_item(logical, pair, input, units),
        None => {
            let choice = recorded_or_policy(input, &format!("{logical}#file"));
            Ok(plan_file(logical, sides, choice))
        }
    }
}

/// What equal contents or a file rule settle, and the base that leaves.
fn ruled_action(
    rule: Option<FileRule>,
    [base, local, remote]: [&SideItem; 3],
) -> Option<(ItemAction, &SideItem)> {
    // Equal edits to the bytes do not settle ownership. Advancing this base
    // would make one side look unchanged on the next cycle.
    if local.sha256 == remote.sha256 && !matches!(rule, Some(FileRule::Open)) {
        return Some((ItemAction::None, local));
    }
    Some(match rule? {
        FileRule::Follow(ConflictSide::Local) => (ItemAction::Push, local),
        FileRule::Follow(ConflictSide::Remote) => (ItemAction::Pull, remote),
        FileRule::Ignore => (ItemAction::None, base),
        FileRule::Open => (ItemAction::Merge, base),
    })
}

/// Merges one document unit by unit. `units` holds the ownership choices for
/// the catalog and is empty for any other document.
fn merge_item(
    logical: &LogicalPath,
    (local, remote): &(PortableDocument, PortableDocument),
    input: &PlanInput<'_>,
    units: &Ownership,
) -> Result<Planned, PlanError> {
    let output = merge_document(MergeInput {
        base: input.base_documents.get(logical),
        local,
        remote,
        // Apply the policy per unit so even LocalWins leaves DeleteActive
        // open until the user explicitly chooses to restore the profile.
        policy: ConflictPolicy::Manual,
        resolve: &|unit| unit_choice(logical, unit, input, units),
        pinned: &units.pinned,
        decided: &units.decided,
    })
    .map_err(|source| PlanError::Merge {
        logical: logical.clone(),
        source,
    })?;
    let conflicts = output
        .conflicts
        .into_iter()
        .map(|unit| reported_conflict(logical, unit, input, units))
        .collect();
    Ok((
        PlannedItem {
            logical: logical.clone(),
            action: ItemAction::Merge,
            local: SideItem::document(output.local),
            remote: SideItem::document(output.remote),
            baseline: SideItem::document(output.baseline),
        },
        conflicts,
    ))
}

/// The side one conflicting unit follows, or `None` to leave it open.
fn unit_choice(
    logical: &LogicalPath,
    unit: &UnitConflict,
    input: &PlanInput<'_>,
    units: &Ownership,
) -> Option<ConflictSide> {
    if let Some(choice) = units.file_choices.get(&unit.unit) {
        return *choice;
    }
    input
        .resolutions
        .get(&format!("{logical}#{}", unit.unit))
        .copied()
        .or_else(|| match unit.kind {
            ConflictKind::DeleteActive => None,
            _ => document_choice(input),
        })
}

/// An open unit as the user sees it, bound to the files its choice affects.
fn reported_conflict(
    logical: &LogicalPath,
    mut unit: UnitConflict,
    input: &PlanInput<'_>,
    units: &Ownership,
) -> UnitConflict {
    if units.pinned.contains(&unit.unit)
        && let Some((local, remote)) = &units.active_claims
    {
        unit.local = Some(local.clone());
        unit.remote = Some(remote.clone());
    } else if units.file_choices.contains_key(&unit.unit) {
        bind_file_identity(&mut unit.local, input.local);
        bind_file_identity(&mut unit.remote, input.remote);
    }
    unit.unit = format!("{logical}#{}", unit.unit);
    unit
}

// Files have no independent units. A choice settles the whole file,
// including a deletion, while an open conflict keeps both sides and the base.
fn plan_file(
    logical: &LogicalPath,
    sides: [&SideItem; 3],
    choice: Option<ConflictSide>,
) -> Planned {
    let [base, local, remote] = sides;
    let (local, remote, baseline, conflicts) = match choice {
        None => (
            local,
            remote,
            base,
            vec![file_conflict(logical, local, remote)],
        ),
        Some(ConflictSide::Local) => (local, local, local, Vec::new()),
        Some(ConflictSide::Remote) => (remote, remote, remote, Vec::new()),
    };
    (
        PlannedItem {
            logical: logical.clone(),
            action: ItemAction::Merge,
            local: local.clone(),
            remote: remote.clone(),
            baseline: baseline.clone(),
        },
        conflicts,
    )
}

fn file_conflict(logical: &LogicalPath, local: &SideItem, remote: &SideItem) -> UnitConflict {
    UnitConflict {
        unit: format!("{logical}#file"),
        kind: ConflictKind::ModifyModify,
        local: local.sha256.clone().map(serde_json::Value::from),
        remote: remote.sha256.clone().map(serde_json::Value::from),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::sync::commit::{ChangedAt, CommitCodec, CommitDevice, DeviceId, LiveItem};
    use nyanpasu_config::sync::{DocumentKind, ObjectId};

    fn path(value: &str) -> LogicalPath {
        LogicalPath::parse(value).unwrap()
    }

    fn state(entries: &[(&str, &str)]) -> PortableState {
        entries
            .iter()
            .map(|(logical, sha)| (path(logical), SideItem::present(*sha)))
            .collect()
    }

    fn run(
        baseline: &PortableState,
        local: &PortableState,
        remote: &PortableState,
        policy: ConflictPolicy,
    ) -> Plan {
        plan(PlanInput {
            baseline,
            local,
            remote,
            documents: &BTreeMap::new(),
            base_documents: &BTreeMap::new(),
            policy,
            pinned: &BTreeSet::new(),
            resolutions: &BTreeMap::new(),
            active_profile: None,
            joining: false,
        })
        .unwrap()
    }

    #[test]
    fn an_unchanged_item_plans_nothing() {
        let sides = state(&[("profiles/a.yaml", "h1")]);
        let plan = run(&sides, &sides, &sides, ConflictPolicy::Manual);
        assert!(plan.items.is_empty());
        assert!(!plan.changes_local() && !plan.changes_remote());
    }

    #[test]
    fn a_converged_item_advances_its_baseline_without_transfer() {
        let base = state(&[("profiles/a.yaml", "h1")]);
        let changed = state(&[("profiles/a.yaml", "h2")]);
        let plan = run(&base, &changed, &changed, ConflictPolicy::Manual);
        assert_eq!(plan.items.len(), 1);
        assert_eq!(plan.items[0].action, ItemAction::None);
        assert_eq!(
            plan.items[0].baseline,
            changed[&path("profiles/a.yaml")],
            "the agreed state becomes the new base"
        );
        assert!(!plan.changes_local() && !plan.changes_remote());
    }

    #[test]
    fn a_local_change_pushes_and_a_remote_change_pulls() {
        let base = state(&[("profiles/a.yaml", "h1")]);
        let pushed = run(
            &base,
            &state(&[("profiles/a.yaml", "h2")]),
            &base,
            ConflictPolicy::Manual,
        );
        assert_eq!(pushed.items[0].action, ItemAction::Push);
        assert!(pushed.changes_remote() && !pushed.changes_local());

        let pulled = run(
            &base,
            &base,
            &state(&[("profiles/a.yaml", "h3")]),
            ConflictPolicy::Manual,
        );
        assert_eq!(pulled.items[0].action, ItemAction::Pull);
        assert!(pulled.changes_local() && !pulled.changes_remote());
    }

    #[test]
    fn equal_changes_on_both_sides_converge() {
        let base = state(&[("profiles/a.yaml", "h1")]);
        let changed = state(&[("profiles/a.yaml", "h2")]);
        let plan = run(&base, &changed, &changed, ConflictPolicy::Manual);
        assert!(plan.with_action(ItemAction::Merge).next().is_none());
        assert!(!plan.changes_local() && !plan.changes_remote());
    }

    #[test]
    fn a_file_changed_on_both_sides_follows_the_policy() {
        let base = state(&[("profiles/a.yaml", "h1")]);
        let local = state(&[("profiles/a.yaml", "h2")]);
        let remote = state(&[("profiles/a.yaml", "h3")]);
        let manual = run(&base, &local, &remote, ConflictPolicy::Manual);
        assert_eq!(manual.items[0].action, ItemAction::Merge);
        assert_eq!(manual.items[0].local, local[&path("profiles/a.yaml")]);
        assert_eq!(manual.items[0].remote, remote[&path("profiles/a.yaml")]);
        assert_eq!(manual.conflicts.len(), 1);

        let local_wins = run(&base, &local, &remote, ConflictPolicy::LocalWins);
        assert_eq!(local_wins.items[0].local, local[&path("profiles/a.yaml")]);
        assert_eq!(local_wins.items[0].remote, local[&path("profiles/a.yaml")]);
        assert!(local_wins.conflicts.is_empty());
    }

    #[test]
    fn joining_without_a_baseline_infers_nothing() {
        let local = state(&[("profiles/a.yaml", "h1"), ("profiles/c.yaml", "h3")]);
        let remote = state(&[("profiles/a.yaml", "h1"), ("profiles/d.yaml", "h4")]);
        let plan = run(
            &PortableState::new(),
            &local,
            &remote,
            ConflictPolicy::Manual,
        );
        let actions: Vec<_> = plan
            .items
            .iter()
            .filter(|item| item.action != ItemAction::None)
            .map(|item| (item.logical.as_str(), item.action))
            .collect();
        assert_eq!(
            actions,
            [
                ("profiles/c.yaml", ItemAction::Push),
                ("profiles/d.yaml", ItemAction::Pull),
            ]
        );
        assert!(
            plan.items
                .iter()
                .any(|item| item.logical.as_str() == "profiles/a.yaml"),
            "an item equal on both sides joins the baseline"
        );
    }

    #[test]
    fn a_pinned_item_is_never_deleted_by_the_remote() {
        let base = state(&[("app/application", "h1")]);
        let pinned = BTreeSet::from([path("app/application")]);
        let plan = plan(PlanInput {
            baseline: &base,
            local: &base,
            remote: &PortableState::new(),
            documents: &BTreeMap::new(),
            base_documents: &BTreeMap::new(),
            policy: ConflictPolicy::RemoteWins,
            pinned: &pinned,
            resolutions: &BTreeMap::new(),
            active_profile: None,
            joining: false,
        })
        .unwrap();
        assert_eq!(plan.items[0].action, ItemAction::Push);
        assert_eq!(plan.items[0].remote, base[&path("app/application")]);
        assert_eq!(plan.conflicts, Vec::new());
    }

    fn document(theme: &str) -> PortableDocument {
        PortableDocument {
            document: DocumentKind::Application,
            portable_revision: 1,
            payload: serde_json::from_value(json!({"theme_mode": theme})).unwrap(),
        }
    }

    #[test]
    fn document_items_merge_per_field() {
        let base_doc = document("light");
        let mut local_doc = document("light");
        local_doc
            .payload
            .insert("theme_mode".to_owned(), json!("dark"));
        let mut remote_doc = document("light");
        remote_doc
            .payload
            .insert("language".to_owned(), json!("ja"));
        let logical = path("app/application");
        let base = BTreeMap::from([(logical.clone(), SideItem::document(base_doc.clone()))]);
        let local = BTreeMap::from([(logical.clone(), SideItem::document(local_doc.clone()))]);
        let remote = BTreeMap::from([(logical.clone(), SideItem::document(remote_doc.clone()))]);
        let plan = plan(PlanInput {
            baseline: &base,
            local: &local,
            remote: &remote,
            documents: &BTreeMap::from([(logical.clone(), (local_doc, remote_doc))]),
            base_documents: &BTreeMap::from([(logical, base_doc)]),
            policy: ConflictPolicy::Manual,
            pinned: &BTreeSet::new(),
            resolutions: &BTreeMap::new(),
            active_profile: None,
            joining: false,
        })
        .unwrap();
        assert!(plan.conflicts.is_empty());
        let merged = plan.items[0].remote.document.as_ref().unwrap();
        assert_eq!(merged.payload["theme_mode"], json!("dark"));
        assert_eq!(merged.payload["language"], json!("ja"));
    }

    #[test]
    fn the_remote_state_lists_live_items_only() {
        let logical = path("profiles/a.yaml");
        let head = CommitManifest::new(
            3,
            None,
            Vec::new(),
            CommitDevice {
                id: DeviceId::new("x"),
                name: "device".to_owned(),
            },
            "2026-11-14T00:00:00Z".to_owned(),
            None,
            BTreeMap::from([(
                logical.clone(),
                CommitItem::Live(LiveItem {
                    codec: CommitCodec::Text,
                    sha256: ObjectId::of(b"a"),
                    size: 1,
                    portable_revision: None,
                    changed: ChangedAt {
                        generation: 3,
                        device: DeviceId::new("x"),
                    },
                }),
            )]),
        )
        .unwrap();
        assert_eq!(
            remote_state(Some(&head))[&logical].sha256.as_deref(),
            Some(ObjectId::of(b"a").as_str())
        );
    }
}
