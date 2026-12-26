//! Deterministic backend shared by owner and runtime reconciler tests.

use std::{sync::Arc, time::Instant};

use anyhow::Result;
use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;
use tokio_util::sync::CancellationToken;

use super::{
    ManifestVersion, UpdaterState,
    artifact::PreparedCoreBinary,
    ports::{UpdaterBackend, UpdaterProgress},
    shared::{CoreTypeMeta, get_arch},
};

/// Prepares a local test artifact without network access.
pub struct ReadyBackend;

#[async_trait]
impl UpdaterBackend for ReadyBackend {
    async fn fetch_manifest(
        &self,
        _mirror: Option<(String, Instant)>,
    ) -> Result<(ManifestVersion, (String, Instant))> {
        let mut manifest = ManifestVersion::default();
        manifest.latest.mihomo = "test-version".into();
        manifest
            .arch_template
            .mihomo
            .insert(get_arch().unwrap().into(), "mihomo-{}.gz".into());
        Ok((manifest, ("https://github.com".into(), Instant::now())))
    }

    async fn prepare(
        &self,
        core: ClashCore,
        _mirror: String,
        _artifact: String,
        _tag: CoreTypeMeta,
        progress: UpdaterProgress,
        _shutdown: &CancellationToken,
    ) -> Result<PreparedCoreBinary> {
        let staging = Arc::new(tempfile::TempDir::new()?);
        let source = staging.path().join("prepared");
        std::fs::write(&source, b"core binary")?;
        progress.report(UpdaterState::Replacing, None);
        Ok(PreparedCoreBinary {
            evidence: None,
            target: core,
            source,
            record: test_record(core),
            staging,
            progress: Arc::new(progress),
            companion: None,
        })
    }
}

/// Stable fixture for fake installers. Deliberately does not match arbitrary staging bytes.
pub fn test_record(slot: ClashCore) -> nyanpasu_contracts::core_compat::InstalledCoreRecord {
    use nyanpasu_contracts::core_compat::{CoreProvenance, InstalledCoreRecord};
    let version = if !slot.is_alpha() {
        "0.10.0"
    } else if slot == ClashCore::ClashRsAlpha {
        "0.10.0-alpha+sha.1234567"
    } else {
        "alpha-1234567"
    };
    let identity = serde_json::from_value(
        serde_json::json!({"slot":slot,"version":version,"binary_sha256":"0".repeat(64)}),
    )
    .unwrap();
    InstalledCoreRecord {
        identity,
        provenance: CoreProvenance::Manifest {
            tags: [slot.channel_tag().to_owned()].into(),
            anchored: !slot.is_alpha(),
        },
    }
}
