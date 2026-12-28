use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value, json};

use super::{
    super::{
        ConflictKind, ConflictPolicy, ConflictSide, DocumentKind, MergeInput, PortableDocument,
        UnitConflict, merge_document,
    },
    document, merge,
};

fn catalog(items: &[(&str, &str)], order: &[&str]) -> PortableDocument {
    let items: Map<String, Value> = items
        .iter()
        .map(|(uid, name)| ((*uid).to_owned(), json!({"uid": uid, "name": name})))
        .collect();
    document(
        DocumentKind::Profiles,
        json!({"items": items, "order": order}),
    )
}

#[test]
fn catalog_items_merge_by_id_and_order_never_conflicts() {
    let base = catalog(&[("a", "A"), ("b", "B")], &["a", "b"]);
    let local = catalog(&[("a", "A"), ("b", "B"), ("c", "C")], &["c", "a", "b"]);
    let remote = catalog(&[("a", "A2"), ("d", "D")], &["d", "a"]);
    let out = merge(Some(&base), &local, &remote, ConflictPolicy::Manual);
    assert!(out.conflicts.is_empty());
    assert_eq!(
        out.local,
        catalog(&[("a", "A2"), ("c", "C"), ("d", "D")], &["d", "a", "c"])
    );
    assert_eq!(out.local, out.remote);
}

#[test]
fn a_local_reorder_alone_is_pushed() {
    let base = catalog(&[("a", "A"), ("b", "B")], &["a", "b"]);
    let local = catalog(&[("a", "A"), ("b", "B")], &["b", "a"]);
    let out = merge(Some(&base), &local, &base, ConflictPolicy::Manual);
    assert_eq!(out.remote, local);
    assert!(out.remote_changed && !out.local_changed);
}

#[test]
fn modify_delete_is_a_conflict_and_the_order_follows_each_side() {
    let base = catalog(&[("a", "A"), ("b", "B")], &["a", "b"]);
    let local = catalog(&[("a", "A"), ("b", "B2")], &["a", "b"]);
    let remote = catalog(&[("a", "A")], &["a"]);
    let out = merge(Some(&base), &local, &remote, ConflictPolicy::Manual);
    assert_eq!(
        out.conflicts[0].kind,
        ConflictKind::ModifyDelete {
            deleted_by: ConflictSide::Remote
        }
    );
    assert_eq!(out.local, local);
    assert_eq!(out.remote, remote);
    assert_eq!(out.baseline, base);
}

#[test]
fn the_remote_cannot_delete_a_pinned_unit() {
    let base = catalog(&[("a", "A"), ("b", "B")], &["a", "b"]);
    let remote = catalog(&[("a", "A")], &["a"]);
    let pinned = BTreeSet::from(["items/b".to_owned()]);
    let run = |resolve: &dyn Fn(&UnitConflict) -> Option<ConflictSide>| {
        merge_document(MergeInput {
            base: Some(&base),
            local: &base,
            remote: &remote,
            policy: ConflictPolicy::RemoteWins,
            resolve,
            pinned: &pinned,
            decided: &BTreeMap::new(),
        })
        .unwrap()
    };
    let out = run(&|_| Some(ConflictSide::Remote));
    assert_eq!(out.conflicts[0].kind, ConflictKind::DeleteActive);
    assert_eq!(out.local, base);
    assert!(!out.local_changed);

    let kept = run(&|_| Some(ConflictSide::Local));
    assert!(kept.conflicts.is_empty());
    assert_eq!(
        kept.remote, base,
        "keeping the active profile restores it remotely"
    );
}

#[test]
fn joining_without_a_base_unions_and_reports_differences() {
    let local = catalog(&[("a", "A"), ("c", "C")], &["a", "c"]);
    let remote = catalog(&[("a", "A2"), ("d", "D")], &["d", "a"]);
    let out = merge(None, &local, &remote, ConflictPolicy::Manual);
    assert_eq!(out.conflicts.len(), 1);
    assert_eq!(out.conflicts[0].unit, "items/a");
    assert_eq!(
        out.local,
        catalog(&[("a", "A"), ("c", "C"), ("d", "D")], &["d", "a", "c"])
    );
    assert_eq!(
        out.remote,
        catalog(&[("a", "A2"), ("c", "C"), ("d", "D")], &["d", "a", "c"])
    );
}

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
