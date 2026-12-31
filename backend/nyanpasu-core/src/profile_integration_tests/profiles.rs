//! Managed profile files, external watchers and materialization failures.

use crate::{
    client::{
        profiles::ProfilesClient,
        test_support::{
            profiles::{
                add_placeholder_request, cast, external_item, external_path, file_config_item,
                ok_fetch, remote_config_item, round_trip, seeded_profiles, wait_for_source, yaml,
            },
            startup_recovery::{evidence, migrate},
        },
    },
    state::profiles::ProfilesActorMessage,
};
use camino::Utf8PathBuf;
use nyanpasu_config::profile::{
    ExternalMode, LocalBinding, ManagedProfilePath, MaterializedFile, NewProfileRequest,
    ProfileDefinition, ProfileId, ProfileMetadata, ProfileSource, ProfileValidationError, Profiles,
    TransformDefinition,
};
use nyanpasu_contracts::{
    net::SelfProxyPortSource,
    profiles::{
        error::{ExpectedNode, ProfileFileError},
        ports::{
            MaterializationReconcileReport, MaterializationResource,
            MockProfileMaterializationPort, MockSubscriptionFetcher, PreparedMaterialization,
            ProfileFsPort, ProfileMaterializationPort,
        },
    },
};
use nyanpasu_migration::modules::profiles::ProfilesFormat;
use nyanpasu_net::{device_headers::DeviceHeaders, subscription_http::SubscriptionHttpFetcher};
use nyanpasu_persistence::write;
use nyanpasu_profile_io::fs_service::ProfileFileService;
use nyanpasu_runtime_values::{
    configuration::{ConvergenceHealth, SourceOrigin, SourceOutcome, SourceStatus},
    mutation::CommitAborted,
    profiles::ProfilesError,
};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use tempfile::{TempDir, tempdir};
use tokio_util::{sync::CancellationToken, task::TaskTracker};
fn assert_no_materialization_artifact_files(config_dir: &std::path::Path) {
    let root = config_dir
        .join("profiles")
        .join(".profile-materialization-v1");
    if !root.exists() {
        return;
    }
    let mut leftovers = Vec::new();
    let mut stack = vec![root];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            let file_type = entry.file_type().unwrap();
            if file_type.is_dir() {
                stack.push(path);
            } else {
                leftovers.push(path);
            }
        }
    }
    assert!(
        leftovers.is_empty(),
        "successful materialization must not leave private artifacts: {leftovers:?}"
    );
}

async fn wait_for_updated_at(client: &ProfilesClient, uid: &str) -> Arc<Profiles> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let snapshot = client.snapshot();
        let updated = snapshot
            .items
            .get(&ProfileId(uid.into()))
            .and_then(|item| item.definition.source())
            .and_then(|source| source.materialized().updated_at);
        if updated.is_some() {
            return snapshot;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "profile {uid} was not updated before timeout"
        );
        tokio::task::yield_now().await;
    }
}

/// Counts the commits that staged content and refuses to promote them,
/// so a test can tell content refused before the source transaction from
/// content the transaction itself refused.
fn refusing_materialization_port(staged: Arc<AtomicUsize>) -> Arc<dyn ProfileMaterializationPort> {
    let mut materialization = MockProfileMaterializationPort::new();
    materialization
        .expect_reconcile()
        .returning(|_| Ok(MaterializationReconcileReport::default()));
    materialization
        .expect_prepare_file_first()
        .returning(move |_, _, _| {
            staged.fetch_add(1, Ordering::SeqCst);
            Ok(PreparedMaterialization::new("file".into()))
        });
    materialization
        .expect_promote()
        .returning(|_| Err(ProfileFileError::mock("disk full")));
    materialization.expect_compensate().returning(|_| Ok(()));
    Arc::new(materialization)
}

fn rejected_external(status: &SourceStatus) -> bool {
    matches!(
        &status.outcome,
        SourceOutcome::Rejected { code, .. } if code == SourceOutcome::EXTERNAL_SOURCE_REJECTED
    )
}

struct NoProxyPort;

impl SelfProxyPortSource for NoProxyPort {
    fn mixed_port(&self) -> Option<u16> {
        None
    }
}

/// A Mirror profile over a real file service. Its managed copy already
/// matches the target, as after a first sync, so starting the producers
/// finds nothing to catch up. The watcher is live once the producers
/// start, so a test writes the target only while the outcome of every
/// event is the same.
struct ExternalFixture {
    client: ProfilesClient,
    target: std::path::PathBuf,
    mirrored: std::path::PathBuf,
    _dirs: [TempDir; 3],
}

impl ExternalFixture {
    async fn new(materialization: Option<Arc<dyn ProfileMaterializationPort>>) -> Self {
        let config_dir = tempdir().unwrap();
        let data_dir = tempdir().unwrap();
        let target_dir = tempdir().unwrap();
        let target = target_dir.path().join("external.yaml");
        std::fs::write(&target, "proxies: []\n").unwrap();
        let fs = Arc::new(ProfileFileService::new(
            crate::utils::test_support::test_paths(config_dir.path(), data_dir.path()),
        ));
        let client = ProfilesClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
            fs.clone() as Arc<dyn ProfileFsPort>,
            Arc::new(MockSubscriptionFetcher::new()),
            materialization.unwrap_or(fs as Arc<dyn ProfileMaterializationPort>),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap();
        let mut profiles = Profiles::default();
        profiles.append_item(external_item(
            "ext1",
            ExternalMode::Mirror,
            external_path(&target),
        ));
        client.replace(profiles).await.unwrap();
        let mirrored = config_dir.path().join("profiles").join("ext1.yaml");
        std::fs::create_dir_all(mirrored.parent().unwrap()).unwrap();
        std::fs::write(&mirrored, "proxies: []\n").unwrap();
        Self {
            client,
            target,
            mirrored,
            _dirs: [config_dir, data_dir, target_dir],
        }
    }
}

#[tokio::test]
async fn refresh_downloads_writes_and_commits_subscription() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(ok_fetch("proxies: []\n")),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(remote_config_item("r1"));
    client.replace(profiles).await.unwrap();

    let report = client
        .refresh(ProfileId("r1".into()), None)
        .await
        .expect("refresh ok");
    let item = &report.snapshot.items[&ProfileId("r1".into())];
    let source = item.definition.source().unwrap();
    assert!(source.materialized().updated_at.is_some());
    match source {
        ProfileSource::Remote { subscription, .. } => {
            assert_eq!(subscription.upload, Some(1));
        }
        _ => unreachable!(),
    }
    assert_eq!(
        fs.read(&ManagedProfilePath::new("r1.yaml").unwrap())
            .unwrap(),
        "proxies: []\n"
    );
}

#[tokio::test]
async fn external_mirror_change_syncs_copy_and_bumps_updated_at() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let target_dir = tempdir().unwrap();
    let target_path = target_dir.path().join("external.yaml");
    std::fs::write(&target_path, "proxies: []\n").unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = std::sync::Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        std::sync::Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    client.start_producers().unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(external_item(
        "ext1",
        ExternalMode::Mirror,
        external_path(&target_path),
    ));
    client.replace(profiles).await.unwrap();

    // Production path: OS watcher casts ExternalFileChanged after the
    // external binding target changes. Poll with yields (no sleep).
    std::fs::write(&target_path, "proxies: []\n# touched\n").unwrap();

    let snapshot = wait_for_updated_at(&client, "ext1").await;
    assert!(
        snapshot.items[&ProfileId("ext1".into())]
            .definition
            .source()
            .unwrap()
            .materialized()
            .updated_at
            .is_some()
    );
    let mirrored = config_dir.path().join("profiles").join("ext1.yaml");
    let content = std::fs::read_to_string(mirrored).unwrap();
    assert!(content.contains("# touched"));
}

#[tokio::test]
async fn external_symlink_change_bumps_updated_at_without_copy() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let target_dir = tempdir().unwrap();
    let target_path = target_dir.path().join("external.yaml");
    std::fs::write(&target_path, "proxies: []\n").unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = std::sync::Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        std::sync::Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    client.start_producers().unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(external_item(
        "ext1",
        ExternalMode::Symlink,
        external_path(&target_path),
    ));
    client.replace(profiles).await.unwrap();

    std::fs::write(&target_path, "proxies: []\n# touched\n").unwrap();
    wait_for_updated_at(&client, "ext1").await;
}

#[tokio::test]
async fn external_background_commit_does_not_bypass_the_mutation_participant() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let target_dir = tempdir().unwrap();
    let target_path = target_dir.path().join("external.yaml");
    std::fs::write(&target_path, "proxies: []\n").unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = std::sync::Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        std::sync::Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    client.start_producers().unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(external_item(
        "ext1",
        ExternalMode::Mirror,
        external_path(&target_path),
    ));
    profiles.set_current(Some(ProfileId("ext1".into())));
    client.replace(profiles).await.unwrap();

    std::fs::write(&target_path, "proxies: []\n# touched\n").unwrap();
    wait_for_updated_at(&client, "ext1").await;
}

#[tokio::test]
async fn external_watcher_smoke_mirror_real_file_event() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let target_dir = tempdir().unwrap();
    let target_path = target_dir.path().join("external.yaml");
    std::fs::write(&target_path, "proxies: []\n").unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = std::sync::Arc::new(ProfileFileService::new(paths));
    let profiles_path =
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap();
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        profiles_path,
        fs.clone() as Arc<dyn ProfileFsPort>,
        std::sync::Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    client.start_producers().unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(external_item(
        "ext1",
        ExternalMode::Mirror,
        external_path(&target_path),
    ));
    client.replace(profiles).await.unwrap();

    tokio::fs::write(&target_path, "mode: rule\nproxies: []\n")
        .await
        .unwrap();

    let snapshot = wait_for_updated_at(&client, "ext1").await;
    assert!(
        snapshot.items[&ProfileId("ext1".into())]
            .definition
            .source()
            .unwrap()
            .materialized()
            .updated_at
            .is_some()
    );
    let content = std::fs::read_to_string(config_dir.path().join("profiles").join("ext1.yaml"))
        .expect("real external watcher event should mirror the changed file");
    assert!(content.contains("mode: rule"));
}

#[tokio::test]
async fn add_generates_uid_canonical_path_and_writes_initial_file() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();

    let report = client
        .add(
            NewProfileRequest {
                metadata: ProfileMetadata {
                    name: "New".into(),
                    desc: None,
                    custom_name: true,
                },
                definition: file_config_item("placeholder").definition,
                folder: None,
            },
            Some("proxies: []\n".to_string()),
        )
        .await
        .expect("add should succeed");

    assert!(report.degradations.is_empty());
    let created = report
        .created
        .clone()
        .expect("add must report the server-generated uid");
    assert!(report.snapshot.items.contains_key(&created));
    let snapshot = report.snapshot;
    assert_eq!(snapshot.items.len(), 1);
    let (uid, item) = snapshot.items.first().unwrap();
    assert!(uid.0.starts_with('c'), "config uid prefixed with c: {uid}");
    let file = item
        .definition
        .source()
        .unwrap()
        .materialized()
        .file
        .as_str();
    assert_eq!(file, format!("{uid}.yaml"));
    assert_eq!(
        std::fs::read_to_string(config_dir.path().join("profiles").join(file)).unwrap(),
        "proxies: []\n"
    );
}

#[tokio::test]
async fn add_success_leaves_no_materialization_staging_leftovers() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();

    let report = client
        .add(add_placeholder_request(), Some("proxies: []\n".into()))
        .await
        .expect("add success");
    assert!(report.degradations.is_empty());
    let created = report.created.expect("created uid");
    let file = report.snapshot.items[&created]
        .definition
        .source()
        .unwrap()
        .materialized()
        .file
        .as_str();
    assert_eq!(
        std::fs::read_to_string(config_dir.path().join("profiles").join(file)).unwrap(),
        "proxies: []\n"
    );
    assert_no_materialization_artifact_files(config_dir.path());
}

#[tokio::test]
async fn refresh_persist_failure_restores_previous_materialized_bytes() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let profiles_path =
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap();
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        profiles_path.clone(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(ok_fetch("proxies:\n  - name: new\n")),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(remote_config_item("r1"));
    client.replace(profiles).await.unwrap();
    let path = ManagedProfilePath::new("r1.yaml").unwrap();
    fs.write_atomic(&path, "proxies:\n  - name: old\n").unwrap();

    std::fs::remove_file(&profiles_path).unwrap();
    std::fs::create_dir(&profiles_path).unwrap();
    assert!(matches!(
        client.refresh(ProfileId("r1".into()), None).await,
        Err(ProfilesError::Commit {
            source: CommitAborted::WriteConfig { .. },
            ..
        })
    ));
    assert_eq!(
        fs.read(&path).unwrap(),
        "proxies:\n  - name: old\n",
        "file-first compensation must restore old bytes after metadata CAS failure"
    );
}

#[tokio::test]
async fn an_activation_that_does_not_commit_names_the_activated_profile() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let profiles_path =
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap();
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        profiles_path.clone(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(ok_fetch(
            "proxies: []
",
        )),
        fs as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(remote_config_item("r1"));
    client.replace(profiles).await.unwrap();

    std::fs::remove_file(&profiles_path).unwrap();
    std::fs::create_dir(&profiles_path).unwrap();
    let error = client
        .set_current(Some(ProfileId("r1".into())))
        .await
        .expect_err("the state write fails");
    assert!(
        matches!(
            &error,
            ProfilesError::Commit {
                uid: Some(uid),
                path: Some(path),
                source: CommitAborted::WriteConfig { .. },
                ..
            } if uid.0 == "r1" && path.as_str() == "r1.yaml"
        ),
        "{error:?}"
    );
    assert!(
        error.to_string().ends_with("(profile r1, file r1.yaml)"),
        "{error}"
    );
}

#[tokio::test]
async fn delete_unreferenced_managed_profile_removes_file() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(file_config_item("cfg2"));
    client.replace(profiles).await.unwrap();
    let path = ManagedProfilePath::new("cfg2.yaml").unwrap();
    fs.write_atomic(&path, "proxies: []\n").unwrap();

    let report = client
        .delete(ProfileId("cfg2".into()))
        .await
        .expect("delete cfg2");
    assert!(
        report
            .snapshot
            .items
            .get(&ProfileId("cfg2".into()))
            .is_none()
    );
    assert!(
        fs.read(&path).is_err(),
        "cleanup must remove the managed file"
    );
}

#[tokio::test]
async fn replace_definition_kind_switch_rewrites_path_and_cleans_orphan() {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(MockSubscriptionFetcher::new()),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(file_config_item("cfg2"));
    client.replace(profiles).await.unwrap();
    let old_path = ManagedProfilePath::new("cfg2.yaml").unwrap();
    fs.write_atomic(&old_path, "proxies: []\n").unwrap();

    let definition = ProfileDefinition::Transform {
        transform: TransformDefinition::Script(nyanpasu_config::profile::ScriptTransform {
            source: ProfileSource::Local {
                binding: LocalBinding::Managed {
                    materialized: MaterializedFile {
                        file: ManagedProfilePath::new("client-supplied.lua").unwrap(),
                        updated_at: Some(jiff::Timestamp::UNIX_EPOCH),
                    },
                },
            },
            runtime: nyanpasu_config::profile::ScriptRuntime::Lua,
            options: Default::default(),
        }),
    };
    let report = client
        .replace_definition(ProfileId("cfg2".into()), definition)
        .await
        .unwrap();
    let item = &report.snapshot.items[&ProfileId("cfg2".into())];
    let source = item.definition.source().unwrap();
    assert_eq!(source.materialized().file.as_str(), "cfg2.lua");
    assert!(source.materialized().updated_at.is_none());
    assert!(
        fs.read(&old_path).is_err(),
        "old managed path must be cleaned up"
    );
    assert_eq!(
        fs.read(&ManagedProfilePath::new("cfg2.lua").unwrap())
            .unwrap(),
        ""
    );
}

/// P1: an external file event is dropped while held and applied once the
/// producers run.
#[tokio::test]
async fn external_file_events_wait_for_start() {
    let fixture = ExternalFixture::new(None).await;
    std::fs::write(&fixture.target, "proxies: []\n# edited\n").unwrap();
    let before = yaml(&fixture.client.snapshot());

    cast(
        &fixture.client,
        ProfilesActorMessage::ExternalFileChanged {
            uid: ProfileId("ext1".into()),
        },
    );
    round_trip(&fixture.client).await;
    assert_eq!(yaml(&fixture.client.snapshot()), before);
    assert_eq!(
        std::fs::read_to_string(&fixture.mirrored).unwrap(),
        "proxies: []\n"
    );
    assert!(fixture.client.sources().entries.is_empty());

    fixture.client.start_producers().unwrap();
    cast(
        &fixture.client,
        ProfilesActorMessage::ExternalFileChanged {
            uid: ProfileId("ext1".into()),
        },
    );
    let status = wait_for_source(&fixture.client, "ext1", |status| {
        matches!(status.outcome, SourceOutcome::Committed { .. })
    })
    .await;
    assert_eq!(status.origin, SourceOrigin::ExternalFile);
    assert!(
        std::fs::read_to_string(&fixture.mirrored)
            .unwrap()
            .contains("# edited")
    );
}

/// An edit made while the application was closed reaches no watcher, so the
/// producers compare the target with the managed copy when they start.
#[tokio::test]
async fn mirror_edited_while_closed_is_synced_on_start() {
    let fixture = ExternalFixture::new(None).await;
    std::fs::write(&fixture.target, "proxies: []\n# edited while closed\n").unwrap();

    fixture.client.start_producers().unwrap();

    let status = wait_for_source(&fixture.client, "ext1", |status| {
        matches!(status.outcome, SourceOutcome::Committed { .. })
    })
    .await;
    assert_eq!(status.origin, SourceOrigin::ExternalFile);
    assert!(
        std::fs::read_to_string(&fixture.mirrored)
            .unwrap()
            .contains("# edited while closed")
    );
}

#[tokio::test]
async fn mirror_without_a_managed_copy_is_synced_on_start() {
    let fixture = ExternalFixture::new(None).await;
    std::fs::remove_file(&fixture.mirrored).unwrap();

    fixture.client.start_producers().unwrap();

    wait_for_source(&fixture.client, "ext1", |status| {
        matches!(status.outcome, SourceOutcome::Committed { .. })
    })
    .await;
    assert_eq!(
        std::fs::read_to_string(&fixture.mirrored).unwrap(),
        "proxies: []\n"
    );
}

#[tokio::test]
async fn mirror_matching_its_managed_copy_is_left_alone_on_start() {
    let fixture = ExternalFixture::new(None).await;
    let before = yaml(&fixture.client.snapshot());

    fixture.client.start_producers().unwrap();
    // The start handler queues any catch-up event behind the first
    // round trip, so the second one returns only after it was handled.
    round_trip(&fixture.client).await;
    round_trip(&fixture.client).await;

    assert!(fixture.client.sources().entries.is_empty());
    assert_eq!(yaml(&fixture.client.snapshot()), before);
}

#[tokio::test]
async fn unreadable_mirror_target_is_reported_on_start() {
    let fixture = ExternalFixture::new(None).await;
    std::fs::remove_file(&fixture.target).unwrap();

    fixture.client.start_producers().unwrap();

    let status = wait_for_source(&fixture.client, "ext1", |status| {
        matches!(status.outcome, SourceOutcome::Failed { .. })
    })
    .await;
    assert_eq!(status.origin, SourceOrigin::ExternalFile);
}

/// R4 (V33): Mirror content that fails validation is Rejected before it
/// reaches the source transaction; the external file keeps what the user
/// wrote and nothing is applied.
#[tokio::test]
async fn invalid_external_content_is_rejected_and_left_untouched() {
    let staged = Arc::new(AtomicUsize::new(0));
    let fixture =
        ExternalFixture::new(Some(refusing_materialization_port(Arc::clone(&staged)))).await;
    let before = yaml(&fixture.client.snapshot());
    fixture.client.start_producers().unwrap();

    std::fs::write(&fixture.target, "mode: rule\n").unwrap();
    cast(
        &fixture.client,
        ProfilesActorMessage::ExternalFileChanged {
            uid: ProfileId("ext1".into()),
        },
    );
    let status = wait_for_source(&fixture.client, "ext1", rejected_external).await;
    assert!(matches!(
        &status.outcome,
        SourceOutcome::Rejected { message, .. } if message.contains("proxies")
    ));
    assert_eq!(status.health, ConvergenceHealth::Blocked);
    assert_eq!(
        staged.load(Ordering::SeqCst),
        0,
        "invalid content never reaches the source transaction"
    );
    assert_eq!(
        std::fs::read_to_string(&fixture.target).unwrap(),
        "mode: rule\n"
    );
    assert_eq!(yaml(&fixture.client.snapshot()), before);
}

/// R5 (V33): valid external content that the source transaction refuses
/// is Rejected the same way, with the external file untouched.
#[tokio::test]
async fn external_content_refused_by_the_source_transaction_is_rejected() {
    let staged = Arc::new(AtomicUsize::new(0));
    let fixture =
        ExternalFixture::new(Some(refusing_materialization_port(Arc::clone(&staged)))).await;
    let before = yaml(&fixture.client.snapshot());
    fixture.client.start_producers().unwrap();

    std::fs::write(&fixture.target, "proxies: []\n# edited\n").unwrap();
    cast(
        &fixture.client,
        ProfilesActorMessage::ExternalFileChanged {
            uid: ProfileId("ext1".into()),
        },
    );
    let status = wait_for_source(&fixture.client, "ext1", rejected_external).await;
    assert_eq!(status.health, ConvergenceHealth::Blocked);
    assert!(
        staged.load(Ordering::SeqCst) >= 1,
        "valid content reaches the source transaction before it is refused"
    );
    assert_eq!(
        std::fs::read_to_string(&fixture.target).unwrap(),
        "proxies: []\n# edited\n"
    );
    assert_eq!(yaml(&fixture.client.snapshot()), before);
}

async fn startup_client(
    paths: &nyanpasu_paths::PathResolver,
    shutdown: &CancellationToken,
    tasks: &TaskTracker,
) -> std::result::Result<ProfilesClient, crate::client::profiles::Error> {
    let service = Arc::new(ProfileFileService::new(paths.clone()));
    ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        paths.profiles_path(),
        service.clone(),
        Arc::new(SubscriptionHttpFetcher::new(
            Arc::new(NoProxyPort),
            nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA,
            Arc::new(super::test_support::NoSystemProxy),
            DeviceHeaders {
                hwid: "test-device".into(),
                ..Default::default()
            },
        )),
        service,
        shutdown.child_token(),
        tasks,
    )
    .await
}

#[tokio::test]
async fn current_not_config_still_fails_without_rewriting_profiles() {
    let root = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(
        root.path().join("config"),
        root.path().join("data"),
    );
    paths.create_base_dirs().unwrap();
    let mut profiles = seeded_profiles();
    profiles.current = Some(ProfileId("ovl1".into()));
    std::fs::write(
        paths.profiles_path(),
        yaml_serde::to_string(&profiles).unwrap(),
    )
    .unwrap();
    migrate(&paths);
    migrate(&paths);
    let before = std::fs::read(paths.profiles_path()).unwrap();
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let result = startup_client(&paths, &shutdown, &tasks).await;
    assert!(
        matches!(result, Err(crate::client::profiles::Error::ValidateProfiles { ref errors })
        if errors.iter().any(|error| matches!(error, ProfileValidationError::CurrentNotConfig(id) if id.0 == "ovl1")))
    );
    assert_eq!(std::fs::read(paths.profiles_path()).unwrap(), before);
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

#[tokio::test]
async fn dangling_current_does_not_sanitize_invalid_global_transforms() {
    let root = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(
        root.path().join("config"),
        root.path().join("data"),
    );
    paths.create_base_dirs().unwrap();
    let mut profiles = seeded_profiles();
    profiles.current = Some(ProfileId("missing".into()));
    profiles.global_transforms = vec![ProfileId("missing-transform".into())];
    std::fs::write(
        paths.profiles_path(),
        yaml_serde::to_string(&profiles).unwrap(),
    )
    .unwrap();
    migrate(&paths);
    migrate(&paths);
    let before = std::fs::read(paths.profiles_path()).unwrap();
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let result = startup_client(&paths, &shutdown, &tasks).await;
    assert!(
        matches!(result, Err(crate::client::profiles::Error::ValidateProfiles { ref errors })
        if errors.iter().any(|error| matches!(error,
            ProfileValidationError::TransformTargetNotFound { target, .. } if target.0 == "missing-transform")))
    );
    assert_eq!(std::fs::read(paths.profiles_path()).unwrap(), before);
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

#[tokio::test]
async fn dangling_current_is_persisted_without_removing_global_transforms() {
    let root = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(
        root.path().join("config"),
        root.path().join("data"),
    );
    paths.create_base_dirs().unwrap();
    let mut profiles = seeded_profiles();
    profiles.current = Some(ProfileId("missing".into()));
    profiles.global_transforms = vec![ProfileId("ovl1".into())];
    std::fs::write(
        paths.profiles_path(),
        yaml_serde::to_string(&profiles).unwrap(),
    )
    .unwrap();
    migrate(&paths);
    migrate(&paths);
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let client = startup_client(&paths, &shutdown, &tasks).await.unwrap();
    assert_eq!(client.snapshot().current, None);
    assert_eq!(
        client.snapshot().global_transforms,
        profiles.global_transforms
    );
    use nyanpasu_persistence::format::Format as _;
    let saved: Profiles = ProfilesFormat::default()
        .deserialize(std::fs::read(paths.profiles_path()).unwrap().as_slice())
        .unwrap();
    assert_eq!(saved.current, None);
    assert_eq!(saved.global_transforms, profiles.global_transforms);
    assert_eq!(
        yaml_serde::to_value(&saved.items).unwrap(),
        yaml_serde::to_value(&profiles.items).unwrap()
    );
    assert_eq!(saved.revision(), profiles.revision() + 1);
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

#[tokio::test]
async fn legacy_dangling_current_is_repaired_before_migration_validation() {
    for revision in [None, Some(3)] {
        let root = tempdir().unwrap();
        let paths = crate::utils::test_support::test_paths(
            root.path().join("config"),
            root.path().join("data"),
        );
        paths.create_base_dirs().unwrap();
        let legacy = "current: [missing]\nchain: []\nitems:\n  - {uid: cfg, type: local, name: CFG, file: cfg.yaml}\n";
        if let Some(revision) = revision {
            write::write_document(
                paths.profiles_path().as_std_path(),
                "profiles",
                revision,
                yaml_serde::from_str(legacy).unwrap(),
                None,
            )
            .unwrap();
        } else {
            std::fs::write(paths.profiles_path(), legacy).unwrap();
        }
        migrate(&paths);
        migrate(&paths);
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let client = startup_client(&paths, &shutdown, &tasks).await.unwrap();
        assert_eq!(client.snapshot().current, None);
        assert!(
            client
                .snapshot()
                .items
                .contains_key(&ProfileId("cfg".into()))
        );
        use nyanpasu_persistence::format::Format as _;
        let saved: Profiles = ProfilesFormat::default()
            .deserialize(std::fs::read(paths.profiles_path()).unwrap().as_slice())
            .unwrap();
        assert_eq!(saved.current, None);
        saved.validate().unwrap();
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }
}

#[tokio::test]
async fn materialization_directory_node_problems_rebuild_before_client_spawn() {
    for relative in ["", "staging", "journal/state-first/prepared"] {
        let root = tempdir().unwrap();
        let paths = crate::utils::test_support::test_paths(
            root.path().join("config"),
            root.path().join("data"),
        );
        paths.create_base_dirs().unwrap();
        migrate(&paths);
        migrate(&paths);
        let private_root = paths.app_profiles_dir().join(".profile-materialization-v1");
        let blocked = if relative.is_empty() {
            private_root
        } else {
            private_root.join(relative)
        };
        std::fs::create_dir_all(blocked.parent().unwrap()).unwrap();
        std::fs::write(&blocked, b"preserve this node").unwrap();
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let client = startup_client(&paths, &shutdown, &tasks).await.unwrap();
        let preserved = evidence(blocked.as_std_path());
        assert_eq!(preserved.len(), 1);
        assert_eq!(std::fs::read(&preserved[0]).unwrap(), b"preserve this node");
        let service = ProfileFileService::new(paths.clone());
        let path = ManagedProfilePath::new("usable.yaml").unwrap();
        let prepared = service
            .prepare_state_first(
                &path,
                MaterializationResource::File {
                    content: "usable: true\n".into(),
                },
                client.snapshot().revision() + 1,
            )
            .unwrap();
        service.promote(&prepared).unwrap();
        assert_eq!(service.read(&path).unwrap(), "usable: true\n");
        service.complete(&prepared).unwrap();
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }
}

#[tokio::test]
async fn materialization_preparation_failure_keeps_its_typed_source() {
    let root = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(
        root.path().join("config"),
        root.path().join("data"),
    );
    std::fs::create_dir_all(paths.app_config_dir()).unwrap();
    let blocked = paths.app_profiles_dir();
    std::fs::write(&blocked, "a file blocks the private directory").unwrap();
    let service = Arc::new(ProfileFileService::new(paths.clone()));
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let jobs = crate::client::jobs::test_client_with_owner(shutdown.clone(), &tasks).await;
    let result = ProfilesClient::new_with_jobs(
        crate::state::mutation::MutationCoordinator::isolated(),
        crate::state::mutation::ProfileContentLock::default(),
        paths.profiles_path(),
        jobs,
        service.clone(),
        Arc::new(SubscriptionHttpFetcher::new(
            Arc::new(NoProxyPort),
            nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA,
            Arc::new(super::test_support::NoSystemProxy),
            DeviceHeaders {
                hwid: "test-device".into(),
                ..Default::default()
            },
        )),
        service,
        shutdown.child_token(),
        &tasks,
    )
    .await;
    assert!(matches!(
        result,
        Err(crate::client::profiles::Error::PrepareMaterialization {
            source: ProfileFileError::UnexpectedNode {
                expected: ExpectedNode::RealDirectory,
                ..
            },
        })
    ));
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

#[cfg(any(unix, windows))]
#[tokio::test]
async fn materialization_symlink_is_preserved_without_touching_target() {
    let root = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(
        root.path().join("config"),
        root.path().join("data"),
    );
    paths.create_base_dirs().unwrap();
    migrate(&paths);
    migrate(&paths);
    std::fs::create_dir_all(paths.app_profiles_dir()).unwrap();
    let blocked = paths.app_profiles_dir().join(".profile-materialization-v1");
    let target = root.path().join("target");
    std::fs::create_dir(&target).unwrap();
    std::fs::write(target.join("kept"), b"target data").unwrap();
    #[cfg(unix)]
    let link = std::os::unix::fs::symlink(&target, &blocked);
    #[cfg(windows)]
    let link = std::os::windows::fs::symlink_dir(&target, &blocked);
    if let Err(error) = &link
        && error.kind() == std::io::ErrorKind::PermissionDenied
    {
        eprintln!("SKIPPED materialization symlink fixture: symlink privilege unavailable");
        return;
    }
    link.unwrap();
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let _client = startup_client(&paths, &shutdown, &tasks).await.unwrap();
    assert!(blocked.is_dir());
    assert!(
        !std::fs::symlink_metadata(&blocked)
            .unwrap()
            .file_type()
            .is_symlink()
    );
    let evidence = evidence(blocked.as_std_path());
    assert_eq!(evidence.len(), 1);
    assert!(
        std::fs::symlink_metadata(&evidence[0])
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert_eq!(std::fs::read(target.join("kept")).unwrap(), b"target data");
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
}

/// A subscription at `https://example.com/sub` whose file and quota a failed
/// link change must keep.
async fn saved_subscription(
    fetcher: MockSubscriptionFetcher,
) -> (ProfilesClient, Arc<ProfileFileService>, TempDir, TempDir) {
    let config_dir = tempdir().unwrap();
    let data_dir = tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(config_dir.path(), data_dir.path());
    let fs = Arc::new(ProfileFileService::new(paths));
    let client = ProfilesClient::new(
        crate::state::mutation::MutationCoordinator::isolated(),
        Utf8PathBuf::from_path_buf(config_dir.path().join("profiles.yaml")).unwrap(),
        fs.clone() as Arc<dyn ProfileFsPort>,
        Arc::new(fetcher),
        fs.clone() as Arc<dyn ProfileMaterializationPort>,
        CancellationToken::new(),
        &TaskTracker::new(),
    )
    .await
    .unwrap();
    let mut profiles = Profiles::default();
    profiles.append_item(remote_config_item("r1"));
    client.replace(profiles).await.unwrap();
    fs.write_atomic(
        &ManagedProfilePath::new("r1.yaml").unwrap(),
        "proxies: [] # old\n",
    )
    .unwrap();
    (client, fs, config_dir, data_dir)
}

fn with_link(url: &str) -> ProfileDefinition {
    let mut definition = remote_config_item("r1").definition;
    if let Some(ProfileSource::Remote { url: slot, .. }) = definition.source_mut() {
        *slot = url::Url::parse(url).unwrap();
    }
    definition
}

fn saved_link(client: &ProfilesClient) -> String {
    let snapshot = client.snapshot();
    match snapshot.items[&ProfileId("r1".into())].definition.source() {
        Some(ProfileSource::Remote { url, .. }) => url.to_string(),
        _ => panic!("subscription must stay remote"),
    }
}

#[tokio::test]
async fn a_changed_link_that_cannot_be_downloaded_keeps_the_old_one_and_its_file() {
    let (client, fs, _config_dir, _data_dir) =
        saved_subscription(ok_fetch("not: a profile\n")).await;

    let err = client
        .replace_definition(
            ProfileId("r1".into()),
            with_link("https://new.example.com/sub"),
        )
        .await
        .expect_err("a download without proxies is rejected");

    assert!(matches!(err, ProfilesError::ProfileContentRejected { .. }));
    assert_eq!(saved_link(&client), "https://example.com/sub");
    assert_eq!(
        fs.read(&ManagedProfilePath::new("r1.yaml").unwrap())
            .unwrap(),
        "proxies: [] # old\n"
    );
}

#[tokio::test]
async fn a_changed_link_replaces_the_file_once_downloaded() {
    let (client, fs, _config_dir, _data_dir) =
        saved_subscription(ok_fetch("proxies: [] # new\n")).await;

    client
        .replace_definition(
            ProfileId("r1".into()),
            with_link("https://new.example.com/sub"),
        )
        .await
        .unwrap();

    assert_eq!(saved_link(&client), "https://new.example.com/sub");
    assert_eq!(
        fs.read(&ManagedProfilePath::new("r1.yaml").unwrap())
            .unwrap(),
        "proxies: [] # new\n"
    );
    assert!(
        client.snapshot().items[&ProfileId("r1".into())]
            .definition
            .source()
            .unwrap()
            .materialized()
            .updated_at
            .is_some()
    );
}

#[tokio::test]
async fn v2_managed_replica_consumes_the_v3_external_tombstone_once() {
    use crate::{
        state::profiles::actor::ApplySyncedFileRequest,
        sync::ports::{ApplyOutcome, ProfileFiles},
    };
    use nyanpasu_config::sync::{ObjectId, apply_profiles, project_profiles};
    let home = ExternalFixture::new(None).await;
    let replica = ExternalFixture::new(None).await;
    let uid = ProfileId("ext1".into());
    let mut managed = Profiles::default();
    managed.append_item(file_config_item("ext1"));
    replica.client.replace(managed.clone()).await.unwrap();
    let mut portable = project_profiles(&home.client.snapshot()).unwrap();
    portable.payload["items"]["ext1"]["config"]["source"]["binding"]["machine_id"] =
        serde_json::json!("m_anotherinstallation");
    let next = apply_profiles(&managed, &portable).unwrap();
    assert!(next.items[&uid].definition.source().unwrap().inactive());
    let files = ProfileFiles {
        scanned: [("ext1.yaml".to_owned(), ObjectId::of(b"proxies: []\n"))].into(),
        ..Default::default()
    };
    let report = replica
        .client
        .replace_for(
            next,
            Some(replica.client.version()),
            files,
            Default::default(),
        )
        .await
        .unwrap();
    assert!(report.synced_files.contains("ext1.yaml"));
    assert!(!replica.mirrored.exists());
    assert!(home.mirrored.exists());
    let request = |replacement| ApplySyncedFileRequest {
        path: ManagedProfilePath::new("ext1.yaml").unwrap(),
        expected_active: None,
        expected: None,
        replacement,
        attribution: Default::default(),
    };
    assert!(matches!(
        replica
            .client
            .apply_synced_file(request(None))
            .await
            .unwrap(),
        ApplyOutcome::Committed { deferred: false }
    ));
    assert!(matches!(
        replica
            .client
            .apply_synced_file(request(Some("payload".into())))
            .await
            .unwrap(),
        ApplyOutcome::Refused { .. }
    ));
    assert!(matches!(
        home.client.apply_synced_file(request(None)).await.unwrap(),
        ApplyOutcome::Refused { .. }
    ));
}

#[tokio::test]
async fn restore_and_replayed_tombstones_cannot_replace_a_case_equivalent_slot() {
    use crate::{
        state::profiles::actor::ApplySyncedFileRequest,
        sync::ports::{ApplyOutcome, ProfileFiles},
    };
    let fixture = ExternalFixture::new(None).await;
    let client = &fixture.client;
    let version = client.version();
    let mut next = Profiles::default();
    next.append_item(file_config_item("EXT1"));
    let content = "proxies: []\n";
    let files = ProfileFiles {
        arriving: [("EXT1.yaml".into(), content.to_owned())].into(),
        ..Default::default()
    };
    assert!(matches!(
        client.restore_profiles(next, version, files).await,
        Err(ProfilesError::ValidationFailed { .. })
    ));
    assert_eq!(client.version(), version);
    let replay = ApplySyncedFileRequest {
        path: ManagedProfilePath::new("EXT1.yaml").unwrap(),
        expected_active: None,
        expected: Some(Some(content.as_bytes().to_vec())),
        replacement: None,
        attribution: Default::default(),
    };
    assert!(matches!(
        client.apply_synced_file(replay).await.unwrap(),
        ApplyOutcome::Committed { deferred: false }
    ));
    assert_eq!(std::fs::read_to_string(fixture.mirrored).unwrap(), content);
}

#[tokio::test]
async fn missing_recent_cache_cannot_be_selected_directly_or_as_a_composition_member() {
    use nyanpasu_config::sync::{
        project_profiles,
        restore::{Origin, plan_profiles_restore},
    };
    let fixture = ExternalFixture::new(None).await;
    let client = &fixture.client;
    let mut current = Profiles::default();
    let mut subscription = remote_config_item("remote");
    subscription
        .definition
        .source_mut()
        .unwrap()
        .materialized_mut()
        .updated_at = Some(jiff::Timestamp::now());
    current.append_item(subscription.clone());
    current.append_item(file_config_item("old"));
    current.current = Some(ProfileId("old".into()));
    client.replace(current.clone()).await.unwrap();
    let old = fixture.mirrored.with_file_name("old.yaml");
    std::fs::write(&old, "proxies: []\n").unwrap();
    let saved: Profiles = serde_json::from_value(serde_json::json!({"items":[
        {"uid":"composed","name":"Composed","type":"config","config":{"type":"composition","base":"remote"}},
        subscription,
        file_config_item("fallback")
    ]})).unwrap();
    let next = plan_profiles_restore(
        &current,
        &project_profiles(&saved).unwrap(),
        &crate::client::test_support::test_machine().id,
        Origin::Foreign,
    )
    .unwrap();
    let files = crate::sync::ports::ProfileFiles {
        scanned: [(
            "old.yaml".into(),
            nyanpasu_config::sync::ObjectId::of(b"proxies: []\n"),
        )]
        .into(),
        arriving: [("fallback.yaml".into(), "proxies: []\n".to_owned())].into(),
    };
    client
        .restore_profiles(next, client.version(), files)
        .await
        .unwrap();
    let committed = client.snapshot();
    assert_eq!(committed.current, Some(ProfileId("fallback".into())));
    assert_eq!(
        committed.items[&ProfileId("remote".into())]
            .definition
            .source()
            .unwrap()
            .materialized()
            .updated_at,
        None
    );
    assert_eq!(
        std::fs::read(old.with_file_name("remote.yaml")).unwrap(),
        b""
    );
}

#[tokio::test]
async fn sync_and_restore_discard_old_remote_cache_and_never_follow_a_former_link() {
    let fixture = ExternalFixture::new(None).await;
    let client = &fixture.client;
    let uid = ProfileId("ext1".into());
    let mut remote = Profiles::default();
    remote.append_item(remote_config_item("ext1"));
    client
        .replace_for(
            remote.clone(),
            Some(client.version()),
            Default::default(),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(std::fs::read(&fixture.mirrored).unwrap(), b"");
    assert_eq!(std::fs::read(&fixture.target).unwrap(), b"proxies: []\n");
    std::fs::write(&fixture.mirrored, "old subscription").unwrap();
    let Some(ProfileSource::Remote { url, .. }) = remote.items[&uid].definition.source_mut() else {
        panic!()
    };
    url.set_query(Some("subscription=changed"));
    client
        .restore_profiles(remote.clone(), client.version(), Default::default())
        .await
        .unwrap();
    assert_eq!(std::fs::read(&fixture.mirrored).unwrap(), b"");
    std::fs::remove_file(&fixture.mirrored).unwrap();
    client
        .replace_for(
            remote,
            Some(client.version()),
            Default::default(),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(std::fs::read(&fixture.mirrored).unwrap(), b"");
}

#[tokio::test]
async fn binding_consent_is_specific_to_an_owner_slot_path_and_revision() {
    use nyanpasu_config::{
        profile::BindingReview,
        sync::{apply_profiles, project_profiles},
    };
    let fixture = ExternalFixture::new(None).await;
    let client = &fixture.client;
    let uid = ProfileId("ext1".into());
    let review = || {
        let catalog = client.snapshot();
        let Some(ProfileSource::Local { binding }) = catalog.items[&uid].definition.source() else {
            panic!()
        };
        BindingReview {
            uid: uid.clone(),
            revision: catalog.revision(),
            binding: binding.clone(),
        }
    };
    let mut document = project_profiles(&client.snapshot()).unwrap();
    document.payload["items"]["ext1"]["config"]["source"]["binding"]["machine_id"] =
        serde_json::json!("m_anotherinstallation");
    let foreign = apply_profiles(&client.snapshot(), &document).unwrap();
    client
        .replace_for(
            foreign,
            Some(client.version()),
            Default::default(),
            Default::default(),
        )
        .await
        .unwrap();
    let approval = review();
    client
        .change_binding(approval.clone(), Some(external_path(&fixture.target)))
        .await
        .unwrap();
    assert!(
        client
            .change_binding(approval, Some(external_path(&fixture.target)))
            .await
            .is_err()
    );
    let consent = review();
    assert!(
        client
            .replace_definition(uid.clone(), file_config_item("ext1").definition)
            .await
            .is_err()
    );
    std::fs::remove_file(&fixture.mirrored).unwrap();
    std::fs::write(&fixture.target, "proxies: []\n# newer").unwrap();
    client
        .restore_profiles(
            (*client.snapshot()).clone(),
            client.version(),
            Default::default(),
        )
        .await
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(&fixture.mirrored).unwrap(),
        "proxies: []\n# newer"
    );
    assert!(client.change_binding(consent, None).await.is_err());
    let mut changed = review();
    changed.binding.materialized_mut().file = ManagedProfilePath::new("different.yaml").unwrap();
    assert!(client.change_binding(changed, None).await.is_err());
    client.change_binding(review(), None).await.unwrap();
    assert!(
        client.snapshot().items[&uid]
            .definition
            .source()
            .unwrap()
            .portable_file()
            .is_some()
    );
    assert_eq!(
        std::fs::read(&fixture.mirrored).unwrap(),
        std::fs::read(&fixture.target).unwrap()
    );
}
