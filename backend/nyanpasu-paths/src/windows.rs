use crate::{
    DiscoverError, HostInputs, Root, error::discover_error::PortableInstallDirSnafu, registry,
    suggested,
};
use camino::Utf8PathBuf;
use snafu::ResultExt as _;

type Dirs = (Utf8PathBuf, Utf8PathBuf);

/// The OS defaults of the config and data dirs.
pub(super) fn default_dirs(
    app_name: &str,
) -> (
    Result<Utf8PathBuf, DiscoverError>,
    Result<Utf8PathBuf, DiscoverError>,
) {
    let name = directory_name(app_name);
    (
        suggested(
            Root::Config,
            nyanpasu_utils::dirs::suggest_config_dir(&name),
        ),
        suggested(Root::Data, nyanpasu_utils::dirs::suggest_data_dir(&name)),
    )
}

/// Both directories beside the executable, when the package is portable.
pub(super) fn portable_dirs(inputs: &HostInputs) -> Result<Option<Dirs>, DiscoverError> {
    if !inputs.portable {
        return Ok(None);
    }
    let install_dir = inputs
        .install_dir
        .as_deref()
        .map_err(Clone::clone)
        .context(PortableInstallDirSnafu)?;
    Ok(Some((
        install_dir.join(".config").join(&inputs.app_name),
        install_dir.join(".data").join(&inputs.app_name),
    )))
}

/// The custom config dir older versions wrote to the registry. A registry that cannot be
/// read counts as unset.
pub(super) fn legacy_config_dir(app_name: &str) -> Option<Utf8PathBuf> {
    registry::custom_config_dir(app_name).ok().flatten()
}

pub(super) fn executable_name(name: &str) -> String {
    if name.ends_with(".exe") {
        name.to_owned()
    } else {
        format!("{name}.exe")
    }
}

pub(super) fn directory_name(app_name: &str) -> String {
    use convert_case::{Case, Casing};
    app_name.to_case(Case::Title)
}

#[cfg(test)]
mod tests {
    use crate::{DiscoverError, HostInputs, InstallDirError, PathResolver};
    use camino::Utf8PathBuf;
    use std::collections::BTreeMap;

    fn inputs(install_dir: Result<Utf8PathBuf, InstallDirError>) -> HostInputs {
        HostInputs {
            app_name: "clash-nyanpasu".into(),
            install_dir,
            portable: true,
            development_binaries: BTreeMap::new(),
            environment: Default::default(),
        }
    }

    #[test]
    fn the_portable_layout_keeps_config_and_data_beside_the_executable() {
        let root = tempfile::tempdir().unwrap();
        let install = Utf8PathBuf::from_path_buf(root.path().to_owned()).unwrap();

        let resolver = PathResolver::discover(inputs(Ok(install.clone()))).unwrap();

        assert_eq!(
            resolver.app_config_dir(),
            install.join(".config").join("clash-nyanpasu")
        );
        assert_eq!(
            resolver.app_data_dir(),
            install.join(".data").join("clash-nyanpasu")
        );
        assert_eq!(resolver.app_install_dir().unwrap(), install);
    }

    #[test]
    fn the_portable_layout_needs_the_install_dir() {
        let error = PathResolver::discover(inputs(Err(InstallDirError::NoParent))).unwrap_err();

        assert!(matches!(error, DiscoverError::PortableInstallDir { .. }));
    }
}
