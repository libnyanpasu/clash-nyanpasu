//! Core version probes using a shell-provided binary source.

use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use async_trait::async_trait;
use nyanpasu_config::application::ClashCore;
use snafu::{ResultExt, ensure};

use nyanpasu_contracts::core_version::{
    self, CoreBinarySource, CoreVersionError, CoreVersionExitSnafu, CoreVersionReader,
    RunCoreVersionSnafu,
};

pub struct ProcessCoreVersionReader {
    binaries: Arc<dyn CoreBinarySource>,
}

impl ProcessCoreVersionReader {
    pub fn new(binaries: Arc<dyn CoreBinarySource>) -> Self {
        Self { binaries }
    }
}

#[async_trait]
impl CoreVersionReader for ProcessCoreVersionReader {
    async fn read(&self, core: ClashCore) -> Result<String, CoreVersionError> {
        let argument = match core {
            ClashCore::ClashRs | ClashCore::ClashRsAlpha => "-V",
            _ => "-v",
        };
        let binary = self.binaries.core_binary(core)?;
        let mut command = tokio::process::Command::new(binary);
        #[cfg(windows)]
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW, as tauri-plugin-shell does.
        let output = command
            .arg(argument)
            .output()
            .await
            .map_err(anyhow::Error::from)
            .context(RunCoreVersionSnafu { core })?;
        ensure!(output.status.success(), CoreVersionExitSnafu { core });
        core_version::parse_version(core, &String::from_utf8_lossy(&output.stdout))
    }
}

/// The path of a core bundled beside `executable`, which the test harness runs from `deps/`.
pub fn sidecar_binary(executable: &Path, core: ClashCore) -> PathBuf {
    let directory = executable.parent().expect("the executable has a parent");
    let directory = if directory.ends_with("deps") {
        directory.parent().unwrap_or(directory)
    } else {
        directory
    };
    directory.join(format!(
        "{}{}",
        core.binary_name(),
        std::env::consts::EXE_SUFFIX
    ))
}

#[cfg(test)]
mod tests {
    use nyanpasu_contracts::core_version::MockCoreBinarySource;

    use super::*;

    #[test]
    fn a_sidecar_lies_beside_the_executable() {
        let expected = Path::new("app").join(format!("mihomo{}", std::env::consts::EXE_SUFFIX));
        for executable in ["app/nyanpasu", "app/deps/nyanpasu"] {
            assert_eq!(
                sidecar_binary(Path::new(executable), ClashCore::Mihomo),
                expected
            );
        }
    }

    #[tokio::test]
    async fn version_probe_resolves_the_binary_on_each_read() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("first/mihomo");
        let second = dir.path().join("second/mihomo");
        let mut sequence = mockall::Sequence::new();
        let mut source = MockCoreBinarySource::new();
        source
            .expect_core_binary()
            .with(mockall::predicate::eq(ClashCore::Mihomo))
            .times(1)
            .in_sequence(&mut sequence)
            .return_once(move |_| Ok(first));
        source
            .expect_core_binary()
            .with(mockall::predicate::eq(ClashCore::Mihomo))
            .times(1)
            .in_sequence(&mut sequence)
            .return_once(move |_| Ok(second));
        let reader = ProcessCoreVersionReader::new(Arc::new(source));
        // The same core twice: a reader that cached the path per core would
        // make only the first call.
        for core in [ClashCore::Mihomo; 2] {
            let error = reader.read(core).await.unwrap_err();
            assert!(
                matches!(error, CoreVersionError::RunCoreVersion { core: actual, .. } if actual == core)
            );
        }
    }

    #[tokio::test]
    async fn version_probe_resolution_failure_stays_a_read_error() {
        let dir = tempfile::tempdir().unwrap();
        let missing: PathBuf = dir.path().join("missing");
        let cause = std::fs::read(missing).unwrap_err();
        let expected = cause.to_string();
        let mut source = MockCoreBinarySource::new();
        source
            .expect_core_binary()
            .times(1)
            .return_once(move |core| {
                Err(anyhow::Error::from(cause)).context(RunCoreVersionSnafu { core })
            });
        let reader = ProcessCoreVersionReader::new(Arc::new(source));
        let error = reader.read(ClashCore::Mihomo).await.unwrap_err();
        match error {
            CoreVersionError::RunCoreVersion { core, source } => {
                assert_eq!(core, ClashCore::Mihomo);
                assert_eq!(source.to_string(), expected);
                assert!(source.downcast_ref::<std::io::Error>().is_some());
            }
            other => panic!("resolution failure changed: {other:?}"),
        }
    }
}
