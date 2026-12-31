//! [`RemoteStore`] over one OpenDAL operator.

#[cfg(feature = "fs")]
mod fs;
#[cfg(feature = "fs")]
pub(crate) use fs::{check_directory, check_existing_directory};

use bytes::{Bytes, BytesMut};
use futures::TryStreamExt as _;
use nyanpasu_contracts::sync::{
    MAX_OBJECT_BYTES, PutCondition, RemoteCapabilities, RemoteEntry, RemoteError, RemoteStore,
    validate_key,
};
use opendal::{ErrorKind, Operator};

/// The objects under one operator's root.
#[derive(Debug, Clone)]
pub struct OpendalRemoteStore {
    operator: Operator,
    #[cfg(feature = "fs")]
    fs_root: Option<std::path::PathBuf>,
}

impl OpendalRemoteStore {
    /// Wraps an operator whose root is the vault root.
    pub fn new(operator: Operator) -> Self {
        Self {
            operator,
            #[cfg(feature = "fs")]
            fs_root: None,
        }
    }

    #[cfg(feature = "fs")]
    pub(crate) fn with_fs_root(mut self, root: std::path::PathBuf) -> Self {
        self.fs_root = Some(root);
        self
    }

    #[cfg(feature = "fs")]
    async fn ensure_fs_root(&self) -> Result<(), RemoteError> {
        if let Some(fs_root) = &self.fs_root {
            fs::check_directory_async(fs_root.clone()).await?;
        }
        Ok(())
    }
}

#[async_trait::async_trait]
impl RemoteStore for OpendalRemoteStore {
    fn capabilities(&self) -> RemoteCapabilities {
        let info = self.operator.info();
        // Some WebDAV servers ignore If-None-Match on PUT. Keep using
        // unique commit names there to avoid overwriting another writer.
        #[cfg(feature = "webdav")]
        if info.scheme() == opendal::services::WEBDAV_SCHEME {
            return RemoteCapabilities {
                create_if_absent: false,
            };
        }
        RemoteCapabilities {
            create_if_absent: info.capability().write_with_if_not_exists(),
        }
    }

    async fn check(&self) -> Result<(), RemoteError> {
        #[cfg(feature = "fs")]
        self.ensure_fs_root().await?;
        self.operator
            .check()
            .await
            .map_err(|error| map_error(error, ""))
    }

    async fn list(&self, prefix: &str) -> Result<Vec<RemoteEntry>, RemoteError> {
        // OpenDAL lists a directory. List the one that contains the prefix and
        // keep the keys that start with it.
        let directory = prefix.rfind('/').map_or("", |end| &prefix[..=end]);
        if !directory.is_empty() {
            validate_key(directory.trim_end_matches('/'))?;
        }
        #[cfg(feature = "fs")]
        self.ensure_fs_root().await?;
        let entries = match self.operator.list_with(directory).recursive(true).await {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(map_error(error, directory)),
        };
        let entries = entries.into_iter();
        #[cfg(feature = "fs")]
        let entries = {
            let local = self.operator.info().scheme() == opendal::services::FS_SCHEME;
            entries.filter(move |entry| !local || !fs::is_staging_key(entry.path()))
        };
        Ok(entries
            .filter(|entry| entry.metadata().is_file() && entry.path().starts_with(prefix))
            .map(|entry| RemoteEntry {
                key: entry.path().to_owned(),
                size: entry.metadata().content_length(),
            })
            .collect())
    }

    async fn get(&self, key: &str) -> Result<Bytes, RemoteError> {
        self.get_fitting(key, MAX_OBJECT_BYTES)
            .await?
            .ok_or_else(|| RemoteError::TooLarge {
                key: key.to_owned(),
            })
    }

    async fn get_fitting(&self, key: &str, remaining: usize) -> Result<Option<Bytes>, RemoteError> {
        validate_key(key)?;
        #[cfg(feature = "fs")]
        self.ensure_fs_root().await?;
        let reader = self
            .operator
            .reader(key)
            .await
            .map_err(|error| map_error(error, key))?;
        let mut stream = reader
            .into_stream(..)
            .await
            .map_err(|error| map_error(error, key))?;
        let mut body = BytesMut::new();
        while let Some(chunk) = stream
            .try_next()
            .await
            .map_err(|error| map_error(error, key))?
        {
            if chunk.len() > remaining.min(MAX_OBJECT_BYTES) - body.len() {
                return Ok(None);
            }
            for bytes in chunk {
                body.extend_from_slice(&bytes);
            }
        }
        Ok(Some(body.freeze()))
    }

    async fn put(
        &self,
        key: &str,
        body: Bytes,
        condition: PutCondition,
    ) -> Result<(), RemoteError> {
        validate_key(key)?;
        if body.len() > MAX_OBJECT_BYTES {
            return Err(RemoteError::TooLarge {
                key: key.to_owned(),
            });
        }
        let if_absent = condition == PutCondition::IfAbsent;
        if if_absent && !self.capabilities().create_if_absent {
            return Err(RemoteError::Unsupported {
                operation: "create if absent",
            });
        }
        #[cfg(feature = "fs")]
        if self.operator.info().scheme() == opendal::services::FS_SCHEME {
            let root = self
                .fs_root
                .clone()
                .unwrap_or_else(|| self.operator.info().root().into());
            return fs::put(root, key, body, condition).await;
        }
        self.operator
            .write_with(key, body)
            .if_not_exists(if_absent)
            .await
            .map(drop)
            .map_err(|error| map_error(error, key))
    }

    async fn delete(&self, key: &str) -> Result<(), RemoteError> {
        validate_key(key)?;
        #[cfg(feature = "fs")]
        self.ensure_fs_root().await?;
        match self.operator.delete(key).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(map_error(error, key)),
        }
    }
}

/// The HTTP status of the response an OpenDAL error was made from.
///
/// OpenDAL records it only as the debug text of the response, in the error's
/// context. Its WebDAV service files 401 and 429 under `Unexpected` and a
/// server error that outlasted the retries as persistent, so the kind alone
/// cannot tell a rejected password or an overloaded server from a failure.
fn http_status(error: &opendal::Error) -> Option<u16> {
    let text = format!("{error:?}");
    let (_, rest) = text.split_once("response: Parts { status: ")?;
    rest.get(..3)?.parse().ok()
}

/// The one place an OpenDAL error becomes a port error.
pub(crate) fn map_error(error: opendal::Error, key: &str) -> RemoteError {
    let key = key.to_owned();
    match http_status(&error) {
        Some(401) => {
            return RemoteError::Unauthorized {
                source: error.into(),
            };
        }
        Some(408 | 429 | 500 | 502 | 503 | 504) => {
            return RemoteError::Unavailable {
                source: error.into(),
            };
        }
        _ => {}
    }
    match error.kind() {
        ErrorKind::NotFound => RemoteError::NotFound { key },
        ErrorKind::ConditionNotMatch | ErrorKind::AlreadyExists => {
            RemoteError::AlreadyExists { key }
        }
        ErrorKind::PermissionDenied => RemoteError::Unauthorized {
            source: error.into(),
        },
        ErrorKind::Unsupported => RemoteError::Unsupported {
            operation: "this storage operation",
        },
        ErrorKind::RateLimited => RemoteError::Unavailable {
            source: error.into(),
        },
        _ if error.is_temporary() => RemoteError::Unavailable {
            source: error.into(),
        },
        _ => RemoteError::Other {
            source: error.into(),
        },
    }
}

#[cfg(test)]
mod tests {
    use nyanpasu_contracts::sync::test_support::assert_remote_store_contract;
    use opendal::{Error, services};

    use super::*;

    #[tokio::test]
    async fn the_memory_service_passes_the_port_contract() {
        let operator = Operator::from_iter::<services::Memory>([]).unwrap();
        assert_remote_store_contract(&OpendalRemoteStore::new(operator)).await;
    }

    #[cfg(feature = "fs")]
    fn filesystem_store(dir: &tempfile::TempDir) -> OpendalRemoteStore {
        let root = dir.path().to_str().unwrap();
        let operator =
            Operator::from_iter::<services::Fs>([("root".to_owned(), root.to_owned())]).unwrap();
        OpendalRemoteStore::new(operator)
    }

    #[cfg(feature = "fs")]
    #[tokio::test]
    async fn the_filesystem_service_passes_the_port_contract() {
        let dir = tempfile::tempdir().unwrap();
        let store = filesystem_store(&dir);
        assert!(store.capabilities().create_if_absent);
        assert_remote_store_contract(&store).await;
    }

    #[cfg(feature = "fs")]
    #[tokio::test]
    async fn an_object_planted_above_the_limit_is_refused_and_the_limit_itself_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let store = filesystem_store(&dir);
        let planted = std::fs::File::create(dir.path().join("planted")).unwrap();
        let limit = MAX_OBJECT_BYTES as u64;
        planted.set_len(limit + 1).unwrap();
        assert!(matches!(
            store.get("planted").await,
            Err(RemoteError::TooLarge { key }) if key == "planted"
        ));
        planted.set_len(limit).unwrap();
        assert_eq!(store.get("planted").await.unwrap().len(), MAX_OBJECT_BYTES);
    }

    #[cfg(all(unix, feature = "fs"))]
    #[tokio::test]
    async fn filesystem_writes_follow_default_creation_and_keep_existing_permissions() {
        use std::{fs, os::unix::fs::PermissionsExt as _};

        let dir = tempfile::tempdir().unwrap();
        let store = filesystem_store(&dir);
        let mode = |path: &std::path::Path| fs::metadata(path).unwrap().permissions().mode();
        let ordinary = dir.path().join("ordinary");
        fs::File::create(&ordinary).unwrap();

        for (key, condition) in [
            ("create", PutCondition::IfAbsent),
            ("write", PutCondition::Any),
        ] {
            store
                .put(key, Bytes::from_static(b"first"), condition)
                .await
                .unwrap();
            assert_eq!(mode(&dir.path().join(key)), mode(&ordinary), "{key}");
        }

        let replaced = dir.path().join("write");
        fs::set_permissions(&replaced, fs::Permissions::from_mode(0o640)).unwrap();
        let expected = mode(&replaced);
        store
            .put("write", Bytes::from_static(b"second"), PutCondition::Any)
            .await
            .unwrap();
        assert_eq!(mode(&replaced), expected);
        assert_eq!(fs::read(replaced).unwrap(), b"second");
    }

    #[test]
    fn error_kinds_map_to_port_errors() {
        let map = |kind| map_error(Error::new(kind, "x"), "k");
        assert!(matches!(map(ErrorKind::NotFound), RemoteError::NotFound { key } if key == "k"));
        assert!(matches!(
            map(ErrorKind::ConditionNotMatch),
            RemoteError::AlreadyExists { .. }
        ));
        assert!(matches!(
            map(ErrorKind::AlreadyExists),
            RemoteError::AlreadyExists { .. }
        ));
        assert!(matches!(
            map(ErrorKind::PermissionDenied),
            RemoteError::Unauthorized { .. }
        ));
        assert!(matches!(
            map(ErrorKind::RateLimited),
            RemoteError::Unavailable { .. }
        ));
        assert!(matches!(
            map(ErrorKind::Unsupported),
            RemoteError::Unsupported { .. }
        ));
        assert!(matches!(
            map(ErrorKind::Unexpected),
            RemoteError::Other { .. }
        ));
        assert!(matches!(
            map_error(Error::new(ErrorKind::Unexpected, "x").set_temporary(), "k"),
            RemoteError::Unavailable { .. }
        ));
    }
}
