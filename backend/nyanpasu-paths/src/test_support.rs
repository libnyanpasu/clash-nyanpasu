//! Resolution from explicit sources, for tests in other crates: the same rules as
//! [`PathResolver::discover`], with the platform defaults and the registry value given.

use std::collections::BTreeMap;

use camino::Utf8PathBuf;

use crate::{
    InstallDirError, LOCATION_FILE, PathResolver, StorageEnvironment, StorageLocationError,
    location,
};

/// Every input of a resolution.
#[derive(Debug, Clone, Default)]
pub struct Sources {
    pub app_name: String,
    pub default_config: Utf8PathBuf,
    pub default_data: Utf8PathBuf,
    pub environment: StorageEnvironment,
    pub legacy_config: Option<Utf8PathBuf>,
    /// Both portable directories, when the package is portable.
    pub portable: Option<(Utf8PathBuf, Utf8PathBuf)>,
    pub install_dir: Option<Utf8PathBuf>,
}

/// Resolves `sources`; the location file is read from the default config dir.
pub fn resolve(sources: &Sources) -> Result<PathResolver, StorageLocationError> {
    let location_sources = location::Sources {
        app_name: &sources.app_name,
        portable: sources.portable.clone(),
        environment: &sources.environment,
        location_file: sources.default_config.join(LOCATION_FILE),
        legacy_config: sources.legacy_config.clone(),
        default_config: sources.default_config.clone(),
        default_data: sources.default_data.clone(),
    };
    let install_dir = sources.install_dir.clone().ok_or(InstallDirError::Unknown);
    PathResolver::from_sources(&location_sources, install_dir, BTreeMap::new())
}
