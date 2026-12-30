//! The user's path through sync over a real WebDAV server: configure, enable,
//! then a second device joins, all through the production store factory.
//!
//! The other tests in this module share one in-memory vault, so nothing in them
//! addresses a server, signs a request or reads a status line. These do.

use std::sync::Arc;

use nyanpasu_contracts::{
    auth::SecretString,
    sync::{ProviderConfig, ProviderSecrets, SecretStore, SecretStoreError, SyncSettings},
};
use nyanpasu_runtime_values::sync::SyncOutcome;
use nyanpasu_sync_opendal::{
    FileSecretStore,
    test_support::{FakeWebdav, WebdavOptions, direct_factory},
};

use super::{Device, store};
use crate::sync::{SyncClient, SyncFailure};

/// A server behind a path that wants credentials and refuses a recursive
/// listing, as hosted WebDAV services commonly do.
fn hosted() -> WebdavOptions {
    WebdavOptions {
        mount: "/dav".to_owned(),
        credentials: Some(("user".to_owned(), "app-password".to_owned())),
        refuse_infinite_depth: true,
    }
}

struct FixedSecrets(ProviderSecrets);

impl SecretStore for FixedSecrets {
    fn load(&self) -> Result<Option<ProviderSecrets>, SecretStoreError> {
        Ok(Some(self.0.clone()))
    }

    fn save(&self, _secrets: &ProviderSecrets) -> Result<(), SecretStoreError> {
        Ok(())
    }

    fn clear(&self) -> Result<(), SecretStoreError> {
        Ok(())
    }
}

/// Sync settings that are still switched off, as before the user presses Enable.
fn disabled_settings(device: &Device, provider: ProviderConfig) -> SyncSettings {
    SyncSettings {
        enabled: false,
        provider: Some(provider),
        ..device.settings.clone()
    }
}

/// Starts the owner over `device` with the production factory and `secrets`.
async fn client(device: &Device, settings: SyncSettings, secrets: ProviderSecrets) -> SyncClient {
    let mut ports = device.actor_ports(&store());
    ports.secrets = Arc::new(FixedSecrets(secrets));
    ports.remote = Arc::new(direct_factory());
    super::client_with(ports, settings).await
}

#[tokio::test]
async fn a_second_device_joins_the_vault_the_first_published() {
    use nyanpasu_config::application::ThemeMode;
    let server = FakeWebdav::start(hosted()).await;
    let throwaway = store();

    let first = Device::new(&throwaway, "first");
    first.set_theme(ThemeMode::Dark);
    first.add_local_profile("a.yaml");
    first.put_file("a.yaml", b"proxies: []\n");
    let settings = disabled_settings(&first, server.config("/sync"));
    let owner = client(&first, settings, server.secrets()).await;
    owner
        .configure(disabled_settings(&first, server.config("/sync")), None)
        .await
        .unwrap();
    let report = owner
        .enable(Default::default())
        .await
        .expect("the first device enables sync");
    assert_eq!(report.outcome, Some(SyncOutcome::Synced), "{report:?}");
    assert!(report.pushed > 0, "{report:?}");

    let files = server.files();
    assert!(
        files.contains_key("/dav/sync/nyanpasu-sync/format.json"),
        "the vault lives below the configured root: {:?}",
        files.keys().collect::<Vec<_>>()
    );

    let second = Device::new(&throwaway, "second");
    let settings = disabled_settings(&second, server.config("/sync"));
    let joiner = client(&second, settings, server.secrets()).await;
    let report = joiner
        .enable(Default::default())
        .await
        .expect("the second device joins");
    assert_eq!(report.outcome, Some(SyncOutcome::Synced), "{report:?}");
    assert_eq!(second.theme(), ThemeMode::Dark);
    assert_eq!(second.read_file("a.yaml"), Some(b"proxies: []\n".to_vec()));
}

#[tokio::test]
async fn omitted_credentials_only_reuse_the_committed_webdav_target() {
    let server = FakeWebdav::start(hosted()).await;
    let other = FakeWebdav::start(hosted()).await;
    let device = Device::new(&store(), "only");
    let dir = tempfile::tempdir().unwrap();
    let secret_store = Arc::new(FileSecretStore::new(dir.path().join("credentials.json")));
    let mut ports = device.actor_ports(&store());
    ports.secrets = secret_store.clone();
    ports.remote = Arc::new(direct_factory());
    let saved = disabled_settings(&device, server.config("/sync"));
    let owner = super::client_with(ports, saved.clone()).await;
    owner
        .configure(
            saved.clone(),
            Some(
                server
                    .secrets()
                    .with("secret_access_key", SecretString::new("inactive")),
            ),
        )
        .await
        .unwrap();
    let record = secret_store.load().unwrap().unwrap();
    assert_eq!(record.names().collect::<Vec<_>>(), ["password"]);

    let same_target = disabled_settings(&device, server.config("/another-directory"));
    owner.configure(same_target.clone(), None).await.unwrap();
    owner.test_connection(same_target, None).await.unwrap();

    let changed = disabled_settings(&device, other.config("/sync"));
    assert_eq!(
        owner
            .test_connection(changed.clone(), None)
            .await
            .unwrap_err(),
        SyncFailure::Unauthorized,
    );
    assert!(owner.settings().await.unwrap().credentials_present);

    owner.configure(changed.clone(), None).await.unwrap();
    assert!(!owner.settings().await.unwrap().credentials_present);
    assert_eq!(
        owner.test_connection(changed, None).await.unwrap_err(),
        SyncFailure::Unauthorized
    );
    owner.configure(saved.clone(), None).await.unwrap();
    assert_eq!(
        owner.test_connection(saved, None).await.unwrap_err(),
        SyncFailure::Unauthorized
    );
}

#[tokio::test]
async fn an_anonymous_connection_does_not_depend_on_a_pending_secret() {
    let server = FakeWebdav::start(WebdavOptions {
        credentials: None,
        ..hosted()
    })
    .await;
    let device = Device::new(&store(), "anonymous");
    let settings = disabled_settings(&device, server.config("/sync"));
    let pending =
        ProviderSecrets::default().with("__nyanpasu_sync_pending", SecretString::new("1"));
    let owner = client(&device, settings.clone(), pending).await;

    assert!(!owner.settings().await.unwrap().credentials_present);
    assert!(
        owner
            .test_connection(settings, None)
            .await
            .unwrap()
            .head
            .is_none()
    );
    assert_eq!(
        owner.enable(Default::default()).await.unwrap().outcome,
        Some(SyncOutcome::Synced)
    );
}

/// A wrong password, or the account password where the service wants an app
/// password, must not read as an unexplained failure.
#[tokio::test]
async fn enabling_with_a_rejected_password_reports_the_credentials() {
    let server = FakeWebdav::start(hosted()).await;
    let device = Device::new(&store(), "only");
    let wrong =
        ProviderSecrets::default().with("password", SecretString::new("the account password"));
    let settings = disabled_settings(&device, server.config("/sync"));
    let owner = client(&device, settings, wrong).await;

    assert_eq!(
        owner.enable(Default::default()).await.unwrap_err(),
        SyncFailure::Unauthorized
    );
}

#[tokio::test]
async fn enabling_against_a_rate_limited_server_reports_it_unreachable() {
    let server = FakeWebdav::start(hosted()).await;
    server.fail("*", 429, None);
    let device = Device::new(&store(), "only");
    let settings = disabled_settings(&device, server.config("/sync"));
    let owner = client(&device, settings, server.secrets()).await;

    assert_eq!(
        owner.enable(Default::default()).await.unwrap_err(),
        SyncFailure::Unreachable
    );
}
