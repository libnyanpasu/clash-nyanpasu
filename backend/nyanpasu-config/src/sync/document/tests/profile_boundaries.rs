use serde_json::json;

use super::{
    super::{DocumentError, apply_profiles, project_profiles},
    catalog,
};
use crate::profile::Profiles;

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

    let external: Vec<_> = applied
        .items
        .iter()
        .filter(|(_, item)| Profiles::is_external_item(item))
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
