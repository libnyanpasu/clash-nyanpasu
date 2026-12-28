use serde_json::json;

use super::{ConflictPolicy, DocumentKind, catalog, document, merge};

#[test]
fn repair_can_cancel_a_local_update_and_still_require_a_remote_write() {
    let base = catalog(&[], &[]);
    let remote = document(
        DocumentKind::Profiles,
        json!({
            "items": {"composition": {
                "uid": "composition",
                "name": "Composition",
                "type": "config",
                "config": {"type": "composition", "base": "missing"}
            }},
            "order": ["composition"]
        }),
    );

    let out = merge(Some(&base), &base, &remote, ConflictPolicy::Manual);

    assert_eq!(
        (&out.local, &out.remote, &out.baseline),
        (&base, &base, &base)
    );
    assert!(!out.local_changed);
    assert!(out.remote_changed);
    assert!(out.conflicts.is_empty());
}

#[test]
fn concurrent_delete_and_reference_repairs_all_sides_idempotently() {
    let file_item = |uid: &str| {
        json!({
            "uid": uid,
            "name": uid,
            "type": "config",
            "config": {
                "type": "file",
                "source": {
                    "type": "local",
                    "binding": {"type": "managed", "file": format!("{uid}.yaml")}
                }
            }
        })
    };
    let composition_item = |uid: &str, base: &str| {
        json!({
            "uid": uid,
            "name": uid,
            "type": "config",
            "config": {
                "type": "composition",
                "base": base
            }
        })
    };
    let base = document(
        DocumentKind::Profiles,
        json!({
            "items": {"p1": file_item("p1")},
            "order": ["p1"],
            "folders": {},
            "folder_order": []
        }),
    );
    let local = document(
        DocumentKind::Profiles,
        json!({
            "items": {
                "p1": file_item("p1"),
                "c1": composition_item("c1", "p1")
            },
            "order": ["p1", "c1"],
            "folders": {
                "f1": {"id": "f1", "name": "Work", "members": ["p1", "c1"]}
            },
            "folder_order": ["f1"]
        }),
    );
    let remote = document(
        DocumentKind::Profiles,
        json!({
            "items": {},
            "order": [],
            "folders": {},
            "folder_order": []
        }),
    );

    let out = merge(Some(&base), &local, &remote, ConflictPolicy::Manual);
    let expected = document(
        DocumentKind::Profiles,
        json!({
            "items": {},
            "order": [],
            "folders": {
                "f1": {"id": "f1", "name": "Work", "members": []}
            },
            "folder_order": ["f1"]
        }),
    );
    assert!(out.conflicts.is_empty());
    assert_eq!(out.local, expected);
    assert_eq!(out.remote, expected);
    assert_eq!(out.baseline, expected);
    assert!(out.local_changed);
    assert!(out.remote_changed);

    let again = merge(
        Some(&out.baseline),
        &out.local,
        &out.remote,
        ConflictPolicy::Manual,
    );
    assert!(!again.local_changed && !again.remote_changed);
    assert!(again.conflicts.is_empty());
}

#[test]
fn repair_preserves_new_fields_on_surviving_contributors_and_proxy_group_folders() {
    let input = document(
        DocumentKind::Profiles,
        json!({
            "items": {
                "source": {"uid": "source", "name": "Source", "type": "config", "config": {
                    "type": "file", "source": {"type": "local", "binding": {
                        "type": "managed", "file": "source.yaml"
                    }}
                }},
                "composition": {"uid": "composition", "name": "Composition", "type": "config", "config": {
                    "type": "composition", "extend_proxies_from": [
                        {"profile": "source", "include_tags": ["streaming"]},
                        "deleted",
                        {"profile": "source", "prefix": "Work ", "include_tags": ["work"]}
                    ]
                }}
            },
            "proxy_group_layouts": {"composition": {
                "ungrouped": ["Direct", "Direct"],
                "show_counts": true,
                "folders": [
                    {"id": "work", "name": "", "members": ["Direct", "Work"], "color": "blue"},
                    {"id": "work", "name": "Duplicate", "members": ["Other"], "color": "red"},
                    {"id": "home", "name": "Home", "members": ["Home"], "color": "green"}
                ]
            }}
        }),
    );
    let mut expected = input.clone();
    expected.payload["items"]["composition"]["config"]["extend_proxies_from"] = json!([
        {"profile": "source", "include_tags": ["streaming"]},
        {"profile": "source", "prefix": "Work ", "include_tags": ["work"]}
    ]);
    expected.payload["proxy_group_layouts"]["composition"] = json!({
        "ungrouped": ["Direct"],
        "show_counts": true,
        "folders": [
            {"id": "work", "name": "Folder", "members": ["Work"], "color": "blue"},
            {"id": "home", "name": "Home", "members": ["Home"], "color": "green"}
        ]
    });

    let out = merge(Some(&input), &input, &input, ConflictPolicy::Manual);
    for side in [&out.local, &out.remote, &out.baseline] {
        assert_eq!(
            String::from_utf8(side.to_canonical_bytes()).unwrap(),
            String::from_utf8(expected.to_canonical_bytes()).unwrap()
        );
    }
}

#[test]
fn repairing_a_merged_catalog_preserves_unknown_fields() {
    let input = document(
        DocumentKind::Profiles,
        json!({
            "items": {
                "p2": {
                    "uid": "p2",
                    "name": "P2",
                    "type": "config",
                    "future_item_field": "keep",
                    "config": {
                        "type": "file",
                        "source": {
                            "type": "local",
                            "binding": {"type": "managed", "file": "p2.yaml"}
                        },
                        "transforms": ["deleted_tx"],
                        "future_config_field": 42
                    }
                },
                "c_empty": {
                    "uid": "c_empty",
                    "name": "Empty",
                    "type": "config",
                    "config": {
                        "type": "composition",
                        "base": "deleted_p1"
                    }
                }
            },
            "order": ["p2", "c_empty"],
            "folders": {
                "f1": {
                    "id": "f1",
                    "name": "Work",
                    "members": ["p2", "deleted_p1", "c_empty"],
                    "future_folder_field": true
                }
            },
            "folder_order": ["f1"],
            "global_transforms": ["deleted_tx"],
            "future_top_level": {"nested": 1}
        }),
    );

    let out = merge(Some(&input), &input, &input, ConflictPolicy::Manual);
    let document = &out.local;
    assert!(out.local_changed && out.remote_changed);
    assert_eq!(document, &out.remote);
    assert_eq!(document, &out.baseline);
    assert!(
        !document.payload["items"]
            .as_object()
            .unwrap()
            .contains_key("c_empty")
    );
    assert_eq!(document.payload["order"], json!(["p2"]));
    assert!(
        document.payload["items"]["p2"]["config"]
            .get("transforms")
            .is_none()
    );
    assert_eq!(
        document.payload["items"]["p2"]["future_item_field"],
        json!("keep")
    );
    assert_eq!(
        document.payload["items"]["p2"]["config"]["future_config_field"],
        json!(42)
    );
    assert_eq!(document.payload["folders"]["f1"]["members"], json!(["p2"]));
    assert_eq!(
        document.payload["folders"]["f1"]["future_folder_field"],
        json!(true)
    );
    assert_eq!(document.payload["global_transforms"], json!([]));
    assert_eq!(document.payload["future_top_level"], json!({"nested": 1}));
    let again = merge(Some(document), document, document, ConflictPolicy::Manual);
    assert!(!again.local_changed && !again.remote_changed);
}
