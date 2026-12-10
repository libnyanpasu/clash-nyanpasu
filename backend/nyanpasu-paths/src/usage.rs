//! How much disk space the config and data roots take, by category.
//!
//! A pure service over the filesystem: one walk per root that reads metadata only,
//! never follows a symlink or junction, and classifies each file through the
//! [`MANIFEST`](crate::layout::MANIFEST) row that covers it. The walk runs on its own
//! pool of [`MAX_CONCURRENCY`] threads and publishes its running totals through a
//! [`watch`] channel at most once per [`PROGRESS_INTERVAL`]. There is no timeout or
//! file limit; callers run it off the async workers.

use std::{
    array,
    convert::Infallible,
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, RecvTimeoutError},
    },
    time::Duration,
};

use camino::{Utf8Path, Utf8PathBuf};
use rayon::{Scope, ThreadPoolBuildError, ThreadPoolBuilder};
use serde::Serialize;
use snafu::{ResultExt as _, Snafu};
use strum::VariantArray;
use tokio::sync::watch;

use crate::{
    BUNDLED_RESOURCE_FILES, PathClass, PathEntry, PathResolver, ResolvedManifest, Root, layout,
    platform,
};

/// How many directories the walk reads at once: enough to overlap metadata reads, few
/// enough to leave the disk to the rest of the system.
pub const MAX_CONCURRENCY: usize = 4;

/// The shortest time between two published progress values. The value a measurement
/// ends with is always published, however soon it follows the previous one.
pub const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

/// What the space is used for, as the storage page groups it. The variants are declared
/// in the order the page shows them, which is the order of [`UsageCategory::VARIANTS`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, VariantArray)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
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

const CATEGORY_COUNT: usize = UsageCategory::VARIANTS.len();

impl UsageCategory {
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

    /// What a file directly in `root` falls under when no manifest row covers it.
    fn unclassified_in(root: Root) -> Self {
        match root {
            Root::Config => Self::Config,
            Root::Data => Self::Other,
        }
    }

    /// The position in [`UsageCategory::VARIANTS`]: the variants carry no explicit
    /// discriminants, so a discriminant is the declaration index.
    fn index(self) -> usize {
        self as usize
    }
}

/// Whether a root could be walked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum RootStatus {
    Measured,
    /// The root itself could not be read; its figures are zero.
    Unavailable,
}

/// The size of one root. A root nested inside the other is part of its figures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct RootUsage {
    pub root: Root,
    pub status: RootStatus,
    pub bytes: u64,
    pub files: u64,
    /// Entries below the root whose metadata or listing could not be read; their size
    /// is missing from `bytes`.
    pub unreadable: u64,
    /// One of the unreadable entries; which one is unspecified, as the walk is parallel.
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub first_unreadable: Option<Utf8PathBuf>,
}

/// The files of one category.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct CategoryUsage {
    pub category: UsageCategory,
    pub bytes: u64,
    pub files: u64,
}

/// Both roots and the categories, so far or in the end. Each file counts once in the
/// categories, so their sum is the total even when one root lies inside the other.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct StorageUsage {
    /// The config root, then the data root.
    pub roots: Vec<RootUsage>,
    /// Every category in [`UsageCategory::VARIANTS`] order, including empty ones.
    pub categories: Vec<CategoryUsage>,
    /// The walk has finished: these are the final figures, not a running total.
    pub done: bool,
}

#[derive(Debug, Snafu)]
pub enum MeasureError {
    #[snafu(display("failed to start the threads that measure storage usage"))]
    ThreadPool { source: ThreadPoolBuildError },
}

/// Walks both roots once, reading metadata only, and returns the final figures.
///
/// `progress` first receives zero figures, then the running totals whenever they changed,
/// at most once per [`PROGRESS_INTERVAL`], and last the returned value, with
/// [`StorageUsage::done`] set. A walk that ends within the interval publishes only the
/// first and the last value. This blocks until the walk ends.
///
/// `binary_names` are the core executables, without the platform suffix, to count as
/// [`UsageCategory::Binary`] when they sit directly in the data root, as
/// [`PathResolver::find_binary_path`] looks for them there.
///
/// # Errors
/// [`MeasureError::ThreadPool`] when the walk's threads cannot be started.
pub fn measure(
    paths: &PathResolver,
    binary_names: &[&str],
    progress: &watch::Sender<StorageUsage>,
) -> Result<StorageUsage, MeasureError> {
    let pool = ThreadPoolBuilder::new()
        .num_threads(MAX_CONCURRENCY)
        .thread_name(|index| format!("storage-usage-{index}"))
        .build()
        .context(ThreadPoolSnafu)?;

    let config_dir = paths.app_config_dir();
    let data_dir = paths.app_data_dir();
    let nesting = if config_dir == data_dir {
        Nesting::Same
    } else if data_dir.starts_with(config_dir) {
        Nesting::DataInConfig
    } else if config_dir.starts_with(data_dir) {
        Nesting::ConfigInData
    } else {
        Nesting::Apart
    };
    let scan = Scan {
        classifier: Classifier {
            manifest: paths.resolved_manifest(),
            data_dir,
            data_files: binary_names
                .iter()
                .map(|name| platform::executable_name(name))
                .chain(BUNDLED_RESOURCE_FILES.iter().map(|name| (*name).to_owned()))
                .collect(),
        },
        config: Tally::new(
            Root::Config,
            config_dir,
            (nesting == Nesting::DataInConfig).then_some(data_dir),
        ),
        data: Tally::new(
            Root::Data,
            data_dir,
            (nesting == Nesting::ConfigInData).then_some(config_dir),
        ),
        nesting,
        categories: array::from_fn(|_| Counter::default()),
    };

    progress.send_replace(scan.snapshot(false));
    pool.in_place_scope(|scope| {
        let (alive, finished) = mpsc::channel::<Infallible>();
        for tally in scan.walked_roots() {
            if tally.unavailable.load(Ordering::Relaxed) {
                continue;
            }
            let category = UsageCategory::unclassified_in(tally.root);
            let root = scan
                .classifier
                .pending(tally.dir.clone().into_std_path_buf(), category);
            scan.spawn(scope, tally, root, alive.clone());
        }
        drop(alive);
        // Every task holds a sender, so the channel disconnects once the last one ends.
        while let Err(RecvTimeoutError::Timeout) = finished.recv_timeout(PROGRESS_INTERVAL) {
            let snapshot = scan.snapshot(false);
            progress.send_if_modified(|current| {
                let changed = *current != snapshot;
                if changed {
                    *current = snapshot;
                }
                changed
            });
        }
    });

    let usage = scan.snapshot(true);
    progress.send_replace(usage.clone());
    Ok(usage)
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
}

/// How the two roots lie relative to each other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Nesting {
    /// One directory for both: it is walked once, as the config root.
    Same,
    DataInConfig,
    ConfigInData,
    Apart,
}

#[derive(Default)]
struct Counter {
    bytes: AtomicU64,
    files: AtomicU64,
}

/// The running totals of one root, updated by the walk's threads.
struct Tally {
    root: Root,
    dir: Utf8PathBuf,
    /// The other root when it lies inside this one; it is walked on its own.
    skip: Option<PathBuf>,
    unavailable: AtomicBool,
    totals: Counter,
    unreadable: AtomicU64,
    first_unreadable: Mutex<Option<Utf8PathBuf>>,
}

impl Tally {
    fn new(root: Root, dir: &Utf8Path, skip: Option<&Utf8Path>) -> Self {
        // The root itself may be a link the user placed on purpose: follow it.
        let readable = fs::metadata(dir).is_ok_and(|metadata| metadata.is_dir());
        Self {
            root,
            dir: dir.to_owned(),
            skip: skip.map(|skip| skip.as_std_path().to_owned()),
            unavailable: AtomicBool::new(!readable),
            totals: Counter::default(),
            unreadable: AtomicU64::new(0),
            first_unreadable: Mutex::new(None),
        }
    }

    fn record_unreadable(&self, path: &Path) {
        self.unreadable.fetch_add(1, Ordering::Relaxed);
        self.first_unreadable
            .lock()
            .expect("no thread panics while holding the first unreadable path")
            .get_or_insert_with(|| Utf8PathBuf::from(path.to_string_lossy().into_owned()));
    }

    fn usage(&self) -> RootUsage {
        if self.unavailable.load(Ordering::Relaxed) {
            return RootUsage {
                root: self.root,
                status: RootStatus::Unavailable,
                bytes: 0,
                files: 0,
                unreadable: 0,
                first_unreadable: None,
            };
        }
        RootUsage {
            root: self.root,
            status: RootStatus::Measured,
            bytes: self.totals.bytes.load(Ordering::Relaxed),
            files: self.totals.files.load(Ordering::Relaxed),
            unreadable: self.unreadable.load(Ordering::Relaxed),
            first_unreadable: self
                .first_unreadable
                .lock()
                .expect("no thread panics while holding the first unreadable path")
                .clone(),
        }
    }
}

/// What the files of one directory add to each category.
#[derive(Default)]
struct DirFiles {
    bytes: [u64; CATEGORY_COUNT],
    files: [u64; CATEGORY_COUNT],
}

/// One measurement: what classifies a path and the totals so far.
struct Scan<'a> {
    classifier: Classifier<'a>,
    config: Tally,
    data: Tally,
    nesting: Nesting,
    categories: [Counter; CATEGORY_COUNT],
}

impl Scan<'_> {
    fn walked_roots(&self) -> impl Iterator<Item = &Tally> {
        let data = (self.nesting != Nesting::Same).then_some(&self.data);
        std::iter::once(&self.config).chain(data)
    }

    fn snapshot(&self, done: bool) -> StorageUsage {
        let mut config = self.config.usage();
        let mut data = self.data.usage();
        match self.nesting {
            Nesting::Same => {
                data = RootUsage {
                    root: Root::Data,
                    ..config.clone()
                }
            }
            Nesting::DataInConfig => config.add_nested(&data),
            Nesting::ConfigInData => data.add_nested(&config),
            Nesting::Apart => {}
        }
        StorageUsage {
            roots: vec![config, data],
            categories: UsageCategory::VARIANTS
                .iter()
                .map(|&category| {
                    let counter = &self.categories[category.index()];
                    CategoryUsage {
                        category,
                        bytes: counter.bytes.load(Ordering::Relaxed),
                        files: counter.files.load(Ordering::Relaxed),
                    }
                })
                .collect(),
            done,
        }
    }

    fn spawn<'s>(
        &'s self,
        scope: &Scope<'s>,
        tally: &'s Tally,
        directory: PendingDir,
        alive: mpsc::Sender<Infallible>,
    ) {
        scope.spawn(move |scope| self.visit(scope, tally, directory, alive));
    }

    /// Lists one directory: adds up its files and hands each subdirectory to the pool.
    fn visit<'s>(
        &'s self,
        scope: &Scope<'s>,
        tally: &'s Tally,
        directory: PendingDir,
        alive: mpsc::Sender<Infallible>,
    ) {
        let entries = match fs::read_dir(&directory.path) {
            Ok(entries) => entries,
            Err(_) if directory.path == tally.dir.as_std_path() => {
                tally.unavailable.store(true, Ordering::Relaxed);
                return;
            }
            Err(_) => {
                tally.record_unreadable(&directory.path);
                return;
            }
        };

        let mut found = DirFiles::default();
        for entry in entries {
            let Ok(entry) = entry else {
                tally.record_unreadable(&directory.path);
                continue;
            };
            let path = entry.path();
            // `DirEntry::metadata` does not follow links on any platform.
            let Ok(metadata) = entry.metadata() else {
                tally.record_unreadable(&path);
                continue;
            };
            let file_type = metadata.file_type();
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_dir() {
                if tally.skip.as_ref() != Some(&path) {
                    let category = self.classifier.category_at(&directory, &path);
                    let pending = self.classifier.pending(path, category);
                    self.spawn(scope, tally, pending, alive.clone());
                }
                continue;
            }
            if file_type.is_file() {
                let index = self.classifier.file_category(&directory, &path).index();
                found.bytes[index] += metadata.len();
                found.files[index] += 1;
            }
        }

        for (index, counter) in self.categories.iter().enumerate() {
            if found.files[index] == 0 {
                continue;
            }
            counter
                .bytes
                .fetch_add(found.bytes[index], Ordering::Relaxed);
            counter
                .files
                .fetch_add(found.files[index], Ordering::Relaxed);
            tally
                .totals
                .bytes
                .fetch_add(found.bytes[index], Ordering::Relaxed);
            tally
                .totals
                .files
                .fetch_add(found.files[index], Ordering::Relaxed);
        }
    }
}

/// Which category a path falls under.
struct Classifier<'a> {
    manifest: ResolvedManifest,
    data_dir: &'a Utf8Path,
    /// File names counted as binaries directly in the data root.
    data_files: Vec<String>,
}

/// A directory still to list, with what its files fall under when no deeper row applies.
struct PendingDir {
    /// Not necessarily UTF-8: a directory with any name is measured.
    path: PathBuf,
    category: UsageCategory,
    /// Whether a manifest row lies below it, so its entries need their own lookup.
    has_rows_below: bool,
}

impl Classifier<'_> {
    fn pending(&self, path: PathBuf, category: UsageCategory) -> PendingDir {
        // A path that is not UTF-8 cannot be a manifest row or hold one.
        let has_rows_below =
            Utf8Path::from_path(&path).is_some_and(|path| self.manifest.has_entries_below(path));
        PendingDir {
            path,
            category,
            has_rows_below,
        }
    }

    fn category_at(&self, parent: &PendingDir, path: &Path) -> UsageCategory {
        if !parent.has_rows_below {
            return parent.category;
        }
        Utf8Path::from_path(path)
            .and_then(|path| self.manifest.entry_at(path))
            .map_or(parent.category, UsageCategory::of)
    }

    fn file_category(&self, parent: &PendingDir, path: &Path) -> UsageCategory {
        if !parent.has_rows_below {
            return parent.category;
        }
        let Some(path) = Utf8Path::from_path(path) else {
            return parent.category;
        };
        if let Some(entry) = self.manifest.entry_at(path) {
            return UsageCategory::of(entry);
        }
        let is_data_file = parent.path == self.data_dir.as_std_path()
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

    fn measure(paths: &PathResolver, binary_names: &[&str]) -> StorageUsage {
        let (progress, _) = watch::channel(StorageUsage::default());
        super::measure(paths, binary_names, &progress).unwrap()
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
        write(&paths.storage_path(), 96);
        write(&paths.script_storage_path(), 32);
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
        let files: Vec<_> = usage.categories.iter().map(|entry| entry.files).collect();
        assert_eq!(files, [4, 3, 3, 1, 1, 4]);
        assert!(usage.done);
    }

    #[test]
    fn categories_are_listed_in_declaration_order() {
        for (index, category) in UsageCategory::VARIANTS.iter().enumerate() {
            assert_eq!(category.index(), index, "{category:?}");
        }
        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("data"));

        let listed: Vec<_> = measure(&paths, &[])
            .categories
            .into_iter()
            .map(|entry| entry.category)
            .collect();

        assert_eq!(listed, UsageCategory::VARIANTS);
    }

    #[test]
    fn progress_ends_with_the_returned_figures() {
        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("data"));
        write(&paths.application_config_path(), 10);
        let (progress, mut receiver) = watch::channel(StorageUsage::default());
        receiver.mark_unchanged();

        let usage = super::measure(&paths, &[], &progress).unwrap();

        assert!(receiver.has_changed().unwrap());
        let last = receiver.borrow_and_update().clone();
        assert_eq!(last, usage);
        assert!(last.done);
        assert_eq!(total(&last), 10);
    }

    #[test]
    fn a_wide_tree_is_counted_once_across_threads() {
        let fixture = fixture();
        let paths =
            PathResolver::with_base_dirs(fixture.root.join("config"), fixture.root.join("data"));
        let mut expected = 0;
        for dir in 0..40 {
            for file in 0..10 {
                let len = dir * 10 + file + 1;
                write(
                    &paths
                        .cache_dir()
                        .join(format!("d{dir}/e{}/f{file}", dir % 3)),
                    len,
                );
                expected += len as u64;
            }
        }

        let usage = measure(&paths, &[]);

        assert_eq!(bytes_of(&usage, UsageCategory::Other), expected);
        assert_eq!(usage.roots[1].files, 400);
        assert_eq!(usage.roots[1].bytes, expected);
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
        assert_eq!(usage.roots[1].status, RootStatus::Unavailable);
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
