use std::sync::Arc;

use camino::Utf8PathBuf;
use nyanpasu_config::application::ClashCore;
pub use nyanpasu_core_manager::CoreLifetime;
use nyanpasu_core_manager::{
    ControlOptions, CoreControl, CoreKind, CoreManager, CoreSpec, LocalIpcPolicy, ManagerOptions,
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

/// Builds the local core host with the stop strategy shared by its process supervisors.
///
/// # Errors
/// Returns an error if core manager construction fails.
pub async fn build(
    paths: &PathResolver,
    shutdown_helper: &std::path::Path,
    stop_strategy: Arc<AtomicStopStrategy>,
    core_lifetime: CoreLifetime,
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
        .stop_strategy(stop_strategy)
        .platform_dns_controller()
        .build()
        .await
        .context(BuildManagerSnafu)?;
    let source_dir = runtime_root.join("staging");

    Ok(CoreControl::spawn(
        manager,
        ControlOptions::new(source_dir, working_dir),
    ))
}

/// Resolves the process specification for the selected core using shell-provided paths.
pub type CoreSpecResolver = dyn Fn(
        &nyanpasu_config::application::ClashCore,
    ) -> futures::future::BoxFuture<
        'static,
        Result<nyanpasu_core_manager::CoreSpec, CoreSpecError>,
    > + Send
    + Sync;

/// Resolve the effective program each time a candidate is checked or submitted.
pub fn resolver(
    reader: Arc<dyn nyanpasu_contracts::core_version::CoreVersionReader>,
) -> Arc<CoreSpecResolver> {
    Arc::new(move |&core| {
        let reader = Arc::clone(&reader);
        Box::pin(async move {
            let program = reader
                .resolve(core)
                .await
                .map_err(|reason| CoreSpecError::CoreBlock { core, reason })?;
            admitted_spec(core, program.path, &program.identity)
        })
    })
}

/// Admit the actual staged binary before validating the new configuration.
pub(crate) fn candidate_spec(
    artifact: &nyanpasu_updater::PreparedCoreBinary,
) -> Result<CoreSpec, CoreSpecError> {
    admitted_spec(
        artifact.target,
        artifact.source.clone(),
        &artifact.record.identity,
    )
}

fn admitted_spec(
    core: ClashCore,
    path: std::path::PathBuf,
    identity: &nyanpasu_contracts::core_compat::CoreIdentity,
) -> Result<CoreSpec, CoreSpecError> {
    let blocked = |reason| CoreSpecError::CoreBlock { core, reason };
    use nyanpasu_contracts::core_compat::{BlockReason, CorePolicy, POLICY_BYTES};
    let policy: CorePolicy =
        serde_json::from_slice(POLICY_BYTES).map_err(|_| blocked(BlockReason::InvalidPolicy))?;
    if identity.slot() != core {
        return Err(blocked(BlockReason::InvalidRecord));
    }
    policy.check(identity).map_err(blocked)?;
    let path = Utf8PathBuf::from_path_buf(path).map_err(|_| blocked(BlockReason::InvalidRecord))?;
    let mut spec = core_spec_with(&core, |_| Ok(path))?;
    spec.version = Some(identity.version().to_owned());
    spec.execution_guard = Some(Arc::new(ProgramGuard(identity.binary_sha256())));
    Ok(spec)
}

/// Supervisor restarts reuse the admitted spec, so re-read its bytes on each execution.
#[derive(Debug)]
struct ProgramGuard(nyanpasu_contracts::core_compat::BinarySha256);

impl nyanpasu_core_manager::spec::ExecutionGuard for ProgramGuard {
    fn acquire(&self, path: &camino::Utf8Path) -> std::io::Result<Box<dyn Send + Sync>> {
        let file = std::fs::File::open(path)?;
        if nyanpasu_contracts::core_compat::BinarySha256::read(&file)? != self.0 {
            return Err(std::io::Error::other(
                "core executable changed since admission",
            ));
        }
        Ok(Box::new(file))
    }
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
        execution_guard: None,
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
    fn supervisor_refuses_a_program_changed_since_admission() {
        use nyanpasu_contracts::core_compat::{BinarySha256, CoreIdentity};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("core");
        std::fs::write(&path, b"verified").unwrap();
        let digest = BinarySha256::read(&b"verified"[..]).unwrap();
        let core = ClashCore::Mihomo;
        let id = CoreIdentity::from_banner(core, digest, "Mihomo Meta v1.19.33", None).unwrap();
        let spec = admitted_spec(core, path.clone(), &id).unwrap();
        let guard = spec.execution_guard.unwrap();
        assert!(guard.acquire(&spec.binary_path).is_ok());
        std::fs::write(&path, b"replaced").unwrap();
        assert!(guard.acquire(&spec.binary_path).is_err());
        assert!(admitted_spec(ClashCore::ClashRs, path, &id).is_err());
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
