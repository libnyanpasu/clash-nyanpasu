//! The custom config dir older versions kept in the registry. It is still read as the
//! lowest explicit source of the config dir, and cleared once a relocation has absorbed it
//! into the location file.

use crate::{
    RegistryError,
    error::registry_error::{NotUtf8Snafu, OpenSnafu, ReadSnafu, WriteSnafu},
    platform,
};
use camino::Utf8PathBuf;
use snafu::ResultExt as _;
use std::{ffi::OsString, io::ErrorKind};
use winreg::{RegKey, enums::*};

fn key_name(app_name: &str) -> String {
    format!("Software\\{}", platform::directory_name(app_name))
}

/// The custom config dir, or `None` when none is set or the value is empty or relative.
pub fn custom_config_dir(app_name: &str) -> Result<Option<Utf8PathBuf>, RegistryError> {
    let hcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = match hcu.open_subkey(key_name(app_name)) {
        Ok(key) => key,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error).context(OpenSnafu),
    };
    let value: OsString = key.get_value("AppDir").context(ReadSnafu)?;
    let path = Utf8PathBuf::from(
        value
            .into_string()
            .map_err(|value| NotUtf8Snafu { value }.build())?,
    );
    Ok((path.is_absolute()).then_some(path))
}

/// Removes the custom config dir, so the next launch no longer reads it. A key or value
/// that is already gone counts as removed.
pub fn clear_custom_config_dir(app_name: &str) -> Result<(), RegistryError> {
    let hcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = match hcu.open_subkey_with_flags(key_name(app_name), KEY_SET_VALUE) {
        Ok(key) => key,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error).context(OpenSnafu),
    };
    match key.delete_value("AppDir") {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        result => result.context(WriteSnafu),
    }
}
