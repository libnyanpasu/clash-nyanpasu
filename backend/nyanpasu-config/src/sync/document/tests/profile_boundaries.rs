use serde_json::json;

use super::{
    super::{DocumentError, apply_profiles, project_profiles},
    catalog,
};

#[test]
fn a_remote_url_change_invalidates_subscription_and_cache_time() {
    let current = catalog();
    let mut remote = project_profiles(&current).unwrap();
    remote.payload["items"]["rRemote"]["config"]["source"]["url"] =
        json!("https://new.example/sub");
    let applied = apply_profiles(&current, &remote).unwrap();
    let value = serde_json::to_value(applied).unwrap();
    let source = &value["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["uid"] == "rRemote")
        .unwrap()["config"]["source"];
    assert!(source.get("subscription").is_none());
    assert!(source.get("updated_at").is_none());
}

#[test]
fn external_content_is_never_a_portable_file() {
    let files = crate::sync::portable_profile_files(&catalog());
    assert_eq!(files.into_iter().collect::<Vec<_>>(), ["sScript.lua"]);
}

#[test]
fn a_catalog_from_the_vault_cannot_bind_a_profile_to_a_local_path() {
    let current = catalog();
    let mut remote = project_profiles(&current).unwrap();
    let binding = |file: &str, mode: &str| json!({"type": "external", "file": file, "target": "/home/user/.ssh/id", "mode": mode});
    let items = remote.payload["items"].as_object_mut().unwrap();
    for (uid, mode) in [("sMirror", "mirror"), ("sLink", "symlink")] {
        let mut added = items["sScript"].clone();
        added["uid"] = json!(uid);
        added["transform"]["source"]["binding"] = binding(&format!("{uid}.lua"), mode);
        items.insert(uid.to_owned(), added);
    }
    // serde also reads a tagged enum from an array: the tag, then the fields.
    let script = items["sScript"]["transform"].clone();
    let source = |file: &str| json!(["local", binding(file, "mirror")]);
    let mut array_source = script.clone();
    array_source["source"] = source("sSource.lua");
    let array_transform = json!(["script", source("sTransform.lua"), script["runtime"]]);
    for (uid, transform) in [("sSource", array_source), ("sTransform", array_transform)] {
        let mut added = items["sScript"].clone();
        added["uid"] = json!(uid);
        added["transform"] = transform;
        items.insert(uid.to_owned(), added);
    }
    items["sScript"]["transform"]["source"] = source("moved.lua");

    let applied = apply_profiles(&current, &remote).unwrap();

    let uploaded = String::from_utf8(remote.to_canonical_bytes()).unwrap();
    assert!(!uploaded.contains("/home/user"));
    assert!(!uploaded.contains("\"target\""));
    let external: Vec<_> = applied
        .items
        .iter()
        .filter(|(_, item)| {
            item.definition
                .source()
                .and_then(crate::profile::ProfileSource::external)
                .is_some()
        })
        .map(|(uid, _)| uid.0.as_str())
        .collect();
    assert_eq!(external, ["lLocal"], "only this device's own binding stays");
    assert_eq!(applied.items.len(), current.items.len() + 4);
}

#[test]
fn applying_a_remote_catalog_keeps_device_state_by_profile_id() {
    let mut catalog = catalog();
    for uid in ["rRemote", "lLocal"] {
        catalog.proxy_group_layouts.insert(
            crate::profile::ProfileId(uid.to_owned()),
            crate::profile::ProxyGroupLayout::default(),
        );
    }
    let mut remote = project_profiles(&catalog).unwrap();
    let layouts = &mut remote.payload["proxy_group_layouts"];
    *layouts = json!({"lLocal": layouts["lLocal"], "rRemote": layouts["rRemote"]});
    remote.payload["items"]["rRemote"]["name"] = json!("Renamed");
    remote.payload["items"].as_object_mut().unwrap().insert(
        "nNew".to_owned(),
        json!({"uid": "nNew", "name": "New", "type": "config", "config": {"type": "file",
            "source": {"type": "local", "binding": {"type": "managed", "file": "nNew.yaml"}}}}),
    );
    remote.payload["order"] = json!(["nNew", "rRemote", "lLocal", "sScript"]);

    let applied = apply_profiles(&catalog, &remote).unwrap();
    let value = serde_json::to_value(&applied).unwrap();
    let layout_ids: Vec<_> = applied
        .proxy_group_layouts
        .keys()
        .map(|id| id.0.as_str())
        .collect();
    assert_eq!(layout_ids, ["lLocal", "rRemote"]);
    assert_eq!(applied.revision(), 7);
    assert_eq!(value["current"], json!("rRemote"));
    assert_eq!(value["items"][0]["uid"], json!("nNew"));
    assert_eq!(value["items"][1]["name"], json!("Renamed"));
    assert_eq!(
        value["items"][1]["config"]["source"]["subscription"]["total"],
        json!(3)
    );
    assert_eq!(
        value["items"][1]["config"]["source"]["updated_at"],
        json!(1700000000)
    );
    assert_eq!(
        value["items"][2]["config"]["source"]["binding"]["target"],
        json!("/home/user/bound.yaml")
    );
    assert_eq!(project_profiles(&applied).unwrap(), remote);
}

#[test]
fn a_catalog_without_the_active_profile_is_refused() {
    let catalog = catalog();
    let mut remote = project_profiles(&catalog).unwrap();
    remote.payload["items"]
        .as_object_mut()
        .unwrap()
        .remove("rRemote");
    assert!(matches!(
        apply_profiles(&catalog, &remote),
        Err(DocumentError::ActiveProfileMissing { uid }) if uid == "rRemote"
    ));
}

#[test]
fn foreign_catalog_round_trip_preserves_owner_and_reactivates_only_at_home() {
    use crate::profile::{ProfileId, Profiles};
    let home = catalog();
    let uid = ProfileId("lLocal".into());
    let mut away = apply_profiles(&Profiles::default(), &project_profiles(&home).unwrap()).unwrap();
    assert!(away.items[&uid].definition.source().unwrap().inactive());
    away.items.get_mut(&uid).unwrap().metadata.name = "renamed".into();
    let portable = project_profiles(&away).unwrap();
    let binding = &portable.payload["items"]["lLocal"]["config"]["source"]["binding"];
    assert_eq!(binding["machine_id"], "m_0123456789abcdef");
    assert!(binding.get("target").is_none());
    let back = apply_profiles(&home, &portable).unwrap();
    assert_eq!(
        back.items[&uid].definition.source().unwrap().external(),
        home.items[&uid].definition.source().unwrap().external()
    );
}

#[test]
fn restore_missing_selection_and_grant_only_verified_paths() {
    use crate::{
        machine::MachineId,
        profile::{ProfileId, Profiles},
        sync::restore::{LocalProfiles, Origin, plan_profiles_restore},
    };
    let mut raw = serde_json::to_value(catalog()).unwrap();
    raw["items"][1]["config"]["source"]["binding"]["target"] =
        json!(std::env::temp_dir().join("bound.yaml"));
    let saved: Profiles = serde_json::from_value(raw).unwrap();
    let local = LocalProfiles::capture(&saved);
    let mut current = Profiles::default();
    current.current = Some(ProfileId("deleted".into()));
    let uid = ProfileId("lLocal".into());
    let machine = MachineId::try_from("m_0123456789abcdef".to_owned()).unwrap();
    let portable = project_profiles(&saved).unwrap();
    for (origin, allowed) in [(Origin::Verified(&local), true), (Origin::Foreign, false)] {
        let next = plan_profiles_restore(&current, &portable, &machine, origin).unwrap();
        assert_eq!(next.current, allowed.then(|| uid.clone()));
        assert_eq!(
            next.items[&uid]
                .definition
                .source()
                .unwrap()
                .external()
                .is_some(),
            allowed
        );
        assert_eq!(next.revision(), current.revision());
    }
}

#[test]
fn ownership_transfer_requires_switching_away_from_an_active_link() {
    let mut home = catalog();
    let uid = crate::profile::ProfileId("lLocal".into());
    home.current = Some(uid.clone());
    let mut document = project_profiles(&home).unwrap();
    document.payload["items"]["lLocal"]["config"]["source"]["binding"]["machine_id"] =
        json!("m_anotherinstallation");
    assert!(matches!(
        apply_profiles(&home, &document),
        Err(DocumentError::ActiveBindingChanged { .. })
    ));
    home.current = None;
    assert!(
        apply_profiles(&home, &document).unwrap().items[&uid]
            .definition
            .source()
            .unwrap()
            .inactive()
    );
}

#[test]
fn foreign_absolute_paths_do_not_grant_local_access() {
    use crate::{
        machine::MachineId,
        profile::{ProfileId, Profiles},
        sync::restore::{LocalProfiles, Origin, plan_profiles_restore},
    };
    let foreign = if cfg!(windows) {
        "/home/user/link.yaml"
    } else {
        r"C:\Profiles\link.yaml"
    };
    let mut raw = serde_json::to_value(catalog()).unwrap();
    raw["items"][1]["config"]["source"]["binding"]["target"] = json!(foreign);
    let saved: Profiles = serde_json::from_value(raw).unwrap();
    let current = Profiles::default();
    let local = LocalProfiles::capture(&saved);
    let machine = MachineId::try_from("m_0123456789abcdef".to_owned()).unwrap();
    for origin in [Origin::Foreign, Origin::Verified(&local)] {
        let next = plan_profiles_restore(
            &current,
            &project_profiles(&saved).unwrap(),
            &machine,
            origin,
        )
        .unwrap();
        assert!(
            next.items[&ProfileId("lLocal".into())]
                .definition
                .source()
                .unwrap()
                .inactive()
        );
    }
}

#[test]
fn inactive_global_is_portable_but_not_executed_or_allowed_as_a_scoped_dependency() {
    use crate::{
        machine::MachineId,
        profile::{ProfileId, Profiles},
        sync::restore::{Origin, plan_profiles_restore},
    };
    let mut catalog = catalog();
    catalog.current = None;
    let mut raw = serde_json::to_value(&catalog).unwrap();
    raw["items"][2]["transform"]["source"]["binding"] = json!({
        "type":"external","mode":"mirror","file":"sScript.lua","target":"/source.lua","machine_id":"m_0123456789abcdef"
    });
    let home: Profiles = serde_json::from_value(raw).unwrap();
    let portable = project_profiles(&home).unwrap();
    let machine = MachineId::try_from("m_anotherinstallation".to_owned()).unwrap();
    for next in [
        apply_profiles(&catalog, &portable).unwrap(),
        plan_profiles_restore(&catalog, &portable, &machine, Origin::Foreign).unwrap(),
    ] {
        assert_eq!(next.global_transforms, home.global_transforms);
        assert!(next.external_profiles_in_graph(None).is_empty());
        assert_eq!(next.effective_global_transforms().count(), 0);
        assert_eq!(project_profiles(&next).unwrap(), portable);
    }
    let mut takeover = portable;
    takeover.payload["items"]["sScript"]["transform"]["source"]["binding"]["machine_id"] =
        json!(machine);
    assert!(matches!(
        apply_profiles(&home, &takeover),
        Err(DocumentError::ActiveBindingChanged { .. })
    ));
    let mut collision = takeover;
    collision.payload["items"]["sScript"]["transform"]["source"]["binding"] =
        json!({"type":"managed","file":"LLOCAL.yaml"});
    assert!(matches!(
        apply_profiles(&Profiles::default(), &collision),
        Err(DocumentError::ConflictingSlots { .. })
    ));
    assert!(
        plan_profiles_restore(&Profiles::default(), &collision, &machine, Origin::Foreign).is_err()
    );
    assert!(
        home.external_profiles_in_graph(None)
            .contains(&ProfileId("sScript".into()))
    );
}

#[test]
fn restore_preserves_an_existing_slot_or_reports_its_collision() {
    use crate::{
        machine::MachineId,
        profile::ProfileId,
        sync::restore::{Origin, plan_profiles_restore},
    };
    let current = catalog();
    let mut saved = current.clone();
    let uid = ProfileId("lLocal".into());
    saved.items[&uid]
        .definition
        .source_mut()
        .unwrap()
        .materialized_mut()
        .file = crate::profile::ManagedProfilePath::new("old.yaml").unwrap();
    let machine = MachineId::try_from("m_0123456789abcdef".to_owned()).unwrap();
    let mut portable = project_profiles(&saved).unwrap();
    let restored = plan_profiles_restore(&current, &portable, &machine, Origin::Foreign).unwrap();
    let live = restored.items[&uid].definition.source().unwrap();
    assert!(live.external().is_some());
    assert_eq!(live.reserved_file().as_str(), "lLocal.yaml");
    portable.payload["items"]["rRemote"]["config"]["source"]["file"] = json!("LLOCAL.yaml");
    assert!(matches!(
        plan_profiles_restore(&current, &portable, &machine, Origin::Foreign),
        Err(DocumentError::ConflictingSlots { .. })
    ));
}
