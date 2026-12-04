//! Whether a relocation request can be carried out, and how.
//!
//! [`probe_target`] reads what the filesystem says about a target; [`evaluate`] is a pure
//! function of the resolved directories, the request, the probes and the bytes to copy.

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_paths::{DirSource, LOCATION_FILE, PathResolver, Root, STORAGE_DB};
use serde::Serialize;

use super::{
    DirMove, MoveMode, RelocationRequest, Target,
    space::{self, Demand, VolumeKey, VolumeSpace},
};

/// Files whose presence marks a directory as this application's, per root.
const CONFIG_MARKERS: &[&str] = &["application.yaml", "profiles.yaml"];
const DATA_MARKERS: &[&str] = &[STORAGE_DB];

/// The probe file written to test that a target accepts files.
const WRITE_PROBE: &str = ".nyanpasu-write-probe";

/// What the filesystem says about one target.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetProbe {
    pub exists: bool,
    pub is_volume_root: bool,
    /// The names directly inside the target.
    pub entries: Vec<String>,
    pub writable: bool,
    /// The closest existing directory at or above the target.
    pub existing_ancestor: Utf8PathBuf,
    pub volume: VolumeKey,
    /// Free bytes on the volume, for the current user.
    pub available: u64,
}

/// Reads the target's state. Writability is tested by creating and removing a file, and
/// any directories created for it are removed again.
pub fn probe_target(path: &Utf8Path) -> TargetProbe {
    let existing_ancestor = space::existing_ancestor(path).unwrap_or(path).to_owned();
    let exists = path.is_dir();
    let entries = match fs_err::read_dir(path) {
        Ok(entries) => entries
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect(),
        Err(_) => Vec::new(),
    };
    TargetProbe {
        exists,
        is_volume_root: path.parent().is_none(),
        entries,
        writable: path.is_absolute() && is_writable(path, &existing_ancestor),
        volume: space::volume_key(&existing_ancestor),
        available: space::available_space(&existing_ancestor).unwrap_or(0),
        existing_ancestor,
    }
}

fn is_writable(path: &Utf8Path, existing_ancestor: &Utf8Path) -> bool {
    if fs_err::create_dir_all(path).is_err() {
        return false;
    }
    let probe = path.join(WRITE_PROBE);
    let writable = fs_err::write(&probe, b"").is_ok() && fs_err::remove_file(&probe).is_ok();
    // Remove what the probe created, innermost first, up to the directory that existed.
    for dir in path.ancestors() {
        if dir == existing_ancestor {
            break;
        }
        if fs_err::remove_dir(dir).is_err() {
            break;
        }
    }
    writable
}

/// The target of each requested root.
#[derive(Debug, Clone, Default)]
pub struct Probes {
    pub config: Option<TargetProbe>,
    pub data: Option<TargetProbe>,
}

impl Probes {
    fn get(&self, root: Root) -> Option<&TargetProbe> {
        match root {
            Root::Config => self.config.as_ref(),
            Root::Data => self.data.as_ref(),
        }
    }
}

/// Why one directory cannot move to its target.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DirBlocker {
    /// The portable layout or an environment variable fixes the directory.
    NotChangeable {
        source: DirSource,
    },
    /// The target is where the directory already is. It stays, and does not hold up the
    /// other directory of the request.
    Unchanged,
    NotAbsolute,
    /// The target is the root of a volume.
    VolumeRoot,
    /// The target holds files that are not this directory's.
    NotEmpty,
    NotWritable,
    /// An update or uninstall would delete the target with the program.
    InsideInstallDir,
    /// The target lies inside the current directory.
    InsideCurrent,
    /// The target contains the current directory.
    ContainsCurrent,
    /// After the move the two directories would be the same or nested.
    OverlapsOther {
        other: Root,
    },
}

/// The verdict for one directory.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct DirCheck {
    pub root: Root,
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub from: Utf8PathBuf,
    pub from_source: DirSource,
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub to: Utf8PathBuf,
    /// `None` when blocked.
    pub mode: Option<MoveMode>,
    pub blockers: Vec<DirBlocker>,
    /// A subdirectory to use instead, when the target is not empty or a volume root.
    #[cfg_attr(feature = "specta", specta(type = Option<String>))]
    pub suggestion: Option<Utf8PathBuf>,
    /// The bytes a move copies; zero when the files are adopted.
    pub bytes: u64,
    #[serde(skip)]
    existing_ancestor: Utf8PathBuf,
}

impl DirCheck {
    /// The directory is already at its target, so nothing happens to it.
    fn is_unchanged(&self) -> bool {
        self.blockers == [DirBlocker::Unchanged]
    }
}

/// Whether two paths name the same directory as the file system compares names: without
/// regard to case on Windows and macOS.
pub(crate) fn same_dir(left: &Utf8Path, right: &Utf8Path) -> bool {
    fold_case(left) == fold_case(right)
}

/// Whether `path` is `base` or lies inside it, compared like [`same_dir`].
fn within(path: &Utf8Path, base: &Utf8Path) -> bool {
    fold_case(path).starts_with(fold_case(base))
}

fn fold_case(path: &Utf8Path) -> Utf8PathBuf {
    if cfg!(any(windows, target_os = "macos")) {
        Utf8PathBuf::from(path.as_str().to_lowercase())
    } else {
        path.to_owned()
    }
}

/// Why the request as a whole cannot be carried out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RelocationBlocker {
    NothingRequested,
    /// A volume in [`RelocationCheck::volumes`] lacks space.
    InsufficientSpace,
    /// A system service runs the core with these directories; it has to be uninstalled
    /// first.
    ServiceInstalled,
}

/// The verdict for a request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct RelocationCheck {
    /// The requested directories, config first.
    pub dirs: Vec<DirCheck>,
    /// The volumes the moved directories are copied to.
    pub volumes: Vec<VolumeSpace>,
    pub blockers: Vec<RelocationBlocker>,
}

impl RelocationCheck {
    pub fn is_allowed(&self) -> bool {
        self.blockers.is_empty()
            && self
                .dirs
                .iter()
                .all(|dir| dir.mode.is_some() || dir.is_unchanged())
            && self.dirs.iter().any(|dir| dir.mode.is_some())
    }

    /// The moves to schedule, or `None` while anything blocks the request.
    pub fn moves(&self) -> Option<Vec<DirMove>> {
        if !self.is_allowed() {
            return None;
        }
        self.dirs
            .iter()
            .filter(|dir| !dir.is_unchanged())
            .map(|dir| {
                Some(DirMove {
                    root: dir.root,
                    from: dir.from.clone(),
                    from_source: dir.from_source.clone(),
                    to: dir.to.clone(),
                    mode: dir.mode?,
                    existing_ancestor: dir.existing_ancestor.clone(),
                })
            })
            .collect()
    }
}

/// The bytes each root would copy, as measured by the caller.
#[derive(Debug, Clone, Copy, Default)]
pub struct RootBytes {
    pub config: u64,
    pub data: u64,
}

impl RootBytes {
    fn get(self, root: Root) -> u64 {
        match root {
            Root::Config => self.config,
            Root::Data => self.data,
        }
    }
}

/// Decides whether each requested directory can move and how, and whether the volumes
/// hold the copies. A requested root without a probe is treated as not writable.
pub fn evaluate(
    paths: &PathResolver,
    request: &RelocationRequest,
    probes: &Probes,
    bytes: RootBytes,
) -> RelocationCheck {
    let mut blockers = Vec::new();
    if request.roots().next().is_none() {
        blockers.push(RelocationBlocker::NothingRequested);
    }
    let mut dirs: Vec<DirCheck> = request
        .roots()
        .map(|root| {
            let target = request
                .target(root)
                .expect("roots() yields requested roots");
            evaluate_dir(paths, root, target, probes.get(root), bytes.get(root))
        })
        .collect();
    check_overlap(paths, &mut dirs);
    for dir in &mut dirs {
        if !dir.blockers.is_empty() {
            dir.mode = None;
            dir.bytes = 0;
        }
    }

    let demands: Vec<Demand<'_>> = dirs
        .iter()
        .filter(|dir| dir.mode == Some(MoveMode::Move))
        .filter_map(|dir| {
            let probe = probes.get(dir.root)?;
            Some(Demand {
                path: &dir.to,
                volume: probe.volume,
                available: probe.available,
                bytes: dir.bytes,
            })
        })
        .collect();
    let volumes = space::by_volume(&demands);
    if volumes.iter().any(|volume| !volume.is_sufficient()) {
        blockers.push(RelocationBlocker::InsufficientSpace);
    }
    RelocationCheck {
        dirs,
        volumes,
        blockers,
    }
}

fn evaluate_dir(
    paths: &PathResolver,
    root: Root,
    target: &Target,
    probe: Option<&TargetProbe>,
    bytes: u64,
) -> DirCheck {
    let location = paths.location(root);
    let to = match target {
        Target::Folder(path) => path.clone(),
        Target::Default => location.default.clone(),
    };
    let mut check = DirCheck {
        root,
        from: location.path.clone(),
        from_source: location.source.clone(),
        to,
        mode: None,
        blockers: Vec::new(),
        suggestion: None,
        bytes: 0,
        existing_ancestor: probe
            .map_or_else(Utf8PathBuf::new, |probe| probe.existing_ancestor.clone()),
    };
    let blockers = &mut check.blockers;
    if matches!(
        location.source,
        DirSource::Portable | DirSource::Environment { .. }
    ) {
        blockers.push(DirBlocker::NotChangeable {
            source: location.source.clone(),
        });
        return check;
    }
    if !check.to.is_absolute() {
        blockers.push(DirBlocker::NotAbsolute);
        return check;
    }
    if same_dir(&check.to, &check.from) {
        blockers.push(DirBlocker::Unchanged);
        return check;
    }
    if within(&check.to, &check.from) {
        blockers.push(DirBlocker::InsideCurrent);
    } else if within(&check.from, &check.to) {
        blockers.push(DirBlocker::ContainsCurrent);
    }
    if let Ok(install_dir) = paths.app_install_dir()
        && within(&check.to, install_dir)
    {
        blockers.push(DirBlocker::InsideInstallDir);
    }

    let Some(probe) = probe else {
        blockers.push(DirBlocker::NotWritable);
        return check;
    };
    // Restoring the default config dir finds the location file there; it is not content.
    let entries: Vec<&str> = probe
        .entries
        .iter()
        .map(String::as_str)
        .filter(|name| !(root == Root::Config && *name == LOCATION_FILE))
        .collect();
    let markers = match root {
        Root::Config => CONFIG_MARKERS,
        Root::Data => DATA_MARKERS,
    };
    let mode = if entries.iter().any(|name| markers.contains(name)) {
        MoveMode::Adopt
    } else {
        MoveMode::Move
    };
    if probe.is_volume_root {
        blockers.push(DirBlocker::VolumeRoot);
    } else if mode == MoveMode::Move && !entries.is_empty() {
        blockers.push(DirBlocker::NotEmpty);
    }
    if blockers
        .iter()
        .any(|blocker| matches!(blocker, DirBlocker::VolumeRoot | DirBlocker::NotEmpty))
    {
        check.suggestion = Some(
            check
                .to
                .join(application_dir_name(paths, root))
                .join(root.to_string()),
        );
    }
    if !probe.writable {
        blockers.push(DirBlocker::NotWritable);
    }
    check.mode = Some(mode);
    check.bytes = match mode {
        MoveMode::Move => bytes,
        MoveMode::Adopt => 0,
    };
    check
}

/// After the move the two directories must neither coincide nor nest.
fn check_overlap(paths: &PathResolver, dirs: &mut [DirCheck]) {
    let after = |root: Root| -> Utf8PathBuf {
        dirs.iter()
            .find(|dir| dir.root == root)
            .map_or_else(|| paths.location(root).path.clone(), |dir| dir.to.clone())
    };
    let (config, data) = (after(Root::Config), after(Root::Data));
    if !(within(&config, &data) || within(&data, &config)) {
        return;
    }
    for dir in dirs {
        let other = match dir.root {
            Root::Config => Root::Data,
            Root::Data => Root::Config,
        };
        dir.blockers.push(DirBlocker::OverlapsOther { other });
    }
}

/// The application's folder name, as the platform default spells it: the parent of a
/// default ending in `config` or `data`, otherwise the default itself.
fn application_dir_name(paths: &PathResolver, root: Root) -> String {
    let default = &paths.location(root).default;
    let leaf = default.file_name().unwrap_or_default();
    let name = if leaf == root.to_string() {
        default
            .parent()
            .and_then(Utf8Path::file_name)
            .unwrap_or(leaf)
    } else {
        leaf
    };
    name.to_owned()
}
