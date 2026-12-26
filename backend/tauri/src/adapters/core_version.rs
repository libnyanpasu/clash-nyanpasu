//! Finds the bundled cores beside the Tauri executable at each version read.

use std::path::PathBuf;

use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::core_version::{CoreBinarySource, CoreVersionError, RunCoreVersionSnafu};
use snafu::ResultExt as _;

pub struct TauriCoreBinarySource;

impl CoreBinarySource for TauriCoreBinarySource {
    fn core_binary(&self, core: ClashCore) -> Result<PathBuf, CoreVersionError> {
        tauri::utils::platform::current_exe()
            .map(|executable| nyanpasu_os::core_version::sidecar_binary(&executable, core))
            .map_err(anyhow::Error::from)
            .context(RunCoreVersionSnafu { core })
    }
}
