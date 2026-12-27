//! Recovery across interrupted commits, empty vaults and sibling histories.

use std::sync::{Arc, Mutex};

use nyanpasu_config::{
    application::{I18nLanguage, ThemeMode},
    sync::ObjectId,
};
use nyanpasu_contracts::sync::{
    PutCondition, RemoteStore as _,
    test_support::{ConditionalCreate, MemoryRemoteStore},
};
use nyanpasu_paths::LogicalPath;
use nyanpasu_runtime_values::sync::{SyncOutcome, SyncPhase, SyncStatus};

use super::{Device, store};
use crate::sync::{
    commit::{CommitManifest, VaultFormat},
    engine::{self, CycleError, CycleInput},
    ports::SyncStatusSink,
    state::SyncStateStore as _,
};

async fn format(vault: &MemoryRemoteStore) -> VaultFormat {
    VaultFormat::parse(&vault.get("format.json").await.unwrap()).unwrap()
}

#[tokio::test]
async fn history_a_confirmed_descendant_can_revert_a_published_edit() {
    for mode in [ConditionalCreate::Honored, ConditionalCreate::Unsupported] {
        let vault = MemoryRemoteStore::new(mode);
        let mut writer = Device::new(&vault, "writer");
        writer.sync(&vault).await;
        let peer = Device::new(&vault, "peer");
        peer.sync(&vault).await;
        let remote = vault.connect();
        writer.set_theme(ThemeMode::Dark);
        writer.ports.status = Arc::new(EditDuring {
            phase: SyncPhase::Confirming,
            edit: Mutex::new(Some(Box::new(move || {
                futures::executor::block_on(async {
                    peer.sync(&remote).await;
                    assert_eq!(peer.theme(), ThemeMode::Dark);
                    peer.set_theme(ThemeMode::System);
                    peer.sync(&remote).await;
                });
            }))),
        });
        let raced = writer.sync(&vault).await;
        assert!(raced.contended || raced.replan);
        let retry = writer.sync(&vault).await;
        assert_eq!(writer.theme(), ThemeMode::System);
        assert_eq!(retry.pushed, 0);
        assert_eq!(raced.head, retry.head);
    }
}

#[tokio::test]
async fn history_a_fork_cannot_turn_a_held_back_profile_into_a_deletion() {
    for outcome in [
        super::ApplyOutcome::Refused {
            reason: "refused".into(),
        },
        super::ApplyOutcome::VersionConflict,
        super::ApplyOutcome::Unavailable {
            reason: "offline".into(),
        },
    ] {
        let vault = store();
        let writer = super::owner_device(&vault, "writer");
        let peer = super::owner_device(&vault, "peer");
        writer.sync(&vault).await;
        peer.sync(&vault).await;
        peer.add_local_profile("incoming.yaml");
        peer.put_file("incoming.yaml", b"incoming\n");
        peer.sync(&vault).await;
        writer.set_theme(ThemeMode::Dark);
        writer.portable.script(outcome);
        let lost = writer.sync(&vault).await.head.unwrap();
        assert_eq!(writer.read_file("incoming.yaml"), None);
        vault
            .delete(&format!("commits/{:012}.json", lost.generation))
            .await
            .unwrap();
        super::commit_elsewhere(&vault, |_, _| {}).await;
        let recovered = super::sync_with(&writer, &vault, true).await;
        assert!(recovered.diverged);
        peer.sync(&vault).await;
        assert_eq!(
            peer.read_file("incoming.yaml").as_deref(),
            Some(b"incoming\n".as_slice())
        );
        assert_eq!(peer.theme(), ThemeMode::Dark);
        assert_eq!(
            writer.read_file("incoming.yaml"),
            peer.read_file("incoming.yaml")
        );
    }
}

#[tokio::test]
async fn history_an_icon_tombstone_deletes_only_the_original_bytes_on_rejoin() {
    let vault = store();
    let path = LogicalPath::parse("icons/tun.png").unwrap();
    let first = super::resolver_device(&vault, "first");
    let offline = super::resolver_device(&vault, "offline");
    first.ports.files.write_binary(&path, b"original").unwrap();
    first.sync(&vault).await;
    offline.sync(&vault).await;
    assert_eq!(
        offline.ports.files.read_binary(&path).unwrap().unwrap(),
        b"original"
    );
    first.ports.files.remove_binary(&path).unwrap();
    first.sync(&vault).await;
    for _ in 0..=crate::sync::commit::MAX_ANCESTORS {
        super::commit_elsewhere(&vault, |_, _| {}).await;
    }
    let new = super::resolver_device(&vault, "new");
    new.ports.files.write_binary(&path, b"original").unwrap();
    for device in [&offline, &new] {
        device.sync(&vault).await;
        assert_eq!(device.ports.files.read_binary(&path).unwrap(), None);
    }
    let edited = super::resolver_device(&vault, "edited");
    edited.ports.files.write_binary(&path, b"edited").unwrap();
    edited.sync(&vault).await;
    first.sync(&vault).await;
    assert_eq!(
        first.ports.files.read_binary(&path).unwrap().unwrap(),
        b"edited"
    );
}

#[tokio::test]
async fn history_an_icon_missing_here_is_restored_once_the_common_base_expires() {
    let vault = store();
    let path = LogicalPath::parse("icons/tun.png").unwrap();
    let device = super::resolver_device(&vault, "writer");
    device.ports.files.write_binary(&path, b"icon").unwrap();
    device.sync(&vault).await;
    for _ in 0..=crate::sync::commit::MAX_ANCESTORS {
        super::commit_elsewhere(&vault, |_, _| {}).await;
    }
    device.ports.files.remove_binary(&path).unwrap();
    assert!(device.sync(&vault).await.diverged);
    let icon = device.ports.files.read_binary(&path).unwrap();
    assert_eq!(icon.as_deref(), Some(b"icon".as_slice()));
}

/// The device refused the dark theme and then agreed on its withdrawal. A fork
/// that loses the withdrawal must not bring the refused value back.
#[tokio::test]
async fn history_a_withdrawn_refusal_is_not_pending_after_a_fork() {
    let vault = store();
    let device = Device::new(&vault, "device");
    let peer = Device::new(&vault, "peer");
    device.sync(&vault).await;
    peer.sync(&vault).await;
    peer.set_theme(ThemeMode::Dark);
    peer.sync(&vault).await;
    let reason = "refused".to_owned();
    device
        .portable
        .script(super::ApplyOutcome::Refused { reason });
    device.sync(&vault).await;
    peer.set_theme(ThemeMode::System);
    let withdrawn = peer.sync(&vault).await.head.unwrap();
    device.sync(&vault).await;

    vault
        .delete(&format!("commits/{:012}.json", withdrawn.generation))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    assert!(device.sync(&vault).await.diverged);
    assert_eq!(device.theme(), ThemeMode::System);
}

#[tokio::test]
async fn an_empty_endpoint_forgets_what_the_old_vault_left_unapplied() {
    let old = store();
    let device = super::owner_device(&old, "device");
    let peer = super::owner_device(&old, "peer");
    device.sync(&old).await;
    peer.add_local_profile("incoming.yaml");
    peer.put_file("incoming.yaml", b"incoming\n");
    peer.sync(&old).await;
    let reason = "refused".to_owned();
    device
        .portable
        .script(super::ApplyOutcome::Refused { reason });
    device.sync(&old).await;
    assert!(!device.state.load().unwrap().meta.unapplied.is_empty());

    device.sync(&store()).await;
    let unapplied = device.state.load().unwrap().meta.unapplied;
    assert!(unapplied.is_empty(), "{unapplied:?}");
}

#[tokio::test]
async fn a_mismatched_document_does_not_enter_a_merge_or_advance_the_baseline() {
    let vault = store();
    let writer = Device::new(&vault, "writer");
    writer.sync(&vault).await;
    let before = writer.state.load().unwrap();
    let path = LogicalPath::parse("app/application").unwrap();
    let original = before.baseline_documents[&path].to_canonical_bytes();
    let peer = Device::new(&vault, "peer");
    peer.sync(&vault).await;
    peer.set_theme(ThemeMode::Dark);
    peer.sync(&vault).await;
    let expected = peer.state.load().unwrap().baseline[&path].sha256.clone();
    let key = vault
        .keys()
        .into_iter()
        .find(|key| key.ends_with(expected.as_str()))
        .unwrap();
    let actual = vault.get(&key).await.unwrap();
    vault
        .put(&key, original.into(), PutCondition::Any)
        .await
        .unwrap();
    writer.set_theme(ThemeMode::Light);
    let client = writer.client(&vault).await;
    assert!(client.sync_now().await.is_err());
    assert_eq!(writer.state.load().unwrap(), before);
    assert_eq!(writer.theme(), ThemeMode::Light);
    vault.put(&key, actual, PutCondition::Any).await.unwrap();
    let retry = client.sync_now().await.unwrap();
    assert_eq!(retry.conflicts.len(), 1);
    assert_eq!(writer.theme(), ThemeMode::Light);
}

#[tokio::test]
async fn a_lost_generation_cannot_turn_an_unconfirmed_pull_into_a_push() {
    let vault = store();
    let writer = Device::new(&vault, "writer");
    let peer = Device::new(&vault, "peer");
    writer.set_language(I18nLanguage::English);
    writer.sync(&vault).await;
    peer.sync(&vault).await;
    peer.set_theme(ThemeMode::Dark);
    let head = peer.sync(&vault).await.head.unwrap();
    writer.set_language(I18nLanguage::Japanese);
    let taken = format!("commits/{:012}.json", head.generation + 1);
    vault
        .put(&taken, b"{".to_vec().into(), PutCondition::IfAbsent)
        .await
        .unwrap();
    assert!(writer.sync(&vault).await.contended);
    assert_eq!(writer.theme(), ThemeMode::System);
    vault.delete(&taken).await.unwrap();
    peer.set_theme(ThemeMode::System);
    peer.sync(&vault).await;
    writer.sync(&vault).await;
    peer.sync(&vault).await;
    assert_eq!(peer.theme(), ThemeMode::System);
    assert_eq!(peer.language(), I18nLanguage::Japanese);
}

#[tokio::test]
async fn a_file_edit_outlives_the_ancestor_window_even_under_remote_wins() {
    let vault = store();
    let mut device = Device::new(&vault, "writer");
    device.settings.conflict_policy = nyanpasu_config::sync::ConflictPolicy::RemoteWins;
    device.add_local_profile("local.yaml");
    device.put_file("local.yaml", b"first\n");
    device.sync(&vault).await;
    for _ in 0..=crate::sync::commit::MAX_ANCESTORS {
        super::commit_elsewhere(&vault, |_, _| {}).await;
    }
    device.put_file("local.yaml", b"second\n");
    let report = device.sync(&vault).await;
    assert_eq!(report.pushed, 1);
    assert_eq!(device.read_file("local.yaml").unwrap(), b"second\n");
}

#[tokio::test]
async fn a_fork_does_not_resolve_a_pending_file_conflict() {
    let vault = store();
    let writer = Device::new(&vault, "writer");
    let peer = Device::new(&vault, "peer");
    for device in [&writer, &peer] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"base\n");
        device.sync(&vault).await;
    }
    peer.put_file("local.yaml", b"peer\n");
    peer.sync(&vault).await;
    writer.put_file("local.yaml", b"local\n");
    writer.set_theme(ThemeMode::Dark);
    let pending = writer.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1);
    let generation = pending.head.unwrap().generation;
    vault
        .delete(&format!("commits/{generation:012}.json"))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    let recovered = writer.sync(&vault).await;
    assert!(recovered.diverged);
    assert_eq!(recovered.conflicts, pending.conflicts);
    assert_eq!(writer.read_file("local.yaml").unwrap(), b"local\n");
    peer.sync(&vault).await;
    assert_eq!(peer.read_file("local.yaml").unwrap(), b"peer\n");
}

#[tokio::test]
async fn a_fork_keeps_a_sibling_edit_while_another_field_conflicts() {
    let vault = store();
    let writer = Device::new(&vault, "writer");
    let peer = Device::new(&vault, "peer");
    writer.set_language(I18nLanguage::English);
    writer.sync(&vault).await;
    peer.sync(&vault).await;
    peer.set_theme(ThemeMode::Dark);
    peer.sync(&vault).await;
    writer.set_theme(ThemeMode::Light);
    writer.set_language(I18nLanguage::Japanese);
    let pending = writer.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1);

    // The winning branch never saw the language edit the lost commit carried.
    let lost = pending.head.unwrap().generation;
    vault
        .delete(&format!("commits/{lost:012}.json"))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    let recovered = writer.sync(&vault).await;
    assert!(recovered.diverged);
    assert_eq!(recovered.conflicts, pending.conflicts);
    assert_eq!(writer.language(), I18nLanguage::Japanese);
    assert_eq!(writer.theme(), ThemeMode::Light);
    peer.sync(&vault).await;
    assert_eq!(peer.language(), I18nLanguage::Japanese);
    assert_eq!(peer.theme(), ThemeMode::Dark);
}

/// Runs an edit once, when the cycle reaches `phase`.
struct EditDuring {
    phase: SyncPhase,
    edit: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

impl SyncStatusSink for EditDuring {
    fn progress(&self, status: &SyncStatus) {
        if status.phase == self.phase
            && let Some(edit) = self.edit.lock().unwrap().take()
        {
            edit();
        }
    }

    fn publish(&self, _status: &SyncStatus) {}
}

#[tokio::test]
async fn a_file_edited_while_the_commit_is_confirmed_is_not_overwritten() {
    let vault = store();
    let peer = Device::new(&vault, "peer");
    let mut writer = Device::new(&vault, "writer");
    for device in [&peer, &writer] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"base\n");
        device.sync(&vault).await;
    }
    peer.put_file("local.yaml", b"peer\n");
    peer.sync(&vault).await;

    let path = LogicalPath::parse("profiles/local.yaml").unwrap();
    let (files, portable) = (writer.ports.files.clone(), writer.portable.clone());
    let edited = path.clone();
    writer.ports.status = Arc::new(EditDuring {
        phase: SyncPhase::Confirming,
        edit: Mutex::new(Some(Box::new(move || {
            files.write_text(&edited, b"mine\n").unwrap();
            portable.capture_file(edited, b"mine\n".to_vec());
        }))),
    });
    let before = writer.state.load().unwrap().baseline[&path].clone();
    let report = writer.sync(&vault).await;
    assert!(report.replan);
    assert_eq!(writer.read_file("local.yaml").unwrap(), b"mine\n");
    assert_eq!(writer.state.load().unwrap().baseline[&path], before);

    let retry = writer.sync(&vault).await;
    assert_eq!(retry.conflicts.len(), 1);
    assert_eq!(writer.read_file("local.yaml").unwrap(), b"mine\n");
}

#[tokio::test]
async fn a_lost_exclusive_create_keeps_the_edit_pending() {
    let vault = store();
    let device = Device::new(&vault, "writer");
    let first = device.sync(&vault).await;
    let agreed = device.state.load().unwrap();
    device.set_theme(ThemeMode::Dark);
    // A torn manifest occupies the key but cannot win the listing.
    let taken = format!("commits/{:012}.json", agreed.meta.baseline_generation + 1);
    vault
        .put(&taken, b"{".to_vec().into(), PutCondition::IfAbsent)
        .await
        .unwrap();

    let lost = device.sync(&vault).await;
    assert!(lost.contended);
    assert_eq!(device.state.load().unwrap(), agreed);
    assert_eq!(lost.head, first.head);
    assert_ne!(lost.outcome, Some(SyncOutcome::Synced));

    vault.delete(&taken).await.unwrap();
    let retry = device.sync(&vault).await;
    assert_eq!(retry.pushed, 1);
    assert_eq!(device.theme(), ThemeMode::Dark);
    assert_eq!(
        device.sync(&vault).await.outcome,
        Some(SyncOutcome::UpToDate)
    );
}

#[tokio::test]
async fn a_listed_content_commit_must_also_win_confirmation() {
    let vault = MemoryRemoteStore::new(ConditionalCreate::Unsupported);
    let peer = Device::new(&vault, "peer");
    peer.sync(&vault).await;
    peer.set_theme(ThemeMode::Light);
    let winner = peer.sync(&vault).await.head;
    // Hide the history at fetch. Once the writer creates format.json, its
    // generation one is listed alongside the peer's higher generation.
    vault.delete("format.json").await.unwrap();
    let writer = Device::new(&vault, "writer");
    writer.set_theme(ThemeMode::Dark);
    let before = writer.state.load().unwrap();

    let report = writer.sync(&vault).await;
    let commits = engine::list_commits(&vault).await.unwrap();
    assert!(commits.iter().any(|commit| commit.device.name == "writer"));
    assert!(report.contended || report.replan);
    assert_eq!(report.head, winner);
    assert_eq!(writer.state.load().unwrap(), before);
}

#[tokio::test]
async fn competing_content_creators_can_recover_only_with_the_bound_history() {
    for mode in [ConditionalCreate::Unsupported, ConditionalCreate::Ignored] {
        let vault = MemoryRemoteStore::new(mode);
        let writer = Device::new(&vault, "first");
        writer.set_theme(ThemeMode::Dark);
        writer.sync(&vault).await;
        let original = writer.state.load().unwrap();
        let parallel = MemoryRemoteStore::new(mode);
        let second = Device::new(&parallel, "second");
        second.sync(&parallel).await;
        let other = format(&parallel).await;
        assert_ne!(Some(&other.vault_id), original.meta.vault_id.as_ref());

        // Both creators observed an empty root. Replay the other creator's
        // initialization writes after the first one has saved its baseline.
        for key in parallel
            .keys()
            .into_iter()
            .filter(|key| !key.starts_with("commits/") && !key.starts_with("objects/"))
        {
            vault
                .put(&key, parallel.get(&key).await.unwrap(), PutCondition::Any)
                .await
                .unwrap();
        }
        let client = writer.client(&vault).await;
        let recovered = client.sync_now().await.unwrap();
        assert_eq!(recovered.outcome, Some(SyncOutcome::UpToDate));
        assert_eq!(
            writer.state.load().unwrap().meta.vault_id,
            Some(other.vault_id)
        );
        assert_eq!(writer.theme(), ThemeMode::Dark);

        // Even a copy of the initialization records is insufficient when the
        // bound commit does not exist in that root.
        for key in vault
            .keys()
            .into_iter()
            .filter(|key| key.starts_with("bootstrap/"))
        {
            parallel
                .put(&key, vault.get(&key).await.unwrap(), PutCondition::Any)
                .await
                .unwrap();
        }
        writer
            .state
            .save_baseline(
                &original.meta,
                &original.baseline,
                &original.baseline_documents,
            )
            .unwrap();
        let foreign = writer.client(&parallel).await;
        assert!(foreign.sync_now().await.is_err());
        assert_eq!(writer.state.load().unwrap(), original);
    }
}

#[tokio::test]
async fn an_empty_endpoint_receives_local_files_and_binds_its_own_vault_id() {
    let old = store();
    let device = Device::new(&old, "writer");
    device.add_local_profile("local.yaml");
    device.put_file("local.yaml", b"proxies: []\n");
    device.sync(&old).await;
    let empty = store();

    device.sync(&empty).await;
    assert_eq!(device.read_file("local.yaml").unwrap(), b"proxies: []\n");
    let reader = Device::new(&empty, "reader");
    reader.sync(&empty).await;
    assert_eq!(reader.read_file("local.yaml").unwrap(), b"proxies: []\n");
    let saved = device.state.load().unwrap();
    let expected = format(&empty).await.vault_id;
    assert_eq!(saved.meta.vault_id.as_ref(), Some(&expected));

    let result = engine::run_cycle(CycleInput {
        ports: &device.ports,
        store: Arc::new(old.connect()),
        settings: &device.settings,
        status: &mut SyncStatus::default(),
        retry_blocked: false,
    })
    .await;
    let foreign = format(&old).await.vault_id;
    assert!(matches!(
        result,
        Err(CycleError::VaultMismatch { found, expected: id })
            if found == foreign.as_str() && id == expected.as_str()
    ));
    assert_eq!(device.state.load().unwrap(), saved);
}

#[tokio::test]
async fn legacy_metadata_without_a_vault_id_cannot_infer_unrelated_deletions() {
    let old = store();
    let device = Device::new(&old, "writer");
    device.add_local_profile("local.yaml");
    device.put_file("local.yaml", b"local: true\n");
    device.sync(&old).await;
    let mut saved = device.state.load().unwrap();
    saved.meta.vault_id = None;
    device
        .state
        .save_baseline(&saved.meta, &saved.baseline, &saved.baseline_documents)
        .unwrap();
    let unrelated = store();
    Device::new(&unrelated, "peer").sync(&unrelated).await;

    device.sync(&unrelated).await;
    assert_eq!(device.read_file("local.yaml").unwrap(), b"local: true\n");
    assert_eq!(
        device.state.load().unwrap().meta.vault_id,
        Some(format(&unrelated).await.vault_id)
    );
}

#[tokio::test]
async fn losing_the_entire_base_does_not_make_an_existing_device_a_new_joiner() {
    let vault = store();
    let device = Device::new(&vault, "writer");
    device.sync(&vault).await;
    let mut saved = device.state.load().unwrap();
    saved.meta.vault_id = None;
    device
        .state
        .save_baseline(&saved.meta, &saved.baseline, &saved.baseline_documents)
        .unwrap();
    device.set_theme(ThemeMode::Light);
    let other = store();
    let peer = Device::new(&other, "peer");
    peer.set_theme(ThemeMode::Dark);
    peer.sync(&other).await;
    super::commit_elsewhere(&other, |_, items| {
        items.retain(|key, _| key.as_str() == "app/application");
    })
    .await;

    let report = device.sync(&other).await;
    assert!(report.diverged);
    assert_eq!(device.theme(), ThemeMode::Light);
    assert!(
        report
            .conflicts
            .iter()
            .any(|conflict| conflict.unit == "theme_mode")
    );
}

#[tokio::test]
async fn a_pruned_common_manifest_is_not_evidence_of_a_deletion() {
    let vault = store();
    let device = Device::new(&vault, "writer");
    let base = device.sync(&vault).await.head.unwrap();
    device.add_local_profile("local.yaml");
    device.put_file("local.yaml", b"local: true\n");
    let local = device.sync(&vault).await.head.unwrap();

    // Replace the writer's generation with a sibling, then prune their
    // shared parent. Both histories still name the parent in their ancestry.
    vault
        .delete(&format!("commits/{:012}.json", local.generation))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    vault
        .delete(&format!("commits/{:012}.json", base.generation))
        .await
        .unwrap();

    let recovered = device.sync(&vault).await;
    assert!(recovered.diverged);
    assert_eq!(device.read_file("local.yaml").unwrap(), b"local: true\n");
    let reader = Device::new(&vault, "reader");
    reader.sync(&vault).await;
    assert_eq!(reader.read_file("local.yaml").unwrap(), b"local: true\n");
}

#[tokio::test]
async fn a_late_content_fork_merges_file_hashes_and_fields_from_the_newest_common_base() {
    let vault = MemoryRemoteStore::new(ConditionalCreate::Unsupported);
    let device = Device::new(&vault, "writer");
    device.add_local_profile("local.yaml");
    device.put_file("local.yaml", b"value: 1\n");
    device.set_theme(ThemeMode::Light);
    device.set_language(I18nLanguage::Japanese);
    device.sync(&vault).await;
    device.set_language(I18nLanguage::English);
    device.sync(&vault).await;
    device.set_theme(ThemeMode::Dark);
    device.put_file("local.yaml", b"value: 2\n");
    device.sync(&vault).await;

    // The sibling changes only the language back to its original value.
    // Its child wins regardless of the order of the sibling ids.
    let history = engine::list_commits(&vault).await.unwrap();
    let [orphan, base, original] = history.as_slice() else {
        panic!("expected three generations");
    };
    let mut parent = base.clone();
    for generation in [orphan.generation, orphan.next_generation()] {
        let manifest = CommitManifest::new(
            generation,
            Some(parent.id.clone()),
            parent.child_ancestors(),
            original.device.clone(),
            original.created_at.clone(),
            None,
            original.items.clone(),
        )
        .unwrap();
        vault
            .put(
                &format!("commits/{generation:012}-{}.json", manifest.id),
                manifest.to_bytes().unwrap().into(),
                PutCondition::Any,
            )
            .await
            .unwrap();
        parent = manifest;
    }

    let merged = device.sync(&vault).await;
    assert!(merged.diverged);
    assert!(merged.conflicts.is_empty(), "{merged:?}");
    assert_eq!(device.language(), I18nLanguage::Japanese);
    assert_eq!(device.theme(), ThemeMode::Dark);
    assert_eq!(device.read_file("local.yaml").unwrap(), b"value: 2\n");
    let commits = engine::list_commits(&vault).await.unwrap();
    assert_eq!(commits[0].parent, Some(parent.id));
    let path = LogicalPath::parse("profiles/local.yaml").unwrap();
    assert_eq!(
        commits[0].items[&path].sha256(),
        Some(&ObjectId::of(b"value: 2\n"))
    );
    assert_eq!(
        device.sync(&vault).await.outcome,
        Some(SyncOutcome::UpToDate)
    );
}
