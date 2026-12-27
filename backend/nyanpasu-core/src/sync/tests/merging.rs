//! Merge outcomes observed through the device owners, file store and next cycle.

use std::fs;

use nyanpasu_config::{
    application::{I18nLanguage, ThemeMode},
    profile::ProfileId,
    sync::ConflictPolicy,
};
use nyanpasu_contracts::sync::{RemoteStore as _, test_support::MemoryRemoteStore};
use nyanpasu_paths::LogicalPath;
use nyanpasu_runtime_values::sync::{
    ConflictChoice, SyncBlockedReason, SyncConflictKind, SyncOutcome,
};

use super::Device;
use crate::sync::SyncStateStore as _;

#[tokio::test]
async fn manual_fields_survive_another_cycle_and_resolve_independently() {
    let vault = super::store();
    let (first, second) = super::two_open_conflicts(&vault).await;
    assert_eq!(second.theme(), ThemeMode::Light);
    assert_eq!(second.language(), I18nLanguage::Korean);
    first.sync(&vault).await;
    assert_eq!(first.theme(), ThemeMode::Dark);
    assert_eq!(first.language(), I18nLanguage::Japanese);

    let version = second.portable.documents.lock().unwrap().version;
    let pending = second.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 2);
    assert_eq!(second.portable.documents.lock().unwrap().version, version);

    let client = second.client(&vault).await;
    let language = pending
        .conflicts
        .iter()
        .find(|c| c.unit == "language")
        .unwrap();
    let partial = client
        .resolve_conflicts(vec![super::resolution(language, ConflictChoice::Remote)])
        .await
        .unwrap();
    assert_eq!(second.language(), I18nLanguage::Japanese);
    assert_eq!(second.theme(), ThemeMode::Light);
    assert_eq!(partial.conflicts.len(), 1);
    let settled = client
        .resolve_conflicts(vec![super::resolution(
            &partial.conflicts[0],
            ConflictChoice::Local,
        )])
        .await
        .unwrap();
    assert!(settled.conflicts.is_empty());
    first.sync(&vault).await;
    assert_eq!(first.theme(), ThemeMode::Light);
    assert_eq!(first.language(), I18nLanguage::Japanese);
}

async fn with_profile(vault: &MemoryRemoteStore, name: &str) -> Device {
    let device = super::resolver_device(vault, name);
    device.add_local_profile("active.yaml");
    device.put_file("active.yaml", b"base\n");
    device.sync(vault).await;
    device
}

#[tokio::test]
async fn joining_prefers_remote_fields_but_keeps_file_conflicts_and_explicit_choices() {
    let vault = super::store();
    let publisher = with_profile(&vault, "publisher").await;
    publisher.set_theme(ThemeMode::Dark);
    publisher.sync(&vault).await;

    let joiner = super::resolver_device(&vault, "joiner");
    joiner.add_local_profile("active.yaml");
    joiner.put_file("active.yaml", b"local\n");
    let report = joiner.sync(&vault).await;
    assert_eq!(joiner.theme(), ThemeMode::Dark);
    assert_eq!(joiner.read_file("active.yaml").unwrap(), b"local\n");
    assert_eq!(report.conflicts.len(), 1);
    assert_eq!(report.conflicts[0].item, "profiles/active.yaml");

    let mut local = super::resolver_device(&vault, "local");
    local.settings.conflict_policy = ConflictPolicy::LocalWins;
    local.set_theme(ThemeMode::Light);
    local.sync(&vault).await;
    assert_eq!(local.theme(), ThemeMode::Light);
    publisher.sync(&vault).await;
    assert_eq!(publisher.theme(), ThemeMode::Light);
}

#[tokio::test]
async fn a_local_file_choice_publishes_the_captured_bytes_without_rewriting_the_file() {
    let vault = super::store();
    let first = with_profile(&vault, "first").await;
    let second = with_profile(&vault, "second").await;
    first.put_file("active.yaml", b"remote\n");
    first.sync(&vault).await;
    second.put_file("active.yaml", b"local\r\n");
    let pending = second.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1);
    assert_eq!(second.read_file("active.yaml").unwrap(), b"local\r\n");
    first.sync(&vault).await;
    assert_eq!(first.read_file("active.yaml").unwrap(), b"remote\n");

    let client = second.client(&vault).await;
    let choice = super::resolution(&pending.conflicts[0], ConflictChoice::Local);
    let settled = client.resolve_conflicts(vec![choice]).await.unwrap();
    assert!(settled.conflicts.is_empty());
    assert_eq!(second.read_file("active.yaml").unwrap(), b"local\r\n");
    let received = first.sync(&vault).await;
    assert!(received.blocked.is_empty(), "{received:?}");
    assert_eq!(first.read_file("active.yaml").unwrap(), b"local\n");
}

#[tokio::test]
async fn a_remote_deletion_waits_for_the_file_conflict_to_be_resolved() {
    let vault = super::store();
    let peer = with_profile(&vault, "peer").await;
    let device = with_profile(&vault, "device").await;
    let path = LogicalPath::parse("profiles/active.yaml").unwrap();
    remove_profile(&peer, &vault).await;
    device.put_file("active.yaml", b"edited\n");
    let pending = device.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1);
    assert_eq!(device.read_file("active.yaml").unwrap(), b"edited\n");

    let client = device.client(&vault).await;
    let choice = super::resolution(&pending.conflicts[0], ConflictChoice::Remote);
    let settled = client.resolve_conflicts(vec![choice]).await.unwrap();
    assert!(settled.conflicts.is_empty());
    assert_eq!(device.read_file("active.yaml"), None);
    assert!(!device.state.load().unwrap().baseline.contains_key(&path));
}

#[tokio::test]
async fn a_failed_write_is_degraded_and_retries_from_the_old_baseline() {
    let vault = super::store();
    let peer = with_profile(&vault, "peer").await;
    let device = with_profile(&vault, "device").await;
    let path = LogicalPath::parse("profiles/active.yaml").unwrap();
    let before = device.state.load().unwrap();
    peer.put_file("active.yaml", b"remote\n");
    peer.sync(&vault).await;
    // The guarded capture still holds the file, but the write now sees a directory.
    let physical = device.ports.paths.app_profiles_dir().join("active.yaml");
    fs::remove_file(&physical).unwrap();
    fs::create_dir(&physical).unwrap();
    let failed = device.sync(&vault).await;
    assert_eq!(failed.outcome, Some(SyncOutcome::Degraded));
    assert!(failed.blocked.iter().any(|item| {
        item.item == path.as_str()
            && matches!(item.reason, SyncBlockedReason::RuntimeUnavailable { .. })
    }));
    assert_eq!(
        device.state.load().unwrap().baseline[&path],
        before.baseline[&path]
    );

    fs::remove_dir(&physical).unwrap();
    device.put_file("active.yaml", b"base\n");
    let retried = device.sync(&vault).await;
    assert!(retried.blocked.is_empty());
    assert_eq!(device.read_file("active.yaml").unwrap(), b"remote\n");
    assert_ne!(
        device.state.load().unwrap().baseline[&path],
        before.baseline[&path]
    );
}

fn has_profile(device: &Device) -> bool {
    let documents = device.portable.documents.lock().unwrap();
    documents
        .profiles
        .items
        .contains_key(&ProfileId("pactive".to_owned()))
}

async fn remove_profile(device: &Device, vault: &MemoryRemoteStore) {
    device
        .portable
        .documents
        .lock()
        .unwrap()
        .profiles
        .items
        .clear();
    device.portable.captured.lock().unwrap().clear();
    device
        .ports
        .files
        .remove_text(&LogicalPath::parse("profiles/active.yaml").unwrap())
        .unwrap();
    device.sync(vault).await;
}

#[tokio::test]
async fn a_second_choice_changes_the_refused_candidate_without_changing_either_side() {
    let vault = super::store();
    let (peer, local) = super::two_open_conflicts(&vault).await;
    let client = local.client(&vault).await;
    let conflicts = client.conflicts().await.unwrap();
    local.portable.script(super::ApplyOutcome::Refused {
        reason: "refused".into(),
    });
    let choose = |index: usize| super::resolution(&conflicts[index], ConflictChoice::Remote);
    let refused = client.resolve_conflicts(vec![choose(0)]).await.unwrap();
    assert_eq!(refused.outcome, Some(SyncOutcome::Degraded));
    let retry = client.resolve_conflicts(vec![choose(1)]).await.unwrap();
    assert!(retry.blocked.is_empty(), "{retry:?}");
    assert!(retry.conflicts.is_empty());
    assert_eq!(local.theme(), peer.theme());
    assert_eq!(local.language(), peer.language());
}

#[tokio::test]
async fn retry_a_refused_merge_only_when_its_inputs_change() {
    let vault = super::store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.set_language(I18nLanguage::English);
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(ThemeMode::Dark);
    first.sync(&vault).await;
    second.set_language(I18nLanguage::Japanese);
    second.portable.script(super::ApplyOutcome::Refused {
        reason: "refused".into(),
    });
    assert_eq!(
        second.sync(&vault).await.outcome,
        Some(SyncOutcome::Degraded)
    );
    let scheduled = second.sync(&vault).await;
    assert_eq!(scheduled.outcome, Some(SyncOutcome::Degraded));
    assert_eq!(second.theme(), ThemeMode::System);
    second.set_language(I18nLanguage::Korean);
    assert!(second.sync(&vault).await.blocked.is_empty());
    assert_eq!(second.theme(), ThemeMode::Dark);
    assert_eq!(second.language(), I18nLanguage::Korean);
}

#[tokio::test]
async fn retry_a_file_choice_only_for_the_same_conflict_after_a_refused_catalog() {
    for edited in [false, true] {
        let vault = super::store();
        let first = with_profile(&vault, "first").await;
        let second = with_profile(&vault, "second").await;
        first.put_file("active.yaml", b"peer\n");
        first.sync(&vault).await;
        second.put_file("active.yaml", b"local\n");
        let conflict = second.sync(&vault).await.conflicts.remove(0);
        first.add_local_profile("another.yaml");
        first.put_file("another.yaml", b"other\n");
        first.sync(&vault).await;
        second.portable.script(super::ApplyOutcome::Refused {
            reason: "refused".into(),
        });
        let client = second.client(&vault).await;
        let choice = super::resolution(&conflict, ConflictChoice::Remote);
        let refused = client.resolve_conflicts(vec![choice]).await.unwrap();
        assert_eq!(refused.outcome, Some(SyncOutcome::Degraded));
        assert_eq!(second.read_file("active.yaml").unwrap(), b"local\n");
        if edited {
            second.put_file("active.yaml", b"later\n");
        }
        let restarted = second.client(&vault).await;
        let retry = restarted.sync_now().await.unwrap();
        if edited {
            assert_eq!(retry.conflicts.len(), 1);
            assert_eq!(retry.conflicts[0].resolution, None);
            assert_eq!(restarted.status().await.unwrap().open_conflicts, 1);
            assert_eq!(second.read_file("active.yaml").unwrap(), b"later\n");
        } else {
            assert!(retry.conflicts.is_empty());
            assert_eq!(second.read_file("active.yaml").unwrap(), b"peer\n");
        }
    }
}

#[tokio::test]
async fn retry_exhaustion_does_not_count_an_unapplied_pull_as_a_success() {
    let vault = super::store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    let mut before = second.state.load().unwrap();
    before.meta.last_success_at = Some(1);
    second
        .state
        .save_baseline(&before.meta, &before.baseline, &before.baseline_documents)
        .unwrap();
    first.set_theme(ThemeMode::Dark);
    first.sync(&vault).await;
    for _ in 0..2 {
        second.portable.script(super::ApplyOutcome::VersionConflict);
    }
    let client = second.client(&vault).await;
    let exhausted = client.sync_now().await.unwrap();
    assert!(exhausted.replan);
    assert_eq!(exhausted.outcome, Some(SyncOutcome::Failed));
    assert_eq!(exhausted.pulled, 0);
    let status = client.status().await.unwrap();
    assert_eq!(status.last_result, Some(SyncOutcome::Failed));
    assert_eq!(status.last_success_at, Some(1));
    assert_eq!(second.state.load().unwrap().meta.last_success_at, Some(1));
    assert_eq!(second.theme(), ThemeMode::System);
    assert_eq!(client.sync_now().await.unwrap().pulled, 1);
    assert_eq!(second.theme(), ThemeMode::Dark);
}

#[tokio::test]
async fn a_stale_catalog_cannot_delete_a_profile_file_before_replanning() {
    let vault = super::store();
    let first = with_profile(&vault, "first").await;
    let second = with_profile(&vault, "second").await;
    let before = second.state.load().unwrap();
    remove_profile(&first, &vault).await;
    second.portable.script(super::ApplyOutcome::VersionConflict);
    let retry = second.sync(&vault).await;
    assert!(retry.replan);
    assert_eq!(second.read_file("active.yaml").unwrap(), b"base\n");
    assert_eq!(second.state.load().unwrap().baseline, before.baseline);
    second.portable.documents.lock().unwrap().profiles.current =
        Some(ProfileId("pactive".to_owned()));
    let protected = second.sync(&vault).await;
    assert!(
        protected
            .conflicts
            .iter()
            .any(|conflict| conflict.kind == SyncConflictKind::DeleteActive)
    );
    assert_eq!(second.read_file("active.yaml").unwrap(), b"base\n");
}

#[tokio::test]
async fn a_file_conflict_keeps_the_catalog_entry_until_the_user_chooses() {
    for choice in [ConflictChoice::Local, ConflictChoice::Remote] {
        let vault = super::store();
        let first = with_profile(&vault, "first").await;
        let second = with_profile(&vault, "second").await;
        remove_profile(&first, &vault).await;
        second.put_file("active.yaml", b"local\n");
        let pending = second.sync(&vault).await;
        assert_eq!(pending.conflicts.len(), 1);
        assert!(has_profile(&second));
        assert_eq!(second.sync(&vault).await.conflicts, pending.conflicts);
        let client = second.client(&vault).await;
        let report = client
            .resolve_conflicts(vec![super::resolution(&pending.conflicts[0], choice)])
            .await
            .unwrap();
        assert!(report.conflicts.is_empty());
        first.sync(&vault).await;
        for device in [&first, &second] {
            assert_eq!(has_profile(device), choice == ConflictChoice::Local);
            assert_eq!(
                device.read_file("active.yaml"),
                (choice == ConflictChoice::Local).then(|| b"local\n".to_vec())
            );
        }
    }
}

#[tokio::test]
async fn a_fork_keeps_the_catalog_entry_of_a_pending_file_conflict() {
    let expired = crate::sync::commit::MAX_ANCESTORS + 1;
    for (choice, generations) in [
        (ConflictChoice::Local, 1),
        (ConflictChoice::Remote, 1),
        (ConflictChoice::Local, expired),
        (ConflictChoice::Remote, expired),
    ] {
        let vault = super::store();
        let first = with_profile(&vault, "first").await;
        let second = with_profile(&vault, "second").await;
        remove_profile(&first, &vault).await;
        second.put_file("active.yaml", b"local\n");
        // An addition needs no common base, so only the file stays in conflict.
        second.add_local_profile("added.yaml");
        second.put_file("added.yaml", b"added\n");
        let pending = second.sync(&vault).await;
        assert_eq!(pending.conflicts.len(), 1);

        let lost = pending.head.unwrap().generation;
        vault
            .delete(&format!("commits/{lost:012}.json"))
            .await
            .unwrap();
        for _ in 0..generations {
            super::commit_elsewhere(&vault, |_, _| {}).await;
        }
        let recovered = second.sync(&vault).await;
        assert!(recovered.diverged);
        assert_eq!(recovered.conflicts, pending.conflicts);
        assert!(has_profile(&second));
        first.sync(&vault).await;
        assert!(
            !has_profile(&first),
            "an open conflict must not restore the entry"
        );

        let client = second.client(&vault).await;
        let settled = client
            .resolve_conflicts(vec![super::resolution(&recovered.conflicts[0], choice)])
            .await
            .unwrap();
        assert!(settled.conflicts.is_empty());
        first.sync(&vault).await;
        for device in [&first, &second] {
            assert_eq!(has_profile(device), choice == ConflictChoice::Local);
            assert_eq!(
                device.read_file("active.yaml"),
                (choice == ConflictChoice::Local).then(|| b"local\n".to_vec())
            );
        }
    }
}

#[tokio::test]
async fn a_stale_catalog_does_not_hold_back_an_upload_the_vault_confirmed() {
    let vault = super::store();
    let first = with_profile(&vault, "first").await;
    let second = with_profile(&vault, "second").await;
    first.add_local_profile("other.yaml");
    first.put_file("other.yaml", b"other\n");
    first.sync(&vault).await;

    second.put_file("active.yaml", b"edited\n");
    second.portable.script(super::ApplyOutcome::VersionConflict);
    assert!(second.sync(&vault).await.replan);
    first.sync(&vault).await;
    assert_eq!(first.read_file("active.yaml").unwrap(), b"edited\n");

    // The other device takes the edit back; that is a change, not a stale copy.
    first.put_file("active.yaml", b"base\n");
    first.sync(&vault).await;
    second.sync(&vault).await;
    assert_eq!(second.read_file("active.yaml").unwrap(), b"base\n");
    assert_eq!(second.read_file("other.yaml").unwrap(), b"other\n");
}

#[tokio::test]
async fn a_leftover_file_does_not_block_the_profile_that_replaces_it() {
    let vault = super::store();
    let _first = with_profile(&vault, "first").await;
    let second = super::resolver_device(&vault, "second");
    second
        .ports
        .files
        .write_text(
            &LogicalPath::parse("profiles/active.yaml").unwrap(),
            b"leftover\n",
        )
        .unwrap();

    let report = second.sync(&vault).await;
    assert!(!report.replan);
    assert_eq!(second.read_file("active.yaml").unwrap(), b"base\n");
}

#[tokio::test]
async fn every_policy_protects_the_active_profile_but_accepts_other_catalog_changes() {
    for policy in [
        ConflictPolicy::Manual,
        ConflictPolicy::LocalWins,
        ConflictPolicy::RemoteWins,
    ] {
        let vault = super::store();
        let first = with_profile(&vault, "first").await;
        let mut second = with_profile(&vault, "second").await;
        second.settings.conflict_policy = policy;
        let active = ProfileId("pactive".to_owned());
        second.portable.documents.lock().unwrap().profiles.current = Some(active.clone());

        first
            .portable
            .documents
            .lock()
            .unwrap()
            .profiles
            .items
            .clear();
        first.portable.captured.lock().unwrap().clear();
        first
            .ports
            .files
            .remove_text(&LogicalPath::parse("profiles/active.yaml").unwrap())
            .unwrap();
        first.add_local_profile("other.yaml");
        first.put_file("other.yaml", b"other\n");
        first.sync(&vault).await;
        let report = second.sync(&vault).await;
        // The file follows its profile, so one decision is one conflict.
        assert_eq!(report.conflicts.len(), 1, "{policy:?}: {report:?}");
        assert_eq!(report.conflicts[0].id, "app/profiles#items/pactive");
        assert_eq!(report.conflicts[0].kind, SyncConflictKind::DeleteActive);
        assert_eq!(second.read_file("active.yaml").unwrap(), b"base\n");
        assert_eq!(second.read_file("other.yaml").unwrap(), b"other\n");
        let documents = second.portable.documents.lock().unwrap();
        assert_eq!(documents.profiles.current.as_ref(), Some(&active));
        assert!(documents.profiles.items.contains_key(&active));
        assert!(
            documents
                .profiles
                .items
                .contains_key(&ProfileId("pother".to_owned()))
        );
    }
}
