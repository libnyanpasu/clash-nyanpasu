//! Builds a store for each provider kind compiled into this build.

#[cfg(feature = "fs")]
use std::path::Path;
use std::{path::PathBuf, sync::Arc};

use nyanpasu_contracts::sync::{
    ProviderConfig, ProviderKind, ProviderSecrets, RemoteError, RemoteStore, RemoteStoreFactory,
    SyncNetwork,
};
use opendal::{
    Executor, HttpTransporter, OperationContext, Operator,
    layers::{RetryLayer, TimeoutLayer},
};
use opendal_executor_tokio::TokioExecutor;
use opendal_http_transport_reqwest::ReqwestTransport;

use crate::store::OpendalRemoteStore;

#[cfg(any(feature = "fs", feature = "webdav", feature = "s3"))]
use {crate::store::map_error, opendal::services};

/// The directory a vault occupies below the root the user chose, so that
/// pointing sync at an existing folder never lists or removes foreign objects.
#[cfg(any(feature = "fs", feature = "webdav", feature = "s3"))]
const VAULT_DIRECTORY: &str = "nyanpasu-sync";

/// Builds a fresh HTTP client for each network store, using the shell's live proxy policy.
pub struct OpendalStoreFactory {
    http: Box<dyn Fn(SyncNetwork) -> Result<reqwest::Client, RemoteError> + Send + Sync>,
}

impl OpendalStoreFactory {
    pub fn new(
        http: impl Fn(SyncNetwork) -> Result<reqwest::Client, RemoteError> + Send + Sync + 'static,
    ) -> Self {
        Self {
            http: Box::new(http),
        }
    }
}

impl RemoteStoreFactory for OpendalStoreFactory {
    fn kinds(&self) -> Vec<ProviderKind> {
        [
            (cfg!(feature = "webdav"), ProviderKind::Webdav),
            (cfg!(feature = "s3"), ProviderKind::S3),
            (cfg!(feature = "fs"), ProviderKind::Fs),
        ]
        .into_iter()
        .filter_map(|(compiled, kind)| compiled.then_some(kind))
        .collect()
    }

    fn open(
        &self,
        config: &ProviderConfig,
        secrets: &ProviderSecrets,
        network: SyncNetwork,
    ) -> Result<Arc<dyn RemoteStore>, RemoteError> {
        let (operator, fs_root) = build(config, secrets)?;
        // Retry and timeout need a timer even for local stores.
        let mut context =
            OperationContext::new().with_executor(Executor::with(TokioExecutor::default()));
        if fs_root.is_none() {
            let http = (self.http)(network)?;
            context =
                context.with_http_transport(HttpTransporter::new(ReqwestTransport::new(http)));
        }
        let operator = operator
            .with_context(context)
            .layer(TimeoutLayer::new())
            .layer(RetryLayer::new().with_jitter());
        let store = OpendalRemoteStore::new(operator);
        #[cfg(feature = "fs")]
        let store = if let Some(path) = fs_root {
            store.with_fs_root(path)
        } else {
            store
        };
        Ok(Arc::new(store))
    }
}

#[cfg(feature = "fs")]
fn build_fs(root: &str) -> Result<(Operator, Option<PathBuf>), RemoteError> {
    if root.trim().is_empty() {
        return Err(RemoteError::MissingSetting { field: "root" });
    }
    let map_io = |error| map_error(opendal::raw::new_std_io_error(error), "");
    let path = std::path::absolute(Path::new(root).join(VAULT_DIRECTORY)).map_err(map_io)?;
    let root = path.to_str().ok_or_else(|| {
        map_io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "the vault path is not valid UTF-8",
        ))
    })?;
    crate::store::check_existing_directory(&path).map_err(map_io)?;
    let operator = Operator::from_iter::<services::Fs>([("root".to_owned(), root.to_owned())])
        .map_err(|error| map_error(error, ""))?;
    crate::store::check_directory(&path).map_err(map_io)?;
    Ok((operator, Some(path)))
}

#[cfg(any(feature = "webdav", feature = "s3"))]
fn vault_root(root: &str) -> String {
    format!("{}/{VAULT_DIRECTORY}/", root.trim_end_matches('/'))
}

pub(crate) fn build(
    config: &ProviderConfig,
    _secrets: &ProviderSecrets,
) -> Result<(Operator, Option<PathBuf>), RemoteError> {
    #[cfg(any(feature = "webdav", feature = "s3"))]
    let mut pairs: Vec<(String, String)> = Vec::new();
    #[cfg(any(feature = "webdav", feature = "s3"))]
    let mut set = |key: &str, value: &str| pairs.push((key.to_owned(), value.to_owned()));
    #[cfg(any(feature = "webdav", feature = "s3"))]
    let secret = |name: &str| _secrets.get(name).map(|secret| secret.expose_secret());
    #[cfg(any(feature = "webdav", feature = "s3"))]
    let network = |operator: opendal::Result<Operator>| {
        Ok((operator.map_err(|error| map_error(error, ""))?, None))
    };
    match config {
        #[cfg(feature = "fs")]
        ProviderConfig::Fs { root } => build_fs(root),
        #[cfg(feature = "webdav")]
        ProviderConfig::Webdav {
            endpoint,
            root,
            username,
        } => {
            // OpenDAL appends `/{root}` to the endpoint as written. `Url` gives a
            // bare origin a trailing slash and users type one after a path, and the
            // resulting `//` addresses a different resource on a strict server.
            set("endpoint", endpoint.as_str().trim_end_matches('/'));
            set("root", &vault_root(root));
            // Walk with Depth: 1 through SimulateLayer. Hosted servers can
            // reject Depth: infinity with HTTP 403 or omit nested entries.
            set("disable_depth_infinity", "true");
            if let Some(username) = username.as_deref().filter(|username| !username.is_empty()) {
                set("username", username);
                if let Some(password) = secret("password") {
                    set("password", password);
                }
            }
            network(
                Operator::from_iter::<services::Webdav>(pairs)
                    .map(|operator| operator.layer(opendal::layers::SimulateLayer::default())),
            )
        }
        #[cfg(feature = "s3")]
        ProviderConfig::S3 {
            endpoint,
            region,
            bucket,
            root,
            access_key_id,
            virtual_host_style,
        } => {
            let secret_access_key =
                secret("secret_access_key").ok_or(RemoteError::MissingSetting {
                    field: "secret_access_key",
                })?;
            if let Some(endpoint) = endpoint {
                set("endpoint", endpoint.as_str());
            }
            set("region", region);
            set("bucket", bucket);
            set("root", &vault_root(root));
            set("access_key_id", access_key_id);
            set("secret_access_key", secret_access_key);
            set("enable_virtual_host_style", &virtual_host_style.to_string());
            // Credentials come from the settings only, never from the
            // environment or an AWS profile of whoever runs the application.
            set("disable_config_load", "true");
            network(Operator::from_iter::<services::S3>(pairs))
        }
        #[cfg(not(all(feature = "webdav", feature = "s3", feature = "fs")))]
        _ => Err(RemoteError::Unsupported {
            operation: "this provider kind in this build",
        }),
    }
}

#[cfg(test)]
mod tests {
    #[cfg(feature = "fs")]
    use bytes::Bytes;
    #[cfg(any(feature = "webdav", feature = "s3"))]
    use nyanpasu_contracts::auth::SecretString;
    #[cfg(feature = "fs")]
    use nyanpasu_contracts::sync::PutCondition;
    #[cfg(any(feature = "webdav", feature = "s3"))]
    use url::Url;

    use super::*;

    fn factory() -> OpendalStoreFactory {
        OpendalStoreFactory::new(|_| Ok(reqwest::Client::new()))
    }

    #[cfg(feature = "fs")]
    struct TempVault(tempfile::TempDir);

    #[cfg(feature = "fs")]
    impl TempVault {
        fn new() -> Self {
            Self(tempfile::tempdir().unwrap())
        }

        #[cfg(unix)]
        fn path(&self) -> PathBuf {
            self.0.path().join(VAULT_DIRECTORY)
        }

        fn open(&self) -> Result<Arc<dyn RemoteStore>, RemoteError> {
            let root = self.0.path().to_str().unwrap().to_owned();
            factory().open(
                &ProviderConfig::Fs { root },
                &ProviderSecrets::default(),
                SyncNetwork::Direct,
            )
        }
    }

    #[cfg(all(unix, feature = "fs"))]
    #[track_caller]
    fn assert_unauthorized<T>(result: Result<T, RemoteError>) {
        assert!(matches!(result, Err(RemoteError::Unauthorized { .. })));
    }

    #[test]
    fn reports_the_compiled_provider_kinds() {
        let expected: &[ProviderKind] = &[
            #[cfg(feature = "webdav")]
            ProviderKind::Webdav,
            #[cfg(feature = "s3")]
            ProviderKind::S3,
            #[cfg(feature = "fs")]
            ProviderKind::Fs,
        ];
        assert_eq!(factory().kinds(), expected);
    }

    #[cfg(feature = "fs")]
    #[test]
    fn filesystem_requires_a_nonblank_root() {
        for root in ["", " ", "\t\n"] {
            let config = ProviderConfig::Fs {
                root: root.to_owned(),
            };
            assert!(matches!(
                factory().open(&config, &ProviderSecrets::default(), SyncNetwork::Direct),
                Err(RemoteError::MissingSetting { field: "root" })
            ));
        }
    }

    #[cfg(feature = "fs")]
    #[tokio::test]
    async fn a_filesystem_vault_lives_in_its_own_directory() {
        let vault = TempVault::new();
        let root = vault.0.path();
        std::fs::write(root.join("foreign.txt"), b"not ours").unwrap();
        let store = vault.open().unwrap();
        store
            .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
            .await
            .unwrap();
        assert!(root.join("nyanpasu-sync/format.json").is_file());
        let listed = store.list("").await.unwrap();
        assert_eq!(listed.len(), 1, "unexpected vault entries: {listed:?}");
    }

    #[cfg(all(unix, feature = "fs"))]
    #[test]
    fn opening_a_symlinked_vault_root_is_refused() {
        let vault = TempVault::new();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), vault.path()).unwrap();
        assert_unauthorized(vault.open());
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[cfg(all(unix, feature = "fs"))]
    #[tokio::test]
    async fn replacing_the_vault_root_with_a_symlink_after_open_is_refused() {
        let vault = TempVault::new();
        let outside = tempfile::tempdir().unwrap();
        let store = vault.open().unwrap();
        std::fs::remove_dir(vault.path()).unwrap();
        std::os::unix::fs::symlink(outside.path(), vault.path()).unwrap();

        assert_unauthorized(
            store
                .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
                .await,
        );
        assert_unauthorized(store.check().await);
        assert_unauthorized(store.get("format.json").await);
        assert_unauthorized(store.list("").await);
        assert_unauthorized(store.delete("format.json").await);
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[cfg(all(unix, feature = "fs"))]
    #[tokio::test]
    async fn putting_through_a_symlinked_subdirectory_is_refused() {
        let vault = TempVault::new();
        let outside = tempfile::tempdir().unwrap();
        let store = vault.open().unwrap();
        std::os::unix::fs::symlink(outside.path(), vault.path().join("objects")).unwrap();

        assert_unauthorized(
            store
                .put(
                    "objects/aa/file",
                    Bytes::from_static(b"data"),
                    PutCondition::Any,
                )
                .await,
        );
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[cfg(feature = "webdav")]
    #[test]
    fn webdav_opens_without_contacting_the_server() {
        let webdav = ProviderConfig::Webdav {
            endpoint: Url::parse("https://dav.invalid/remote.php/dav").unwrap(),
            root: "/sync".to_owned(),
            username: Some("user".to_owned()),
        };
        let password = ProviderSecrets::default().with("password", SecretString::new("pw"));
        let store = factory()
            .open(&webdav, &password, SyncNetwork::Direct)
            .unwrap();
        assert!(
            !store.capabilities().create_if_absent,
            "WebDAV has no atomic create"
        );
    }

    #[cfg(feature = "s3")]
    #[test]
    fn s3_opens_without_contacting_the_server() {
        let s3 = ProviderConfig::S3 {
            endpoint: Some(Url::parse("https://s3.invalid").unwrap()),
            region: "auto".to_owned(),
            bucket: "bucket".to_owned(),
            root: "/".to_owned(),
            access_key_id: "id".to_owned(),
            virtual_host_style: false,
        };
        assert!(matches!(
            factory().open(&s3, &ProviderSecrets::default(), SyncNetwork::Direct),
            Err(RemoteError::MissingSetting {
                field: "secret_access_key"
            })
        ));
        let key = ProviderSecrets::default().with("secret_access_key", SecretString::new("k"));
        let store = factory().open(&s3, &key, SyncNetwork::Direct).unwrap();
        assert!(store.capabilities().create_if_absent);
    }
}
