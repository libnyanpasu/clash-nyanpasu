//! The custom config dir older Windows versions kept in the registry, behind the
//! relocation's [`LegacyConfigDirStore`] port. Other platforms never had one.

use std::io;

use camino::Utf8PathBuf;
use nyanpasu_migration::relocation::LegacyConfigDirStore;

/// The registry value of this build's application name.
pub(crate) struct RegistryConfigDir {
    #[cfg_attr(
        not(windows),
        expect(dead_code, reason = "only Windows has the registry")
    )]
    app_name: &'static str,
}

impl RegistryConfigDir {
    pub(crate) fn new(app_name: &'static str) -> Self {
        Self { app_name }
    }
}

#[cfg(windows)]
impl LegacyConfigDirStore for RegistryConfigDir {
    fn read(&self) -> Option<Utf8PathBuf> {
        nyanpasu_paths::registry::custom_config_dir(self.app_name)
            .ok()
            .flatten()
    }

    fn clear(&self) -> io::Result<()> {
        nyanpasu_paths::registry::clear_custom_config_dir(self.app_name).map_err(io::Error::other)
    }
}

#[cfg(not(windows))]
impl LegacyConfigDirStore for RegistryConfigDir {
    fn read(&self) -> Option<Utf8PathBuf> {
        None
    }

    fn clear(&self) -> io::Result<()> {
        Ok(())
    }
}
