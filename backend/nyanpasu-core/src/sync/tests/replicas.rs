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

use super::{Device, SyncPorts, SyncStateStore, SyncStatusSink};
use crate::sync::{SyncClient, SyncFailure, engine};

struct Vaults {
    primary: MemoryRemoteStore,
    mirror: MemoryRemoteStore,
    standby: MemoryRemoteStore,
    offline: AtomicBool,
    blocked: Arc<tokio::sync::Notify>,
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
            "other-error" => {
                return Err(RemoteError::Other {
                    source: std::io::Error::other("transport-sentinel").into(),
                });
            }
            "truncated" | "slow" => {
                return Ok(Arc::new(FaultyStore {
                    inner: self.mirror.connect(),
                    blocked: (root == "slow").then(|| self.blocked.clone()),
                }));
            }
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
        blocked: Arc::default(),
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
    let slot = device
        ._directory
        .path()
        .join(format!("sync/credentials/target-{standby}.json"));
    assert!(slot.exists());
    client.remove_sync_replica(standby.clone()).await.unwrap();
    assert!(!slot.exists());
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
        Err(SyncFailure::InvalidTarget {
            error: SyncError::ReplicaIncomplete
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
    let before = settings.load().unwrap().unwrap();
    let obstruction = local.join("sync.yaml.partial");
    std::fs::create_dir(&obstruction).unwrap();
    assert!(matches!(
        client.promote_sync_replica(id.clone()).await,
        Err(SyncFailure::Failed { .. })
    ));
    assert_eq!(client.settings().await.unwrap().settings, before);
    assert_eq!(settings.load().unwrap(), Some(before));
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
    let restarted = super::client_with(ports, settings.load().unwrap().unwrap()).await;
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

#[tokio::test]
async fn credential_urls_and_duplicate_destinations_are_refused_before_saving() {
    let (device, _, client, _) = setup().await;
    for url in [
        "https://sentinel@storage.example",
        "https://storage.example/?signature=sentinel",
    ] {
        let mut bad = provider("other");
        if let ProviderConfig::Webdav { endpoint, .. } = &mut bad {
            *endpoint = url.parse().unwrap();
        }
        let mut settings = client.settings().await.unwrap().settings;
        settings.provider = Some(bad.clone());
        assert!(matches!(
            client.configure(settings, None).await,
            Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint
            })
        ));
        assert!(matches!(
            client
                .save_sync_replica(None, bad, ReplicaRole::Mirror, SyncNetwork::Direct, None)
                .await,
            Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint
            })
        ));
    }
    assert!(matches!(
        client
            .save_sync_replica(
                None,
                provider("/primary/"),
                ReplicaRole::Mirror,
                SyncNetwork::Direct,
                None
            )
            .await,
        Err(SyncFailure::InvalidTarget {
            error: SyncError::DuplicateStorage
        })
    ));
    let yaml = std::fs::read_to_string(device._directory.path().join("local/sync.yaml")).unwrap();
    assert!(!yaml.contains("sentinel"));
}

#[tokio::test]
async fn connection_success_does_not_mask_a_copy_failure_or_reuse_a_receipt() {
    let (_device, vaults, client, _) = setup().await;
    let id = add(&client, "standby", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(id.clone()).await.unwrap();
    vaults.offline.store(true, Ordering::Relaxed);
    assert!(client.mirror_sync_replica(id.clone()).await.is_err());
    client.test_sync_replica(id.clone()).await.unwrap();
    let status = client.status().await.unwrap();
    assert_eq!(status.targets[&id].last_error, Some(SyncError::Unreachable));
    assert_eq!(status.targets[&id].copied_commit, None);
}

#[tokio::test]
async fn changing_the_credential_target_requires_fresh_credentials() {
    let (_device, _, client, _) = setup().await;
    let id = add(&client, "mirror", ReplicaRole::Mirror).await;
    let mut next = provider("mirror");
    if let ProviderConfig::Webdav { endpoint, .. } = &mut next {
        *endpoint = "https://other.example/".parse().unwrap();
    }
    assert!(matches!(
        client
            .save_sync_replica(
                Some(id.clone()),
                next,
                ReplicaRole::Mirror,
                SyncNetwork::Direct,
                None
            )
            .await,
        Err(SyncFailure::Unauthorized)
    ));
    assert_eq!(
        client.settings().await.unwrap().settings.replicas[0].provider,
        provider("mirror")
    );
    client.test_sync_replica(id).await.unwrap();
}

/// Either stall until the owner cancels the copy, or acknowledge a truncated write.
struct FaultyStore {
    inner: MemoryRemoteStore,
    blocked: Option<Arc<tokio::sync::Notify>>,
}

#[async_trait::async_trait]
impl RemoteStore for FaultyStore {
    fn capabilities(&self) -> nyanpasu_contracts::sync::RemoteCapabilities {
        self.inner.capabilities()
    }
    async fn check(&self) -> Result<(), RemoteError> {
        self.inner.check().await
    }
    async fn list(
        &self,
        prefix: &str,
    ) -> Result<Vec<nyanpasu_contracts::sync::RemoteEntry>, RemoteError> {
        self.inner.list(prefix).await
    }
    async fn get(&self, key: &str) -> Result<bytes::Bytes, RemoteError> {
        self.inner.get(key).await
    }
    async fn delete(&self, key: &str) -> Result<(), RemoteError> {
        self.inner.delete(key).await
    }
    async fn put(
        &self,
        key: &str,
        mut body: bytes::Bytes,
        condition: nyanpasu_contracts::sync::PutCondition,
    ) -> Result<(), RemoteError> {
        if key.starts_with("objects/") {
            if let Some(blocked) = &self.blocked {
                blocked.notify_one();
                return std::future::pending().await;
            }
            body.truncate(1);
        }
        self.inner.put(key, body, condition).await
    }
}

#[tokio::test]
async fn the_destination_must_return_the_bytes_it_acknowledged_before_publication() {
    let (_device, vaults, client, _) = setup().await;
    let id = add(&client, "truncated", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    assert!(matches!(
        client.mirror_sync_replica(id.clone()).await,
        Err(SyncFailure::InvalidTarget {
            error: SyncError::ReplicaIncomplete
        })
    ));
    assert!(
        engine::list_commits(&vaults.mirror)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        client.status().await.unwrap().targets[&id]
            .copied_commit
            .is_none()
    );
}

#[tokio::test]
async fn manual_copy_waits_for_completion_without_blocking_status_sync_or_promotion() {
    let (_device, vaults, client, _) = setup().await;
    let slow = add(&client, "slow", ReplicaRole::Standby).await;
    let standby = add(&client, "standby", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(standby.clone()).await.unwrap();
    let caller = client.clone();
    let waiting = tokio::spawn(async move { caller.mirror_sync_replica(slow).await });
    vaults.blocked.notified().await;
    assert!(client.status().await.unwrap().head.is_some());
    client.sync_now(None, None).await.unwrap();
    assert!(!waiting.is_finished());
    client.promote_sync_replica(standby).await.unwrap();
    assert!(waiting.await.unwrap().is_err());
}

#[tokio::test]
async fn transport_sources_do_not_reach_the_reply_or_persisted_target_status() {
    let (device, _, client, _) = setup().await;
    let id = add(&client, "other-error", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    let error = client.mirror_sync_replica(id.clone()).await.unwrap_err();
    assert_eq!(error, SyncFailure::Unreachable);
    assert!(!error.to_string().contains("transport-sentinel"));
    let meta = device.state.load().unwrap().meta;
    assert_eq!(meta.targets[&id].last_error, Some(SyncError::Unreachable));
    assert!(
        !serde_json::to_string(&meta)
            .unwrap()
            .contains("transport-sentinel")
    );
}

#[tokio::test]
async fn a_long_linear_history_catches_up_but_a_competing_branch_is_refused() {
    let (_device, vaults, client, _) = setup().await;
    let standby = add(&client, "standby", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(standby.clone()).await.unwrap();
    let mut head = super::head_commit(&vaults.primary).await;
    for _ in 0..70 {
        head = super::commit_after(&vaults.primary, &head, head.items.clone()).await;
    }
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(standby.clone()).await.unwrap();
    assert_eq!(super::head_commit(&vaults.standby).await.id, head.id);
    let fork = super::commit_after(&vaults.standby, &head, Default::default()).await;
    super::commit_after(&vaults.primary, &head, head.items.clone()).await;
    client.sync_now(None, None).await.unwrap();
    assert!(matches!(
        client.mirror_sync_replica(standby).await,
        Err(SyncFailure::InvalidTarget {
            error: SyncError::ReplicaDiverged
        })
    ));
    assert_eq!(super::head_commit(&vaults.standby).await.id, fork.id);
}

#[tokio::test]
async fn restart_invalidates_old_receipts_and_sweeps_only_unreferenced_credentials() {
    use crate::sync::settings::{FileSyncSettingsStore, SyncSettingsStore as _};
    let (device, vaults, client, _) = setup().await;
    let id = add(&client, "standby", ReplicaRole::Standby).await;
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(id.clone()).await.unwrap();
    let mut settings = client.settings().await.unwrap().settings;
    drop(client);
    // Simulate a crash after settings have changed, before redb can be updated.
    settings.replicas[0].network = SyncNetwork::System;
    let root = device._directory.path();
    let store = Arc::new(FileSyncSettingsStore::new(root.join("local/sync.yaml")));
    store.save(&settings).unwrap();
    let unused = root.join("sync/credentials/target-unused.json");
    let unrelated = root.join("sync/credentials/unrelated.json");
    std::fs::write(&unused, b"{}").unwrap();
    std::fs::write(&unrelated, b"{}").unwrap();
    let ports = SyncPorts {
        remote: vaults.clone(),
        settings: store,
        secrets: Arc::new(FileSecretStore::new(root.join("sync/credentials.json"))),
        ..device.actor_ports(&vaults.primary)
    };
    let restarted = super::client_with(ports, settings).await;
    assert!(!restarted.status().await.unwrap().targets.contains_key(&id));
    assert!(!unused.exists());
    assert!(unrelated.exists());
    restarted.test_sync_replica(id.clone()).await.unwrap();
    restarted.promote_sync_replica(id).await.unwrap();
    restarted.test_sync_replica(String::new()).await.unwrap();
    restarted.remove_sync_replica(String::new()).await.unwrap();
    assert!(!root.join("sync/credentials.json").exists());
    restarted.sync_now(None, None).await.unwrap();
}

async fn restart(device: &Device, vaults: &Arc<Vaults>) -> SyncClient {
    use crate::sync::settings::{FileSyncSettingsStore, SyncSettingsStore as _};
    let root = device._directory.path();
    let store = Arc::new(FileSyncSettingsStore::new(root.join("local/sync.yaml")));
    let settings = store.load().unwrap().unwrap_or_default();
    let ports = SyncPorts {
        remote: vaults.clone(),
        settings: store,
        secrets: Arc::new(FileSecretStore::new(root.join("sync/credentials.json"))),
        ..device.actor_ports(&vaults.primary)
    };
    super::client_with(ports, settings).await
}

#[tokio::test]
async fn promotion_across_seventy_generations_keeps_the_agreed_base_for_edits_and_deletions() {
    let (device, vaults, client, _) = setup().await;
    let mut settings = client.settings().await.unwrap().settings;
    settings.conflict_policy = nyanpasu_config::sync::ConflictPolicy::LocalWins;
    client.configure(settings, None).await.unwrap();
    let id = add(&client, "standby", ReplicaRole::Standby).await;
    for name in ["edit.yaml", "remove.yaml", "keep.yaml", "other.yaml"] {
        device.add_local_profile_with_content(name, b"proxies: []\n");
    }
    client.sync_now(None, None).await.unwrap();
    client.mirror_sync_replica(id.clone()).await.unwrap();
    let base = super::head_commit(&vaults.standby).await;
    let peer = Device::new(&vaults.standby, "peer");
    peer.sync(&vaults.standby).await;
    let updated = b"proxies: []\nmode: rule\n";
    peer.put_file("edit.yaml", updated);
    super::remove_managed_fixture(&peer, "remove.yaml");
    peer.sync(&vaults.standby).await;
    let mut remote = super::head_commit(&vaults.standby).await;
    for _ in remote.generation..base.generation + 70 {
        remote = super::commit_after(&vaults.standby, &remote, remote.items.clone()).await;
    }
    assert_eq!(remote.generation, base.generation + 70);
    assert!(!remote.is_ancestor_of(&base.id));

    client.promote_sync_replica(id).await.unwrap();
    let report = client.sync_now(None, None).await.unwrap();
    assert!(report.conflicts.is_empty());
    assert!(!report.diverged);
    assert_eq!(device.read_file("edit.yaml"), Some(updated.to_vec()));
    assert_eq!(device.read_file("remove.yaml"), None);
    assert_eq!(super::head_commit(&vaults.standby).await.id, remote.id);
}

#[tokio::test]
async fn missing_settings_during_restore_preserve_promoted_and_replica_credentials() {
    let (device, vaults, client, _) = setup().await;
    let id = add(&client, "standby", ReplicaRole::Standby).await;
    let mirror = add(&client, "mirror", ReplicaRole::Standby).await;
    client.promote_sync_replica(id.clone()).await.unwrap();
    drop(client);
    let path = device._directory.path().join("local/sync.yaml");
    let saved = std::fs::read(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    let empty = restart(&device, &vaults).await;
    assert!(!empty.settings().await.unwrap().settings.enabled);
    drop(empty);

    std::fs::write(path, saved).unwrap();
    let restored = restart(&device, &vaults).await;
    let view = restored.settings().await.unwrap();
    assert_eq!(view.settings.primary_id, id);
    assert!(view.credentials_present);
    restored.test_sync_replica(mirror).await.unwrap();
    restored.test_sync_replica(String::new()).await.unwrap();
}

#[tokio::test]
async fn legacy_endpoint_requires_repair_and_allows_disable_without_erasing_the_password() {
    let (device, vaults, client, _) = setup().await;
    let mut legacy = client.settings().await.unwrap().settings;
    drop(client);
    if let Some(ProviderConfig::Webdav { endpoint, .. }) = &mut legacy.provider {
        endpoint.set_query(Some("legacy-sentinel-query"));
        endpoint.set_fragment(Some("legacy-sentinel-fragment"));
    }
    let root = device._directory.path();
    let path = root.join("local/sync.yaml");
    let slot = root.join("sync/credentials.json");
    let before = std::fs::read(&slot).unwrap();
    std::fs::write(&path, yaml_serde::to_string(&legacy).unwrap()).unwrap();
    let client = restart(&device, &vaults).await;
    let mut displayed = client.settings().await.unwrap().settings;
    assert_eq!(displayed.provider, Some(provider("primary")));
    assert!(displayed.primary_requires_repair);
    displayed.primary_requires_repair = false;
    displayed.interval_minutes = 30;
    assert!(client.configure(displayed, None).await.is_err());
    assert_eq!(std::fs::read(&slot).unwrap(), before);

    client.disable().await.unwrap();
    assert!(
        !std::fs::read_to_string(&path)
            .unwrap()
            .contains("legacy-sentinel")
    );
    assert_eq!(std::fs::read(&slot).unwrap(), before);
    drop(client);
    let disabled = restart(&device, &vaults).await;
    let settings = disabled.settings().await.unwrap().settings;
    assert!(!settings.enabled);
    assert!(settings.primary_requires_repair);
    assert!(disabled.configure(settings.clone(), None).await.is_err());
    assert!(
        disabled
            .test_connection(settings.clone(), None)
            .await
            .is_err()
    );
    assert!(disabled.enable(Default::default()).await.is_err());
    assert_eq!(std::fs::read(&slot).unwrap(), before);
    disabled
        .configure(settings, credentials("primary"))
        .await
        .unwrap();
    assert!(
        !disabled
            .settings()
            .await
            .unwrap()
            .settings
            .primary_requires_repair
    );
    disabled.enable(Default::default()).await.unwrap();
}
