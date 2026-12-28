//! Build capture cannot observe a promoted file before its document commits or recovers.

use std::sync::{Arc, Mutex};

use futures_util::FutureExt as _;
use nyanpasu_config::profile::{ManagedProfilePath, ProfileId, Profiles};
use nyanpasu_contracts::profiles::ports::{
    MockProfileMaterializationPort, MockSubscriptionFetcher, ProfileDegradationCode,
    ProfileMaterializationPort,
};
use nyanpasu_profile_io::fs_service::ProfileFileService;
use nyanpasu_runtime_values::{mutation::CommitAborted, profiles::ProfilesError};
use nyanpasu_state_engine::ReplaceIfVersionError;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::super::preparation::RuntimePreparation;
use crate::{
    client::{
        SessionPortResolver,
        application::ApplicationClient,
        clash_config::ClashConfigClient,
        profiles::ProfilesClient,
        runtime::RuntimePaths,
        test_support::{profiles, runtime_build::TestRuntimeBuildPort},
    },
    state::{
        mutation::{MutationCoordinator, ProfileRecoveryRequired},
        profiles::{ProfilesActorMessage, actor::ApplySyncedFileRequest},
    },
};

enum DocumentWrite {
    Commit,
    Fail,
    FailRecovery { restart: bool },
}

async fn capture_during_document_write(outcome: DocumentWrite) {
    let fails = !matches!(outcome, DocumentWrite::Commit);
    let fail_recovery = matches!(outcome, DocumentWrite::FailRecovery { .. });
    let dir = tempfile::tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(dir.path(), dir.path().join("data"));
    let catalog_dir = camino::Utf8Path::from_path(dir.path())
        .unwrap()
        .join("catalog");
    std::fs::create_dir(&catalog_dir).unwrap();
    let document = catalog_dir.join("profiles.yaml");
    let file = paths.app_profiles_dir().join("selected.yaml");
    let fs = Arc::new(ProfileFileService::new(paths.clone()));
    let (entered, entered_rx) = tokio::sync::oneshot::channel();
    let entered = Mutex::new(Some(entered));
    let (release, released) = std::sync::mpsc::channel();
    let released = Mutex::new(released);
    let mut materialization = MockProfileMaterializationPort::new();
    let (replay, mut replays) = tokio::sync::mpsc::unbounded_channel();
    let port = fs.clone();
    materialization
        .expect_reconcile()
        .returning(move |snapshot| {
            let report = port.reconcile(snapshot)?;
            let _ = replay.send(report.clone());
            Ok(report)
        });
    let port = fs.clone();
    materialization
        .expect_prepare_file_first()
        .returning(move |path, resource, revision| {
            port.prepare_file_first(path, resource, revision)
        });
    let port = fs.clone();
    let staging = paths
        .app_profiles_dir()
        .join(".profile-materialization-v1/staging/files");
    materialization.expect_promote().returning(move |prepared| {
        port.promote(prepared)?;
        let fault = fail_recovery.then(|| {
            // A simulated local filesystem fault makes the real restore fail.
            let path = staging.join(format!("{}.restore", prepared.operation_id()));
            std::fs::create_dir(&path).unwrap();
            path
        });
        entered.lock().unwrap().take().unwrap().send(fault).unwrap();
        // The local write has published bytes; its document write is the next step.
        released.lock().unwrap().recv().unwrap();
        Ok(())
    });
    let port = fs.clone();
    materialization
        .expect_compensate()
        .returning(move |prepared| port.compensate(prepared));
    let port = fs.clone();
    materialization
        .expect_complete()
        .returning(move |prepared| port.complete(prepared));
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let materialization = Arc::new(materialization);
    let mut client = ProfilesClient::new(
        MutationCoordinator::isolated(),
        document.clone(),
        fs.clone(),
        Arc::new(MockSubscriptionFetcher::new()),
        materialization.clone(),
        shutdown.clone(),
        &tasks,
    )
    .await
    .unwrap();
    assert!(replays.try_recv().unwrap().degradations.is_empty());
    let mut initial = Profiles::default();
    initial.append_item(profiles::file_config_item("selected"));
    initial.current = Some(ProfileId("selected".into()));
    client.replace(initial).await.unwrap();
    std::fs::write(&file, "proxies: []\n# old\n").unwrap();
    let untracked = paths.app_profiles_dir().join("untracked.yaml");
    std::fs::write(&untracked, "proxies: []\n").unwrap();
    let old_document = std::fs::read(&document).unwrap();
    let before = client.snapshot();
    let before_version = client.snapshot_handle().load().version;
    let application = ApplicationClient::new(
        MutationCoordinator::isolated(),
        nyanpasu_config::application::ReleaseChannel::Stable,
        paths.application_config_path(),
        shutdown.clone(),
        &tasks,
    )
    .await
    .unwrap();
    let clash = ClashConfigClient::new(
        MutationCoordinator::isolated(),
        paths.clash_config_path(),
        shutdown.clone(),
        &tasks,
    )
    .await
    .unwrap();
    let preparation = RuntimePreparation::new(
        client.content_reader(),
        Arc::new(TestRuntimeBuildPort::from_directory(
            paths.app_profiles_dir().into_std_path_buf(),
            RuntimePaths::from_resolver(&paths),
        )),
        Arc::new(SessionPortResolver::default()),
    );
    let write = tokio::spawn({
        let client = client.clone();
        async move {
            client
                .save_file(ProfileId("selected".into()), "proxies: []\n# new\n".into())
                .await
        }
    });
    let fault = entered_rx.await.unwrap();
    assert_eq!(
        std::fs::read_to_string(&file).unwrap(),
        "proxies: []\n# new\n"
    );
    assert_eq!(client.snapshot().revision(), before.revision());
    let saved_catalog = catalog_dir.with_extension("saved");
    if fails {
        // Prevent allocating the staged document before any rename can run.
        std::fs::rename(&catalog_dir, &saved_catalog).unwrap();
    }
    let mut capture = Box::pin(
        preparation.capture_committed_inputs(application.snapshot().state, clash.snapshot().state),
    );
    assert!(
        capture.as_mut().now_or_never().is_none(),
        "capture must wait for document publication or compensation"
    );
    release.send(()).unwrap();
    let result = write.await.unwrap();
    let captured = capture.await;
    if let Some(fault) = fault {
        let Err(ProfilesError::Commit {
            source: CommitAborted::RecoverAfterWriteFailure { source, .. },
            ..
        }) = result
        else {
            panic!("expected the original rollback failure");
        };
        assert!(matches!(
            source.downcast_ref::<ReplaceIfVersionError>(),
            Some(ReplaceIfVersionError::ResourceRecovery { .. })
        ));
        assert!(matches!(
            captured,
            Err(nyanpasu_runtime_values::runtime_error::RuntimeError::CheckUnavailable { .. })
        ));
        let report = tokio::time::timeout(std::time::Duration::from_secs(5), replays.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(report.compensated, 0);
        assert!(
            report
                .degradations
                .iter()
                .any(|failure| failure.message.contains(".restore"))
        );
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "proxies: []\n# new\n"
        );
        assert_profile_recovery_required(&client).await;
        std::fs::rename(saved_catalog, &catalog_dir).unwrap();

        let restart_shutdown = CancellationToken::new();
        let restart_tasks = TaskTracker::new();
        if matches!(outcome, DocumentWrite::FailRecovery { restart: true }) {
            shutdown.cancel();
            tasks.close();
            tasks.wait().await;
            client = ProfilesClient::new(
                MutationCoordinator::isolated(),
                document.clone(),
                fs.clone(),
                Arc::new(MockSubscriptionFetcher::new()),
                materialization,
                restart_shutdown.clone(),
                &restart_tasks,
            )
            .await
            .unwrap();
            assert!(!replays.try_recv().unwrap().degradations.is_empty());
            assert_profile_recovery_required(&client).await;
        }
        // A failed deletion of a retired path can coexist with successful rollback.
        let retired = ManagedProfilePath::new("retired.yaml").unwrap();
        let retired_path = paths.app_profiles_dir().join(retired.as_str());
        std::fs::write(&retired_path, "retired: true\n").unwrap();
        fs.prepare_cleanup(&retired, before.revision()).unwrap();
        std::fs::remove_file(&retired_path).unwrap();
        std::fs::create_dir(&retired_path).unwrap();

        std::fs::remove_dir(fault).unwrap();
        profiles::cast(&client, ProfilesActorMessage::ReconcileMaterializations);
        let report = tokio::time::timeout(std::time::Duration::from_secs(5), replays.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(report.compensated, 1);
        assert_eq!(report.degradations.len(), 1);
        assert_eq!(
            report.degradations[0].code,
            ProfileDegradationCode::CleanupDeferred
        );
        // This reply is queued behind replay and its fence update.
        assert!(
            client
                .set_current_if_none(ProfileId("selected".into()))
                .await
                .unwrap()
                .is_none()
        );
        let restored = client
            .content_reader()
            .committed(|catalog| async move {
                (
                    catalog.state.revision(),
                    std::fs::read_to_string(&file).unwrap(),
                )
            })
            .await
            .unwrap();
        assert_eq!(
            restored,
            (before.revision(), "proxies: []\n# old\n".to_owned())
        );
        assert_eq!(std::fs::read(&document).unwrap(), old_document);
        assert_eq!(
            std::fs::read_to_string(&untracked).unwrap(),
            "proxies: []\n"
        );
        restart_shutdown.cancel();
        restart_tasks.close();
        restart_tasks.wait().await;
    } else if fails {
        let (version, inputs) = captured.unwrap();
        assert!(matches!(
            result,
            Err(nyanpasu_runtime_values::profiles::ProfilesError::Commit {
                source: nyanpasu_runtime_values::mutation::CommitAborted::WriteConfig { .. },
                ..
            })
        ));
        std::fs::rename(saved_catalog, &catalog_dir).unwrap();
        assert_eq!(version, before_version);
        assert_eq!(inputs.profiles.revision(), before.revision());
        assert_eq!(
            inputs.content.0["selected.yaml"].as_ref().unwrap(),
            "proxies: []\n# old\n"
        );
        assert_eq!(std::fs::read(&document).unwrap(), old_document);
    } else {
        let (version, inputs) = captured.unwrap();
        let report = result.unwrap();
        assert_eq!(version, report.version);
        assert_eq!(inputs.profiles.revision(), report.snapshot.revision());
        assert_eq!(
            inputs.content.0["selected.yaml"].as_ref().unwrap(),
            "proxies: []\n# new\n"
        );
        assert_ne!(std::fs::read(&document).unwrap(), old_document);
    }
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

async fn assert_profile_recovery_required(client: &ProfilesClient) {
    let reader = client.content_reader();
    let committed = reader.committed::<(), _>(|_| async { panic!("fenced committed capture ran") });
    let candidate = reader.candidate::<()>(async { panic!("fenced candidate capture ran") });
    assert_eq!(committed.await, Err(ProfileRecoveryRequired::Journal));
    assert_eq!(candidate.await, Err(ProfileRecoveryRequired::Journal));

    let catalog_write = client.set_current(None).await.map(|_| ());
    let file_write = client
        .save_file(
            ProfileId("selected".into()),
            "proxies: []\n# blocked\n".into(),
        )
        .await
        .map(|_| ());
    let deletion = client
        .apply_synced_file(ApplySyncedFileRequest {
            path: ManagedProfilePath::new("untracked.yaml").unwrap(),
            expected_active: Some("selected".into()),
            expected: None,
            replacement: None,
            attribution: Default::default(),
        })
        .await
        .map(|_| ());
    for write in [catalog_write, file_write, deletion] {
        let Err(ProfilesError::Commit {
            source: CommitAborted::RecoverAfterWriteFailure { source, .. },
            ..
        }) = write
        else {
            panic!("expected the actor to refuse the write while fenced");
        };
        assert_eq!(
            source.downcast_ref(),
            Some(&ProfileRecoveryRequired::Journal)
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn failed_rollback_fences_capture_and_writes_until_replay_succeeds() {
    capture_during_document_write(DocumentWrite::FailRecovery { restart: false }).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn startup_fences_unresolved_rollback_until_replay_succeeds() {
    capture_during_document_write(DocumentWrite::FailRecovery { restart: true }).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn capture_waits_for_document_commit_before_reading_promoted_content() {
    capture_during_document_write(DocumentWrite::Commit).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn capture_waits_for_compensation_before_reading_committed_content() {
    capture_during_document_write(DocumentWrite::Fail).await;
}
