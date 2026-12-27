//! A profile is its catalog entry together with the file that entry names.
//!
//! The two are separate rows in a commit. These tests hold the rows to one
//! outcome for every pair of edits two devices can make to the same profile.

use nyanpasu_config::{
    profile::{
        ConfigDefinition, ManagedProfilePath, MaterializedFile, ProfileDefinition, ProfileId,
        ProfileSource,
    },
    sync::ConflictPolicy,
};
use nyanpasu_contracts::sync::test_support::MemoryRemoteStore;
use nyanpasu_paths::LogicalPath;
use nyanpasu_runtime_values::sync::{ConflictChoice, SyncConflictKind, SyncOutcome};

use super::{ApplyOutcome, Device, owner_device, resolution, store};
use crate::sync::commit::CommitItem;

const FILE: &str = "shared.yaml";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Edit {
    Nothing,
    Content,
    Rename,
    ContentAndName,
    Delete,
    Subscribe,
}

const EDITS: [Edit; 6] = [
    Edit::Nothing,
    Edit::Content,
    Edit::Rename,
    Edit::ContentAndName,
    Edit::Delete,
    Edit::Subscribe,
];

/// What a device holds: `None` once the profile is deleted. A subscription has
/// no synced content.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Held {
    name: String,
    content: Option<String>,
}

fn after(edit: Edit, device: &str) -> Option<Held> {
    let name = match edit {
        Edit::Rename | Edit::ContentAndName => device,
        _ => FILE,
    };
    let content = match edit {
        Edit::Content | Edit::ContentAndName => Some(format!("{device}\n")),
        Edit::Subscribe => None,
        _ => Some("base\n".to_owned()),
    };
    (edit != Edit::Delete).then(|| Held {
        name: name.to_owned(),
        content,
    })
}

/// The agreed result, and whether it took a decision to reach it.
fn agreed(local: Edit, remote: Edit, side: ConflictChoice) -> (Option<Held>, bool) {
    let (local_held, remote_held) = (after(local, "local"), after(remote, "remote"));
    if remote == Edit::Nothing || local_held == remote_held {
        return (local_held, false);
    }
    if local == Edit::Nothing {
        return (remote_held, false);
    }
    let keeps = |edit| !matches!(edit, Edit::Delete | Edit::Subscribe);
    if keeps(local) && keeps(remote) {
        let base = after(Edit::Nothing, "").unwrap();
        let (mine, theirs) = (local_held.unwrap(), remote_held.unwrap());
        let mut decided = false;
        let mut pick = |mine: String, theirs: String, base: &str| {
            if mine == base {
                return theirs;
            }
            if theirs != base {
                decided = true;
                if side == ConflictChoice::Remote {
                    return theirs;
                }
            }
            mine
        };
        let name = pick(mine.name, theirs.name, &base.name);
        let content = pick(
            mine.content.unwrap(),
            theirs.content.unwrap(),
            base.content.as_deref().unwrap(),
        );
        let content = Some(content);
        return (Some(Held { name, content }), decided);
    }
    let held = if side == ConflictChoice::Local {
        local_held
    } else {
        remote_held
    };
    (held, true)
}

fn source_mut(definition: &mut ProfileDefinition) -> &mut ProfileSource {
    let ProfileDefinition::Config {
        config: ConfigDefinition::File(file),
    } = definition
    else {
        panic!("the shared profile is a file config")
    };
    &mut file.source
}

fn perform(device: &Device, edit: Edit, name: &str) {
    let uid = ProfileId("pshared".to_owned());
    if matches!(edit, Edit::Content | Edit::ContentAndName) {
        device.put_file(FILE, format!("{name}\n").as_bytes());
    }
    let mut state = device.portable.documents.lock().unwrap();
    state.version += 1;
    match edit {
        Edit::Nothing | Edit::Content => {}
        Edit::Rename | Edit::ContentAndName => {
            state.profiles.items.get_mut(&uid).unwrap().metadata.name = name.to_owned();
        }
        Edit::Delete => {
            state.profiles.items.shift_remove(&uid);
            drop(state);
            let path = device.ports.paths.app_profiles_dir().join(FILE);
            std::fs::remove_file(path).unwrap();
        }
        Edit::Subscribe => {
            let item = state.profiles.items.get_mut(&uid).unwrap();
            *source_mut(&mut item.definition) = ProfileSource::Remote {
                url: "https://example.com/sub".parse().unwrap(),
                option: Default::default(),
                subscription: Default::default(),
                materialized: MaterializedFile {
                    file: ManagedProfilePath::new(FILE).unwrap(),
                    updated_at: None,
                },
            };
        }
    }
}

fn held(device: &Device) -> Option<Held> {
    let state = device.portable.documents.lock().unwrap();
    let item = state.profiles.items.get(&ProfileId("pshared".to_owned()))?;
    let portable = item
        .definition
        .source()
        .is_some_and(|source| !source.is_remote());
    let content = device.read_file(FILE);
    Some(Held {
        name: item.metadata.name.clone(),
        content: portable.then(|| {
            content.map_or("<missing>".into(), |bytes| {
                String::from_utf8(bytes).unwrap()
            })
        }),
    })
}

async fn devices(vault: &MemoryRemoteStore, policy: ConflictPolicy) -> [Device; 2] {
    let publisher = owner_device(vault, "remote");
    let mut device = owner_device(vault, "local");
    device.settings.conflict_policy = policy;
    publisher.add_local_profile(FILE);
    publisher.put_file(FILE, b"base\n");
    publisher.sync(vault).await;
    device.sync(vault).await;
    assert_eq!(held(&device), after(Edit::Nothing, ""));
    [publisher, device]
}

async fn check(
    [local, remote]: [Edit; 2],
    policy: ConflictPolicy,
    side: ConflictChoice,
) -> Result<(), String> {
    let vault = store();
    let [publisher, device] = devices(&vault, policy).await;
    perform(&publisher, remote, "remote");
    perform(&device, local, "local");
    publisher.sync(&vault).await;
    let mut report = device.sync(&vault).await;

    let (expected, decided) = agreed(local, remote, side);
    if policy == ConflictPolicy::Manual && decided {
        // While a conflict is open each device keeps its own side of it, and no
        // cycle writes a commit.
        let open = [
            agreed(local, remote, ConflictChoice::Local).0,
            agreed(local, remote, ConflictChoice::Remote).0,
        ];
        for _ in 0..2 {
            publisher.sync(&vault).await;
            let next = device.sync(&vault).await;
            let now = [held(&device), held(&publisher)];
            if next.conflicts.is_empty() || next.head != report.head || now != open {
                return Err(format!("open: want {open:?}, got {now:?}, {next:?}"));
            }
            report = next;
        }
        let client = device.client(&vault).await;
        let choices = report.conflicts.iter().map(|c| resolution(c, side));
        report = client.resolve_conflicts(choices.collect()).await.unwrap();
    }
    if !report.conflicts.is_empty() {
        return Err(format!("still open: {report:?}"));
    }
    for _ in 0..2 {
        publisher.sync(&vault).await;
        device.sync(&vault).await;
    }
    for (device, own) in [(&publisher, remote), (&device, local)] {
        let report = device.sync(&vault).await;
        let now = held(device);
        // What a subscription downloaded is the device's own and never synced.
        let orphan = now.is_none() && own != Edit::Subscribe && device.read_file(FILE).is_some();
        if now != expected || orphan || report.outcome != Some(SyncOutcome::UpToDate) {
            return Err(format!(
                "want {expected:?}, got {now:?}, orphan {orphan}, {report:?}"
            ));
        }
    }
    Ok(())
}

#[tokio::test]
async fn a_profile_and_its_file_reach_one_outcome_for_every_pair_of_edits() {
    let mut failures = Vec::new();
    for (policy, side) in [
        (ConflictPolicy::Manual, ConflictChoice::Local),
        (ConflictPolicy::Manual, ConflictChoice::Remote),
        (ConflictPolicy::LocalWins, ConflictChoice::Local),
        (ConflictPolicy::RemoteWins, ConflictChoice::Remote),
    ] {
        for local in EDITS {
            for remote in EDITS {
                if let Err(error) = check([local, remote], policy, side).await {
                    failures.push(format!(
                        "{local:?} x {remote:?} {policy:?}/{side:?}: {error}"
                    ));
                }
            }
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

fn move_file(device: &Device, uid: &str, to: &str) {
    let mut state = device.portable.documents.lock().unwrap();
    let item = state
        .profiles
        .items
        .get_mut(&ProfileId(uid.to_owned()))
        .unwrap();
    let file = &mut source_mut(&mut item.definition).materialized_mut().file;
    let dir = device.ports.paths.app_profiles_dir();
    std::fs::rename(dir.join(file.as_str()), dir.join(to)).unwrap();
    *file = ManagedProfilePath::new(to).unwrap();
    state.version += 1;
}

fn assert_profile(device: &Device, uid: &str, file: &str, bytes: &[u8]) {
    let state = device.portable.documents.lock().unwrap();
    state.profiles.validate().unwrap();
    assert_eq!(state.profiles.items.len(), 1);
    let item = &state.profiles.items[&ProfileId(uid.to_owned())];
    let source = item.definition.source().unwrap();
    assert_eq!(source.materialized().file.as_str(), file);
    assert_eq!(device.read_file(file).as_deref(), Some(bytes));
}

#[tokio::test]
async fn a_new_active_profile_publishes_its_file_with_the_first_catalog_entry() {
    for joining in [true, false] {
        let vault = store();
        let peer = owner_device(&vault, "peer");
        peer.sync(&vault).await;
        let device = owner_device(&vault, "local");
        if !joining {
            device.sync(&vault).await;
        }
        device.add_local_profile(FILE);
        device.put_file(FILE, b"local\n");
        device.portable.documents.lock().unwrap().profiles.current =
            Some(ProfileId("pshared".to_owned()));
        let published = device.sync(&vault).await;
        assert!(published.conflicts.is_empty(), "{published:?}");
        let installed = peer.sync(&vault).await;
        assert!(installed.blocked.is_empty(), "{installed:?}");
        assert_profile(&peer, "pshared", FILE, b"local\n");
        assert_eq!(
            device.sync(&vault).await.outcome,
            Some(SyncOutcome::UpToDate)
        );
    }
}

#[tokio::test]
async fn different_profiles_claiming_one_path_settle_as_a_single_choice() {
    for (policy, choice) in [
        (ConflictPolicy::Manual, ConflictChoice::Local),
        (ConflictPolicy::Manual, ConflictChoice::Remote),
        (ConflictPolicy::LocalWins, ConflictChoice::Local),
        (ConflictPolicy::RemoteWins, ConflictChoice::Remote),
    ] {
        for local in [b"local\n".as_slice(), b"remote\n"] {
            let vault = store();
            let publisher = owner_device(&vault, "remote");
            publisher.add_local_profile(FILE);
            publisher.put_file(FILE, b"remote\n");
            publisher.sync(&vault).await;
            let mut device = owner_device(&vault, "local");
            device.settings.conflict_policy = policy;
            device.add_local_profile("other.yaml");
            device.put_file("other.yaml", local);
            move_file(&device, "pother", FILE);
            let mut report = device.sync(&vault).await;
            let reader = owner_device(&vault, "reader");
            if policy == ConflictPolicy::Manual {
                assert_profile(&device, "pother", FILE, local);
                assert_eq!(report.conflicts.len(), 1, "{report:?}");
                assert_eq!(device.sync(&vault).await.conflicts, report.conflicts);
                reader.sync(&vault).await;
                assert_profile(&reader, "pshared", FILE, b"remote\n");
                let client = device.client(&vault).await;
                let decision = resolution(&report.conflicts[0], choice);
                report = client.resolve_conflicts(vec![decision]).await.unwrap();
            }
            assert!(report.conflicts.is_empty(), "{report:?}");
            let (uid, content) = if choice == ConflictChoice::Local {
                ("pother", local)
            } else {
                ("pshared", b"remote\n".as_slice())
            };
            for peer in [&publisher, &reader, &device] {
                let synced = peer.sync(&vault).await;
                assert!(synced.conflicts.is_empty(), "{synced:?}");
                assert_profile(peer, uid, FILE, content);
                assert_eq!(peer.sync(&vault).await.outcome, Some(SyncOutcome::UpToDate));
            }
        }
    }
}

#[tokio::test]
async fn an_unpublished_active_profile_never_gives_its_path_to_the_vault() {
    for policy in [ConflictPolicy::RemoteWins, ConflictPolicy::Manual] {
        let vault = store();
        let publisher = owner_device(&vault, "remote");
        publisher.add_local_profile(FILE);
        publisher.put_file(FILE, b"remote\n");
        publisher.sync(&vault).await;
        let mut device = owner_device(&vault, "local");
        device.settings.conflict_policy = policy;
        device.add_local_profile("other.yaml");
        device.put_file("other.yaml", b"local\n");
        move_file(&device, "pother", FILE);
        device.portable.documents.lock().unwrap().profiles.current =
            Some(ProfileId("pother".to_owned()));
        let mut report = device.sync(&vault).await;
        assert_eq!(report.conflicts.len(), 1, "{policy:?}: {report:?}");
        if policy == ConflictPolicy::Manual {
            let client = device.client(&vault).await;
            let choice = resolution(&report.conflicts[0], ConflictChoice::Remote);
            report = client.resolve_conflicts(vec![choice]).await.unwrap();
            assert_eq!(report.conflicts.len(), 1, "{report:?}");
        }
        assert_profile(&device, "pother", FILE, b"local\n");
    }
}

#[tokio::test]
async fn replacing_a_profile_cannot_take_over_an_edited_or_active_file() {
    for active in [false, true] {
        let vault = store();
        let [publisher, device] = devices(&vault, ConflictPolicy::Manual).await;
        perform(&publisher, Edit::Delete, "remote");
        publisher.add_local_profile("other.yaml");
        publisher.put_file("other.yaml", b"same\n");
        move_file(&publisher, "pother", FILE);
        publisher.sync(&vault).await;
        if active {
            device.portable.documents.lock().unwrap().profiles.current =
                Some(ProfileId("pshared".to_owned()));
        } else {
            device.put_file(FILE, b"same\n");
        }
        let pending = device.sync(&vault).await;
        assert_eq!(pending.conflicts.len(), 1, "{pending:?}");
        if active {
            assert_eq!(pending.conflicts[0].kind, SyncConflictKind::DeleteActive);
        }
        assert_eq!(device.sync(&vault).await.conflicts, pending.conflicts);
        assert_profile(&publisher, "pother", FILE, b"same\n");
        let client = device.client(&vault).await;
        if active {
            // The core runs this profile, so only restoring it is a choice.
            let decision = resolution(&pending.conflicts[0], ConflictChoice::Remote);
            let refused = client.resolve_conflicts(vec![decision]).await.unwrap();
            assert_eq!(refused.conflicts, pending.conflicts);
            assert_profile(&device, "pshared", FILE, b"base\n");
        }
        let decision = resolution(&pending.conflicts[0], ConflictChoice::Local);
        let settled = client.resolve_conflicts(vec![decision]).await.unwrap();
        assert!(settled.conflicts.is_empty(), "{settled:?}");
        publisher.sync(&vault).await;
        let content = if active { b"base\n" } else { b"same\n" };
        assert_profile(&publisher, "pshared", FILE, content);
    }
}

#[tokio::test]
async fn an_old_request_cannot_resolve_the_refreshed_catalog_conflict() {
    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    perform(&local, Edit::Delete, "local");
    perform(&peer, Edit::Rename, "remote");
    peer.sync(&vault).await;
    let client = local.client(&vault).await;
    let shown = client.sync_now().await.unwrap().conflicts.remove(0);
    let old = resolution(&shown, ConflictChoice::Local);
    peer.put_file(FILE, b"later\n");
    peer.sync(&vault).await;
    let refreshed = client.sync_now().await.unwrap().conflicts.remove(0);
    assert!(client.resolve_conflicts(vec![old]).await.is_err());
    assert_ne!(shown.id, refreshed.id);
    let restarted = local.client(&vault).await;
    assert_eq!(
        restarted.conflicts().await.unwrap(),
        vec![refreshed.clone()]
    );
    let choose = resolution(&refreshed, ConflictChoice::Remote);
    let result = restarted.resolve_conflicts(vec![choose]).await.unwrap();
    assert!(result.conflicts.is_empty());
    assert_profile(&local, "pshared", FILE, b"later\n");
}

#[tokio::test]
async fn an_unreadable_member_holds_the_entire_active_path_claim() {
    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    peer.add_local_profile("other.yaml");
    peer.put_file("other.yaml", b"other\n");
    peer.sync(&vault).await;
    local.sync(&vault).await;
    local.portable.documents.lock().unwrap().profiles.current = Some(ProfileId("pshared".into()));
    local.put_file("other.yaml", b"\xff");
    perform(&peer, Edit::Delete, "remote");
    move_file(&peer, "pother", FILE);
    peer.sync(&vault).await;
    let pending = local.sync(&vault).await;
    assert_eq!(pending.outcome, Some(SyncOutcome::Degraded));
    assert!(pending.conflicts.is_empty(), "{pending:?}");
    peer.put_file(FILE, b"later\n");
    peer.sync(&vault).await;
    let pending = local.sync(&vault).await;
    assert!(pending.conflicts.is_empty());
    assert_eq!(local.read_file(FILE).unwrap(), b"base\n");
    assert_eq!(local.read_file("other.yaml").unwrap(), b"\xff");
    local.put_file("other.yaml", b"other\n");
    let repaired = local.sync(&vault).await;
    assert_eq!(repaired.conflicts.len(), 1);
    assert_eq!(repaired.conflicts[0].kind, SyncConflictKind::DeleteActive);
    assert_eq!(repaired.conflicts[0].resolution, None);
    peer.sync(&vault).await;
    assert_profile(&peer, "pother", FILE, b"later\n");
}

#[tokio::test]
async fn restoring_an_active_owner_requires_the_same_competing_file() {
    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    local.portable.documents.lock().unwrap().profiles.current = Some(ProfileId("pshared".into()));
    perform(&peer, Edit::Delete, "remote");
    peer.add_local_profile("other.yaml");
    peer.put_file("other.yaml", b"remote\n");
    move_file(&peer, "pother", FILE);
    peer.sync(&vault).await;
    let client = local.client(&vault).await;
    let shown = client.sync_now().await.unwrap().conflicts.remove(0);
    assert_eq!(shown.kind, SyncConflictKind::DeleteActive);
    peer.put_file(FILE, b"later\n");
    peer.sync(&vault).await;
    let old = resolution(&shown, ConflictChoice::Local);
    let result = client.resolve_conflicts(vec![old]).await.unwrap();
    assert_eq!(result.conflicts.len(), 1);
    assert_eq!(result.conflicts[0].resolution, None);
    peer.sync(&vault).await;
    assert_profile(&peer, "pother", FILE, b"later\n");
    assert_profile(&local, "pshared", FILE, b"base\n");
}

#[tokio::test]
async fn a_catalog_choice_expires_after_an_edit_to_the_file_it_would_delete() {
    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    perform(&local, Edit::Delete, "local");
    perform(&peer, Edit::Rename, "remote");
    peer.sync(&vault).await;
    let pending = local.sync(&vault).await;
    let choice = resolution(&pending.conflicts[0], ConflictChoice::Local);
    peer.put_file(FILE, b"later\n");
    peer.sync(&vault).await;
    let client = local.client(&vault).await;
    let report = client.resolve_conflicts(vec![choice]).await.unwrap();
    peer.sync(&vault).await;
    assert_profile(&peer, "pshared", FILE, b"later\n");
    assert_eq!(report.conflicts.len(), 1);
    assert_eq!(report.conflicts[0].resolution, None);
}

#[tokio::test]
async fn a_skipped_file_cannot_be_published_under_a_new_owner() {
    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    perform(&local, Edit::Delete, "local");
    local.add_local_profile("other.yaml");
    local.put_file("other.yaml", b"\xff");
    move_file(&local, "pother", FILE);
    local.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    let report = local.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Degraded));
    let joining = owner_device(&vault, "joining");
    let joined = joining.client(&vault).await.sync_now().await.unwrap();
    assert!(
        !joined.replan && joined.blocked.is_empty() && joined.conflicts.is_empty(),
        "{report:?} {joined:?}"
    );
    assert_profile(&joining, "pshared", FILE, b"base\n");
    peer.client(&vault).await.sync_now().await.unwrap();
    assert_eq!(peer.theme(), local.theme());
    assert_profile(&peer, "pshared", FILE, b"base\n");
    local.put_file(FILE, b"repaired\n");
    local.sync(&vault).await;
    peer.sync(&vault).await;
    assert_profile(&peer, "pother", FILE, b"repaired\n");
}

#[tokio::test]
async fn an_icon_conflict_does_not_roll_back_a_subscription_after_a_fork() {
    use nyanpasu_contracts::sync::RemoteStore as _;

    let vault = store();
    let icon = LogicalPath::parse("icons/tun.png").unwrap();
    let peer = owner_device(&vault, "peer");
    let local = owner_device(&vault, "local");
    peer.add_local_profile(FILE);
    perform(&peer, Edit::Subscribe, "peer");
    peer.ports.files.write_binary(&icon, b"base").unwrap();
    peer.sync(&vault).await;
    local.sync(&vault).await;
    peer.ports.files.write_binary(&icon, b"theirs").unwrap();
    peer.sync(&vault).await;
    local.ports.files.write_binary(&icon, b"mine").unwrap();
    perform(&local, Edit::Rename, "new name");
    let pending = local.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1);
    let generation = pending.head.unwrap().generation;
    vault
        .delete(&format!("commits/{generation:012}.json"))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    let recovered = local.sync(&vault).await;
    assert!(recovered.diverged);
    assert_eq!(recovered.conflicts, pending.conflicts);
    peer.sync(&vault).await;
    for device in [&local, &peer] {
        assert_eq!(held(device).unwrap().name, "new name");
    }
}

#[tokio::test]
async fn a_move_decision_expires_when_the_destination_changes() {
    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    move_file(&local, "pshared", "moved.yaml");
    peer.put_file(FILE, b"remote\n");
    peer.sync(&vault).await;
    let pending = local.sync(&vault).await;
    // The choice covers both paths, not only the file the peer edited.
    assert_eq!(pending.conflicts[0].unit, "owner");
    let choice = resolution(&pending.conflicts[0], ConflictChoice::Remote);
    local.put_file("moved.yaml", b"later\n");
    let client = local.client(&vault).await;
    let report = client.resolve_conflicts(vec![choice]).await.unwrap();
    assert_profile(&local, "pshared", "moved.yaml", b"later\n");
    assert_eq!(report.conflicts.len(), 1);
    assert_eq!(report.conflicts[0].resolution, None);
    assert_eq!(client.status().await.unwrap().open_conflicts, 1);
}

#[tokio::test]
async fn an_owner_choice_survives_catalog_refusal_even_for_equal_bytes() {
    let vault = store();
    let peer = owner_device(&vault, "remote");
    peer.add_local_profile(FILE);
    peer.put_file(FILE, b"same\n");
    peer.sync(&vault).await;
    let local = owner_device(&vault, "local");
    local.add_local_profile("other.yaml");
    local.put_file("other.yaml", b"same\n");
    move_file(&local, "pother", FILE);
    let pending = local.sync(&vault).await;
    let choice = resolution(&pending.conflicts[0], ConflictChoice::Remote);
    local.portable.script(ApplyOutcome::Refused {
        reason: "refused".into(),
    });
    let client = local.client(&vault).await;
    let report = client.resolve_conflicts(vec![choice]).await.unwrap();
    assert_eq!(report.outcome, Some(SyncOutcome::Degraded));
    assert_profile(&local, "pother", FILE, b"same\n");
    let restarted = local.client(&vault).await;
    assert!(restarted.sync_now().await.unwrap().conflicts.is_empty());
    assert_profile(&local, "pshared", FILE, b"same\n");
}

#[tokio::test]
async fn a_fork_cannot_settle_an_open_path_claim_for_a_subscription() {
    use nyanpasu_contracts::sync::RemoteStore as _;

    let vault = store();
    let local = owner_device(&vault, "local");
    let peer = owner_device(&vault, "remote");
    local.sync(&vault).await;
    peer.sync(&vault).await;
    peer.add_local_profile(FILE);
    perform(&peer, Edit::Subscribe, "remote");
    peer.sync(&vault).await;
    local.add_local_profile("other.yaml");
    local.put_file("other.yaml", b"local\n");
    move_file(&local, "pother", FILE);
    local.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    let pending = local.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1);
    let generation = pending.head.unwrap().generation;
    vault
        .delete(&format!("commits/{generation:012}.json"))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    let recovered = local.sync(&vault).await;
    assert!(recovered.diverged);
    assert_eq!(recovered.conflicts, pending.conflicts);
    assert_profile(&local, "pother", FILE, b"local\n");
    peer.sync(&vault).await;
    assert_eq!(held(&peer), after(Edit::Subscribe, "remote"));
}

/// The device never applied the peer's edit, and could not read its own copy
/// when it published the commit that the fork then lost.
#[tokio::test]
async fn a_fork_does_not_undo_a_held_back_edit_of_an_unreadable_file() {
    use nyanpasu_contracts::sync::RemoteStore as _;

    let vault = store();
    let [peer, local] = devices(&vault, ConflictPolicy::Manual).await;
    perform(&peer, Edit::ContentAndName, "remote");
    peer.sync(&vault).await;
    let reason = "refused".to_owned();
    local.portable.script(ApplyOutcome::Refused { reason });
    local.sync(&vault).await;
    local.put_file(FILE, b"\xff");
    local.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    let lost = local.sync(&vault).await.head.unwrap();
    assert_eq!(lost.device_name, "local");

    vault
        .delete(&format!("commits/{:012}.json", lost.generation))
        .await
        .unwrap();
    super::commit_elsewhere(&vault, |_, _| {}).await;
    local.put_file(FILE, b"base\n");
    let recovered = super::sync_with(&local, &vault, true).await;
    assert!(recovered.diverged);
    peer.sync(&vault).await;
    for device in [&peer, &local] {
        assert_eq!(held(device), after(Edit::ContentAndName, "remote"));
    }
}

#[tokio::test]
async fn a_subscription_reserves_its_path_without_publishing_its_download() {
    let vault = store();
    let publisher = owner_device(&vault, "remote");
    publisher.add_local_profile(FILE);
    perform(&publisher, Edit::Subscribe, "remote");
    publisher.put_file(FILE, b"download\n");
    publisher.sync(&vault).await;
    let device = owner_device(&vault, "local");
    device.add_local_profile("other.yaml");
    device.put_file("other.yaml", b"local\n");
    move_file(&device, "pother", FILE);
    let report = device.sync(&vault).await;
    assert_eq!(report.conflicts.len(), 1, "{report:?}");
    assert_profile(&device, "pother", FILE, b"local\n");
    let reader = owner_device(&vault, "reader");
    reader.sync(&vault).await;
    assert_eq!(held(&reader), after(Edit::Subscribe, "remote"));
    assert_eq!(reader.read_file(FILE), None);
}

#[tokio::test]
async fn moving_a_profile_file_does_not_discard_the_other_devices_edits() {
    for joining in [false, true] {
        for choice in [ConflictChoice::Local, ConflictChoice::Remote] {
            let vault = store();
            let [publisher, device] = if joining {
                ["remote", "local"].map(|name| {
                    let device = owner_device(&vault, name);
                    device.add_local_profile(FILE);
                    device.put_file(FILE, b"base\n");
                    device
                })
            } else {
                devices(&vault, ConflictPolicy::Manual).await
            };
            move_file(&device, "pshared", "moved.yaml");
            publisher.put_file(FILE, b"remote\n");
            publisher.sync(&vault).await;
            let report = device.sync(&vault).await;
            assert_eq!(report.conflicts.len(), 1, "{report:?}");
            assert_profile(&device, "pshared", "moved.yaml", b"base\n");
            publisher.sync(&vault).await;
            assert_profile(&publisher, "pshared", FILE, b"remote\n");
            let client = device.client(&vault).await;
            let decision = resolution(&report.conflicts[0], choice);
            let settled = client.resolve_conflicts(vec![decision]).await.unwrap();
            assert!(settled.conflicts.is_empty(), "{settled:?}");
            let (file, old, content) = if choice == ConflictChoice::Local {
                ("moved.yaml", FILE, b"base\n".as_slice())
            } else {
                (FILE, "moved.yaml", b"remote\n".as_slice())
            };
            for peer in [&publisher, &device] {
                peer.sync(&vault).await;
                assert_profile(peer, "pshared", file, content);
                assert_eq!(peer.read_file(old), None);
                assert_eq!(peer.sync(&vault).await.outcome, Some(SyncOutcome::UpToDate));
            }
        }
    }
}

/// Deleting a profile removes its entry. A file that is merely gone from disk
/// must not take the content away from every other device.
#[tokio::test]
async fn a_file_missing_from_disk_is_restored_while_its_profile_exists() {
    for edited in [false, true] {
        let vault = store();
        let [publisher, device] = devices(&vault, ConflictPolicy::Manual).await;
        std::fs::remove_file(device.ports.paths.app_profiles_dir().join(FILE)).unwrap();
        if edited {
            perform(&publisher, Edit::Content, "remote");
            publisher.sync(&vault).await;
        }
        let report = device.sync(&vault).await;
        assert!(report.conflicts.is_empty(), "{report:?}");
        publisher.sync(&vault).await;
        let edit = if edited { Edit::Content } else { Edit::Nothing };
        assert_eq!(held(&publisher), after(edit, "remote"));
        assert_eq!(held(&device), after(edit, "remote"));
    }
}

async fn head_row(vault: &MemoryRemoteStore, path: &LogicalPath) -> Option<CommitItem> {
    let commits = crate::sync::engine::list_commits(vault).await.unwrap();
    commits[0].items.get(path).cloned()
}

#[tokio::test]
async fn a_file_missing_from_the_vault_is_restored_while_its_profile_exists() {
    let vault = store();
    let path = LogicalPath::parse("profiles/shared.yaml").unwrap();
    let [_publisher, device] = devices(&vault, ConflictPolicy::Manual).await;
    super::commit_elsewhere(&vault, |_, items| {
        items.remove(&path).unwrap();
    })
    .await;
    let report = device.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Synced), "{report:?}");
    let joining = owner_device(&vault, "joining");
    joining.sync(&vault).await;
    for peer in [&device, &joining] {
        assert_eq!(held(peer), after(Edit::Nothing, ""));
    }
}

/// A file no catalog names has no profile to belong to. A device removes the
/// ones it once agreed on, and leaves the others as they are.
#[tokio::test]
async fn a_file_no_profile_names_is_removed_only_by_a_device_that_held_it() {
    let vault = store();
    let path = LogicalPath::parse("profiles/shared.yaml").unwrap();
    let [publisher, device] = devices(&vault, ConflictPolicy::Manual).await;
    perform(&publisher, Edit::Content, "remote");
    publisher.sync(&vault).await;
    let orphan = head_row(&vault, &path).await.unwrap();
    perform(&publisher, Edit::Delete, "remote");
    publisher.sync(&vault).await;
    super::commit_elsewhere(&vault, |_, items| {
        items.insert(path.clone(), orphan.clone());
    })
    .await;

    let joining = owner_device(&vault, "joining");
    joining.sync(&vault).await;
    let idle = joining.sync(&vault).await;
    assert_eq!(idle.outcome, Some(SyncOutcome::UpToDate), "{idle:?}");
    assert_eq!(joining.read_file(FILE), None);
    assert_eq!(head_row(&vault, &path).await, Some(orphan));

    perform(&device, Edit::Delete, "local");
    let removed = device.sync(&vault).await;
    assert!(removed.conflicts.is_empty(), "{removed:?}");
    let row = head_row(&vault, &path).await;
    assert!(!matches!(row, Some(CommitItem::Live(_))), "{row:?}");
}

/// Joining adopts the vault's fields, but this one also replaces a local file.
#[tokio::test]
async fn joining_asks_before_a_subscription_replaces_a_local_file() {
    let vault = store();
    let publisher = owner_device(&vault, "remote");
    publisher.add_local_profile(FILE);
    perform(&publisher, Edit::Subscribe, "remote");
    publisher.sync(&vault).await;
    let device = owner_device(&vault, "local");
    device.add_local_profile(FILE);
    perform(&device, Edit::Content, "local");
    let pending = device.sync(&vault).await;
    assert_eq!(pending.conflicts.len(), 1, "{pending:?}");
    assert_eq!(held(&device), after(Edit::Content, "local"));
    let client = device.client(&vault).await;
    let choice = resolution(&pending.conflicts[0], ConflictChoice::Remote);
    let settled = client.resolve_conflicts(vec![choice]).await.unwrap();
    assert!(settled.conflicts.is_empty(), "{settled:?}");
    assert_eq!(held(&device), after(Edit::Subscribe, "remote"));
}

/// Only an icon follows its tombstone. A profile file follows the catalog, and
/// here the vault has lost the one that deleted the profile.
#[tokio::test]
async fn a_tombstone_does_not_take_the_file_of_a_profile_from_a_joining_device() {
    let vault = store();
    let path = LogicalPath::parse("profiles/shared.yaml").unwrap();
    let [publisher, _device] = devices(&vault, ConflictPolicy::Manual).await;
    perform(&publisher, Edit::Delete, "remote");
    publisher.sync(&vault).await;
    super::commit_elsewhere(&vault, |_, items| {
        items.retain(|path, _| path.as_str() != "app/profiles");
    })
    .await;
    let row = head_row(&vault, &path).await;
    assert!(matches!(row, Some(CommitItem::Deleted(_))), "{row:?}");

    let joining = owner_device(&vault, "joining");
    joining.add_local_profile(FILE);
    joining.put_file(FILE, b"base\n");
    let report = joining.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Synced), "{report:?}");
    assert_eq!(held(&joining), after(Edit::Nothing, ""));
    let row = head_row(&vault, &path).await;
    assert!(matches!(row, Some(CommitItem::Live(_))), "{row:?}");
}

#[tokio::test]
async fn a_refused_catalog_is_tried_again_once_its_content_is_corrected() {
    let vault = store();
    let [publisher, device] = devices(&vault, ConflictPolicy::Manual).await;
    publisher.add_local_profile("other.yaml");
    publisher.put_file("other.yaml", b"invalid\n");
    publisher.portable.documents.lock().unwrap().version += 1;
    publisher.sync(&vault).await;
    let refused = device.sync(&vault).await;
    assert_eq!(refused.outcome, Some(SyncOutcome::Degraded), "{refused:?}");
    // An unchanged candidate is not offered to the core a second time.
    let reason = "asked again".to_owned();
    device.portable.script(ApplyOutcome::Refused { reason });
    assert_eq!(device.sync(&vault).await.blocked, refused.blocked);
    device.portable.take_script().unwrap();
    assert_eq!(device.read_file("other.yaml"), None);

    // The catalog row is the one that was refused; only the file differs.
    publisher.put_file("other.yaml", b"corrected\n");
    publisher.sync(&vault).await;
    let report = device.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Synced), "{report:?}");
    assert_eq!(device.read_file("other.yaml").unwrap(), b"corrected\n");
}

#[tokio::test]
async fn a_refused_first_sync_still_agrees_on_the_profiles_both_sides_hold() {
    let vault = store();
    let publisher = owner_device(&vault, "remote");
    publisher.add_local_profile("other.yaml");
    publisher.put_file("other.yaml", b"other\n");
    publisher.sync(&vault).await;
    let device = owner_device(&vault, "local");
    device.add_local_profile(FILE);
    device.put_file(FILE, b"base\n");
    let reason = "the core rejected the candidate".to_owned();
    device.portable.script(ApplyOutcome::Refused { reason });
    let refused = device.sync(&vault).await;
    assert_eq!(refused.outcome, Some(SyncOutcome::Degraded), "{refused:?}");
    publisher.sync(&vault).await;
    assert_eq!(held(&publisher), after(Edit::Nothing, ""));

    perform(&device, Edit::Delete, "local");
    device.sync(&vault).await;
    publisher.sync(&vault).await;
    assert_eq!([held(&device), held(&publisher)], [None, None]);
}

#[tokio::test]
async fn an_active_profile_the_vault_deleted_stays_whole_until_it_is_restored() {
    for policy in [
        ConflictPolicy::Manual,
        ConflictPolicy::LocalWins,
        ConflictPolicy::RemoteWins,
    ] {
        for local in [
            Edit::Nothing,
            Edit::Content,
            Edit::Rename,
            Edit::ContentAndName,
        ] {
            let vault = store();
            let [publisher, device] = devices(&vault, policy).await;
            device.portable.documents.lock().unwrap().profiles.current =
                Some(ProfileId("pshared".to_owned()));
            perform(&publisher, Edit::Delete, "remote");
            perform(&device, local, "local");
            publisher.sync(&vault).await;
            let mut report = device.sync(&vault).await;
            // The peer never sees a file without a profile, so it has nothing to
            // delete and the two devices do not answer each other's commits.
            for _ in 0..2 {
                assert_eq!(publisher.sync(&vault).await.head, report.head);
                report = device.sync(&vault).await;
                assert_eq!(report.conflicts.len(), 1, "{report:?}");
                assert_eq!(report.conflicts[0].kind, SyncConflictKind::DeleteActive);
                assert_eq!(held(&device), after(local, "local"));
                assert_eq!(publisher.read_file(FILE), None);
            }

            let client = device.client(&vault).await;
            let choice = resolution(&report.conflicts[0], ConflictChoice::Local);
            let settled = client.resolve_conflicts(vec![choice]).await.unwrap();
            assert!(settled.conflicts.is_empty(), "{settled:?}");
            publisher.sync(&vault).await;
            assert_eq!(held(&publisher), after(local, "local"));
        }
    }
}

#[tokio::test]
async fn an_active_profile_that_becomes_a_subscription_keeps_its_content() {
    let vault = store();
    let [publisher, device] = devices(&vault, ConflictPolicy::Manual).await;
    device.portable.documents.lock().unwrap().profiles.current =
        Some(ProfileId("pshared".to_owned()));
    perform(&publisher, Edit::Subscribe, "remote");
    publisher.sync(&vault).await;
    let report = device.sync(&vault).await;
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(held(&device), after(Edit::Subscribe, "remote"));
    // The core runs this profile, and nothing has downloaded it yet.
    assert_eq!(device.read_file(FILE).unwrap(), b"base\n");
}
