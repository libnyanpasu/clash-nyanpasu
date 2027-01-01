//! Resolve the device's actual executable, with no fallback on damaged managed data.

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::{
    core_compat::{BinarySha256, BlockReason, CoreIdentity},
    core_install::ManagedCoreStore,
    core_version::{CoreOrigin, CoreVersionReader, ResolvedCore},
};
use nyanpasu_paths::PathResolver;
use std::{fs::File, path::PathBuf, sync::Arc};

/// Version queries, lifecycle admission and diagnostics use the same slot resolver.
pub struct CorePrograms {
    paths: PathResolver,
    managed: Arc<dyn ManagedCoreStore>,
}

impl CorePrograms {
    pub fn new(paths: PathResolver, managed: Arc<dyn ManagedCoreStore>) -> Self {
        Self { paths, managed }
    }

    pub fn filesystem(paths: PathResolver) -> Self {
        let managed = Arc::new(crate::core_install::FsBinaryInstaller::new(paths.clone()));
        Self::new(paths, managed)
    }

    async fn probe(
        core: ClashCore,
        path: PathBuf,
        origin: CoreOrigin,
    ) -> Result<ResolvedCore, BlockReason> {
        let binary = path.clone();
        let digest = tokio::task::spawn_blocking(move || {
            let meta = std::fs::symlink_metadata(&binary)?;
            if !meta.is_file() {
                return Err(std::io::Error::other("expected an ordinary executable"));
            }
            BinarySha256::read(File::open(binary)?)
        })
        .await
        .map_err(|error| match error.try_into_panic() {
            Ok(payload) => std::panic::resume_unwind(payload),
            Err(cancelled) => cancelled,
        })
        .map_err(|_| BlockReason::InvalidRecord)?
        .map_err(|_| BlockReason::InvalidRecord)?;
        let mut command = tokio::process::Command::new(&path);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let argument = nyanpasu_contracts::core_compat::version_flag(core);
        let output = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            command.arg(argument).kill_on_drop(true).output(),
        )
        .await
        .map_err(|_| BlockReason::InvalidRecord)?
        .map_err(|_| BlockReason::InvalidRecord)?;
        if !output.status.success() {
            return Err(BlockReason::InvalidRecord);
        }
        let banner = std::str::from_utf8(&output.stdout).map_err(|_| BlockReason::InvalidRecord)?;
        let identity = CoreIdentity::from_banner(core, digest, banner, None)
            .map_err(|_| BlockReason::InvalidRecord)?;
        Ok(ResolvedCore {
            path,
            identity,
            origin,
        })
    }
}

#[async_trait]
impl CoreVersionReader for CorePrograms {
    async fn resolve(&self, core: ClashCore) -> Result<ResolvedCore, BlockReason> {
        if let Some(record) = self
            .managed
            .current(core)
            .await
            .map_err(|_| BlockReason::InvalidRecord)?
        {
            let path = self
                .paths
                .managed_core_path(
                    core.binary_name(),
                    &record.identity.binary_sha256().to_string(),
                )
                .into_std_path_buf();
            return Ok(ResolvedCore {
                path,
                identity: record.identity,
                origin: CoreOrigin::Managed(record.provenance),
            });
        }
        let executable = format!("{}{}", core.binary_name(), std::env::consts::EXE_SUFFIX);
        if let Some(path) = self.paths.core_binary_override(&executable) {
            return Self::probe(core, path.as_std_path().to_owned(), CoreOrigin::External).await;
        }
        // Older installers left optional sidecars behind. Do not even run
        // their version probes when no managed installation exists.
        if core != ClashCore::Mihomo {
            return Err(BlockReason::Missing);
        }
        let path = self
            .paths
            .find_bundled_binary(&executable)
            .map_err(|_| BlockReason::Missing)?;
        Self::probe(core, path.into_std_path_buf(), CoreOrigin::Bundled).await
    }
}
