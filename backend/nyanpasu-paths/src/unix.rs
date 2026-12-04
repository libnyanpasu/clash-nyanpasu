use crate::{DiscoverError, HostInputs, Root, suggested};
use camino::Utf8PathBuf;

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

/// There is no portable layout off Windows.
pub(super) fn portable_dirs(_inputs: &HostInputs) -> Result<Option<Dirs>, DiscoverError> {
    Ok(None)
}

/// Only Windows versions wrote a custom config dir to the registry.
pub(super) fn legacy_config_dir(_app_name: &str) -> Option<Utf8PathBuf> {
    None
}

pub(super) fn executable_name(name: &str) -> String {
    name.to_owned()
}

pub(super) fn directory_name(app_name: &str) -> String {
    use convert_case::{Case, Casing};
    if cfg!(target_os = "macos") {
        app_name.to_case(Case::Title)
    } else {
        app_name.to_owned()
    }
}
