//! The pure change-detection planner.
//!
//! It compares the last agreed baseline, this device's current portable state
//! and the remote head to decide what each side should do. The same inputs
//! produce the same plan. After a crash, the scan can reflect a partial apply.

use std::collections::{BTreeMap, BTreeSet};

use nyanpasu_config::{
    profile::ProfileItem,
    sync::{
        CatalogEntry, ConflictKind, ConflictPolicy, ConflictSide, MergeError, MergeInput,
        PortableDocument, UnitConflict, catalog_entries, merge_document,
    },
};
use nyanpasu_paths::LogicalPath;
use serde_json::{Map, Value};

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
    pub resolutions: &'a BTreeMap<String, ConflictSide>,
    pub active_profile: Option<&'a str>,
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

#[derive(Clone, Copy)]
enum FileRule {
    Follow(ConflictSide),
    Open,
    Ignore,
}

#[derive(Default)]
struct Ownership {
    files: BTreeMap<LogicalPath, FileRule>,
    decided: BTreeMap<String, Option<ConflictSide>>,
    file_choices: BTreeMap<String, Option<ConflictSide>>,
    pinned: BTreeSet<String>,
    active_claims: BTreeMap<String, (Value, Value)>,
    remote_catalog: Option<PortableDocument>,
    conflicts: Vec<UnitConflict>,
}

impl Ownership {
    fn decide<'a>(
        &mut self,
        uids: impl IntoIterator<Item = &'a str>,
        choice: Option<ConflictSide>,
    ) {
        for uid in uids {
            self.decided.insert(catalog_unit(uid), choice);
        }
    }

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

struct Catalogs<'a> {
    base: Catalog,
    local: CatalogSide<'a>,
    remote: CatalogSide<'a>,
}

impl<'a> Catalogs<'a> {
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

fn competing_owners<'a>(
    local: BTreeMap<LogicalPath, &'a str>,
    remote: BTreeMap<LogicalPath, &'a str>,
) -> Vec<(LogicalPath, BTreeSet<&'a str>)> {
    let mut links = BTreeMap::<_, Vec<_>>::new();
    let destinations: BTreeMap<_, _> = remote.iter().map(|(path, uid)| (*uid, path)).collect();
    for (path, mine) in local {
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

fn owner_claims(group: &BTreeSet<&str>, side: &CatalogSide<'_>) -> Value {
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
    Value::Array(claims.collect())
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
    let held = profiles_naming(skipped, &catalogs);
    rules.decide(held.iter().copied(), None);

    let active: BTreeSet<&str> = local
        .document
        .runtime_profile_dependencies(input.active_profile)
        .filter_map(|uid| local.entries.get_key_value(uid.0.as_str()))
        .map(|(uid, _)| uid.as_str())
        .collect();
    let protected: BTreeSet<_> = active
        .iter()
        .copied()
        .filter(|uid| !remote.entries.contains_key(*uid))
        .collect();
    let pinned: BTreeSet<_> = protected
        .iter()
        .copied()
        .filter(|uid| base.contains_key(*uid))
        .collect();
    rules
        .pinned
        .extend(pinned.iter().copied().map(catalog_unit));
    protect_references(&mut rules, input, &catalogs, &active, &pinned);

    for (path, group) in competing_owners(owners(local), owners(remote)) {
        if !group.is_disjoint(&held) {
            rules.decide(group, None);
            continue;
        }
        let choice = if let Some(uid) = group.intersection(&pinned).next() {
            let claims = (owner_claims(&group, local), owner_claims(&group, remote));
            for uid in group.intersection(&pinned) {
                rules
                    .active_claims
                    .insert(catalog_unit(uid), claims.clone());
            }
            restore_choice(input, &catalog_unit(uid))
        } else {
            let protects_active = !group.is_disjoint(&protected);
            rules.record(group_choice(
                input,
                &catalogs,
                &path,
                &group,
                protects_active,
            ))
        };
        let hold_group = group
            .iter()
            .any(|uid| rules.decided.get(&catalog_unit(uid)) == Some(&None));
        let followers = group.into_iter().filter(|uid| !pinned.contains(uid));
        let choice = if hold_group && choice == Some(ConflictSide::Remote) {
            None
        } else {
            choice
        };
        rules.decide(followers, choice);
    }
    let uids: BTreeSet<&String> = local.entries.keys().chain(remote.entries.keys()).collect();
    for uid in uids {
        settle_files(&mut rules, input, &catalogs, uid);
    }
    rules
}

fn protect_references(
    rules: &mut Ownership,
    input: &PlanInput<'_>,
    catalogs: &Catalogs<'_>,
    active: &BTreeSet<&str>,
    pinned: &BTreeSet<&str>,
) {
    if pinned.is_empty() {
        return;
    }
    let (local, remote) = (catalogs.local.document, catalogs.remote.document);
    let restored: BTreeSet<_> = pinned
        .iter()
        .copied()
        .filter(|uid| restore_choice(input, &catalog_unit(uid)).is_some())
        .collect();
    let mut protect = |unit: String,
                       local_fields: &Map<String, Value>,
                       remote_fields: Option<&Map<String, Value>>,
                       fields: &[&str]| {
        let mut hold = false;
        let mut values = Map::new();
        for &field in fields {
            let Some(local) = local_fields.get(field) else {
                continue;
            };
            let remote = remote_fields.and_then(|fields| fields.get(field));
            let (open, replacement) = protect_reference_field(local, remote, pinned, &restored);
            hold |= open;
            if let Some(value) = replacement {
                values.insert(field.to_owned(), value);
            }
        }
        if hold {
            // Keep the three versions of the atomic row or global list until its deletions settle.
            rules.decided.insert(unit, None);
        }
        values
    };
    let globals = protect(
        "global_transforms".to_owned(),
        &local.payload,
        Some(&remote.payload),
        &["global_transforms"],
    );
    let mut changed = (!globals.is_empty()).then(|| {
        let mut document = remote.clone();
        document.payload.extend(globals);
        document
    });
    for &uid in active {
        let local_row = &local.payload["items"][uid];
        let Some(local_fields) = local_row.get("config").and_then(Value::as_object) else {
            continue;
        };
        let Some(remote_row) = remote.payload["items"].get(uid) else {
            continue;
        };
        let kind = local_fields.get("type");
        let fields: &[&str] = match kind.and_then(Value::as_str) {
            Some("composition") => &["base", "extend_proxies_from", "transforms"],
            Some("file") => &["transforms"],
            _ => continue,
        };
        let remote_fields = remote_row
            .get("config")
            .and_then(Value::as_object)
            .filter(|fields| fields.get("type") == kind);
        let values = protect(catalog_unit(uid), local_fields, remote_fields, fields);
        // Publish restored references even if another deletion keeps the row open.
        // A changed profile kind has its own configuration and file ownership.
        if !values.is_empty()
            && let Some(mut fields) = remote_fields.cloned()
        {
            fields.extend(values);
            changed.get_or_insert_with(|| remote.clone()).payload["items"][uid]["config"] =
                Value::Object(fields);
        }
    }
    rules.remote_catalog = changed;
}

fn protect_reference_field(
    local: &Value,
    remote: Option<&Value>,
    pinned: &BTreeSet<&str>,
    restored: &BTreeSet<&str>,
) -> (bool, Option<Value>) {
    fn reference_id(value: &Value) -> Option<&str> {
        value.as_str().or_else(|| value.get("profile")?.as_str())
    }

    fn references(value: &Value) -> &[Value] {
        value
            .as_array()
            .map_or(std::slice::from_ref(value), Vec::as_slice)
    }

    let remote_values = remote.map(references).unwrap_or_default();
    let remote_positions: BTreeMap<_, _> = remote_values
        .iter()
        .enumerate()
        .filter_map(|(position, value)| Some((reference_id(value)?, position)))
        .collect();
    let mut open = false;
    let mut insertions = BTreeMap::<_, Vec<_>>::new();
    let mut anchor = remote_values.len();
    for value in references(local).iter().rev() {
        let Some(uid) = reference_id(value) else {
            continue;
        };
        if let Some(&position) = remote_positions.get(uid) {
            anchor = position;
        } else if pinned.contains(uid) {
            if !restored.contains(uid) {
                open = true;
            } else if local.is_array() {
                insertions.entry(anchor).or_default().push(value.clone());
            } else {
                return (false, Some(value.clone()));
            }
        }
    }
    if insertions.is_empty() {
        return (open, None);
    }
    // Reinsert each group before the next retained local reference in remote order.
    let mut merged = Vec::new();
    for (position, value) in remote_values.iter().enumerate() {
        if let Some(values) = insertions.remove(&position) {
            merged.extend(values.into_iter().rev());
        }
        merged.push(value.clone());
    }
    if let Some(values) = insertions.remove(&remote_values.len()) {
        merged.extend(values.into_iter().rev());
    }
    (open, Some(Value::Array(merged)))
}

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

enum ResolutionRule {
    File,
    Document,
    RestoreActive,
}

impl PlanInput<'_> {
    fn choice(&self, key: &str, rule: ResolutionRule) -> Option<ConflictSide> {
        let recorded = self.resolutions.get(key).copied();
        match rule {
            ResolutionRule::RestoreActive => recorded.filter(|side| *side == ConflictSide::Local),
            ResolutionRule::File => self.policy.resolve(recorded),
            ResolutionRule::Document => self
                .policy
                .resolve(recorded)
                .or(self.joining.then_some(ConflictSide::Remote)),
        }
    }
}

fn restore_choice(input: &PlanInput<'_>, unit: &str) -> Option<ConflictSide> {
    input.choice(
        &format!("{PROFILES_ITEM}#{unit}"),
        ResolutionRule::RestoreActive,
    )
}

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
    input
        .choice(&unit, ResolutionRule::File)
        .filter(|side| !protects_active || *side == ConflictSide::Local)
        .ok_or_else(|| claims_conflict(unit, group, catalogs))
}

fn settle_files(rules: &mut Ownership, input: &PlanInput<'_>, catalogs: &Catalogs<'_>, uid: &str) {
    let (my_file, their_file) = (catalogs.local.file(uid), catalogs.remote.file(uid));
    if my_file == their_file {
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
        let choice = input.choice(&format!("{PROFILES_ITEM}#{unit}"), ResolutionRule::File);
        rules.file_choices.insert(unit, choice);
        return choice;
    }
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
    let outcome = input
        .choice(&contested, ResolutionRule::File)
        .ok_or_else(|| claims_conflict(contested, &BTreeSet::from([uid]), catalogs));
    let choice = rules.record(outcome);
    rules.decided.insert(unit, choice);
    choice
}

fn bind_file_identity(value: &mut Option<Value>, state: &PortableState) {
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
    // one-sided cases: the local side never applies that deletion. The base
    // must have held the item, or a device joining an empty vault would read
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
    if let Some(pair) = input.documents.get(logical) {
        return merge_item(logical, sides, pair, input, units);
    }
    if local.sha256 == base.sha256 && units.pinned.is_empty() && units.decided.is_empty() {
        return Ok(keep(ItemAction::Pull, remote));
    }
    if remote.sha256 == base.sha256 {
        return Ok(keep(ItemAction::Push, local));
    }
    let choice = input.choice(&format!("{logical}#file"), ResolutionRule::File);
    Ok(plan_file(logical, sides, choice))
}

fn ruled_action(
    rule: Option<FileRule>,
    [base, local, remote]: [&SideItem; 3],
) -> Option<(ItemAction, &SideItem)> {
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

fn merge_item(
    logical: &LogicalPath,
    [base, scanned, head]: [&SideItem; 3],
    (local, remote): &(PortableDocument, PortableDocument),
    input: &PlanInput<'_>,
    units: &Ownership,
) -> Result<Planned, PlanError> {
    let output = merge_document(MergeInput {
        base: input.base_documents.get(logical),
        local,
        remote: units.remote_catalog.as_ref().unwrap_or(remote),
        policy: ConflictPolicy::Manual,
        resolve: &|unit| unit_choice(logical, unit, input, units),
        pinned: &units.pinned,
        decided: &units.decided,
    })
    .map_err(|source| PlanError::Merge {
        logical: logical.clone(),
        source,
    })?;
    let conflicts: Vec<_> = output
        .conflicts
        .into_iter()
        .map(|unit| reported_conflict(logical, unit, input, units))
        .collect();
    let local = if output.local_changed {
        SideItem::document(output.local)
    } else {
        scanned.clone()
    };
    let remote = SideItem::document(output.remote);
    let settled = conflicts.is_empty() && units.decided.is_empty();
    let action = match output.local_changed {
        true if settled
            && units.pinned.is_empty()
            && scanned.sha256 == base.sha256
            && !output.remote_changed =>
        {
            ItemAction::Pull
        }
        false if settled && remote.sha256 == head.sha256 => ItemAction::None,
        false if head.sha256 == base.sha256 && remote.sha256 == scanned.sha256 => ItemAction::Push,
        _ => ItemAction::Merge,
    };
    let item = PlannedItem {
        logical: logical.clone(),
        action,
        local,
        remote,
        baseline: SideItem::document(output.baseline),
    };
    Ok((item, conflicts))
}

fn unit_choice(
    logical: &LogicalPath,
    unit: &UnitConflict,
    input: &PlanInput<'_>,
    units: &Ownership,
) -> Option<ConflictSide> {
    if let Some(choice) = units.file_choices.get(&unit.unit) {
        return *choice;
    }
    let rule = match unit.kind {
        ConflictKind::DeleteActive => ResolutionRule::RestoreActive,
        _ => ResolutionRule::Document,
    };
    input.choice(&format!("{logical}#{}", unit.unit), rule)
}

fn reported_conflict(
    logical: &LogicalPath,
    mut unit: UnitConflict,
    input: &PlanInput<'_>,
    units: &Ownership,
) -> UnitConflict {
    if let Some((local, remote)) = units.active_claims.get(&unit.unit) {
        unit.local = Some(local.clone());
        unit.remote = Some(remote.clone());
    } else if units.file_choices.contains_key(&unit.unit) {
        bind_file_identity(&mut unit.local, input.local);
        bind_file_identity(&mut unit.remote, input.remote);
    }
    unit.unit = format!("{logical}#{}", unit.unit);
    unit
}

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
        local: local.sha256.clone().map(Value::from),
        remote: remote.sha256.clone().map(Value::from),
    }
}

#[cfg(test)]
mod dependency_tests;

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
