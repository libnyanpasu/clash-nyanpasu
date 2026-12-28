//! Builds a store for each provider kind compiled into this build.

#[cfg(feature = "fs")]
use std::path::Path;
use std::{path::PathBuf, sync::Arc};

use nyanpasu_contracts::sync::{
    ProviderConfig, ProviderKind, ProviderSecrets, RemoteError, RemoteStore, RemoteStoreFactory,
};
use opendal::{
    HttpTransporter, OperationContext, Operator,
    layers::{RetryLayer, TimeoutLayer},
    services,
};
use opendal_http_transport_reqwest::ReqwestTransport;

use crate::store::{OpendalRemoteStore, map_error};

/// The directory a vault occupies below the root the user chose, so that
/// pointing sync at an existing folder never lists or removes foreign objects.
const VAULT_DIRECTORY: &str = "nyanpasu-sync";

/// Opens OpenDAL-backed stores that send their requests through one HTTP client.
#[derive(Debug, Clone)]
pub struct OpendalStoreFactory {
    http: reqwest::Client,
}

impl OpendalStoreFactory {
    /// `http` carries the shell's proxy and TLS policy; every store this
    /// factory opens uses it and no process-wide transport.
    pub fn new(http: reqwest::Client) -> Self {
        Self { http }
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
    ) -> Result<Arc<dyn RemoteStore>, RemoteError> {
        let (operator, _fs_root) = build(config, secrets)?;
        let operator = operator
            .with_context(
                OperationContext::new().with_http_transport(HttpTransporter::new(
                    ReqwestTransport::new(self.http.clone()),
                )),
            )
            .layer(TimeoutLayer::new())
            .layer(RetryLayer::new().with_jitter());
        let store = OpendalRemoteStore::new(operator);
        #[cfg(feature = "fs")]
        let store = if let Some(path) = _fs_root {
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
            let mut pairs = Vec::new();
            let mut set = |key: &str, value: &str| pairs.push((key.to_owned(), value.to_owned()));
            // OpenDAL appends `/{root}` to the endpoint as written. `Url` gives a
            // bare origin a trailing slash and users type one after a path, and the
            // resulting `//` addresses a different resource on a strict server.
            set("endpoint", endpoint.as_str().trim_end_matches('/'));
            set("root", &vault_root(root));
            if let Some(username) = username {
                set("username", username);
            }
            if let Some(password) = _secrets.get("password") {
                set("password", password.expose_secret());
            }
            network(Operator::from_iter::<services::Webdav>(pairs))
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
            let mut pairs = Vec::new();
            let mut set = |key: &str, value: &str| pairs.push((key.to_owned(), value.to_owned()));
            let secret_access_key =
                _secrets
                    .get("secret_access_key")
                    .ok_or(RemoteError::MissingSetting {
                        field: "secret_access_key",
                    })?;
            if let Some(endpoint) = endpoint {
                set("endpoint", endpoint.as_str());
            }
            set("region", region);
            set("bucket", bucket);
            set("root", &vault_root(root));
            set("access_key_id", access_key_id);
            set("secret_access_key", secret_access_key.expose_secret());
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
    use bytes::Bytes;
    use nyanpasu_contracts::{auth::SecretString, sync::PutCondition};
    use url::Url;

    use super::*;

    fn factory() -> OpendalStoreFactory {
        OpendalStoreFactory::new(reqwest::Client::new())
    }

    #[test]
    fn reports_the_compiled_provider_kinds() {
        assert_eq!(
            factory().kinds(),
            [ProviderKind::Webdav, ProviderKind::S3, ProviderKind::Fs]
        );
    }

    #[test]
    fn filesystem_requires_a_nonblank_root() {
        for root in ["", " ", "\t\n"] {
            let config = ProviderConfig::Fs {
                root: root.to_owned(),
            };
            assert!(matches!(
                factory().open(&config, &ProviderSecrets::default()),
                Err(RemoteError::MissingSetting { field: "root" })
            ));
        }
    }

    #[tokio::test]
    async fn a_filesystem_vault_lives_in_its_own_directory() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("foreign.txt"), b"not ours").unwrap();
        let config = ProviderConfig::Fs {
            root: dir.path().to_str().unwrap().to_owned(),
        };
        let store = factory()
            .open(&config, &ProviderSecrets::default())
            .unwrap();
        store
            .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
            .await
            .unwrap();
        assert!(dir.path().join("nyanpasu-sync/format.json").is_file());
        let listed = store.list("").await.unwrap();
        assert_eq!(
            listed.len(),
            1,
            "foreign files are outside the vault: {listed:?}"
        );
    }

    #[cfg(all(unix, feature = "fs"))]
    #[test]
    fn opening_a_symlinked_vault_root_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join(VAULT_DIRECTORY)).unwrap();
        let config = ProviderConfig::Fs {
            root: dir.path().to_str().unwrap().to_owned(),
        };
        assert!(matches!(
            factory().open(&config, &ProviderSecrets::default()),
            Err(RemoteError::Unauthorized { .. })
        ));
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[cfg(all(unix, feature = "fs"))]
    #[tokio::test]
    async fn replacing_the_vault_root_with_a_symlink_after_open_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let config = ProviderConfig::Fs {
            root: dir.path().to_str().unwrap().to_owned(),
        };
        let store = factory()
            .open(&config, &ProviderSecrets::default())
            .unwrap();
        let vault = dir.path().join(VAULT_DIRECTORY);
        std::fs::remove_dir(&vault).unwrap();
        std::os::unix::fs::symlink(outside.path(), &vault).unwrap();

        assert!(matches!(
            store
                .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
                .await,
            Err(RemoteError::Unauthorized { .. })
        ));
        assert!(matches!(
            store.check().await,
            Err(RemoteError::Unauthorized { .. })
        ));
        assert!(matches!(
            store.get("format.json").await,
            Err(RemoteError::Unauthorized { .. })
        ));
        assert!(matches!(
            store.list("").await,
            Err(RemoteError::Unauthorized { .. })
        ));
        assert!(matches!(
            store.delete("format.json").await,
            Err(RemoteError::Unauthorized { .. })
        ));
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[cfg(all(unix, feature = "fs"))]
    #[tokio::test]
    async fn putting_through_a_symlinked_subdirectory_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let config = ProviderConfig::Fs {
            root: dir.path().to_str().unwrap().to_owned(),
        };
        let store = factory()
            .open(&config, &ProviderSecrets::default())
            .unwrap();
        let objects = dir.path().join(VAULT_DIRECTORY).join("objects");
        std::os::unix::fs::symlink(outside.path(), &objects).unwrap();

        assert!(matches!(
            store
                .put(
                    "objects/aa/file",
                    Bytes::from_static(b"data"),
                    PutCondition::Any
                )
                .await,
            Err(RemoteError::Unauthorized { .. })
        ));
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn network_providers_open_without_contacting_them() {
        let webdav = ProviderConfig::Webdav {
            endpoint: Url::parse("https://dav.invalid/remote.php/dav").unwrap(),
            root: "/sync".to_owned(),
            username: Some("user".to_owned()),
        };
        let password = ProviderSecrets::default().with("password", SecretString::new("pw"));
        let store = factory().open(&webdav, &password).unwrap();
        assert!(
            !store.capabilities().create_if_absent,
            "WebDAV has no atomic create"
        );

        let s3 = ProviderConfig::S3 {
            endpoint: Some(Url::parse("https://s3.invalid").unwrap()),
            region: "auto".to_owned(),
            bucket: "bucket".to_owned(),
            root: "/".to_owned(),
            access_key_id: "id".to_owned(),
            virtual_host_style: false,
        };
        assert!(matches!(
            factory().open(&s3, &ProviderSecrets::default()),
            Err(RemoteError::MissingSetting {
                field: "secret_access_key"
            })
        ));
        let key = ProviderSecrets::default().with("secret_access_key", SecretString::new("k"));
        let store = factory().open(&s3, &key).unwrap();
        assert!(store.capabilities().create_if_absent);
    }
}
