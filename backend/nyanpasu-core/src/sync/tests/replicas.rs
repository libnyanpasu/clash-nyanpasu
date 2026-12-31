//! Exercise replication and failover through the serial sync owner.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use nyanpasu_contracts::{
    auth::SecretString,
    sync::{
        ProviderConfig, ProviderKind, ProviderSecrets, RemoteError, RemoteStore,
        RemoteStoreFactory, ReplicaRole, SyncNetwork, test_support::MemoryRemoteStore,
    },
};
use nyanpasu_runtime_values::sync::{SyncError, SyncOutcome, SyncStatus};
use nyanpasu_sync_opendal::FileSecretStore;
use tokio::sync::watch;

use super::{Device, SyncPorts, SyncStatusSink};
use crate::sync::{SyncClient, SyncFailure, engine};

struct Vaults {
    primary: MemoryRemoteStore,
    mirror: MemoryRemoteStore,
    standby: MemoryRemoteStore,
    offline: AtomicBool,
}

impl RemoteStoreFactory for Vaults {
    fn kinds(&self) -> Vec<ProviderKind> {
        vec![ProviderKind::Webdav]
    }

    fn open(
        &self,
        config: &ProviderConfig,
        secrets: &ProviderSecrets,
        _: SyncNetwork,
    ) -> Result<Arc<dyn RemoteStore>, RemoteError> {
        let ProviderConfig::Webdav { root, .. } = config else {
            unreachable!()
        };
        assert_eq!(
            secrets.get("password").map(SecretString::expose_secret),
            Some(root.as_str())
        );
        let store = match root.as_str() {
            "primary" if !self.offline.load(Ordering::Relaxed) => &self.primary,
            "mirror" => &self.mirror,
            "standby" => &self.standby,
            _ => {
                return Err(RemoteError::Unavailable {
                    source: std::io::Error::other("offline").into(),
                });
            }
        };
        Ok(Arc::new(store.connect()))
    }
}

struct Observer(watch::Sender<SyncStatus>);

impl SyncStatusSink for Observer {
    fn publish(&self, status: &SyncStatus) {
        self.0.send_replace(status.clone());
    }
}

fn provider(root: &str) -> ProviderConfig {
    ProviderConfig::Webdav {
        endpoint: "https://storage.example/".parse().unwrap(),
        root: root.to_owned(),
        username: Some("tester".to_owned()),
    }
}

fn credentials(root: &str) -> Option<ProviderSecrets> {
    Some(ProviderSecrets::default().with("password", SecretString::new(root.to_owned())))
}

async fn add(client: &SyncClient, root: &str, role: ReplicaRole) -> String {
    client
        .save_sync_replica(
            None,
            provider(root),
            role,
            SyncNetwork::Direct,
            credentials(root),
        )
        .await
        .unwrap();
    client
        .settings()
        .await
        .unwrap()
        .settings
        .replicas
        .last()
        .unwrap()
        .id
        .clone()
}

async fn setup() -> (Device, Arc<Vaults>, SyncClient, watch::Receiver<SyncStatus>) {
    let vaults = Arc::new(Vaults {
        primary: super::store(),
        mirror: super::store(),
        standby: super::store(),
        offline: AtomicBool::new(false),
    });
    let device = Device::new(&vaults.primary, "local");
    let (tx, rx) = watch::channel(SyncStatus::default());
    let ports = SyncPorts {
        settings: Arc::new(crate::sync::settings::FileSyncSettingsStore::new(
            device._directory.path().join("local/sync.yaml"),
        )),
        remote: vaults.clone(),
        status: Arc::new(Observer(tx)),
        secrets: Arc::new(FileSecretStore::new(
            device._directory.path().join("sync/credentials.json"),
        )),
        ..device.actor_ports(&vaults.primary)
    };
    let client = super::client_with(ports, device.settings.clone()).await;
    let mut settings = device.settings.clone();
    settings.provider = Some(provider("primary"));
    client
        .configure(settings, credentials("primary"))
        .await
        .unwrap();
    (device, vaults, client, rx)
}

#[tokio::test]
async fn automatic_copies_isolate_failures_and_leave_standby_untouched() {
    let (device, vaults, client, mut rx) = setup().await;
    let mirror = add(&client, "mirror", ReplicaRole::Mirror).await;
    let offline = add(&client, "offline", ReplicaRole::Mirror).await;
    let standby = add(&client, "standby", ReplicaRole::Standby).await;
    device.add_local_profile_with_content("local.yaml", b"local\n");
    let result = client.sync_now(None, None).await.unwrap();
    assert_eq!(result.outcome, Some(SyncOutcome::Synced));
    let observed = rx
        .wait_for(|status| {
            status
                .targets
                .get(&mirror)
                .is_some_and(|copy| copy.last_success_at.is_some())
                && status
                    .targets
                    .get(&offline)
                    .is_some_and(|copy| copy.last_error == Some(SyncError::Unreachable))
        })
        .await
        .unwrap()
        .clone();
    assert_eq!(observed.last_result, Some(SyncOutcome::Synced));
    assert_eq!(observed.last_error, None);
    assert_eq!(observed.targets[&mirror].head, observed.head);
    assert!(
        engine::list_commits(&vaults.standby)
            .await
            .unwrap()
            .is_empty()
    );
    let primary_head = super::head_commit(&vaults.primary).await;
    assert_eq!(primary_head, super::head_commit(&vaults.mirror).await);
    for key in vaults
        .primary
        .keys()
        .into_iter()
        .filter(|key| key.starts_with("objects/"))
    {
        assert_eq!(
            vaults.mirror.get(&key).await.unwrap(),
            vaults.primary.get(&key).await.unwrap()
        );
    }
    let peer = Device::new(&vaults.mirror, "reader");
    let report = peer
        .client(&vaults.mirror)
        .await
        .sync_now(None, None)
        .await
        .unwrap();
    assert_eq!(report.outcome, Some(SyncOutcome::Synced), "{report:?}");
    assert_eq!(
        peer.read_file("local.yaml"),
        Some(b"local\n".to_vec()),
        "{report:?}"
    );
    client.mirror_sync_replica(standby.clone()).await.unwrap();
    assert_eq!(
        super::head_commit(&vaults.standby).await.id,
        super::head_commit(&vaults.primary).await.id
    );
    client.test_sync_replica(standby.clone()).await.unwrap();
    client.remove_sync_replica(standby.clone()).await.unwrap();
    assert!(
        !client
            .settings()
            .await
            .unwrap()
            .replica_credentials
            .contains(&standby)
    );
    assert!(matches!(
        client.promote_sync_replica(standby).await,
        Err(SyncFailure::NotConfigured)
    ));
}

#[tokio::test]
async fn promotion_needs_only_the_new_primary_and_preserves_both_secrets_and_the_baseline() {
    let (device, vaults, client, _) = setup().await;
    let standby = add(&client, "standby", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(standby.clone()).await.unwrap();
    device.edit_all_documents();
    client.sync_now(None, None).await.unwrap();
    assert!(matches!(
        client.promote_sync_replica(standby.clone()).await,
        Err(SyncFailure::Confirmation {
            review: SyncError::PlanChanged
        })
    ));
    client.mirror_sync_replica(standby.clone()).await.unwrap();
    vaults.offline.store(true, Ordering::Relaxed);
    assert!(matches!(
        client.sync_now(None, None).await,
        Err(SyncFailure::Unreachable)
    ));
    client.promote_sync_replica(standby.clone()).await.unwrap();
    let view = client.settings().await.unwrap();
    assert_eq!(view.settings.primary_id, standby);
    assert_eq!(view.settings.replicas[0].role, ReplicaRole::Standby);
    assert!(view.settings.replicas[0].id.is_empty());
    assert_eq!(
        client.sync_now(None, None).await.unwrap().outcome,
        Some(SyncOutcome::UpToDate)
    );
    vaults.offline.store(false, Ordering::Relaxed);
    client.test_sync_replica(String::new()).await.unwrap();
    assert_eq!(device.read_file("local.yaml"), Some(b"local\n".to_vec()));
}

#[tokio::test]
async fn a_failed_role_write_leaves_the_old_primary_active_and_a_retry_survives_restart() {
    use crate::sync::settings::{FileSyncSettingsStore, SyncSettingsStore as _};
    let (device, vaults, client, _) = setup().await;
    let id = add(&client, "standby", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(id.clone()).await.unwrap();
    let local = device._directory.path().join("local");
    let settings = FileSyncSettingsStore::new(local.join("sync.yaml"));
    let before = settings.load().unwrap();
    let obstruction = local.join("sync.yaml.partial");
    std::fs::create_dir(&obstruction).unwrap();
    assert!(matches!(
        client.promote_sync_replica(id.clone()).await,
        Err(SyncFailure::Failed { .. })
    ));
    assert_eq!(client.settings().await.unwrap().settings, before);
    assert_eq!(settings.load().unwrap(), before);
    std::fs::remove_dir(obstruction).unwrap();
    client.promote_sync_replica(id.clone()).await.unwrap();
    device.edit_all_documents();
    client.sync_now(None, None).await.unwrap();
    let head = client.status().await.unwrap().head;
    drop(client);
    let ports = SyncPorts {
        remote: vaults.clone(),
        secrets: Arc::new(FileSecretStore::new(
            device._directory.path().join("sync/credentials.json"),
        )),
        ..device.actor_ports(&vaults.primary)
    };
    let restarted = super::client_with(ports, settings.load().unwrap()).await;
    assert_eq!(restarted.status().await.unwrap().head, head);
    assert_eq!(restarted.settings().await.unwrap().settings.primary_id, id);
    restarted.test_sync_replica(String::new()).await.unwrap();
    restarted.sync_now(None, None).await.unwrap();
}

#[tokio::test]
async fn foreign_vault_is_not_overwritten_and_cold_promotion_requires_rejoin_review() {
    let (_device, vaults, client, _) = setup().await;
    let id = add(&client, "standby", ReplicaRole::Standby).await;
    let other = Device::new(&vaults.standby, "other");
    other.sync(&vaults.standby).await;
    let before = vaults.standby.keys();
    client.sync_now(None, None).await.unwrap();
    assert!(matches!(
        client.mirror_sync_replica(id.clone()).await,
        Err(SyncFailure::Confirmation {
            review: SyncError::VaultMismatch { .. }
        })
    ));
    assert_eq!(vaults.standby.keys(), before);
    client.promote_sync_replica(id).await.unwrap();
    assert!(matches!(
        client.sync_scheduled().await,
        Err(SyncFailure::Confirmation {
            review: SyncError::VaultMismatch { .. }
        })
    ));
    assert_eq!(vaults.standby.keys(), before);
}
