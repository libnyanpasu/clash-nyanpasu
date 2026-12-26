//! What the sync port may change while the real owners hold the documents.

use std::collections::BTreeMap;

use nyanpasu_config::{
    profile::{MaterializedFile, ProfileSource, Profiles},
    sync::project_profiles,
};
use nyanpasu_paths::LogicalPath;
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
    sync::ports::{ApplyOutcome, FileChange, PortableStatePort as _, ScannedFile, SyncFilePort},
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
        next.global_transforms.push(item.uid.clone());
        next.items.insert(item.uid.clone(), item);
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
        owner.port.apply_profiles(version, &merged, arriving)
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
    let catalog = owner.port.apply_profiles(version, &merged, arriving);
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
        let (none, by) = (BTreeMap::new(), Default::default());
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

    let staged = BTreeMap::new();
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
async fn a_synced_profile_file_belongs_to_the_profile_that_names_it_now() {
    let owner = Owner::new().await;
    let scanned = b"mode: rule\n";
    owner.files.write_text(&owner.logical, scanned).unwrap();
    let profiles = &owner.port.profiles;
    let before = profiles.snapshot().as_ref().clone();
    let mut next = owner.with_overlay();
    let item = next.items.values_mut().last().unwrap();
    let source = item.definition.source_mut().unwrap();
    let materialized: MaterializedFile = source.materialized().clone();
    *source = ProfileSource::Remote {
        materialized,
        url: "https://example.com/overlay".parse().unwrap(),
        option: Default::default(),
        subscription: Default::default(),
    };
    profiles.replace(next).await.unwrap();

    // The subscription downloads into this file; sync neither writes nor clears it.
    let write = owner.write(scanned, Some(b"mode: global\n")).await;
    assert_eq!(write, ApplyOutcome::VersionConflict);
    assert_eq!(owner.write(scanned, None).await, COMMITTED);
    assert_eq!(owner.content().unwrap(), scanned);

    profiles.replace(before).await.unwrap();
    owner.files.write_text(&owner.logical, scanned).unwrap();
    let write = owner.write(scanned, Some(b"mode: global\n")).await;
    assert_eq!(write, ApplyOutcome::VersionConflict);
    assert_eq!(owner.write(scanned, None).await, COMMITTED);
    assert_eq!(owner.content(), None);
    owner.shut_down().await;
}
