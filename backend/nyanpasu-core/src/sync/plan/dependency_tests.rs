use nyanpasu_config::{
    profile::{ProfileId, Profiles},
    sync::{ObjectId, project_profiles},
};
use serde_json::json;

use super::*;

fn path(value: &str) -> LogicalPath {
    LogicalPath::parse(value).unwrap()
}

fn check_transform_deletions(active: Option<&str>, expected: &[&str]) {
    let file = |uid: &str, transform: &str| {
        json!({
            "uid": uid, "name": uid, "type": "config", "config": {
                "type": "file", "transforms": [transform], "source": {
                    "type": "local", "binding": {"type": "managed", "file": format!("{uid}.yaml")}
                }
            }
        })
    };
    let transform = |uid: &str| {
        json!({
            "uid": uid, "name": uid, "type": "transform", "transform": {
                "type": "script", "runtime": "lua", "source": {
                    "type": "local", "binding": {"type": "managed", "file": format!("{uid}.lua")}
                }
            }
        })
    };
    let profiles: Profiles = serde_json::from_value(json!({
        "items": [
            {"uid": "composition", "name": "Composition", "type": "config", "config": {
                "type": "composition", "base": "base", "extend_proxies_from": ["contributor"],
                "transforms": ["composition-step"]
            }},
            file("base", "base-step"),
            file("contributor", "contributor-step"),
            file("other", "other-step"),
            transform("composition-step"),
            transform("base-step"),
            transform("contributor-step"),
            transform("other-step"),
            transform("global-step")
        ],
        "global_transforms": ["global-step"]
    }))
    .unwrap();
    let local = project_profiles(&profiles).unwrap();
    let mut remote = local.clone();
    let transform_ids = [
        "composition-step",
        "base-step",
        "contributor-step",
        "other-step",
        "global-step",
    ];
    let mut local_state = PortableState::new();
    let mut expected_remote = profiles;
    for uid in transform_ids {
        remote.payload["items"].as_object_mut().unwrap().remove(uid);
        let file = path(&format!("profiles/{uid}.lua"));
        local_state.insert(
            file,
            SideItem::present(ObjectId::of(uid.as_bytes()).as_str()),
        );
        if !expected.contains(&uid) {
            expected_remote.items.shift_remove(&ProfileId(uid.into()));
        }
    }
    expected_remote.repair_references();
    let catalog_path = path(PROFILES_ITEM);
    local_state.insert(catalog_path.clone(), SideItem::document(local.clone()));
    let remote_state = BTreeMap::from([(catalog_path.clone(), SideItem::document(remote.clone()))]);
    let documents = BTreeMap::from([(catalog_path.clone(), (local.clone(), remote))]);
    let base_documents = BTreeMap::from([(catalog_path.clone(), local)]);
    let pinned = BTreeSet::new();
    let input = |resolutions| PlanInput {
        baseline: &local_state,
        local: &local_state,
        remote: &remote_state,
        documents: &documents,
        base_documents: &base_documents,
        policy: ConflictPolicy::Manual,
        pinned: &pinned,
        resolutions,
        active_profile: active,
        joining: false,
    };
    let no_resolutions = BTreeMap::new();
    let pending = plan(input(&no_resolutions)).unwrap();
    let expected_units: BTreeSet<_> = expected
        .iter()
        .map(|uid| format!("{PROFILES_ITEM}#items/{uid}"))
        .collect();
    assert!(
        pending
            .conflicts
            .iter()
            .all(|conflict| conflict.kind == ConflictKind::DeleteActive)
    );
    assert_eq!(
        pending
            .conflicts
            .iter()
            .map(|conflict| conflict.unit.clone())
            .collect::<BTreeSet<_>>(),
        expected_units,
    );
    let scheduled = pending
        .items
        .iter()
        .find(|item| item.logical == catalog_path)
        .unwrap();
    assert_eq!(scheduled.action, ItemAction::Merge);
    let pending_remote = scheduled.remote.document.as_ref().unwrap();
    assert_eq!(pending_remote.payload["global_transforms"], json!([]));
    assert_eq!(
        pending_remote.payload["items"]["base"]["config"].get("transforms"),
        None
    );

    let resolutions = expected_units
        .into_iter()
        .map(|unit| (unit, ConflictSide::Local))
        .collect();
    let restored = plan(input(&resolutions)).unwrap();
    assert!(restored.conflicts.is_empty());
    let catalog = restored
        .items
        .iter()
        .find(|item| item.logical == catalog_path)
        .unwrap();
    assert_eq!(catalog.action, ItemAction::Merge);
    assert_eq!(
        catalog.remote.document,
        Some(project_profiles(&expected_remote).unwrap())
    );
    for uid in expected {
        let logical = path(&format!("profiles/{uid}.lua"));
        assert!(
            restored
                .with_action(ItemAction::Push)
                .any(|item| item.logical == logical)
        );
    }
}

#[test]
fn restoring_active_composition_transforms_plans_to_publish_their_references_and_files() {
    check_transform_deletions(
        Some("composition"),
        &[
            "composition-step",
            "base-step",
            "contributor-step",
            "global-step",
        ],
    );
}

#[test]
fn restoring_selected_file_transforms_only_plans_to_publish_its_runtime_dependencies() {
    check_transform_deletions(Some("base"), &["base-step", "global-step"]);
}

#[test]
fn restoring_transforms_in_bare_mode_only_plans_to_publish_globals() {
    check_transform_deletions(None, &["global-step"]);
}

fn file_profile(uid: &str, name: &str) -> serde_json::Value {
    json!({
        "uid": uid, "name": uid, "type": "config", "config": {
            "type": "file", "source": {
                "type": "local", "binding": {"type": "managed", "file": name}
            }
        }
    })
}

fn catalog(items: &[serde_json::Value], globals: &[&str]) -> PortableDocument {
    let mut profiles: Profiles = serde_json::from_value(json!({
        "items": items, "global_transforms": globals
    }))
    .unwrap();
    assert!(profiles.repair_references().is_empty());
    project_profiles(&profiles).unwrap()
}

fn catalog_state(document: &PortableDocument) -> PortableState {
    let mut state = BTreeMap::from([(path(PROFILES_ITEM), SideItem::document(document.clone()))]);
    for file in catalog_entries(document).values().filter_map(file_of) {
        let sha = ObjectId::of(file.as_str().as_bytes());
        state.insert(file, SideItem::present(sha.as_str()));
    }
    state
}

fn plan_catalog(
    [base, local, remote]: [&PortableState; 3],
    resolutions: &BTreeMap<String, ConflictSide>,
) -> Plan {
    let key = path(PROFILES_ITEM);
    let document = |state: &PortableState| state[&key].document.clone().unwrap();
    plan(PlanInput {
        baseline: base,
        local,
        remote,
        documents: &BTreeMap::from([(key.clone(), (document(local), document(remote)))]),
        base_documents: &BTreeMap::from([(key.clone(), document(base))]),
        policy: ConflictPolicy::Manual,
        pinned: &BTreeSet::new(),
        resolutions,
        active_profile: Some("composition"),
        joining: false,
    })
    .unwrap()
}

fn advance([base, local, remote]: [&mut PortableState; 3], plan: &Plan) {
    let update = |state: &mut PortableState, logical: &LogicalPath, side: &SideItem| {
        if side.is_present() {
            state.insert(logical.clone(), side.clone());
        } else {
            state.remove(logical);
        }
    };
    for item in &plan.items {
        match item.action {
            ItemAction::Pull => update(local, &item.logical, &item.remote),
            ItemAction::Push => update(remote, &item.logical, &item.local),
            ItemAction::Merge => {
                update(local, &item.logical, &item.local);
                update(remote, &item.logical, &item.remote);
            }
            ItemAction::None => {}
        }
        update(base, &item.logical, &item.baseline);
    }
}

#[test]
fn detached_active_dependencies_stay_open_until_restored() {
    let mut composition = json!({
        "uid": "composition", "name": "Composition", "type": "config", "config": {
            "type": "composition", "base": "base", "extend_proxies_from": [
                {"profile": "contributor", "prefix": "Extra "}, "survivor"
            ], "transforms": ["step"]
        }
    });
    let step = json!({
        "uid": "step", "name": "Step", "type": "transform", "transform": {
            "type": "script", "runtime": "lua", "source": {
                "type": "local", "binding": {"type": "managed", "file": "step.lua"}
            }
        }
    });
    let survivor = file_profile("survivor", "survivor.yaml");
    let unrelated = file_profile("unrelated", "unrelated.yaml");
    let with_step = |mut row: serde_json::Value| {
        row["config"]["transforms"] = json!(["step"]);
        row
    };
    let original = catalog(
        &[
            composition.clone(),
            file_profile("base", "base.yaml"),
            file_profile("contributor", "contributor.yaml"),
            with_step(survivor.clone()),
            with_step(unrelated.clone()),
            step,
        ],
        &["step"],
    );
    composition["name"] = json!("Renamed by the remote");
    composition["config"] = json!({"type": "composition", "extend_proxies_from": ["survivor"]});
    let detached = catalog(&[composition, survivor, unrelated], &[]);
    let mut base = catalog_state(&original);
    let mut local = base.clone();
    let mut remote = catalog_state(&detached);
    let open = plan_catalog([&base, &local, &remote], &BTreeMap::new());
    assert_eq!(open.conflicts.len(), 3);
    advance([&mut base, &mut local, &mut remote], &open);
    let key = path(PROFILES_ITEM);
    let document = local[&key].document.as_ref().unwrap();
    assert_eq!(
        document.payload["items"]["composition"]["config"],
        original.payload["items"]["composition"]["config"]
    );
    assert_eq!(document.payload["global_transforms"], json!(["step"]));
    assert_eq!(
        document.payload["items"]["survivor"]["config"]["transforms"],
        json!(["step"])
    );
    assert_eq!(
        document.payload["items"]["unrelated"],
        detached.payload["items"]["unrelated"]
    );
    assert_eq!(remote[&key].document.as_ref(), Some(&detached));
    let retry = plan_catalog([&base, &local, &remote], &BTreeMap::new());
    assert_eq!(retry.conflicts, open.conflicts);

    let choose = |uids: &[&str], side| {
        uids.iter()
            .map(|uid| (format!("{PROFILES_ITEM}#items/{uid}"), side))
            .collect()
    };
    let invalid = plan_catalog(
        [&base, &local, &remote],
        &choose(&["base", "contributor", "step"], ConflictSide::Remote),
    );
    assert_eq!(invalid.conflicts, retry.conflicts);

    let partial = plan_catalog(
        [&base, &local, &remote],
        &choose(&["base"], ConflictSide::Local),
    );
    assert_eq!(partial.conflicts.len(), 2);
    advance([&mut base, &mut local, &mut remote], &partial);
    assert_eq!(
        remote[&key].document.as_ref().unwrap().payload["items"]["composition"]["config"]["base"],
        json!("base")
    );

    let restored = plan_catalog(
        [&base, &local, &remote],
        &choose(&["contributor", "step"], ConflictSide::Local),
    );
    assert!(restored.conflicts.is_empty());
    advance([&mut base, &mut local, &mut remote], &restored);
    let mut expected = original;
    expected.payload["items"]["composition"]["name"] = json!("Renamed by the remote");
    expected.payload["items"]["unrelated"] = detached.payload["items"]["unrelated"].clone();
    let expected_files = catalog_state(&expected);
    for state in [&base, &local, &remote] {
        for (path, file) in &expected_files {
            if *path != key {
                assert_eq!(state.get(path), Some(file));
            }
        }
        let actual = state[&key].document.as_ref().unwrap();
        for field in ["items", "global_transforms"] {
            assert_eq!(actual.payload[field], expected.payload[field]);
        }
    }
    assert!(
        plan_catalog([&base, &local, &remote], &BTreeMap::new())
            .conflicts
            .is_empty()
    );
}

#[test]
fn changing_one_candidate_file_refreshes_only_its_ownership_conflict() {
    let mut composition = json!({
        "uid": "composition", "name": "Composition", "type": "config", "config": {
            "type": "composition", "base": "base", "extend_proxies_from": ["contributor", "survivor"]
        }
    });
    let survivor = file_profile("survivor", "survivor.yaml");
    let base = catalog_state(&catalog(
        &[
            composition.clone(),
            file_profile("base", "base.yaml"),
            file_profile("contributor", "contributor.yaml"),
            survivor.clone(),
        ],
        &[],
    ));
    composition["config"] = json!({"type": "composition", "extend_proxies_from": ["survivor"]});
    let mut remote = catalog_state(&catalog(
        &[
            composition,
            file_profile("new-base", "base.yaml"),
            file_profile("new-contributor", "contributor.yaml"),
            survivor,
        ],
        &[],
    ));
    let open = plan_catalog([&base, &base, &remote], &BTreeMap::new());
    assert_eq!(open.conflicts.len(), 2);
    for conflict in &open.conflicts {
        let (_, uid) = conflict.unit.rsplit_once('/').unwrap();
        let file = format!("{uid}.yaml");
        let sha = ObjectId::of(format!("profiles/{file}").as_bytes());
        let candidate = format!("new-{uid}");
        assert_eq!(conflict.kind, ConflictKind::DeleteActive);
        for (claims, owner) in [(&conflict.local, uid), (&conflict.remote, &candidate)] {
            let claims = claims.as_ref().unwrap().as_array().unwrap();
            assert_eq!(claims.len(), 1);
            assert_eq!(claims[0]["uid"], owner);
            assert_eq!(claims[0]["file"], file);
            assert_eq!(claims[0]["sha256"], sha.as_str());
        }
    }

    let changed = ObjectId::of(b"proxies: []\n");
    remote.insert(
        path("profiles/base.yaml"),
        SideItem::present(changed.as_str()),
    );
    let refreshed = plan_catalog([&base, &base, &remote], &BTreeMap::new());
    assert_eq!(refreshed.conflicts.len(), 2);
    let accepted: BTreeMap<_, _> = open
        .conflicts
        .iter()
        .filter(|conflict| refreshed.conflicts.contains(conflict))
        .map(|conflict| (conflict.unit.clone(), ConflictSide::Local))
        .collect();
    assert_eq!(
        accepted,
        BTreeMap::from([(
            format!("{PROFILES_ITEM}#items/contributor"),
            ConflictSide::Local
        )])
    );
    let remaining = plan_catalog([&base, &base, &remote], &accepted);
    assert_eq!(remaining.conflicts.len(), 1);
    let refreshed = &remaining.conflicts[0];
    assert_eq!(refreshed.unit, format!("{PROFILES_ITEM}#items/base"));
    assert_eq!(
        refreshed.remote.as_ref().unwrap()[0]["sha256"],
        changed.as_str()
    );
}
