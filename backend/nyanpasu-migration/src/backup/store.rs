//! The backups directory as a collection of [`Backup`] values.
//!
//! A pure service over the filesystem. Each directory is read into a [`Backup`] at one
//! boundary, [`Backup::try_from_path`]; [`BackupStore`] lists, prunes, looks up and
//! deletes those values, so every operation applies the same rules: links, files and
//! in-progress `.partial` directories are never backups.

use std::{
    fs, io,
    path::{Component, Path, PathBuf},
    time::SystemTime,
};

use jiff::Timestamp;
use serde::Serialize;

use super::{
    BackupError, KEEP_MANUAL_BACKUPS, MANIFEST_FILE, MANUAL_PREFIX, MIGRATION_PREFIX, ManifestKind,
    STAMP_LEN, SYNC_PREFIX, io_error, is_partial,
};

/// The name of a direct child of the backups dir: one normal path component, not a
/// `.partial`. Every path a caller names to open or delete goes through [`BackupName::parse`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupName(String);

impl BackupName {
    /// Accepts a name that cannot leave the backups dir: no separator, drive or stream
    /// prefix (`:`), `.`/`..`, or in-progress `.partial`.
    ///
    /// # Errors
    /// Returns [`BackupError::InvalidName`] for any other name.
    pub fn parse(name: &str) -> Result<Self, BackupError> {
        let mut components = Path::new(name).components();
        let single_normal = matches!(
            (components.next(), components.next()),
            (Some(Component::Normal(_)), None)
        );
        let forbidden = name.contains(['/', '\\', ':', '\0']);
        if !single_normal || forbidden || name == "." || name == ".." || is_partial(name) {
            return Err(BackupError::InvalidName {
                name: name.to_owned(),
            });
        }
        Ok(Self(name.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// What made a backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename = "ConfigBackupOrigin", tag = "type", rename_all = "snake_case")]
pub enum BackupOrigin {
    Manual,
    /// Taken before joining a configuration sync vault.
    Sync,
    /// Taken before an upgrade from `from` to `target`, as far as the manifest or the
    /// name records them.
    Migration {
        from: Option<String>,
        target: Option<String>,
    },
    /// A directory this application did not name, such as one copied in by hand.
    Other,
}

/// Where [`Backup::created_at`] was read from, most trusted first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CreatedAtSource {
    Manifest,
    Name,
    FileCreated,
    FileModified,
}

/// When a backup was made.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BackupTime {
    pub at: Timestamp,
    pub source: CreatedAtSource,
}

/// One backup directory and what it records about itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Backup {
    pub name: BackupName,
    pub path: PathBuf,
    pub origin: BackupOrigin,
    /// From the manifest, then the name, then the directory's creation and modification
    /// times; `None` when none of them records a time.
    pub created_at: Option<BackupTime>,
    pub app_version: Option<String>,
    /// The size of the regular files below it; links are not followed.
    pub bytes: u64,
    /// Orders the backups of one second for pruning.
    modified: Option<SystemTime>,
}

/// Why a path is not a backup.
#[derive(Debug, thiserror::Error)]
pub enum BackupParseError {
    #[error("not the name of a backup: {name:?}")]
    InvalidName { name: String },
    #[error("a link is not a backup: {}", path.display())]
    Link { path: PathBuf },
    #[error("not a directory: {}", path.display())]
    NotADirectory { path: PathBuf },
    #[error("failed to read {}", path.display())]
    Io {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
}

/// The fields of a written manifest a backup reads. Every field is optional, so a
/// manifest from another version still yields what it has.
#[derive(serde::Deserialize)]
struct ManifestHeader {
    kind: Option<ManifestKind>,
    created_at: Option<String>,
    app_version: Option<String>,
    from_version: Option<String>,
    target_version: Option<String>,
}

impl Backup {
    /// Reads the backup directory at `path`. The directory itself is not followed if it
    /// is a link. A missing or unreadable manifest is not an error: the name and the
    /// filesystem then supply what they can.
    ///
    /// # Errors
    /// [`BackupParseError`] when `path` is not a backup directory or cannot be read.
    pub fn try_from_path(path: &Path) -> Result<Self, BackupParseError> {
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| BackupName::parse(name).ok())
            .ok_or_else(|| BackupParseError::InvalidName {
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
            })?;
        let metadata = fs::symlink_metadata(path).map_err(|source| BackupParseError::Io {
            path: path.to_owned(),
            source,
        })?;
        if metadata.file_type().is_symlink() {
            return Err(BackupParseError::Link {
                path: path.to_owned(),
            });
        }
        if !metadata.is_dir() {
            return Err(BackupParseError::NotADirectory {
                path: path.to_owned(),
            });
        }

        let header = fs::read(path.join(MANIFEST_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<ManifestHeader>(&bytes).ok());
        let created_at = header
            .as_ref()
            .and_then(|header| header.created_at.as_deref()?.parse().ok())
            .map(|at| BackupTime {
                at,
                source: CreatedAtSource::Manifest,
            })
            .or_else(|| {
                name_stamp(name.as_str()).map(|at| BackupTime {
                    at,
                    source: CreatedAtSource::Name,
                })
            })
            .or_else(|| file_time(metadata.created().ok()?, CreatedAtSource::FileCreated))
            .or_else(|| file_time(metadata.modified().ok()?, CreatedAtSource::FileModified));

        Ok(Self {
            origin: origin(name.as_str(), header.as_ref()),
            created_at,
            app_version: header.and_then(|header| header.app_version),
            bytes: dir_size(path),
            modified: metadata.modified().ok(),
            path: path.to_owned(),
            name,
        })
    }

    /// The order pruning removes backups of `prefix` in, oldest first: names carry a
    /// fixed-width UTC stamp, and the modification time orders the backups of one second.
    fn prune_key(&self, prefix: &str) -> Option<(&str, Option<SystemTime>, &str)> {
        let name = self.name.as_str();
        let stamp = name
            .strip_prefix(prefix)?
            .get(..STAMP_LEN)
            .unwrap_or_default();
        Some((stamp, self.modified, name))
    }
}

impl TryFrom<&Path> for Backup {
    type Error = BackupParseError;

    fn try_from(path: &Path) -> Result<Self, Self::Error> {
        Self::try_from_path(path)
    }
}

/// A backup as [`BackupStore::list`] reports it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListedBackup {
    pub backup: Backup,
    /// The next manual backup prunes it: it is among the oldest manual backups once
    /// [`KEEP_MANUAL_BACKUPS`] exist, in the order [`BackupStore::prune`] uses.
    pub pruned_next: bool,
}

/// The backups in one directory, usually `<data>/backups`.
#[derive(Debug, Clone)]
pub struct BackupStore {
    dir: PathBuf,
}

impl BackupStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// Lists the backups, newest first by (time, name). Leftover `.partial`
    /// directories, files and links are not listed. A missing directory is empty.
    ///
    /// # Errors
    /// [`BackupError::Io`] when the directory cannot be listed.
    pub fn list(&self) -> Result<Vec<ListedBackup>, BackupError> {
        let backups = self.backups()?;
        let pruned: Vec<&BackupName> = stale(&backups, MANUAL_PREFIX, KEEP_MANUAL_BACKUPS - 1)
            .into_iter()
            .map(|backup| &backup.name)
            .collect();
        let mut listed: Vec<ListedBackup> = backups
            .iter()
            .map(|backup| ListedBackup {
                pruned_next: pruned.contains(&&backup.name),
                backup: backup.clone(),
            })
            .collect();
        listed.sort_by(|a, b| {
            let key = |listed: &ListedBackup| listed.backup.created_at.map(|time| time.at);
            key(b)
                .cmp(&key(a))
                .then_with(|| b.backup.name.as_str().cmp(a.backup.name.as_str()))
        });
        Ok(listed)
    }

    /// Removes leftover `.partial` directories, then all but the newest `keep` backups
    /// whose name starts with `prefix`. A missing directory is left alone.
    ///
    /// # Errors
    /// [`BackupError::Io`] when the directory cannot be listed or a backup removed.
    pub fn prune(&self, prefix: &str, keep: usize) -> Result<(), BackupError> {
        if !self.dir.try_exists().map_err(io_error(&self.dir))? {
            return Ok(());
        }
        let _lock = super::lock_backups(&self.dir)?;
        let Some(entries) = self.entries()? else {
            return Ok(());
        };
        let mut backups = Vec::new();
        for entry in entries {
            let entry = entry.map_err(io_error(&self.dir))?;
            let path = entry.path();
            if is_partial(&entry.file_name().to_string_lossy()) {
                if entry.file_type().map_err(io_error(&path))?.is_dir() {
                    fs::remove_dir_all(&path).map_err(io_error(&path))?;
                }
                continue;
            }
            if let Ok(backup) = Backup::try_from_path(&path) {
                backups.push(backup);
            }
        }

        for backup in stale(&backups, prefix, keep) {
            fs::remove_dir_all(&backup.path).map_err(io_error(&backup.path))?;
        }
        Ok(())
    }

    /// The existing backup called `name`.
    ///
    /// # Errors
    /// [`BackupError::NotABackup`] when `name` is missing, a link or a file, or cannot be
    /// read.
    pub fn get(&self, name: &BackupName) -> Result<Backup, BackupError> {
        Ok(Backup::try_from_path(&self.dir.join(name.as_str()))?)
    }

    /// Deletes one backup directory. A link, file or missing name is refused rather than
    /// followed or ignored.
    ///
    /// # Errors
    /// As [`BackupStore::get`], and [`BackupError::Io`] when it cannot be removed.
    pub fn delete(&self, name: &BackupName) -> Result<(), BackupError> {
        let backup = self.get(name)?;
        fs::remove_dir_all(&backup.path).map_err(io_error(&backup.path))
    }

    /// Every backup, in directory order. What is not a backup is skipped.
    fn backups(&self) -> Result<Vec<Backup>, BackupError> {
        let Some(entries) = self.entries()? else {
            return Ok(Vec::new());
        };
        let mut backups = Vec::new();
        for entry in entries {
            let path = entry.map_err(io_error(&self.dir))?.path();
            match Backup::try_from_path(&path) {
                Ok(backup) => backups.push(backup),
                Err(error) => tracing::debug!(%error, "skipped a backups directory entry"),
            }
        }
        Ok(backups)
    }

    fn entries(&self) -> Result<Option<fs::ReadDir>, BackupError> {
        match fs::read_dir(&self.dir) {
            Ok(entries) => Ok(Some(entries)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(io_error(&self.dir)(error)),
        }
    }
}

/// The backups of `prefix` that pruning down to `keep` removes, oldest first.
fn stale<'a>(backups: &'a [Backup], prefix: &str, keep: usize) -> Vec<&'a Backup> {
    let mut matching: Vec<_> = backups
        .iter()
        .filter_map(|backup| Some((backup.prune_key(prefix)?, backup)))
        .collect();
    matching.sort_by_key(|(key, _)| *key);
    let stale = matching.len().saturating_sub(keep);
    matching
        .into_iter()
        .take(stale)
        .map(|(_, backup)| backup)
        .collect()
}

fn origin(name: &str, header: Option<&ManifestHeader>) -> BackupOrigin {
    match header.and_then(|header| header.kind) {
        Some(ManifestKind::Manual) => return BackupOrigin::Manual,
        Some(ManifestKind::Sync) => return BackupOrigin::Sync,
        Some(ManifestKind::Migration) => {
            let (from, target) = migration_versions(name);
            return BackupOrigin::Migration {
                from: header
                    .and_then(|header| header.from_version.clone())
                    .or(from),
                target: header
                    .and_then(|header| header.target_version.clone())
                    .or(target),
            };
        }
        Some(ManifestKind::Unknown) | None => {}
    }
    if name.starts_with(MANUAL_PREFIX) {
        BackupOrigin::Manual
    } else if name.starts_with(SYNC_PREFIX) {
        BackupOrigin::Sync
    } else if name.starts_with(MIGRATION_PREFIX) {
        let (from, target) = migration_versions(name);
        BackupOrigin::Migration { from, target }
    } else {
        BackupOrigin::Other
    }
}

/// `from` and `target` of a `migration-<stamp>-<from>-to-<target>` name.
fn migration_versions(name: &str) -> (Option<String>, Option<String>) {
    let versions = name
        .strip_prefix(MIGRATION_PREFIX)
        .and_then(|rest| rest.get(STAMP_LEN..))
        .and_then(|rest| rest.strip_prefix('-'))
        .and_then(|rest| rest.split_once("-to-"));
    match versions {
        Some((from, target)) => (Some(from.to_owned()), Some(target.to_owned())),
        None => (None, None),
    }
}

/// The UTC stamp of a `manual-` or `migration-` name.
fn name_stamp(name: &str) -> Option<Timestamp> {
    let rest = name
        .strip_prefix(MANUAL_PREFIX)
        .or_else(|| name.strip_prefix(SYNC_PREFIX))
        .or_else(|| name.strip_prefix(MIGRATION_PREFIX))?;
    let stamp = rest.get(..STAMP_LEN)?;
    let civil = jiff::civil::DateTime::strptime("%Y%m%dT%H%M%SZ", stamp).ok()?;
    jiff::tz::TimeZone::UTC.to_timestamp(civil).ok()
}

fn file_time(time: SystemTime, source: CreatedAtSource) -> Option<BackupTime> {
    let at = Timestamp::try_from(time).ok()?;
    Some(BackupTime { at, source })
}

/// The size of the regular files below `dir`, without following links. What cannot be
/// read counts as empty: the size is informational.
fn dir_size(dir: &Path) -> u64 {
    let mut bytes = 0;
    let mut pending = vec![dir.to_owned()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if metadata.is_dir() {
                pending.push(entry.path());
            } else if metadata.is_file() {
                bytes += metadata.len();
            }
        }
    }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn backup_dir(backups: &Path, name: &str, manifest: Option<serde_json::Value>) -> PathBuf {
        let dir = backups.join(name);
        write(&dir.join("config/profiles.yaml"), "profiles");
        if let Some(manifest) = manifest {
            write(&dir.join(MANIFEST_FILE), &manifest.to_string());
        }
        dir
    }

    /// Links a directory, or `None` where the OS refuses (Windows without developer mode).
    fn link_dir(target: &Path, link: &Path) -> Option<()> {
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(target, link);
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_dir(target, link);
        linked.ok()
    }

    #[test]
    fn a_backup_reads_its_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let path = backup_dir(
            dir.path(),
            "migration-20260101T000000Z-1.0.0-to-2.0.0",
            Some(serde_json::json!({
                "kind": "migration",
                "created_at": "2026-06-01T00:00:00Z",
                "app_version": "2.0.0",
                "from_version": "1.6.1",
            })),
        );

        let backup = Backup::try_from_path(&path).unwrap();

        assert_eq!(
            backup.name.as_str(),
            "migration-20260101T000000Z-1.0.0-to-2.0.0"
        );
        assert_eq!(backup.path, path);
        assert_eq!(
            backup.origin,
            BackupOrigin::Migration {
                from: Some("1.6.1".to_owned()),
                target: Some("2.0.0".to_owned()),
            },
            "the manifest wins, and the name fills in what it lacks"
        );
        assert_eq!(
            backup.created_at,
            Some(BackupTime {
                at: "2026-06-01T00:00:00Z".parse().unwrap(),
                source: CreatedAtSource::Manifest,
            })
        );
        assert_eq!(backup.app_version.as_deref(), Some("2.0.0"));
        let manifest_len = fs::metadata(path.join(MANIFEST_FILE)).unwrap().len();
        assert_eq!(backup.bytes, "profiles".len() as u64 + manifest_len);
        assert_eq!(Backup::try_from(path.as_path()).unwrap(), backup);
    }

    #[test]
    fn a_backup_without_a_manifest_uses_its_name_then_its_file_times() {
        let dir = tempfile::tempdir().unwrap();
        let named = backup_dir(dir.path(), "manual-20260301T000000Z", None);
        let copied = backup_dir(dir.path(), "copied-by-hand", None);
        write(&named.join(MANIFEST_FILE), "not json");

        let named = Backup::try_from_path(&named).unwrap();
        let copied = Backup::try_from_path(&copied).unwrap();

        assert_eq!(named.origin, BackupOrigin::Manual);
        assert_eq!(
            named.created_at.map(|time| time.source),
            Some(CreatedAtSource::Name)
        );
        assert_eq!(named.app_version, None);
        assert_eq!(copied.origin, BackupOrigin::Other);
        assert!(matches!(
            copied.created_at.map(|time| time.source),
            Some(CreatedAtSource::FileCreated | CreatedAtSource::FileModified)
        ));
    }

    #[test]
    fn a_name_that_is_not_a_backup_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let partial = dir.path().join(".manual-20260101T000000Z.partial");
        fs::create_dir_all(&partial).unwrap();

        for path in [partial.as_path(), Path::new("/")] {
            let error = Backup::try_from_path(path).unwrap_err();
            assert!(
                matches!(error, BackupParseError::InvalidName { .. }),
                "{path:?}: {error:?}"
            );
        }
    }

    #[test]
    fn a_plain_file_or_a_missing_path_is_not_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("manual-20260101T000000Z");
        write(&file, "not a directory");

        let error = Backup::try_from_path(&file).unwrap_err();
        assert!(
            matches!(error, BackupParseError::NotADirectory { .. }),
            "{error:?}"
        );
        let error = Backup::try_from_path(&dir.path().join("missing")).unwrap_err();
        assert!(
            matches!(&error, BackupParseError::Io { source, .. } if source.kind() == io::ErrorKind::NotFound),
            "{error:?}"
        );
    }

    #[test]
    fn a_link_to_a_directory_is_not_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let outside = backup_dir(dir.path(), "outside", None);
        let link = dir.path().join("manual-20260101T000000Z");
        if link_dir(&outside, &link).is_none() {
            return;
        }

        let error = Backup::try_from_path(&link).unwrap_err();

        assert!(matches!(error, BackupParseError::Link { .. }), "{error:?}");
    }

    fn listed(store: &BackupStore) -> Vec<(String, Option<CreatedAtSource>)> {
        store
            .list()
            .unwrap()
            .into_iter()
            .map(|listed| {
                (
                    listed.backup.name.as_str().to_owned(),
                    listed.backup.created_at.map(|time| time.source),
                )
            })
            .collect()
    }

    #[test]
    fn backups_are_listed_newest_first_by_manifest_then_name_then_file_time() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        // Times after the test runs, so the copied directory's file time is the oldest.
        // The manifest wins over a name stamp that says otherwise.
        let manifest =
            serde_json::json!({ "kind": "manual", "created_at": "2099-06-01T00:00:00Z" });
        backup_dir(&backups, "manual-20990101T000000Z", Some(manifest));
        backup_dir(&backups, "manual-20990301T000000Z", None);
        backup_dir(&backups, "migration-20990201T000000Z-1.6.1-to-2.0.0", None);
        backup_dir(&backups, "copied-by-hand", None);
        fs::create_dir_all(backups.join(".manual-20990701T000000Z.partial")).unwrap();
        fs::write(backups.join("notes.txt"), "not a backup").unwrap();
        let store = BackupStore::new(backups);

        let listed = listed(&store);

        assert_eq!(
            listed[..3],
            [
                (
                    "manual-20990101T000000Z".to_owned(),
                    Some(CreatedAtSource::Manifest)
                ),
                (
                    "manual-20990301T000000Z".to_owned(),
                    Some(CreatedAtSource::Name)
                ),
                (
                    "migration-20990201T000000Z-1.6.1-to-2.0.0".to_owned(),
                    Some(CreatedAtSource::Name)
                ),
            ]
        );
        assert_eq!(listed.len(), 4, "partials and files are not listed");
        assert_eq!(listed[3].0, "copied-by-hand");
    }

    #[test]
    fn a_missing_backups_dir_lists_nothing() {
        let dir = tempfile::tempdir().unwrap();

        let store = BackupStore::new(dir.path().join("backups"));

        assert!(store.list().unwrap().is_empty());
    }

    #[test]
    fn the_backups_the_next_manual_backup_prunes_are_marked() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        for name in [
            "manual-20260101T000000Z",
            "manual-20260201T000000Z",
            "manual-20260301T000000Z",
            "migration-20250101T000000Z-1.0.0-to-2.0.0",
        ] {
            backup_dir(&backups, name, None);
        }
        let store = BackupStore::new(backups.clone());

        let marked: Vec<_> = store
            .list()
            .unwrap()
            .into_iter()
            .filter(|listed| listed.pruned_next)
            .map(|listed| listed.backup.name.as_str().to_owned())
            .collect();
        assert_eq!(marked, ["manual-20260101T000000Z"]);

        // Pruning removes the same one once the next manual backup exists.
        backup_dir(&backups, "manual-20260401T000000Z", None);
        store.prune(MANUAL_PREFIX, KEEP_MANUAL_BACKUPS).unwrap();
        assert!(!backups.join("manual-20260101T000000Z").exists());
        assert!(backups.join("manual-20260201T000000Z").exists());
    }

    #[test]
    fn fewer_manual_backups_than_kept_mark_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        backup_dir(&backups, "manual-20260101T000000Z", None);
        backup_dir(&backups, "manual-20260201T000000Z", None);

        let listed = BackupStore::new(backups).list().unwrap();

        assert!(listed.iter().all(|listed| !listed.pruned_next));
    }

    #[test]
    fn pruning_keeps_the_newest_of_one_prefix_and_clears_partials() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        for name in [
            "migration-20260101T000000Z-1.0.0-to-2.0.0",
            "migration-20260301T000000Z-1.0.0-to-2.0.0",
            "migration-20260201T000000Z-1.0.0-to-2.0.0",
            "migration-20260401T000000Z-1.0.0-to-2.0.0",
            "manual-20250101T000000Z",
            ".migration-20260501T000000Z-1.0.0-to-2.0.0.partial",
            "unrelated",
        ] {
            fs::create_dir_all(backups.join(name)).unwrap();
        }
        fs::write(backups.join("migration-note.txt"), "keep").unwrap();

        BackupStore::new(backups.clone())
            .prune(MIGRATION_PREFIX, 2)
            .unwrap();

        assert_eq!(
            names(&backups),
            [
                "manual-20250101T000000Z",
                "migration-20260301T000000Z-1.0.0-to-2.0.0",
                "migration-20260401T000000Z-1.0.0-to-2.0.0",
                "migration-note.txt",
                "unrelated",
            ]
        );
    }

    #[test]
    fn pruning_a_missing_dir_is_a_no_op() {
        let dir = tempfile::tempdir().unwrap();

        BackupStore::new(dir.path().join("backups"))
            .prune(MANUAL_PREFIX, 3)
            .unwrap();
        assert!(!dir.path().join("backups.lock").exists());
    }

    #[test]
    fn pruning_cannot_remove_a_partial_without_the_backup_lock() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        let partial = backups.join(".sync-active.partial");
        fs::create_dir_all(&partial).unwrap();
        fs::create_dir(backups.with_extension("lock")).unwrap();
        let result = BackupStore::new(backups).prune(MANUAL_PREFIX, KEEP_MANUAL_BACKUPS);
        assert!(result.is_err());
        assert!(partial.is_dir());
    }

    #[test]
    fn pruning_never_follows_a_link() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        let outside = backup_dir(dir.path(), "outside", None);
        backup_dir(&backups, "manual-20260301T000000Z", None);
        if link_dir(&outside, &backups.join("manual-20260101T000000Z")).is_none() {
            return;
        }

        BackupStore::new(backups).prune(MANUAL_PREFIX, 1).unwrap();

        assert!(outside.join("config/profiles.yaml").exists());
    }

    #[test]
    fn backup_names_cannot_leave_the_backups_dir() {
        for name in [
            "",
            ".",
            "..",
            "a/b",
            r"a\b",
            "C:x",
            "C:",
            "/abs",
            ".manual-x.partial",
            "nul\0byte",
        ] {
            assert!(
                matches!(
                    BackupName::parse(name),
                    Err(BackupError::InvalidName { .. })
                ),
                "{name:?} was accepted"
            );
        }
        let name = BackupName::parse("manual-20260101T000000Z").unwrap();
        assert_eq!(name.as_str(), "manual-20260101T000000Z");
    }

    #[test]
    fn deleting_removes_only_the_named_backup() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        let kept = backup_dir(&backups, "manual-20260101T000000Z", None);
        let removed = backup_dir(&backups, "manual-20260201T000000Z", None);
        let store = BackupStore::new(backups);

        let name = BackupName::parse("manual-20260201T000000Z").unwrap();
        store.delete(&name).unwrap();

        assert!(!removed.exists());
        assert!(kept.exists());
        let missing = BackupName::parse("missing").unwrap();
        let error = store.delete(&missing).unwrap_err();
        assert!(
            matches!(error, BackupError::NotABackup(BackupParseError::Io { .. })),
            "{error:?}"
        );
    }

    #[test]
    fn deleting_refuses_a_file_or_a_link() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        let outside = dir.path().join("outside");
        write(&outside.join("keep.txt"), "keep");
        write(&backups.join("file"), "file");
        let linked = link_dir(&outside, &backups.join("link")).is_some();
        let store = BackupStore::new(backups.clone());

        let file = BackupName::parse("file").unwrap();
        let error = store.delete(&file).unwrap_err();
        assert!(
            matches!(
                error,
                BackupError::NotABackup(BackupParseError::NotADirectory { .. })
            ),
            "{error:?}"
        );
        if linked {
            let link = BackupName::parse("link").unwrap();
            let error = store.delete(&link).unwrap_err();
            assert!(
                matches!(
                    error,
                    BackupError::NotABackup(BackupParseError::Link { .. })
                ),
                "{error:?}"
            );
        }
        assert!(outside.join("keep.txt").exists());
        assert!(backups.join("file").exists());
    }

    #[test]
    fn getting_a_backup_resolves_its_path() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        let path = backup_dir(&backups, "manual-20260101T000000Z", None);

        let name = BackupName::parse("manual-20260101T000000Z").unwrap();
        let backup = BackupStore::new(backups).get(&name).unwrap();

        assert_eq!(backup.path, path);
    }
}
