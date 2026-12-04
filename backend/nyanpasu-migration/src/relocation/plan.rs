//! What a move copies and what the cleanup deletes afterwards.
//!
//! The walk reads metadata without following links. Links and other non-regular entries
//! are neither copied nor deleted: they may point at data elsewhere.

use std::io;

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_paths::{
    PathClass, Root,
    layout::{self, MANIFEST},
};

use super::{DirMove, cleanup::LEDGER_FILE, intent::INTENT_FILE};

/// Paths that a move must not copy, or must not delete, in one source root.
#[derive(Debug, Clone)]
pub(crate) struct Exclusions {
    root: Root,
    /// Absolute paths kept where they are and not copied: the other root nested in this
    /// one, and the location file.
    keep: Vec<Utf8PathBuf>,
}

impl Exclusions {
    /// `other_root` is the other directory's current location; `location_file` the
    /// location file, which never moves.
    pub fn new(root: Root, other_root: &Utf8Path, location_file: &Utf8Path) -> Self {
        Self {
            root,
            keep: vec![other_root.to_owned(), location_file.to_owned()],
        }
    }

    fn is_kept(&self, path: &Utf8Path) -> bool {
        self.keep.iter().any(|kept| kept == path)
    }

    /// Whether `path` lies above something kept, so the walk has to look inside.
    fn holds_kept(&self, path: &Utf8Path) -> bool {
        self.keep
            .iter()
            .any(|kept| kept != path && kept.starts_with(path))
    }

    /// Entries that are not copied but deleted with the rest: rebuilt files and the
    /// relocation's own bookkeeping.
    fn is_left_behind(&self, relative: &Utf8Path) -> bool {
        let unix = relative.as_str().replace('\\', "/");
        if self.root == Root::Config && (unix == INTENT_FILE || unix == LEDGER_FILE) {
            return true;
        }
        let manifest_root = match self.root {
            Root::Config => layout::Root::Config,
            Root::Data => layout::Root::Data,
        };
        if MANIFEST.iter().any(|entry| {
            entry.class == PathClass::Derived
                && entry.root == manifest_root
                && entry.relative == unix
        }) {
            return true;
        }
        // An interrupted backup's staging directory.
        self.root == Root::Data
            && relative.parent() == Some(Utf8Path::new("backups"))
            && relative
                .file_name()
                .is_some_and(|name| name.starts_with('.') && name.ends_with(".partial"))
    }
}

/// One regular file to copy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PlannedFile {
    pub relative: Utf8PathBuf,
    pub len: u64,
}

/// The copy of one source root.
#[derive(Debug, Clone)]
pub(crate) struct CopyPlan {
    pub root: Root,
    pub from: Utf8PathBuf,
    pub to: Utf8PathBuf,
    /// Directories to create, parents before children.
    pub dirs: Vec<Utf8PathBuf>,
    pub files: Vec<PlannedFile>,
    /// Links and special files that are not copied.
    pub skipped: Vec<Utf8PathBuf>,
}

impl CopyPlan {
    pub fn bytes(&self) -> u64 {
        self.files.iter().map(|file| file.len).sum()
    }
}

/// Plans the copy of `dir_move`, which must be a [`super::MoveMode::Move`].
pub(crate) fn plan(dir_move: &DirMove, exclusions: &Exclusions) -> io::Result<CopyPlan> {
    let mut plan = CopyPlan {
        root: dir_move.root,
        from: dir_move.from.clone(),
        to: dir_move.to.clone(),
        dirs: Vec::new(),
        files: Vec::new(),
        skipped: Vec::new(),
    };
    walk(&dir_move.from, Utf8Path::new(""), exclusions, &mut plan)?;
    Ok(plan)
}

fn walk(
    source: &Utf8Path,
    relative_dir: &Utf8Path,
    exclusions: &Exclusions,
    plan: &mut CopyPlan,
) -> io::Result<()> {
    let mut names: Vec<String> = fs_err::read_dir(source.join(relative_dir))?
        .map(|entry| entry.map(|entry| entry.file_name().to_string_lossy().into_owned()))
        .collect::<io::Result<_>>()?;
    names.sort();
    for name in names {
        let relative = relative_dir.join(&name);
        let path = source.join(&relative);
        if exclusions.is_kept(&path) || exclusions.is_left_behind(&relative) {
            continue;
        }
        let metadata = fs_err::symlink_metadata(&path)?;
        if nyanpasu_persistence::is_link(&metadata) {
            plan.skipped.push(relative);
        } else if metadata.is_dir() {
            plan.dirs.push(relative.clone());
            walk(source, &relative, exclusions, plan)?;
        } else if metadata.is_file() {
            plan.files.push(PlannedFile {
                relative,
                len: metadata.len(),
            });
        } else {
            plan.skipped.push(relative);
        }
    }
    Ok(())
}

/// What the cleanup deletes from `source`: every entry except links and what is kept. A
/// directory above a kept path is listed by its contents instead.
pub(crate) fn cleanup_entries(
    source: &Utf8Path,
    exclusions: &Exclusions,
) -> io::Result<Vec<Utf8PathBuf>> {
    let mut entries = Vec::new();
    collect_cleanup(source, Utf8Path::new(""), exclusions, &mut entries)?;
    Ok(entries)
}

fn collect_cleanup(
    source: &Utf8Path,
    relative_dir: &Utf8Path,
    exclusions: &Exclusions,
    entries: &mut Vec<Utf8PathBuf>,
) -> io::Result<()> {
    let mut names: Vec<String> = fs_err::read_dir(source.join(relative_dir))?
        .map(|entry| entry.map(|entry| entry.file_name().to_string_lossy().into_owned()))
        .collect::<io::Result<_>>()?;
    names.sort();
    for name in names {
        let relative = relative_dir.join(&name);
        let path = source.join(&relative);
        if exclusions.is_kept(&path) {
            continue;
        }
        let metadata = fs_err::symlink_metadata(&path)?;
        if nyanpasu_persistence::is_link(&metadata) {
            continue;
        }
        if metadata.is_dir() && exclusions.holds_kept(&path) {
            collect_cleanup(source, &relative, exclusions, entries)?;
        } else {
            entries.push(relative);
        }
    }
    Ok(())
}
