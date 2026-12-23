use std::sync::Arc;

use camino::Utf8PathBuf;
use nyanpasu_config::application::ClashCore;
pub use nyanpasu_core_manager::CoreLifetime;
use nyanpasu_core_manager::{
    ControlOptions, CoreControl, CoreKind, CoreManager, CoreSpec, HostTun, LocalIpcPolicy,
    ManagerOptions,
    native_store::{FsNativeStore, StoreOwner},
};
use snafu::{ResultExt, Snafu};

use nyanpasu_paths::PathResolver;
use nyanpasu_utils::process::AtomicStopStrategy;

use nyanpasu_runtime_values::core_spec::{CoreSpecError, FindCoreBinarySnafu};

#[derive(Debug, Snafu)]
pub enum Error {
    #[snafu(display("failed to build core manager"))]
    BuildManager {
        source: nyanpasu_core_manager::Error,
    },
}

/// Builds the local core host with the stop strategy shared by its process supervisors. With a
/// `host_tun`, the host opens the TUN device instead of the core.
///
/// # Errors
/// Returns an error if core manager construction fails.
pub async fn build(
    paths: &PathResolver,
    shutdown_helper: &std::path::Path,
    stop_strategy: Arc<AtomicStopStrategy>,
    core_lifetime: CoreLifetime,
    host_tun: Option<Arc<dyn HostTun>>,
) -> Result<CoreControl, Error> {
    let runtime_root = paths.runtime_dir();
    let options = ManagerOptions {
        runtime_dir: Some(runtime_root.join("control")),
        local_ipc_policy: LocalIpcPolicy::Disable,
        windows_shutdown_helper: Some(shutdown_helper.to_owned()),
        core_lifetime,
        ..ManagerOptions::default()
    };
    let working_dir = paths.core_working_dir();
    let _ = nyanpasu_paths::create_dir_all(&working_dir);
    let mut native_store = FsNativeStore::new(working_dir.clone(), StoreOwner::current());
    let geodata_dir = paths.geodata_dir();
    if geodata_dir != working_dir {
        native_store = native_store.with_resource_dir(geodata_dir);
    }
    let native_store = Arc::new(native_store);
    let manager = CoreManager::builder(options)
        .native_store(native_store)
        .stop_strategy(stop_strategy);
    let manager = match host_tun {
        Some(host_tun) => manager.host_tun(host_tun),
        None => manager,
    };

    #[cfg(target_os = "macos")]
    let manager = manager.dns_controller(Arc::new(
        nyanpasu_core_manager::dns::macos::MacosDnsController::new(
            "State:/Network/Service/nyanpasu-dns/DNS".into(),
        ),
    ));

    let manager = manager.build().await.context(BuildManagerSnafu)?;
    let source_dir = runtime_root.join("staging");

    Ok(CoreControl::spawn(
        manager,
        ControlOptions::new(source_dir, working_dir),
    ))
}

pub fn core_spec(
    core: &ClashCore,
    paths: &nyanpasu_paths::PathResolver,
) -> Result<CoreSpec, CoreSpecError> {
    core_spec_with(core, |core| {
        paths.find_binary_path(core.get_executable_name())
    })
}

fn core_spec_with(
    core: &ClashCore,
    find_binary: impl FnOnce(&nyanpasu_utils::core::CoreType) -> std::io::Result<Utf8PathBuf>,
) -> Result<CoreSpec, CoreSpecError> {
    let core_type = core.into();
    let kind = match core {
        ClashCore::ClashRs | ClashCore::ClashRsAlpha => CoreKind::ClashRust,
        ClashCore::Mihomo | ClashCore::MihomoAlpha => CoreKind::Mihomo,
        ClashCore::Meow | ClashCore::MeowAlpha => CoreKind::Meow,
    };
    let binary_path = find_binary(&core_type).context(FindCoreBinarySnafu { core: *core })?;

    Ok(CoreSpec {
        kind,
        binary_path,
        version: None,
        features: vec![],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_utils::process::StopStrategy;

    #[tokio::test]
    async fn the_local_host_spawns_under_a_temp_root() {
        let root = tempfile::TempDir::new().unwrap();
        let paths = crate::utils::test_support::test_paths(
            root.path().join("config"),
            root.path().join("data"),
        );

        let control = build(
            &paths,
            &root.path().join("helper.exe"),
            Arc::new(AtomicStopStrategy::new(StopStrategy::default())),
            CoreLifetime::Independent,
            None,
        )
        .await
        .unwrap();

        let _ = control.status();
        assert!(!control.executor_is_closed());
    }

    #[tokio::test]
    async fn volatile_runtime_and_core_dirs_do_not_create_runtime_in_persistent_roots() {
        let root = tempfile::tempdir().unwrap();
        let cfg = Utf8PathBuf::from_path_buf(root.path().join("etc/config")).unwrap();
        let data = Utf8PathBuf::from_path_buf(root.path().join("etc/data")).unwrap();
        let run = Utf8PathBuf::from_path_buf(root.path().join("tmp/run")).unwrap();
        let paths = PathResolver::with_base_dirs(cfg.clone(), data.clone()).with_overrides(
            nyanpasu_paths::PathOverrides {
                runtime_dir: Some(run.clone()),
                ..nyanpasu_paths::PathOverrides::default()
            },
        );

        let control = build(
            &paths,
            &root.path().join("helper.exe"),
            Arc::new(AtomicStopStrategy::new(StopStrategy::default())),
            CoreLifetime::Independent,
            None,
        )
        .await
        .unwrap();

        let _ = control.status();
        assert!(!control.executor_is_closed());
        assert!(run.join("core").is_dir());
        assert!(!cfg.join("runtime").exists());
        assert!(!data.join("native-store").exists());
    }

    #[test]
    fn core_spec_maps_every_clash_core_variant() {
        let root = tempfile::TempDir::new().unwrap();
        let variants = [
            (ClashCore::ClashRs, CoreKind::ClashRust),
            (ClashCore::Mihomo, CoreKind::Mihomo),
            (ClashCore::MihomoAlpha, CoreKind::Mihomo),
            (ClashCore::ClashRsAlpha, CoreKind::ClashRust),
            (ClashCore::Meow, CoreKind::Meow),
            (ClashCore::MeowAlpha, CoreKind::Meow),
        ];

        for (core, expected_kind) in variants {
            let spec = core_spec_with(&core, |core_type| {
                Ok(
                    Utf8PathBuf::from_path_buf(root.path().join(core_type.get_executable_name()))
                        .unwrap(),
                )
            })
            .unwrap();
            assert_eq!(spec.kind, expected_kind);
            assert!(!spec.binary_path.as_str().is_empty());
        }
    }
}
