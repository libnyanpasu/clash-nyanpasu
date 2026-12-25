//! Migrate verified Release N sidecars before the first reconciliation.

use std::collections::BTreeMap;

use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::core_compat::BinarySha256;
use nyanpasu_os::core_install::FsBinaryInstaller;
use nyanpasu_paths::PathResolver;
use serde::Deserialize;

#[derive(Deserialize)]
struct Stamp {
    output_sha256: BinarySha256,
    version: String,
    tags: Vec<String>,
}

pub(super) async fn migrate(paths: &PathResolver) {
    use strum::VariantArray as _;
    for &slot in ClashCore::VARIANTS {
        let kind: nyanpasu_utils::core::CoreType = (&slot).into();
        let loose = paths.app_data_dir().join(kind.get_executable_name());
        if tokio::fs::try_exists(loose.as_std_path())
            .await
            .unwrap_or(false)
        {
            tracing::warn!(
                ?slot,
                "Ignoring loose core executable in the application data directory"
            );
        }
    }
    let raw = include_bytes!(concat!(env!("OUT_DIR"), "/core-bundle.json"));
    let programs = FsBinaryInstaller::new(paths.clone());
    let Ok(stamps) = serde_json::from_slice::<BTreeMap<ClashCore, Stamp>>(raw) else {
        tracing::warn!("Cannot verify bundled core metadata, skipping migration");
        return;
    };
    for (slot, stamp) in stamps {
        if stamp.tags != [slot.channel_tag()] {
            tracing::warn!(?slot, "Skipping unexpected bundle variant");
            continue;
        }
        if let Err(reason) = programs
            .migrate_bundle(slot, stamp.output_sha256, &stamp.version)
            .await
        {
            tracing::warn!(?slot, ?reason, "Skipped bundled core migration");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_contracts::{core_compat::CoreProvenance, core_install::ManagedCoreStore as _};
    use nyanpasu_paths::test_support::{Sources, resolve};

    #[tokio::test]
    #[ignore = "requires prepared native Release N sidecars and matching build stamps"]
    async fn migrate_prepared_release_n_sidecars() {
        let root = tempfile::tempdir().unwrap();
        let base = camino::Utf8PathBuf::from_path_buf(root.path().to_owned()).unwrap();
        let install = base.join("install");
        std::fs::create_dir(&install).unwrap();
        let paths = resolve(&Sources {
            default_config: base.join("config"),
            default_data: base.join("data"),
            install_dir: Some(install.clone()),
            ..Sources::default()
        })
        .unwrap();
        let stamps: BTreeMap<ClashCore, Stamp> = serde_json::from_slice(include_bytes!(concat!(
            env!("OUT_DIR"),
            "/core-bundle.json"
        )))
        .unwrap();
        assert_eq!(stamps.len(), 6);
        let suffix = std::env::consts::EXE_SUFFIX;
        for slot in stamps.keys() {
            let name = slot.binary_name();
            let target = env!("BUILD_PLATFORM");
            let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("sidecar")
                .join(format!("{name}-{target}{suffix}"));
            std::fs::copy(source, install.join(format!("{name}{suffix}"))).unwrap();
        }
        migrate(&paths).await;
        std::fs::rename(&install, base.join("unavailable")).unwrap();
        migrate(&paths).await;
        let store = FsBinaryInstaller::new(paths);
        for (slot, stamp) in stamps {
            let current = store.current(slot).await.unwrap();
            if slot == ClashCore::Mihomo || slot.is_alpha() {
                assert!(current.is_none());
            } else {
                let current = current.unwrap();
                assert_eq!(current.provenance, CoreProvenance::Migrated);
                assert_eq!(current.identity.binary_sha256(), stamp.output_sha256);
            }
        }
    }
}
