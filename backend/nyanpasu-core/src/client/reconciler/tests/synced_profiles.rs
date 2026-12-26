//! What the sync port may change while the real owners hold the documents.

use nyanpasu_config::profile::Profiles;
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
    sync::ports::SyncFilePort,
};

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

    async fn shut_down(self) {
        self.client.request_shutdown();
        self.client.wait_shutdown().await;
    }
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

    let stale = profiles.replace_for(Profiles::default(), Some(scanned), Default::default());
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
