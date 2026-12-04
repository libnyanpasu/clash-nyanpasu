//! Free-space checks, per volume.
//!
//! A move copies everything before deleting anything, so the target volume must hold the
//! full copy even when it is the source volume as well. Two targets on one volume share
//! its free space; a volume that cannot be identified is assumed to be shared with every
//! other target, which can only make the check stricter.

use std::io;

use camino::{Utf8Path, Utf8PathBuf};
use serde::{Deserialize, Serialize};

/// Margin on top of the copied bytes: filesystem overhead and whatever else writes to the
/// volume meanwhile.
const MARGIN_BYTES: u64 = 64 * 1024 * 1024;

/// Bytes a move needs on one volume: everything copied there, plus a margin.
#[must_use]
pub fn required_bytes(plan_bytes: u64) -> u64 {
    plan_bytes
        .saturating_add(plan_bytes / 20)
        .saturating_add(MARGIN_BYTES)
}

/// The identity of a volume: the device number on Unix, the volume serial on Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "snake_case")]
pub enum VolumeKey {
    Known(u64),
    Unknown,
}

/// The free space of one volume against what the move copies onto it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct VolumeSpace {
    /// A target on the volume, to name it to the user.
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub path: Utf8PathBuf,
    /// The bytes copied there, before [`required_bytes`] adds its margin.
    pub copied: u64,
    pub required: u64,
    pub available: u64,
}

impl VolumeSpace {
    pub fn is_sufficient(&self) -> bool {
        self.available >= self.required
    }
}

/// One target of a move: where it goes, on which volume, how much space is free there and
/// how many bytes are copied to it.
#[derive(Debug, Clone)]
pub(crate) struct Demand<'a> {
    pub path: &'a Utf8Path,
    pub volume: VolumeKey,
    pub available: u64,
    pub bytes: u64,
}

/// Groups the targets by volume. Targets on one known volume add up; an unknown volume
/// joins every target into one group, which is held to the smallest free space seen.
pub(crate) fn by_volume(demands: &[Demand<'_>]) -> Vec<VolumeSpace> {
    let mut groups: Vec<(VolumeKey, VolumeSpace)> = Vec::new();
    let merge_all = demands
        .iter()
        .any(|demand| demand.volume == VolumeKey::Unknown);
    for demand in demands {
        let group = groups
            .iter_mut()
            .find(|(volume, _)| merge_all || *volume == demand.volume);
        match group {
            Some((_, space)) => {
                space.copied = space.copied.saturating_add(demand.bytes);
                space.available = space.available.min(demand.available);
            }
            None => groups.push((
                demand.volume,
                VolumeSpace {
                    path: demand.path.to_owned(),
                    copied: demand.bytes,
                    required: 0,
                    available: demand.available,
                },
            )),
        }
    }
    groups
        .into_iter()
        .map(|(_, mut space)| {
            space.required = required_bytes(space.copied);
            space
        })
        .collect()
}

/// Identifies volumes and reads their free space. [`FsVolumes`] asks the filesystem;
/// tests inject fixed values.
pub trait Volumes {
    /// The volume holding the existing directory `dir`.
    fn volume(&self, dir: &Utf8Path) -> VolumeKey;
    /// The bytes the current user can still write to the volume holding `dir`.
    fn available(&self, dir: &Utf8Path) -> io::Result<u64>;
}

/// The real volumes.
#[derive(Debug, Clone, Copy, Default)]
pub struct FsVolumes;

impl Volumes for FsVolumes {
    fn volume(&self, dir: &Utf8Path) -> VolumeKey {
        volume_key(dir)
    }

    fn available(&self, dir: &Utf8Path) -> io::Result<u64> {
        available_space(dir)
    }
}

/// The closest directory at or above `path` that exists: the one a new directory would be
/// created on.
pub(crate) fn existing_ancestor(path: &Utf8Path) -> Option<&Utf8Path> {
    path.ancestors().find(|ancestor| ancestor.is_dir())
}

/// The bytes the current user can still write to the volume holding `dir`.
pub(crate) fn available_space(dir: &Utf8Path) -> io::Result<u64> {
    fs4::available_space(dir)
}

/// The volume holding the existing directory `dir`.
#[cfg(unix)]
pub(crate) fn volume_key(dir: &Utf8Path) -> VolumeKey {
    use std::os::unix::fs::MetadataExt as _;
    match std::fs::metadata(dir) {
        Ok(metadata) => VolumeKey::Known(metadata.dev()),
        Err(_) => VolumeKey::Unknown,
    }
}

/// The volume holding the existing directory `dir`.
#[cfg(windows)]
pub(crate) fn volume_key(dir: &Utf8Path) -> VolumeKey {
    match windows_volume_serial(dir) {
        Ok(serial) => VolumeKey::Known(u64::from(serial)),
        Err(_) => VolumeKey::Unknown,
    }
}

#[cfg(windows)]
fn windows_volume_serial(dir: &Utf8Path) -> io::Result<u32> {
    use std::os::windows::{fs::OpenOptionsExt as _, io::AsRawHandle as _};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, GetVolumeInformationByHandleW,
    };

    // A directory handle needs backup semantics; reading attributes needs no access right.
    let handle = std::fs::OpenOptions::new()
        .access_mode(0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(dir)?;
    let mut serial = 0u32;
    // SAFETY: the handle is open for the duration of the call, the only out-pointer is a
    // live `u32`, and every buffer the call could fill is null with a zero length.
    let succeeded = unsafe {
        GetVolumeInformationByHandleW(
            handle.as_raw_handle(),
            std::ptr::null_mut(),
            0,
            &mut serial,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };
    if succeeded == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(serial)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demand(path: &str, volume: VolumeKey, available: u64, bytes: u64) -> Demand<'_> {
        Demand {
            path: Utf8Path::new(path),
            volume,
            available,
            bytes,
        }
    }

    #[test]
    fn the_margin_is_five_percent_plus_a_constant() {
        assert_eq!(required_bytes(0), MARGIN_BYTES);
        assert_eq!(required_bytes(2000), 2100 + MARGIN_BYTES);
        assert_eq!(required_bytes(u64::MAX), u64::MAX);
    }

    #[test]
    fn targets_on_one_volume_add_up() {
        let groups = by_volume(&[
            demand("/a/config", VolumeKey::Known(1), 500, 100),
            demand("/a/data", VolumeKey::Known(1), 500, 300),
        ]);

        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].copied, 400);
        assert_eq!(groups[0].required, required_bytes(400));
        assert_eq!(groups[0].path, "/a/config");
    }

    #[test]
    fn targets_on_different_volumes_are_checked_apart() {
        let groups = by_volume(&[
            demand("/a/config", VolumeKey::Known(1), u64::MAX, 100),
            demand("/b/data", VolumeKey::Known(2), 10, 300),
        ]);

        assert_eq!(groups.len(), 2);
        assert!(groups[0].is_sufficient());
        assert!(!groups[1].is_sufficient());
    }

    #[test]
    fn an_unknown_volume_joins_every_target_at_the_smallest_free_space() {
        let groups = by_volume(&[
            demand("/a/config", VolumeKey::Known(1), 900, 100),
            demand("/b/data", VolumeKey::Unknown, 700, 300),
        ]);

        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].copied, 400);
        assert_eq!(groups[0].available, 700);
    }

    #[test]
    fn the_volume_of_a_real_directory_is_known() {
        let dir = tempfile::tempdir().unwrap();
        let dir = Utf8Path::from_path(dir.path()).unwrap();

        assert!(matches!(volume_key(dir), VolumeKey::Known(_)));
        assert!(available_space(dir).unwrap() > 0);
        assert_eq!(existing_ancestor(&dir.join("a/b")), Some(dir));
    }
}
