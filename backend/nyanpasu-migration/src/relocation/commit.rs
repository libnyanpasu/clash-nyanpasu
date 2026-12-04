//! The commit: one atomic write of the location file, and the tidying after it.

use std::io;

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_paths::{LocationFile, PathResolver, Root, location};

use super::{RelocationFailure, RelocationIntent};

/// The custom config dir older Windows versions kept in the registry. The application
/// reads it through the resolver and clears it once the location file has taken it over.
pub trait LegacyConfigDirStore {
    /// The value, when one is set.
    fn read(&self) -> Option<Utf8PathBuf>;
    /// Removes the value; an absent value counts as removed.
    fn clear(&self) -> io::Result<()>;
}

/// The location file that switches both directories to where `intent` moves them.
///
/// A moved directory is written unless it goes to its default and no registry value
/// would take over once the field is gone. A directory that stays keeps its field; a
/// config dir that only the registry names gets the registry's value, so the registry can
/// be cleared afterwards.
pub(crate) fn committed_location_file(
    paths: &PathResolver,
    intent: &RelocationIntent,
    current: &LocationFile,
    legacy: Option<&Utf8Path>,
) -> LocationFile {
    let field = |root: Root| -> Option<Utf8PathBuf> {
        match intent.dir_move(root) {
            Some(dir_move) => {
                let keeps_registry_away = root == Root::Config && legacy.is_some();
                (dir_move.to != paths.location(root).default || keeps_registry_away)
                    .then(|| dir_move.to.clone())
            }
            None => current.dir(root).map(Utf8Path::to_owned).or_else(|| {
                (root == Root::Config)
                    .then(|| legacy.map(Utf8Path::to_owned))
                    .flatten()
            }),
        }
    };
    LocationFile {
        config: field(Root::Config),
        data: field(Root::Data),
    }
}

/// Switches both directories. Nothing before this changes what the next launch resolves.
pub(crate) fn commit(
    paths: &PathResolver,
    intent: &RelocationIntent,
    legacy: &dyn LegacyConfigDirStore,
) -> Result<(), RelocationFailure> {
    let file = paths.location_file();
    let failed = |error: &dyn std::fmt::Display| RelocationFailure::Commit {
        path: file.to_owned(),
        message: error.to_string(),
    };
    let current = location::read(file)
        .map_err(|error| failed(&error))?
        .unwrap_or_default();
    let legacy = legacy.read();
    let value = committed_location_file(paths, intent, &current, legacy.as_deref());
    location::write(file, &value).map_err(|error| failed(&error))
}

/// After a commit: clears the registry value, then drops location fields equal to the
/// default. Each step leaves the resolution unchanged, so a failure is only logged and the
/// next run repeats it.
pub(crate) fn finalize(paths: &PathResolver, legacy: &dyn LegacyConfigDirStore) {
    let mut registry_cleared = true;
    if legacy.read().is_some()
        && let Err(error) = legacy.clear()
    {
        registry_cleared = false;
        tracing::warn!(%error, "failed to clear the legacy config dir from the registry");
    }
    let file = paths.location_file();
    let Ok(Some(current)) = location::read(file) else {
        return;
    };
    let mut value = current.clone();
    let is_default =
        |root: Root, dir: &Option<Utf8PathBuf>| dir.as_ref() == Some(&paths.location(root).default);
    // The registry would take over a config dir the file no longer names.
    if registry_cleared && is_default(Root::Config, &value.config) {
        value.config = None;
    }
    if is_default(Root::Data, &value.data) {
        value.data = None;
    }
    if value != current
        && let Err(error) = location::write(file, &value)
    {
        tracing::warn!(%file, %error, "failed to normalize the storage location file");
    }
}
