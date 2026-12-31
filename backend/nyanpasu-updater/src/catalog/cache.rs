//! One atomically replaced catalog pair. Inspection never performs network I/O.

use std::{
    fs::{self, File},
    io::{Read as _, Write as _},
    path::Path,
    sync::Arc,
};

use chrono::{DateTime, TimeDelta, Utc};
use manifest_core::ValidatedManifest;
use manifest_metadata::SupportedPlatform;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use snafu::ResultExt as _;

use super::{
    CatalogError, http,
    trust::{self, MANIFEST_LIMIT, SIGNATURE_LIMIT},
};

const SOURCES: &[&str] = &[
    "https://libnyanpasu.github.io/resources-manifest/resources.json",
    "https://raw.githubusercontent.com/libnyanpasu/resources-manifest/manifest/resources.json",
    "https://nyanpasu-script.majokeiko.com/libnyanpasu/resources-manifest/raw/manifest/resources.json",
];
const CACHE_LIMIT: u64 = 4 * 1024 * 1024;

/// The original signature pair used for a transaction or cached as one object.
#[derive(Debug, Serialize, Deserialize)]
pub struct SignedCatalog {
    /// Exact UTF-8 bytes. Never reserialize the parsed manifest for verification.
    pub manifest: String,
    /// Detached signature as published by the same origin.
    pub signature: String,
}

/// An authenticated, freshness-checked snapshot for one target platform.
#[derive(Debug)]
pub struct CoreCatalog {
    pub(super) pair: Arc<SignedCatalog>,
    pub(super) checked: ValidatedManifest,
    pub(super) platform: SupportedPlatform,
    updated_at: DateTime<Utc>,
}

impl CoreCatalog {
    /// Read only the last signed pair on this host. Never refresh from a query.
    pub fn inspect_current(cache: &Path) -> anyhow::Result<Option<Self>> {
        Ok(Self::inspect(cache, Self::native_platform()?, Utc::now())?)
    }

    /// Verify the pair and apply the official catalog time policy.
    pub fn open(
        pair: SignedCatalog,
        platform: SupportedPlatform,
        now: DateTime<Utc>,
    ) -> Result<Self, CatalogError> {
        let checked = trust::verify_manifest(pair.manifest.as_bytes(), &pair.signature)?;
        let updated_at = checked
            .manifest()
            .updated_at
            .as_deref()
            .and_then(|raw| DateTime::parse_from_rfc3339(raw).ok())
            .map(|timestamp| timestamp.to_utc())
            .ok_or(CatalogError::Stale)?;
        // The first accepted production fixture is dated 2026-12-24 UTC.
        if updated_at.timestamp() < 1_798_070_400 || updated_at > now + TimeDelta::minutes(10) {
            return Err(CatalogError::Stale);
        }
        Ok(Self {
            pair: Arc::new(pair),
            checked,
            platform,
            updated_at,
        })
    }

    /// Timestamp covered by the resource signature.
    #[must_use]
    pub fn updated_at(&self) -> DateTime<Utc> {
        self.updated_at
    }

    /// Signed manifest content, for deriving cache stamps.
    #[must_use]
    pub fn manifest_bytes(&self) -> &[u8] {
        self.pair.manifest.as_bytes()
    }

    /// Synchronous local inspection. Call on a blocking thread.
    pub fn inspect(
        cache: &Path,
        platform: SupportedPlatform,
        now: DateTime<Utc>,
    ) -> Result<Option<Self>, CatalogError> {
        let file = match File::open(cache) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(source) => return Err(CatalogError::Cache { source }),
        };
        let mut raw = Vec::new();
        file.take(CACHE_LIMIT + 1)
            .read_to_end(&mut raw)
            .context(trust::CacheSnafu)?;
        if raw.len() as u64 > CACHE_LIMIT {
            return Err(CatalogError::TooLarge);
        }
        let pair = serde_json::from_slice(&raw).context(trust::DecodeSnafu)?;
        Self::open(pair, platform, now).map(Some)
    }

    /// Retrieve a matching pair and publish only a successfully verified snapshot.
    /// A failed refresh leaves the caller's previous cache untouched.
    pub async fn refresh(
        client: &Client,
        cache: &Path,
        platform: SupportedPlatform,
    ) -> Result<Self, CatalogError> {
        Self::fetch(client, cache, platform, SOURCES, Utc::now()).await
    }

    pub(super) async fn fetch(
        client: &Client,
        cache: &Path,
        platform: SupportedPlatform,
        sources: &[&str],
        now: DateTime<Utc>,
    ) -> Result<Self, CatalogError> {
        let mut last = CatalogError::NoSource;
        for url in sources {
            for attempt in 0..2 {
                let pair = match download_pair(client, url).await {
                    Ok(pair) => pair,
                    Err(error) => {
                        last = error;
                        break;
                    }
                };
                let path = cache.to_owned();
                let result = tokio::task::spawn_blocking(move || {
                    let catalog = Self::open(pair, platform, now)?;
                    catalog.publish(&path, now)?;
                    Ok(catalog)
                })
                .await
                .map_err(nyanpasu_owner_support::blocking::resume_panic)
                .context(trust::WorkerSnafu)?;
                match result {
                    Ok(catalog) => return Ok(catalog),
                    Err(error @ CatalogError::Signature { .. }) if attempt == 0 => last = error,
                    Err(error @ CatalogError::Cache { .. }) => return Err(error),
                    Err(error) => {
                        last = error;
                        break;
                    }
                }
            }
        }
        Err(last)
    }

    fn publish(&self, cache: &Path, now: DateTime<Utc>) -> Result<(), CatalogError> {
        let dir = cache.parent().ok_or(CatalogError::NoSource)?;
        fs::create_dir_all(dir).context(trust::CacheSnafu)?;
        // Different host processes can finish their requests out of order.
        let lock = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(cache.with_extension("lock"))
            .context(trust::CacheSnafu)?;
        lock.lock().context(trust::CacheSnafu)?;
        match Self::inspect(cache, self.platform, now) {
            Ok(Some(old)) if old.updated_at > self.updated_at => return Err(CatalogError::Stale),
            Err(error @ CatalogError::Cache { .. }) => return Err(error),
            _ => {}
        }
        let bytes = serde_json::to_vec(&*self.pair).context(trust::DecodeSnafu)?;
        if bytes.len() as u64 > CACHE_LIMIT {
            return Err(CatalogError::TooLarge);
        }
        let mut file = tempfile::NamedTempFile::new_in(dir).context(trust::CacheSnafu)?;
        file.write_all(&bytes).context(trust::CacheSnafu)?;
        file.as_file().sync_all().context(trust::CacheSnafu)?;
        file.persist(cache)
            .map_err(|e| CatalogError::Cache { source: e.error })?;
        Ok(())
    }
}

async fn download_pair(client: &Client, url: &str) -> Result<SignedCatalog, CatalogError> {
    let read = async |url: &str, limit| {
        let response = http::get(client, url).await?;
        http::text(response, limit).await
    };
    let signature_url = format!("{url}.minisig");
    let (manifest, signature) = tokio::try_join!(
        read(url, MANIFEST_LIMIT),
        read(&signature_url, SIGNATURE_LIMIT)
    )
    .context(trust::FetchSnafu)?;
    Ok(SignedCatalog {
        manifest,
        signature,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_publication_cannot_replace_a_newer_cached_pair() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("catalog.json");
        let now = "2026-12-26T00:00:00Z".parse().unwrap();
        let mut catalog = CoreCatalog::open(
            SignedCatalog {
                manifest: include_str!("../../tests/fixtures/manifest/resources.json").into(),
                signature: include_str!("../../tests/fixtures/manifest/resources.json.minisig")
                    .into(),
            },
            SupportedPlatform::WindowsX86_64,
            now,
        )
        .unwrap();
        catalog.publish(&path, now).unwrap();
        let bytes = fs::read(&path).unwrap();
        catalog.updated_at -= TimeDelta::seconds(1);
        assert!(matches!(
            catalog.publish(&path, now),
            Err(CatalogError::Stale)
        ));
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
}
