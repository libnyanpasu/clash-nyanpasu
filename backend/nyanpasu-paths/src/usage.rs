//! How much disk space the config and data roots take, by category.
//!
//! A pure function over the filesystem: one walk per root that reads metadata only,
//! never follows a symlink or junction, and classifies each file through the
//! [`MANIFEST`](crate::layout::MANIFEST) row that covers it. There is no timeout or
//! file limit; callers run it off the async workers.

use std::{fs, io};

use camino::{Utf8Path, Utf8PathBuf};

use crate::{
    BUNDLED_RESOURCE_FILES, PathClass, PathEntry, PathResolver, ResolvedManifest, Root, layout,
    platform,
};

/// What the space is used for, as the storage page groups it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UsageCategory {
    /// Configuration, profiles and device bookkeeping; anything unclassified in the
    /// config root.
    Config,
    /// Core executables, geodata and what ships beside a core.
    Binary,
    /// Databases, traffic history and the sync baseline.
    State,
    Backups,
    Logs,
    /// Caches, secrets, derived files and anything unclassified in the data root.
    Other,
}

impl UsageCategory {
    /// Every category, in the order [`StorageUsage::categories`] lists them.
    pub const ALL: [Self; 6] = [
        Self::Config,
        Self::Binary,
        Self::State,
        Self::Backups,
        Self::Logs,
        Self::Other,
    ];

    fn of(entry: &PathEntry) -> Self {
        match entry.class {
            PathClass::Portable | PathClass::Device | PathClass::Legacy => Self::Config,
            PathClass::Derived => match entry.root {
                layout::Root::Config => Self::Config,
                layout::Root::Data => Self::Other,
            },
            PathClass::Binary => Self::Binary,
            PathClass::State if entry.id == "backups" => Self::Backups,
            PathClass::State => Self::State,
            PathClass::Logs => Self::Logs,
            PathClass::Cache | PathClass::Secret => Self::Other,
        }
    }

    fn index(self) -> usize {
        match self {
            Self::Config => 0,
            Self::Binary => 1,
            Self::State => 2,
            Self::Backups => 3,
            Self::Logs => 4,
            Self::Other => 5,
        }
    }
}

/// Whether a root could be walked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RootStatus {
    Measured,
    /// The root itself could not be read; its figures are zero.
    Unavailable(io::ErrorKind),
}

/// The size of one root. A root nested inside the other is part of its figures.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RootUsage {
    pub root: Root,
    pub status: RootStatus,
    pub bytes: u64,
    pub files: u64,
    /// Entries below the root whose metadata or listing could not be read; their size
    /// is missing from `bytes`.
    pub unreadable: u64,
    pub first_unreadable: Option<Utf8PathBuf>,
}

/// The bytes of one category.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CategoryUsage {
    pub category: UsageCategory,
    pub bytes: u64,
}

/// Both roots and the categories. Each file counts once in the categories, so their
/// sum is the total even when one root lies inside the other.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageUsage {
    /// The config root, then the data root.
    pub roots: Vec<RootUsage>,
    /// Every category in [`UsageCategory::ALL`] order, including empty ones.
    pub categories: Vec<CategoryUsage>,
}

/// Walks both roots once, reading metadata only.
///
/// `binary_names` are the core executables, without the platform suffix, to count as
/// [`UsageCategory::Binary`] when they sit directly in the data root, as
/// [`PathResolver::find_binary_path`] looks for them there.
#[must_use]
pub fn measure(paths: &PathResolver, binary_names: &[&str]) -> StorageUsage {
    let config_dir = paths.app_config_dir();
    let data_dir = paths.app_data_dir();
    let mut walker = Walker {
        manifest: paths.resolved_manifest(),
        data_dir,
        data_files: binary_names
            .iter()
            .map(|name| platform::executable_name(name))
            .chain(BUNDLED_RESOURCE_FILES.iter().map(|name| (*name).to_owned()))
            .collect(),
        categories: [0; UsageCategory::ALL.len()],
    };

    let (config, data) = if config_dir == data_dir {
        let config = walker.walk(Root::Config, config_dir, None);
        let data = RootUsage {
            root: Root::Data,
            ..config.clone()
        };
        (config, data)
    } else {
        let config_skip = data_dir.starts_with(config_dir).then_some(data_dir);
        let data_skip = config_dir.starts_with(data_dir).then_some(config_dir);
        let mut config = walker.walk(Root::Config, config_dir, config_skip);
        let mut data = walker.walk(Root::Data, data_dir, data_skip);
        if config_skip.is_some() {
            config.add_nested(&data);
        } else if data_skip.is_some() {
            data.add_nested(&config);
        }
        (config, data)
    };

    StorageUsage {
        roots: vec![config, data],
        categories: UsageCategory::ALL
            .into_iter()
            .map(|category| CategoryUsage {
                category,
                bytes: walker.categories[category.index()],
            })
            .collect(),
    }
}

impl RootUsage {
    fn add_nested(&mut self, nested: &Self) {
        if self.status != RootStatus::Measured || nested.status != RootStatus::Measured {
            return;
        }
        self.bytes += nested.bytes;
        self.files += nested.files;
        self.unreadable += nested.unreadable;
        if self.first_unreadable.is_none() {
            self.first_unreadable.clone_from(&nested.first_unreadable);
        }
    }

    fn record_unreadable(&mut self, path: Utf8PathBuf) {
        self.unreadable += 1;
        self.first_unreadable.get_or_insert(path);
    }
}

struct Walker<'a> {
    manifest: ResolvedManifest,
    data_dir: &'a Utf8Path,
    /// File names counted as binaries directly in the data root.
    data_files: Vec<String>,
    categories: [u64; UsageCategory::ALL.len()],
}

/// A directory still to list, with what its files fall under when no deeper row applies.
struct PendingDir {
    path: Utf8PathBuf,
    category: UsageCategory,
    /// Whether a manifest row lies below it, so its entries need their own lookup.
    has_rows_below: bool,
}

impl Walker<'_> {
    fn walk(&mut self, root: Root, dir: &Utf8Path, skip: Option<&Utf8Path>) -> RootUsage {
        let mut usage = RootUsage {
            root,
            status: RootStatus::Measured,
            bytes: 0,
            files: 0,
            unreadable: 0,
            first_unreadable: None,
        };
        // The root itself may be a link the user placed on purpose: follow it.
        let status = match fs::metadata(dir) {
            Ok(metadata) if metadata.is_dir() => RootStatus::Measured,
            Ok(_) => RootStatus::Unavailable(io::ErrorKind::NotADirectory),
            Err(error) => RootStatus::Unavailable(error.kind()),
        };
        if status != RootStatus::Measured {
            usage.status = status;
            return usage;
        }

        let root_default = match root {
            Root::Config => UsageCategory::Config,
            Root::Data => UsageCategory::Other,
        };
        let mut pending = vec![self.pending(dir.to_owned(), root_default)];
        while let Some(directory) = pending.pop() {
            let entries = match fs::read_dir(&directory.path) {
                Ok(entries) => entries,
                Err(error) if directory.path == dir => {
                    usage.status = RootStatus::Unavailable(error.kind());
                    return usage;
                }
                Err(_) => {
                    usage.record_unreadable(directory.path);
                    continue;
                }
            };
            for entry in entries {
                let Ok(entry) = entry else {
                    usage.record_unreadable(directory.path.clone());
                    continue;
                };
                let name = entry.file_name();
                let path = name.to_str().map(|name| directory.path.join(name));
                // `DirEntry::metadata` does not follow links on any platform.
                let Ok(metadata) = entry.metadata() else {
                    usage.record_unreadable(path.unwrap_or_else(|| directory.path.clone()));
                    continue;
                };
                let file_type = metadata.file_type();
                if file_type.is_symlink() {
                    continue;
                }
                if file_type.is_dir() {
                    match path {
                        Some(path) if skip == Some(path.as_path()) => {}
                        Some(path) => {
                            let category = self.category_at(&directory, &path);
                            pending.push(self.pending(path, category));
                        }
                        None => pending.push(PendingDir {
                            path: Utf8PathBuf::from_path_buf(entry.path())
                                .unwrap_or_else(|_| directory.path.clone()),
                            category: directory.category,
                            has_rows_below: false,
                        }),
                    }
                    continue;
                }
                if !file_type.is_file() {
                    continue;
                }

                let category = match &path {
                    Some(path) => self.file_category(&directory, path),
                    None => directory.category,
                };
                usage.bytes += metadata.len();
                usage.files += 1;
                self.categories[category.index()] += metadata.len();
            }
        }
        usage
    }

    fn pending(&self, path: Utf8PathBuf, category: UsageCategory) -> PendingDir {
        let has_rows_below = self.manifest.has_entries_below(&path);
        PendingDir {
            path,
            category,
            has_rows_below,
        }
    }

    fn category_at(&self, parent: &PendingDir, path: &Utf8Path) -> UsageCategory {
        if !parent.has_rows_below {
            return parent.category;
        }
        match self.manifest.entry_at(path) {
            Some(entry) => UsageCategory::of(entry),
            None => parent.category,
        }
    }

    fn file_category(&self, parent: &PendingDir, path: &Utf8Path) -> UsageCategory {
        if !parent.has_rows_below {
            return parent.category;
        }
        if let Some(entry) = self.manifest.entry_at(path) {
            return UsageCategory::of(entry);
        }
        let is_data_file = parent.path == self.data_dir
            && path
                .file_name()
                .is_some_and(|name| self.data_files.iter().any(|file| file == name));
        if is_data_file {
            UsageCategory::Binary
        } else {
            parent.category
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        _dir: tempfile::TempDir,
        root: Utf8PathBuf,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = Utf8PathBuf::from_path_buf(dir.path().to_owned()).unwrap();
        Fixture { _dir: dir, root }
    }

    fn write(path: &Utf8Path, len: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![b'x'; len]).unwrap();
    }

    fn bytes_of(usage: &StorageUsage, category: UsageCategory) -> u64 {
        usage
            .categories
            .iter()
            .find(|entry| entry.category == category)
            .unwrap()
            .bytes
    }

    fn total(usage: &StorageUsage) -> u64 {
        usage.categories.iter().map(|entry| entry.bytes).sum()
    }

    #[test]
    fn files_are_classified_by_their_manifest_row_and_root() {
        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("data"));
        let data = paths.app_data_dir();
        write(&paths.application_config_path(), 1);
        write(&paths.app_profiles_dir().join("a.yaml"), 2);
        write(&paths.app_config_dir().join("unknown.txt"), 4);
        write(&paths.app_config_dir().join("runtime/state.yaml"), 8);
        write(&data.join("cores/meow/meow"), 16);
        write(&data.join(platform::executable_name("mihomo")), 32);
        write(&data.join("Country.mmdb"), 64);
        write(&paths.storage_path(), 128);
        write(&data.join("traffic/series/0001.seg"), 256);
        write(&paths.backups_dir().join("manual-x/manifest.json"), 512);
        write(&paths.app_logs_dir().join("core/mihomo.log"), 1024);
        write(&paths.cache_dir().join("icons/a.png"), 2048);
        write(&paths.remote_access_secrets_path(), 4096);
        write(&data.join("unknown.bin"), 8192);
        write(&data.join("nested/mihomo"), 16384);

        let usage = measure(&paths, &["mihomo"]);

        assert_eq!(bytes_of(&usage, UsageCategory::Config), 1 + 2 + 4 + 8);
        assert_eq!(bytes_of(&usage, UsageCategory::Binary), 16 + 32 + 64);
        assert_eq!(bytes_of(&usage, UsageCategory::State), 128 + 256);
        assert_eq!(bytes_of(&usage, UsageCategory::Backups), 512);
        assert_eq!(bytes_of(&usage, UsageCategory::Logs), 1024);
        assert_eq!(
            bytes_of(&usage, UsageCategory::Other),
            2048 + 4096 + 8192 + 16384
        );
        let [config, data] = usage.roots.as_slice() else {
            panic!("expected two roots: {:?}", usage.roots);
        };
        assert_eq!(
            (config.root, config.bytes, config.files),
            (Root::Config, 15, 4)
        );
        assert_eq!(data.root, Root::Data);
        assert_eq!(config.bytes + data.bytes, total(&usage));
        assert_eq!((config.unreadable, data.unreadable), (0, 0));
    }

    #[test]
    fn a_config_root_inside_the_data_root_is_counted_once() {
        let fixture = fixture();
        let data = fixture.root.join("data");
        let paths = PathResolver::with_base_dirs(data.join("config"), data.clone());
        write(&paths.application_config_path(), 10);
        write(&paths.storage_path(), 100);

        let usage = measure(&paths, &[]);

        assert_eq!(total(&usage), 110);
        assert_eq!(bytes_of(&usage, UsageCategory::Config), 10);
        assert_eq!(bytes_of(&usage, UsageCategory::State), 100);
        assert_eq!(usage.roots[0].bytes, 10);
        assert_eq!(
            usage.roots[1].bytes, 110,
            "the data root includes the config root"
        );
    }

    #[test]
    fn a_data_root_inside_the_config_root_is_counted_once() {
        let fixture = fixture();
        let config = fixture.root.join("config");
        let paths = PathResolver::with_base_dirs(config.clone(), config.join("data"));
        write(&paths.application_config_path(), 10);
        write(&paths.app_logs_dir().join("app.log"), 100);

        let usage = measure(&paths, &[]);

        assert_eq!(total(&usage), 110);
        assert_eq!(bytes_of(&usage, UsageCategory::Logs), 100);
        assert_eq!(usage.roots[0].bytes, 110);
        assert_eq!(usage.roots[1].bytes, 100);
    }

    #[test]
    fn one_directory_for_both_roots_is_walked_once() {
        let fixture = fixture();
        let paths = PathResolver::with_base_dirs(fixture.root.clone(), fixture.root.clone());
        write(&paths.application_config_path(), 10);
        write(&paths.storage_path(), 100);

        let usage = measure(&paths, &[]);

        assert_eq!(total(&usage), 110);
        assert_eq!(bytes_of(&usage, UsageCategory::State), 100);
        assert_eq!(usage.roots[0].bytes, 110);
        assert_eq!(usage.roots[1].bytes, 110);
        assert_eq!(usage.roots[1].root, Root::Data);
    }

    #[test]
    fn a_missing_root_is_unavailable_and_the_other_is_measured() {
        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("missing"));
        write(&paths.application_config_path(), 10);

        let usage = measure(&paths, &[]);

        assert_eq!(usage.roots[0].status, RootStatus::Measured);
        assert_eq!(usage.roots[0].bytes, 10);
        assert_eq!(
            usage.roots[1].status,
            RootStatus::Unavailable(io::ErrorKind::NotFound)
        );
        assert_eq!(usage.roots[1].bytes, 0);
        assert_eq!(total(&usage), 10);
    }

    #[test]
    fn links_are_not_followed() {
        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("data"));
        let outside = fixture.root.join("outside");
        write(&outside.join("big.bin"), 1000);
        write(&paths.application_config_path(), 10);
        fs::create_dir_all(paths.app_data_dir()).unwrap();
        let link = paths.app_data_dir().join("linked");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        #[cfg(windows)]
        if std::os::windows::fs::symlink_dir(&outside, &link).is_err() {
            // Creating symlinks needs developer mode or elevation.
            return;
        }

        let usage = measure(&paths, &[]);

        assert_eq!(total(&usage), 10);
        assert_eq!(usage.roots[1].bytes, 0);
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_directory_is_counted_and_the_walk_goes_on() {
        use std::os::unix::fs::PermissionsExt;

        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("data"));
        write(&paths.application_config_path(), 10);
        let locked = paths.cache_dir();
        write(&locked.join("hidden.bin"), 100);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        if fs::read_dir(&locked).is_ok() {
            // Running as root: permissions do not apply.
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
            return;
        }

        let usage = measure(&paths, &[]);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();

        assert_eq!(usage.roots[1].status, RootStatus::Measured);
        assert_eq!(usage.roots[1].unreadable, 1);
        assert_eq!(
            usage.roots[1].first_unreadable.as_deref(),
            Some(locked.as_path())
        );
        assert_eq!(total(&usage), 10);
    }
}
