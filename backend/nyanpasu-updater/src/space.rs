//! Free space on the file systems used for staging and installing updates.

use std::path::{Path, PathBuf};

use snafu::{Snafu, ensure};

/// What an installation leaves free on the core's file system.
pub(super) const MARGIN: u64 = 4 * 1024 * 1024;

#[derive(Debug, Snafu)]
#[snafu(display(
    "the update needs {required} bytes in {}, but only {available} are free",
    directory.display()
))]
pub(super) struct InsufficientSpace {
    directory: PathBuf,
    required: u64,
    available: u64,
}

/// Fails when the file system of `directory` has less than `required` bytes left. One that
/// does not report its free space is not refused.
pub(super) fn require(directory: &Path, required: u64) -> Result<(), InsufficientSpace> {
    let available = match fs4::available_space(directory) {
        Ok(available) => available,
        Err(error) => {
            tracing::warn!(%error, "could not read the free space for an update");
            return Ok(());
        }
    };
    ensure!(
        required <= available,
        InsufficientSpaceSnafu {
            directory,
            required,
            available
        }
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_refusal_names_both_sizes() {
        let dir = tempfile::tempdir().unwrap();
        require(dir.path(), 1).unwrap();
        let error = require(dir.path(), u64::MAX).unwrap_err();
        assert_eq!(error.required, u64::MAX);
        assert!(error.available < error.required);
    }
}
