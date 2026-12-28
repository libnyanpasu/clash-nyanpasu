//! Profiles source checks precede resource preparation and document publication.

use std::{
    collections::BTreeMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use camino::Utf8PathBuf;
use nyanpasu_config::{
    profile::{ProfileId, Profiles},
    sync::ObjectId,
};
use nyanpasu_contracts::profiles::{
    error::ProfileFileError,
    ports::{MockProfileMaterializationPort, ProfileMaterializationPort},
};
use nyanpasu_profile_io::fs_service::ProfileFileService;
use nyanpasu_runtime_values::{
    mutation::{CommitAborted, ConfigDomain},
    profiles::{MaterializationOperation, ProfilesError},
    runtime_error::RuntimeError,
};
use nyanpasu_state_engine::{StateSnapshot, Version};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::{
    client::{
        StateChanged, UiEventSink,
        profiles::{self as client_profiles, ProfilesClient},
        test_support::profiles,
    },
    state::mutation::{
        MutationCoordinator,
        ports::{RuntimeCandidate, RuntimeGate},
    },
    sync::ports::ProfileFiles,
};

fn assert_no_prepared_files(directory: &std::path::Path) {
    let mut count = 0;
    let mut pending = vec![directory.join("profiles/.profile-materialization-v1")];
    while let Some(path) = pending.pop() {
        if !path.exists() {
            continue;
        }
        for entry in std::fs::read_dir(path).unwrap() {
            let entry = entry.unwrap();
            if entry.file_type().unwrap().is_dir() {
                pending.push(entry.path());
            } else {
                count += 1;
            }
        }
    }
    assert_eq!(count, 0);
}

#[derive(Debug, PartialEq, Eq)]
enum Event {
    Check(BTreeMap<String, String>),
    Effects(Vec<ProfileId>),
    Committed(ConfigDomain, Version),
}

struct Gate {
    reject: AtomicBool,
    events: Mutex<Vec<Event>>,
    snapshot: StateSnapshot<Profiles>,
    document: Utf8PathBuf,
    expected_committed_files: Mutex<BTreeMap<String, String>>,
}

impl Gate {
    fn record(&self, event: Event) {
        self.events.lock().unwrap().push(event);
    }
}

#[async_trait::async_trait]
impl RuntimeGate for Gate {
    async fn check(
        &self,
        candidate: RuntimeCandidate,
    ) -> Result<crate::state::mutation::ports::CheckPass, Arc<RuntimeError>> {
        let crate::state::mutation::DomainChange::Profiles {
            candidate: next, ..
        } = &candidate.change
        else {
            panic!("profile check carries its candidate document")
        };
        let committed = self.snapshot.load();
        assert_eq!(
            committed.state.revision() + 1,
            next.revision(),
            "check precedes publication"
        );
        let document = std::fs::read_to_string(&self.document).unwrap();
        assert!(
            document.contains(&format!("revision: {}", committed.state.revision())),
            "check precedes document persistence"
        );
        assert_no_prepared_files(self.document.parent().unwrap().as_std_path());
        self.record(Event::Check(candidate.staged));
        if self.reject.load(Ordering::SeqCst) {
            Err(Arc::new(RuntimeError::CoreRejectedConfig {
                core_kind: Some(nyanpasu_core_manager::CoreErrorKind::ConfigCheckFailed),
                message: "invalid candidate".into(),
                candidate_snapshot_id: None,
            }))
        } else {
            Ok(Default::default())
        }
    }
    fn committed(&self, domain: ConfigDomain, version: Version) {
        assert_eq!(domain, ConfigDomain::Profiles);
        let snapshot = self.snapshot.load();
        assert_eq!(snapshot.version, version);
        let document = std::fs::read_to_string(&self.document).unwrap();
        assert!(document.contains(&format!("revision: {}", snapshot.state.revision())));
        for (name, expected) in self.expected_committed_files.lock().unwrap().iter() {
            let path = self.document.parent().unwrap().join("profiles").join(name);
            assert_eq!(&std::fs::read_to_string(path).unwrap(), expected);
        }
        self.record(Event::Committed(domain, version));
    }
}

impl UiEventSink for Gate {
    fn state_changed(&self, state: StateChanged) {
        let StateChanged::Profiles { files } = state else {
            panic!("a profile source must not publish {state:?}");
        };
        self.record(Event::Effects(files));
    }
}

async fn fixture() -> (ProfilesClient, Arc<Gate>, tempfile::TempDir) {
    fixture_with(|fs| fs).await
}

async fn fixture_with(
    materialization: impl FnOnce(Arc<ProfileFileService>) -> Arc<dyn ProfileMaterializationPort>,
) -> (ProfilesClient, Arc<Gate>, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let fs = Arc::new(ProfileFileService::new(
        crate::utils::test_support::test_paths(dir.path(), dir.path().join("data")),
    ));
    let coordinator = MutationCoordinator::pending();
    let document = Utf8PathBuf::from_path_buf(dir.path().join("profiles.yaml")).unwrap();
    let client = ProfilesClient::new(
        coordinator.clone(),
        document.clone(),
        fs.clone(),
        Arc::new(profiles::ok_fetch("proxies: []\n# refreshed\n")),
        materialization(fs),
        CancellationToken::new(),
        &TaskTracker::new(),
    )
    .await
    .unwrap();
    let gate = Arc::new(Gate {
        reject: AtomicBool::new(false),
        events: Mutex::default(),
        snapshot: client.snapshot_handle(),
        document,
        expected_committed_files: Mutex::default(),
    });
    client_profiles::connect_profile_observer(coordinator, gate.clone());
    let mut initial = Profiles::default();
    initial.append_item(profiles::file_config_item("selected"));
    initial.append_item(profiles::file_config_item("spare"));
    initial.append_item(profiles::remote_config_item("remote"));
    client.replace(initial).await.unwrap();
    for id in ["selected", "spare", "remote"] {
        std::fs::write(
            dir.path().join("profiles").join(format!("{id}.yaml")),
            "proxies: []\n",
        )
        .unwrap();
    }
    gate.events.lock().unwrap().clear();
    (client, gate, dir)
}

#[tokio::test]
async fn rejected_file_check_receives_new_bytes_and_leaves_no_artifacts() {
    let (client, gate, dir) = fixture().await;
    client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    gate.reject.store(true, Ordering::SeqCst);
    gate.events.lock().unwrap().clear();
    let document = std::fs::read(dir.path().join("profiles.yaml")).unwrap();
    let error = client
        .save_file(ProfileId("selected".into()), "proxies: []\n# new\n".into())
        .await
        .unwrap_err();
    assert!(matches!(
        error,
        ProfilesError::Commit {
            source: CommitAborted::RuntimeRefused { .. },
            ..
        }
    ));
    assert_eq!(
        *gate.events.lock().unwrap(),
        [Event::Check(BTreeMap::from([(
            "selected.yaml".into(),
            "proxies: []\n# new\n".into(),
        )]))]
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/selected.yaml")).unwrap(),
        "proxies: []\n"
    );
    assert_eq!(
        std::fs::read(dir.path().join("profiles.yaml")).unwrap(),
        document
    );
    assert_no_prepared_files(dir.path());
}

#[tokio::test]
async fn saving_outside_the_closure_skips_checks() {
    let (client, gate, dir) = fixture().await;
    client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    gate.reject.store(true, Ordering::SeqCst);
    gate.events.lock().unwrap().clear();
    let report = client
        .save_file(ProfileId("spare".into()), "proxies: []\n# spare\n".into())
        .await
        .unwrap();
    assert!(!report.reaches_runtime);
    assert_eq!(
        *gate.events.lock().unwrap(),
        [Event::Effects(vec![ProfileId("spare".into())])]
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/spare.yaml")).unwrap(),
        "proxies: []\n# spare\n"
    );
}

#[tokio::test]
async fn activation_checks_before_publishing_and_notifying() {
    let (client, gate, _dir) = fixture().await;
    let report = client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    assert!(report.reaches_runtime);
    assert_eq!(
        client.snapshot().current,
        Some(ProfileId("selected".into()))
    );
    assert_eq!(client.snapshot().revision(), report.snapshot.revision());
    assert_eq!(report.receipt.source_version, *report.version.as_ref());
    assert_eq!(
        *gate.events.lock().unwrap(),
        [
            Event::Check(BTreeMap::new()),
            Event::Effects(vec![ProfileId("selected".into())]),
            Event::Committed(ConfigDomain::Profiles, report.version),
        ]
    );
}

#[tokio::test]
async fn subscription_check_rejection_is_recorded_at_its_source() {
    let (client, gate, dir) = fixture().await;
    client
        .set_current(Some(ProfileId("remote".into())))
        .await
        .unwrap();
    gate.reject.store(true, Ordering::SeqCst);
    let document = std::fs::read(dir.path().join("profiles.yaml")).unwrap();
    assert!(matches!(
        client.refresh(ProfileId("remote".into()), None).await,
        Err(ProfilesError::Commit {
            source: CommitAborted::RuntimeRefused { .. },
            ..
        })
    ));
    assert_eq!(
        std::fs::read(dir.path().join("profiles.yaml")).unwrap(),
        document
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/remote.yaml")).unwrap(),
        "proxies: []\n"
    );
    assert!(
        matches!(&client.sources().entries.iter().find(|entry| entry.profile.0 == "remote").unwrap().outcome, nyanpasu_runtime_values::configuration::SourceOutcome::Rejected { message, .. } if message.contains("invalid candidate"))
    );
}

/// The real file service, except that the second call of `failing` is refused.
/// A failed preparation must not reach any other step.
fn second_call_fails(
    fs: Arc<ProfileFileService>,
    failing: MaterializationOperation,
) -> Arc<dyn ProfileMaterializationPort> {
    let refuse = move |operation, calls: &mut u32| {
        *calls += 1;
        if operation == failing && *calls == 2 {
            return Err(ProfileFileError::mock("disk full"));
        }
        Ok(())
    };
    let mut port = MockProfileMaterializationPort::new();
    let inner = fs.clone();
    port.expect_reconcile()
        .returning(move |profiles| inner.reconcile(profiles));
    let (inner, mut calls) = (fs.clone(), 0);
    port.expect_prepare_file_first()
        .returning(move |path, resource, revision| {
            refuse(MaterializationOperation::PrepareFileFirst, &mut calls)?;
            inner.prepare_file_first(path, resource, revision)
        });
    let inner = fs.clone();
    port.expect_compensate()
        .returning(move |prepared| inner.compensate(prepared));
    let (inner, mut calls) = (fs.clone(), 0);
    port.expect_prepare_cleanup()
        .returning(move |path, revision| {
            refuse(MaterializationOperation::PrepareCleanup, &mut calls)?;
            inner.prepare_cleanup(path, revision)
        });
    port.expect_cancel_cleanup()
        .returning(move |cleanup| fs.cancel_cleanup(cleanup));
    Arc::new(port)
}

#[tokio::test]
async fn a_failed_preparation_undoes_the_steps_before_it() {
    for failing in [
        MaterializationOperation::PrepareFileFirst,
        MaterializationOperation::PrepareCleanup,
    ] {
        let (client, _gate, dir) = fixture_with(|fs| second_call_fails(fs, failing)).await;
        let version = client.version();
        // Two leftover files are replaced and two managed files are removed.
        let mut next = client.snapshot().as_ref().clone();
        let mut files = ProfileFiles::default();
        for id in ["selected", "spare"] {
            next.items.shift_remove(&ProfileId(id.into()));
            let scanned = ObjectId::of(b"proxies: []\n");
            files.scanned.insert(format!("{id}.yaml"), scanned);
        }
        let file = |id: &str| dir.path().join(format!("profiles/{id}.yaml"));
        for id in ["first", "second"] {
            next.append_item(profiles::file_config_item(id));
            std::fs::write(file(id), "proxies: []\n").unwrap();
            let arriving = "proxies: []\n# new\n".to_owned();
            files.arriving.insert(format!("{id}.yaml"), arriving);
        }

        let error = client
            .replace_for(next, Some(version), files, Default::default())
            .await
            .unwrap_err();
        assert!(
            matches!(&error, ProfilesError::Materialization { operation, .. } if *operation == failing),
            "{error:?}"
        );
        assert_eq!(client.version(), version);
        for id in ["selected", "spare", "first", "second"] {
            assert_eq!(std::fs::read(file(id)).unwrap(), b"proxies: []\n");
        }
        assert_no_prepared_files(dir.path());
    }
}

#[cfg(unix)]
#[tokio::test]
async fn an_external_link_is_read_only_for_the_current_profile() {
    use nyanpasu_config::profile::ExternalMode;

    let (client, gate, dir) = fixture().await;
    client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    let link = |id: &str, target: &str| {
        let target = profiles::external_path(&dir.path().join(target));
        let item = profiles::external_item(id, ExternalMode::Symlink, target);
        client.replace_definition(item.uid, item.definition)
    };

    // The check of the current profile covers the content behind the link.
    std::fs::write(dir.path().join("target.yaml"), "proxies: []\n# linked\n").unwrap();
    gate.events.lock().unwrap().clear();
    let report = link("selected", "target.yaml").await.unwrap();
    let staged = BTreeMap::from([("selected.yaml".into(), "proxies: []\n# linked\n".into())]);
    assert_eq!(
        *gate.events.lock().unwrap(),
        [
            Event::Check(staged),
            Event::Effects(vec![ProfileId("selected".into())]),
            Event::Committed(ConfigDomain::Profiles, report.version),
        ]
    );
    // A profile that does not run may name a target that is not there yet.
    link("spare", "missing.yaml").await.unwrap();
}

#[tokio::test]
async fn synced_file_checks_active_closure_before_writing_and_skips_outside_closure() {
    use nyanpasu_config::profile::ManagedProfilePath;

    use crate::sync::ports::ApplyOutcome;

    let (client, gate, dir) = fixture().await;
    client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    gate.reject.store(true, Ordering::SeqCst);
    gate.events.lock().unwrap().clear();
    let document_before = std::fs::read(dir.path().join("profiles.yaml")).unwrap();

    let refused = client
        .apply_synced_file(
            ManagedProfilePath::new("selected.yaml").unwrap(),
            Some("selected".into()),
            Some(Some(b"proxies: []\n".to_vec())),
            Some("proxies: []\n# bad\n".into()),
            Default::default(),
        )
        .await
        .unwrap();
    assert!(
        matches!(refused, ApplyOutcome::Refused { .. }),
        "{refused:?}"
    );
    assert_eq!(
        *gate.events.lock().unwrap(),
        [Event::Check(BTreeMap::from([(
            "selected.yaml".into(),
            "proxies: []\n# bad\n".into(),
        )]))]
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/selected.yaml")).unwrap(),
        "proxies: []\n"
    );
    assert_eq!(
        std::fs::read(dir.path().join("profiles.yaml")).unwrap(),
        document_before
    );
    assert_no_prepared_files(dir.path());

    // Outside the active closure, synced file writes skip RuntimeGate::check.
    gate.events.lock().unwrap().clear();
    let spare_outcome = client
        .apply_synced_file(
            ManagedProfilePath::new("spare.yaml").unwrap(),
            Some("selected".into()),
            Some(Some(b"proxies: []\n".to_vec())),
            Some("proxies: []\n# spare\n".into()),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(spare_outcome, ApplyOutcome::Committed { deferred: false });
    assert_eq!(
        *gate.events.lock().unwrap(),
        [Event::Effects(vec![ProfileId("spare".into())])]
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/spare.yaml")).unwrap(),
        "proxies: []\n# spare\n"
    );

    // Passing RuntimeGate on the active profile promotes the file and notifies runtime.
    gate.reject.store(false, Ordering::SeqCst);
    gate.events.lock().unwrap().clear();
    let committed = client
        .apply_synced_file(
            ManagedProfilePath::new("selected.yaml").unwrap(),
            Some("selected".into()),
            Some(Some(b"proxies: []\n".to_vec())),
            Some("proxies: []\n# good\n".into()),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(committed, ApplyOutcome::Committed { deferred: false });
    let version = client.version();
    assert_eq!(
        *gate.events.lock().unwrap(),
        [
            Event::Check(BTreeMap::from([(
                "selected.yaml".into(),
                "proxies: []\n# good\n".into(),
            )])),
            Event::Effects(vec![ProfileId("selected".into())]),
            Event::Committed(ConfigDomain::Profiles, version),
        ]
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/selected.yaml")).unwrap(),
        "proxies: []\n# good\n"
    );

    // Re-applying identical content is an idempotent no-op.
    gate.events.lock().unwrap().clear();
    let noop = client
        .apply_synced_file(
            ManagedProfilePath::new("selected.yaml").unwrap(),
            Some("selected".into()),
            Some(Some(b"proxies: []\n".to_vec())),
            Some("proxies: []\n# good\n".into()),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(noop, ApplyOutcome::Committed { deferred: false });
    assert!(gate.events.lock().unwrap().is_empty());
    assert_eq!(client.version(), version);
}

#[tokio::test]
async fn arriving_synced_files_promote_atomically_and_refuse_missing_content() {
    let (client, _gate, dir) = fixture().await;
    let version = client.version();
    let mut next = client.snapshot().as_ref().clone();
    next.append_item(profiles::file_config_item("arrived"));

    let missing = client
        .replace_for(
            next.clone(),
            Some(version),
            ProfileFiles::default(),
            Default::default(),
        )
        .await
        .unwrap_err();
    assert!(
        matches!(missing, ProfilesError::ProfileFileMissing { ref uid, .. } if uid.0 == "arrived"),
        "{missing:?}"
    );
    assert_eq!(client.version(), version);
    assert!(!dir.path().join("profiles/arrived.yaml").exists());

    let mut files = ProfileFiles::default();
    for id in ["selected", "spare"] {
        files
            .scanned
            .insert(format!("{id}.yaml"), ObjectId::of(b"proxies: []\n"));
    }
    files
        .arriving
        .insert("arrived.yaml".into(), "proxies: []\n# arrived\n".into());
    client
        .replace_for(next, Some(version), files, Default::default())
        .await
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.path().join("profiles/arrived.yaml")).unwrap(),
        "proxies: []\n# arrived\n"
    );
    assert_no_prepared_files(dir.path());
}

fn retained_update(client: &ProfilesClient) -> (Profiles, ProfileFiles) {
    let mut next = client.snapshot().as_ref().clone();
    next.items[&ProfileId("selected".into())].metadata.name = "Updated name".into();
    let files = ProfileFiles {
        scanned: BTreeMap::from([("selected.yaml".into(), ObjectId::of(b"proxies: []\n"))]),
        arriving: BTreeMap::from([("selected.yaml".into(), "proxies: []\n# updated\n".into())]),
    };
    (next, files)
}

#[tokio::test]
async fn retained_synced_bytes_are_visible_at_catalog_notification() {
    let (client, gate, dir) = fixture().await;
    client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    gate.events.lock().unwrap().clear();
    let (next, files) = retained_update(&client);
    *gate.expected_committed_files.lock().unwrap() = files.arriving.clone();
    let report = client
        .replace_for(next, Some(client.version()), files, Default::default())
        .await
        .unwrap();

    assert_eq!(
        *gate.events.lock().unwrap(),
        [
            Event::Check(BTreeMap::from([(
                "selected.yaml".into(),
                "proxies: []\n# updated\n".into()
            )])),
            Event::Effects(vec![ProfileId("selected".into())]),
            Event::Committed(ConfigDomain::Profiles, report.version),
        ]
    );
    assert!(
        std::fs::read_to_string(&gate.document)
            .unwrap()
            .contains("Updated name")
    );
    assert_eq!(
        report.synced_files,
        std::collections::BTreeSet::from(["selected.yaml".to_owned()])
    );
    assert_no_prepared_files(dir.path());
}

#[tokio::test]
async fn retained_synced_update_does_not_overwrite_a_post_scan_edit() {
    let (client, gate, dir) = fixture().await;
    let version = client.version();
    let before = std::fs::read(&gate.document).unwrap();
    let (next, files) = retained_update(&client);
    let path = dir.path().join("profiles/selected.yaml");
    let edited = b"proxies: []\n# local edit\n";
    std::fs::write(&path, edited).unwrap();

    let error = client
        .replace_for(next, Some(version), files, Default::default())
        .await
        .unwrap_err();
    assert!(matches!(error, ProfilesError::VersionConflict { .. }));
    assert_eq!(client.version(), version);
    assert_eq!(std::fs::read(&gate.document).unwrap(), before);
    assert_eq!(std::fs::read(path).unwrap(), edited);
    assert_no_prepared_files(dir.path());
}

#[tokio::test]
async fn retained_synced_update_leaves_the_previous_pair_if_preparation_fails() {
    let (client, gate, dir) =
        fixture_with(|fs| second_call_fails(fs, MaterializationOperation::PrepareFileFirst)).await;
    client
        .set_current(Some(ProfileId("selected".into())))
        .await
        .unwrap();
    gate.events.lock().unwrap().clear();
    let version = client.version();
    let before = std::fs::read(&gate.document).unwrap();
    let (next, mut files) = retained_update(&client);
    files
        .scanned
        .insert("spare.yaml".into(), ObjectId::of(b"proxies: []\n"));
    files
        .arriving
        .insert("spare.yaml".into(), "proxies: []\n# spare\n".into());
    let staged = files.arriving.clone();
    let error = client
        .replace_for(next, Some(version), files, Default::default())
        .await
        .unwrap_err();

    assert!(
        matches!(
            error,
            ProfilesError::Materialization {
                operation: MaterializationOperation::PrepareFileFirst,
                ..
            }
        ),
        "{error:?}"
    );
    assert_eq!(*gate.events.lock().unwrap(), [Event::Check(staged)]);
    assert_eq!(client.version(), version);
    assert_eq!(std::fs::read(&gate.document).unwrap(), before);
    for name in ["selected.yaml", "spare.yaml"] {
        assert_eq!(
            std::fs::read(dir.path().join("profiles").join(name)).unwrap(),
            b"proxies: []\n"
        );
    }
    assert_no_prepared_files(dir.path());
}

#[cfg(unix)]
#[tokio::test]
async fn departing_external_symlink_unlinks_managed_link_without_touching_target() {
    use nyanpasu_config::profile::ExternalMode;

    let (client, _gate, dir) = fixture().await;
    let target = dir.path().join("external-live.yaml");
    std::fs::write(&target, "proxies: []\n# external\n").unwrap();
    let missing = dir.path().join("external-missing.yaml");

    for (id, ext_path) in [("selected", &target), ("spare", &missing)] {
        let item =
            profiles::external_item(id, ExternalMode::Symlink, profiles::external_path(ext_path));
        client
            .replace_definition(item.uid, item.definition)
            .await
            .unwrap();
    }
    assert!(
        dir.path()
            .join("profiles/selected.yaml")
            .symlink_metadata()
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert!(
        dir.path()
            .join("profiles/spare.yaml")
            .symlink_metadata()
            .unwrap()
            .file_type()
            .is_symlink()
    );

    let version = client.version();
    let mut next = client.snapshot().as_ref().clone();
    next.items.shift_remove(&ProfileId("selected".into()));
    next.items.shift_remove(&ProfileId("spare".into()));
    let mut files = ProfileFiles::default();
    files.scanned.insert(
        "selected.yaml".into(),
        ObjectId::of(b"proxies: []\n# external\n"),
    );

    client
        .replace_for(next, Some(version), files, Default::default())
        .await
        .unwrap();

    assert!(
        dir.path()
            .join("profiles/selected.yaml")
            .symlink_metadata()
            .is_err()
    );
    assert!(
        dir.path()
            .join("profiles/spare.yaml")
            .symlink_metadata()
            .is_err()
    );
    assert_eq!(
        std::fs::read_to_string(&target).unwrap(),
        "proxies: []\n# external\n",
        "external target file must not be deleted or modified"
    );
    assert!(!missing.exists());
}
