//! What the sync port may change while the real owners hold the documents.

use std::collections::BTreeMap;

use nyanpasu_config::{
    profile::{MaterializedFile, ProfileSource, Profiles},
    sync::{ObjectId, project_profiles},
};
use nyanpasu_contracts::profiles::ports::ProfileMaterializationPort as _;
use nyanpasu_paths::LogicalPath;
use nyanpasu_profile_io::fs_service::ProfileFileService;
use nyanpasu_profile_transform::test_support::overlay;
use nyanpasu_runtime_values::profiles::ProfilesError;

use super::*;
use crate::{
    client::{
        sync::{OwnerStatePort, ResolverFilePort},
        test_support::{
            TestControlEndpoint, profile_test_adapters, runtime_build::TestRuntimeBuildPort,
            test_client_args_with_endpoint,
        },
    },
    state::config_error::ConfigError,
    sync::ports::{
        ApplyOutcome, FileChange, PortableStatePort as _, ProfileFiles, ScannedFile, SyncFilePort,
    },
};

const COMMITTED: ApplyOutcome = ApplyOutcome::Committed { deferred: false };

struct Owner {
    client: NyanpasuClient,
    port: OwnerStatePort,
    files: ResolverFilePort,
    logical: LogicalPath,
    _dir: tempfile::TempDir,
}

impl Owner {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let adapters = profile_test_adapters(&dir);
        let endpoint = TestControlEndpoint::succeeding();
        let mut args = test_client_args_with_endpoint(&dir, endpoint.clone(), adapters).await;
        let profiles_dir = args.paths.app_profiles_dir();
        std::fs::create_dir_all(&profiles_dir).unwrap();
        let service = Arc::new(ProfileFileService::new(args.paths.clone()));
        let factory = args.host_adapters.profile_files;
        args.host_adapters.profile_files =
            Arc::new(
                move |ports| crate::client::host_adapters::ProfileFilePorts {
                    fs: service.clone(),
                    materialization: service.clone(),
                    ..factory(ports)
                },
            );
        args.host_adapters.runtime_build = Arc::new(TestRuntimeBuildPort::from_directory(
            profiles_dir.into(),
            args.runtime_paths.clone(),
        ));
        let client = NyanpasuClient::try_new(args).await.unwrap();
        endpoint.prime(&client).await;
        let inner = &client.inner;
        let port = OwnerStatePort {
            application: inner.application.clone(),
            clash: inner.clash_config.clone(),
            profiles: inner.profiles.clone(),
            paths: inner.paths.clone(),
        };
        let files = ResolverFilePort::new(inner.paths.clone());
        Self {
            port,
            files,
            logical: LogicalPath::parse("profiles/synced.yaml").unwrap(),
            client,
            _dir: dir,
        }
    }

    /// The current catalog with an overlay every profile runs through.
    fn with_overlay(&self) -> Profiles {
        let mut next = self.port.profiles.snapshot().as_ref().clone();
        let item = overlay("synced", "synced.yaml");
        if !next.global_transforms.contains(&item.uid) {
            next.global_transforms.push(item.uid.clone());
        }
        next.items.insert(item.uid.clone(), item);
        next
    }

    fn with_subscription(&self) -> Profiles {
        let mut next = self.with_overlay();
        let item = next.items.values_mut().last().unwrap();
        let source = item.definition.source_mut().unwrap();
        let materialized: MaterializedFile = source.materialized().clone();
        *source = ProfileSource::Remote {
            materialized,
            url: "https://example.com/overlay".parse().unwrap(),
            option: Default::default(),
            subscription: Default::default(),
        };
        next
    }

    async fn write(&self, scanned: &[u8], replacement: Option<&[u8]>) -> ApplyOutcome {
        let active = self.port.active_profile().await;
        self.write_as(scanned, replacement, active.as_deref()).await
    }

    async fn write_as(
        &self,
        scanned: &[u8],
        replacement: Option<&[u8]>,
        active: Option<&str>,
    ) -> ApplyOutcome {
        let change = FileChange {
            logical: &self.logical,
            scanned: ScannedFile::Content(scanned),
            replacement,
        };
        self.port
            .apply_profile_file(&self.files, change, active)
            .await
            .unwrap()
    }

    fn content(&self) -> Option<Vec<u8>> {
        self.files.read_text(&self.logical).unwrap()
    }

    async fn shut_down(self) {
        self.client.request_shutdown();
        self.client.wait_shutdown().await;
    }
}

#[tokio::test]
async fn a_synced_overlay_is_checked_against_the_content_that_arrives_with_it() {
    let owner = Owner::new().await;
    let merged = project_profiles(&owner.with_overlay()).unwrap();
    let version = owner.port.profiles.version();
    let apply = |content: Option<&str>| {
        let arriving: BTreeMap<_, _> = content
            .map(|content| ("synced.yaml".to_owned(), content.to_owned()))
            .into_iter()
            .collect();
        owner.port.apply_profiles(
            version,
            &merged,
            ProfileFiles {
                arriving,
                ..Default::default()
            },
        )
    };

    for broken in [None, Some("rules: [")] {
        let refused = apply(broken).await.unwrap();
        assert!(
            matches!(refused, ApplyOutcome::Refused { .. }),
            "{refused:?}"
        );
        assert_eq!(owner.port.profiles.version(), version);
    }
    assert_eq!(apply(Some("mode: global\n")).await.unwrap(), COMMITTED);
    assert_eq!(owner.content(), None);
    owner.shut_down().await;
}

#[tokio::test]
async fn the_running_configuration_follows_the_files_sync_writes() {
    let owner = Owner::new().await;
    let reconciler = &owner.client.inner.reconciler;
    let content = |value: &str| format!("global-client-fingerprint: {value}\n");
    let merged = project_profiles(&owner.with_overlay()).unwrap();
    let arriving = BTreeMap::from([("synced.yaml".to_owned(), content("chrome"))]);
    let version = owner.port.profiles.version();
    let catalog = owner.port.apply_profiles(
        version,
        &merged,
        ProfileFiles {
            arriving,
            ..Default::default()
        },
    );
    assert_eq!(catalog.await.unwrap(), COMMITTED);
    // The build this commit asks for runs before the file is written.
    barrier(reconciler).await;

    let mut scanned = None;
    for value in ["chrome", "firefox"] {
        let next = content(value);
        let change = FileChange {
            logical: &owner.logical,
            scanned: match &scanned {
                None => ScannedFile::Unmanaged,
                Some(content) => ScannedFile::Content(String::as_bytes(content)),
            },
            replacement: Some(next.as_bytes()),
        };
        let written = owner.port.apply_profile_file(&owner.files, change, None);
        assert_eq!(written.await.unwrap(), COMMITTED);
        // The owner answers this stale write only after it handled the notice.
        let (none, by) = (ProfileFiles::default(), Default::default());
        let stale = owner
            .port
            .profiles
            .replace_for(Profiles::default(), Some(version), none, by);
        stale.await.unwrap_err();
        barrier(reconciler).await;
        let running = reconciler.runtime().promoted.unwrap().config().clone();
        assert_eq!(running["global-client-fingerprint"].as_str(), Some(value));
        scanned = Some(next);
    }
    owner.shut_down().await;
}

#[tokio::test]
async fn a_synced_document_does_not_replace_an_edit_queued_before_it() {
    let owner = Owner::new().await;
    let (profiles, clash) = (&owner.port.profiles, &owner.port.clash);
    let (scanned, clash_scanned) = (profiles.version(), clash.snapshot().version);
    profiles.replace(owner.with_overlay()).await.unwrap_err();
    owner
        .files
        .write_text(&owner.logical, b"mode: global\n")
        .unwrap();
    profiles.replace(owner.with_overlay()).await.unwrap();
    clash.replace(clash.snapshot().state).await.unwrap();

    let staged = ProfileFiles::default();
    let stale = profiles.replace_for(
        Profiles::default(),
        Some(scanned),
        staged,
        Default::default(),
    );
    assert!(matches!(
        stale.await,
        Err(ProfilesError::VersionConflict { .. })
    ));
    assert_eq!(
        profiles.snapshot().items.len(),
        owner.with_overlay().items.len()
    );
    let stale = clash.replace_for(Default::default(), Some(clash_scanned), Default::default());
    assert!(matches!(
        stale.await,
        Err(ConfigError::VersionConflict { .. })
    ));
    owner.shut_down().await;
}

#[tokio::test]
async fn a_synced_profile_file_waits_for_the_owner_and_keeps_a_later_edit() {
    let owner = Owner::new().await;
    let write = |bytes: &[u8]| owner.files.write_text(&owner.logical, bytes).unwrap();
    write(b"mode: rule\n");
    let profiles = &owner.port.profiles;
    profiles.replace(owner.with_overlay()).await.unwrap();

    // The edit lands while sync waits for the lock, so a comparison made
    // before the lock was taken would overwrite it.
    let mut pending = Box::pin(owner.write(b"mode: rule\n", Some(b"mode: global\n")));
    profiles
        .content_reader()
        .committed(|_| async {
            assert!((&mut pending).now_or_never().is_none());
            write(b"mode: direct\n");
        })
        .await;
    assert_eq!(pending.await, ApplyOutcome::VersionConflict);
    assert_eq!(owner.content().unwrap(), b"mode: direct\n");

    let another = owner.write_as(b"mode: direct\n", Some(b"mode: global\n"), Some("another"));
    assert_eq!(another.await, ApplyOutcome::VersionConflict);
    assert_eq!(owner.content().unwrap(), b"mode: direct\n");

    let current = owner.write(b"mode: direct\n", Some(b"mode: global\n"));
    assert_eq!(current.await, COMMITTED);
    assert_eq!(owner.content().unwrap(), b"mode: global\n");
    owner.shut_down().await;
}

#[tokio::test]
async fn a_subscription_cache_never_becomes_portable_before_the_file_row_runs() {
    let owner = Owner::new().await;
    owner
        .files
        .write_text(&owner.logical, b"mode: rule\n")
        .unwrap();
    owner
        .port
        .profiles
        .replace(owner.with_subscription())
        .await
        .unwrap();
    let scan = owner.port.profiles().await.unwrap();
    assert!(!scan.files.contains_key("synced.yaml"));
    let merged = project_profiles(&owner.with_overlay()).unwrap();
    let arriving = BTreeMap::from([("synced.yaml".to_owned(), "mode: global\n".to_owned())]);
    let result = owner
        .port
        .apply_profiles(
            scan.version,
            &merged,
            ProfileFiles {
                arriving,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(result, COMMITTED);

    // A cycle interrupted here starts its next scan without applying the file row.
    let restarted = owner.port.profiles().await.unwrap();
    assert_eq!(restarted.files["synced.yaml"], b"mode: global\n");

    // The original cycle can also resume after a user has edited the new local file.
    let replay = FileChange {
        logical: &owner.logical,
        scanned: ScannedFile::Unmanaged,
        replacement: Some(b"mode: global\n"),
    };
    let apply = || owner.port.apply_profile_file(&owner.files, replay, None);
    assert_eq!(apply().await.unwrap(), COMMITTED);
    owner
        .files
        .write_text(&owner.logical, b"mode: direct\n")
        .unwrap();
    assert_eq!(apply().await.unwrap(), ApplyOutcome::VersionConflict);
    assert_eq!(owner.content().unwrap(), b"mode: direct\n");
    owner.shut_down().await;
}

#[tokio::test]
async fn a_failed_subscription_conversion_keeps_the_cache_private_and_retries() {
    let owner = Owner::new().await;
    let cache = b"mode: rule\n";
    owner.files.write_text(&owner.logical, cache).unwrap();
    owner
        .port
        .profiles
        .replace(owner.with_subscription())
        .await
        .unwrap();
    let scan = owner.port.profiles().await.unwrap();
    let merged = project_profiles(&owner.with_overlay()).unwrap();
    let apply = || {
        let arriving = BTreeMap::from([("synced.yaml".to_owned(), "mode: global\n".to_owned())]);
        owner.port.apply_profiles(
            scan.version,
            &merged,
            ProfileFiles {
                arriving,
                ..Default::default()
            },
        )
    };
    let file = owner.port.paths.app_profiles_dir().join("synced.yaml");
    let document = owner.port.paths.profiles_path();
    // Fail once before promotion and once when saving the catalog after promotion.
    for path in [&file, &document] {
        let backup = path.with_extension("saved");
        std::fs::rename(path, &backup).unwrap();
        std::fs::create_dir(path).unwrap();
        let failed = apply().await.unwrap();
        std::fs::remove_dir(path).unwrap();
        std::fs::rename(backup, path).unwrap();
        assert!(
            matches!(failed, ApplyOutcome::Unavailable { .. }),
            "{failed:?}"
        );
        let after = owner.port.profiles().await.unwrap();
        assert_eq!(after.version, scan.version);
        assert!(!after.files.contains_key("synced.yaml"));
        assert_eq!(owner.content().unwrap(), cache);
    }
    assert_eq!(apply().await.unwrap(), COMMITTED);
    assert_eq!(owner.content().unwrap(), b"mode: global\n");
    owner.shut_down().await;
}

#[tokio::test]
async fn a_catalog_cannot_detach_a_local_file_edited_after_the_scan() {
    let owner = Owner::new().await;
    let removed = owner.port.profiles.snapshot();
    let original = b"mode: rule\r\n";
    owner.files.write_text(&owner.logical, original).unwrap();
    let profiles = &owner.port.profiles;
    profiles.replace(owner.with_overlay()).await.unwrap();
    let scan = owner.port.profiles().await.unwrap();
    let files = || ProfileFiles {
        scanned: BTreeMap::from([("synced.yaml".to_owned(), ObjectId::of(b"mode: rule\n"))]),
        ..Default::default()
    };
    for next in [removed.as_ref(), &owner.with_subscription()] {
        let merged = project_profiles(next).unwrap();
        let mut pending = Box::pin(owner.port.apply_profiles(scan.version, &merged, files()));
        profiles
            .content_reader()
            .committed(|_| async {
                assert!((&mut pending).now_or_never().is_none());
                owner
                    .files
                    .write_text(&owner.logical, b"mode: global\n")
                    .unwrap();
            })
            .await;
        assert_eq!(pending.await.unwrap(), ApplyOutcome::VersionConflict);
        let after = owner.port.profiles().await.unwrap();
        assert_eq!(after.version, scan.version);
        assert_eq!(after.files["synced.yaml"], b"mode: global\n");
        owner
            .files
            .write_text(&owner.logical, b"mode: rule\n")
            .unwrap();
    }
    let merged = project_profiles(&owner.with_subscription()).unwrap();
    let applied = owner
        .port
        .apply_profiles(scan.version, &merged, files())
        .await
        .unwrap();
    assert_eq!(applied, COMMITTED);
    assert_eq!(owner.content().unwrap(), b"mode: rule\n");
    owner.shut_down().await;
}

#[tokio::test]
async fn a_new_holder_checks_and_installs_its_file_before_the_catalog_is_visible() {
    let owner = Owner::new().await;
    let profiles = &owner.port.profiles;
    let mut next = profiles.snapshot().as_ref().clone();
    let item = overlay("replacement", "synced.yaml");
    next.items.insert(item.uid.clone(), item);
    let merged = project_profiles(&next).unwrap();
    let original = b"mode: rule\r\n";
    owner.files.write_text(&owner.logical, original).unwrap();
    let before = owner.with_overlay();
    profiles.replace(before.clone()).await.unwrap();
    let apply = |content: Option<&str>| {
        let files = ProfileFiles {
            scanned: BTreeMap::from([("synced.yaml".into(), ObjectId::of(b"mode: rule\n"))]),
            arriving: content
                .map(|s| ("synced.yaml".into(), s.to_owned()))
                .into_iter()
                .collect(),
        };
        owner
            .port
            .apply_profiles(profiles.version(), &merged, files)
    };
    let arriving = Some("mode: global\n");
    owner
        .files
        .write_text(&owner.logical, b"mode: direct\n")
        .unwrap();
    for content in [None, arriving] {
        assert_eq!(apply(content).await.unwrap(), ApplyOutcome::VersionConflict);
        assert_eq!(owner.content().unwrap(), b"mode: direct\n");
    }
    owner.files.write_text(&owner.logical, original).unwrap();
    assert_eq!(apply(None).await.unwrap(), COMMITTED);
    assert_eq!(owner.content().unwrap(), original);

    profiles.replace(before).await.unwrap();
    let document = owner.port.paths.profiles_path();
    let backup = document.with_extension("saved");
    let version = profiles.version();
    std::fs::rename(&document, &backup).unwrap();
    std::fs::create_dir(&document).unwrap();
    assert!(matches!(
        apply(arriving).await.unwrap(),
        ApplyOutcome::Unavailable { .. }
    ));
    assert_eq!(profiles.version(), version);
    assert_eq!(owner.content().unwrap(), original);
    std::fs::remove_dir(&document).unwrap();
    std::fs::rename(backup, document).unwrap();
    assert_eq!(apply(arriving).await.unwrap(), COMMITTED);
    assert_eq!(
        owner.port.profiles().await.unwrap().files["synced.yaml"],
        b"mode: global\n"
    );
    owner.shut_down().await;
}

#[tokio::test]
async fn a_failed_save_restores_the_sync_write_that_preceded_it() {
    let owner = Owner::new().await;
    let profiles = &owner.port.profiles;
    let mut catalog = profiles.snapshot().as_ref().clone();
    let item = overlay("inactive", "synced.yaml");
    let uid = item.uid.clone();
    catalog.items.insert(uid.clone(), item);
    owner
        .files
        .write_text(&owner.logical, b"mode: rule\n")
        .unwrap();
    profiles.replace(catalog).await.unwrap();
    let document = owner.port.paths.profiles_path();
    std::fs::rename(&document, document.with_extension("saved")).unwrap();
    std::fs::create_dir(&document).unwrap();

    let reader = profiles.content_reader();
    let mut save = Box::pin(profiles.save_file(uid, "mode: global\n".into()));
    reader
        .committed(|_| async {
            // Once the save queues for write, Tokio blocks new readers. The edit
            // already in progress must become the pre-image for compensation.
            assert!((&mut save).now_or_never().is_none());
            while reader.committed(|_| async {}).now_or_never().is_some() {
                tokio::task::yield_now().await;
                assert!((&mut save).now_or_never().is_none());
            }
            owner
                .files
                .write_text(&owner.logical, b"mode: direct\n")
                .unwrap();
        })
        .await;
    assert!(matches!(save.await, Err(ProfilesError::Commit { .. })));
    assert_eq!(owner.content().unwrap(), b"mode: direct\n");
    owner.shut_down().await;
}

#[tokio::test]
async fn a_synced_catalog_removes_all_unclaimed_local_files_without_a_file_row() {
    let owner = Owner::new().await;
    let profiles = &owner.port.profiles;
    let removed = project_profiles(&profiles.snapshot()).unwrap();
    let mut catalog = owner.with_subscription();
    owner
        .files
        .write_text(&owner.logical, b"mode: rule\n")
        .unwrap();
    let mut files = ProfileFiles::default();
    let dir = owner.port.paths.app_profiles_dir();
    for name in ["one.yaml", "two.yaml"] {
        let item = overlay(name, name);
        catalog.items.insert(item.uid.clone(), item);
        std::fs::write(dir.join(name), b"mode: global\n").unwrap();
        files
            .scanned
            .insert(name.into(), ObjectId::of(b"mode: global\n"));
    }
    profiles.replace(catalog).await.unwrap();
    let result = owner
        .port
        .apply_profiles(profiles.version(), &removed, files)
        .await
        .unwrap();
    assert_eq!(result, COMMITTED);
    assert!(!dir.join("one.yaml").exists());
    assert!(!dir.join("two.yaml").exists());
    assert_eq!(owner.content().unwrap(), b"mode: rule\n");
    owner.shut_down().await;
}

#[tokio::test]
async fn deferred_catalog_cleanup_retries_only_the_original_files() {
    let owner = Owner::new().await;
    let profiles = &owner.port.profiles;
    let empty = profiles.snapshot();
    let removed = project_profiles(&empty).unwrap();
    let mut catalog = empty.as_ref().clone();
    let dir = owner.port.paths.app_profiles_dir();
    let names = ["retry.yaml", "reused.yaml"];
    for name in names {
        let item = overlay(name, name);
        catalog.items.insert(item.uid.clone(), item);
        std::fs::write(dir.join(name), b"mode: rule\n").unwrap();
    }
    profiles.replace(catalog.clone()).await.unwrap();
    let apply = || {
        let mut files = ProfileFiles::default();
        for name in names {
            files
                .scanned
                .insert(name.into(), ObjectId::of(b"mode: rule\n"));
        }
        owner
            .port
            .apply_profiles(profiles.version(), &removed, files)
    };
    let document = owner.port.paths.profiles_path();
    let backup = document.with_extension("saved");
    std::fs::rename(&document, &backup).unwrap();
    std::fs::create_dir(&document).unwrap();
    assert!(matches!(
        apply().await.unwrap(),
        ApplyOutcome::Unavailable { .. }
    ));
    std::fs::remove_dir(&document).unwrap();
    std::fs::rename(backup, document).unwrap();
    // A later non-sync replacement must not inherit the failed deletion.
    profiles.replace(empty.as_ref().clone()).await.unwrap();
    let recover = || {
        ProfileFileService::new(owner.port.paths.clone())
            .reconcile(&profiles.snapshot())
            .unwrap()
    };
    assert_eq!(recover().cleanups_completed, 0);
    profiles.replace(catalog).await.unwrap();

    // Queue a writer behind publication but ahead of cleanup. Directories make
    // both targets temporarily unreadable even on a privileged test runner.
    let reader = profiles.content_reader();
    let mut pending = Box::pin(apply());
    let mut block = Box::pin(profiles.with_content_write(|_| {
        for name in names {
            let path = dir.join(name);
            std::fs::rename(&path, path.with_extension("saved")).unwrap();
            std::fs::create_dir(path).unwrap();
        }
    }));
    reader
        .committed(|_| async {
            while reader.committed(|_| async {}).now_or_never().is_some() {
                assert!((&mut pending).now_or_never().is_none());
                tokio::task::yield_now().await;
            }
            assert!((&mut block).now_or_never().is_none());
        })
        .await;
    block.await;
    assert_eq!(pending.await.unwrap(), COMMITTED);
    for name in names {
        let path = dir.join(name);
        std::fs::remove_dir(&path).unwrap();
        std::fs::rename(path.with_extension("saved"), path).unwrap();
    }
    std::fs::write(dir.join("reused.yaml"), b"mode: direct\n").unwrap();
    let report = recover();
    assert_eq!((report.cleanups_completed, report.cleanups_fenced), (1, 1));
    assert!(!dir.join("retry.yaml").exists());
    assert_eq!(
        std::fs::read(dir.join("reused.yaml")).unwrap(),
        b"mode: direct\n"
    );
    owner.shut_down().await;
}

#[tokio::test]
async fn a_synced_profile_file_belongs_to_the_profile_that_names_it_now() {
    let owner = Owner::new().await;
    let scanned = b"mode: rule\n";
    owner.files.write_text(&owner.logical, scanned).unwrap();
    let profiles = &owner.port.profiles;
    let before = profiles.snapshot().as_ref().clone();
    profiles.replace(owner.with_subscription()).await.unwrap();

    // The subscription downloads into this file; sync neither writes nor clears it.
    let write = owner.write(scanned, Some(b"mode: global\n")).await;
    assert_eq!(write, ApplyOutcome::VersionConflict);
    assert_eq!(owner.write(scanned, None).await, COMMITTED);
    assert_eq!(owner.content().unwrap(), scanned);

    // A queued deletion cannot take the file from a new local holder, even
    // when its bytes and the active profile still match the original scan.
    profiles.replace(before.clone()).await.unwrap();
    profiles.replace(owner.with_overlay()).await.unwrap();
    assert_eq!(
        owner.write(scanned, None).await,
        ApplyOutcome::VersionConflict
    );
    assert_eq!(owner.content().unwrap(), scanned);

    profiles.replace(before).await.unwrap();
    owner.files.write_text(&owner.logical, scanned).unwrap();
    let write = owner.write(scanned, Some(b"mode: global\n")).await;
    assert_eq!(write, ApplyOutcome::VersionConflict);
    assert_eq!(owner.write(scanned, None).await, COMMITTED);
    assert_eq!(owner.content(), None);
    owner.shut_down().await;
}
