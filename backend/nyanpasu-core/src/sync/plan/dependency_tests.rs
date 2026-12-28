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
