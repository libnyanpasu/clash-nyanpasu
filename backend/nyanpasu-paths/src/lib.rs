//! Application directory and binary resolution, independent of any frontend.
//!
//! [`PathResolver`] is the one path value the application passes around. It holds
//! the resolved roots and the install-dir outcome; every other path is a pure
//! function of that context. The only discovery step is [`PathResolver::discover`],
//! which resolves each root from its sources once and creates nothing.

use camino::{Utf8Path, Utf8PathBuf};
use snafu::{OptionExt as _, ResultExt as _};
use std::{
    collections::BTreeMap,
    io,
    path::{Path, PathBuf},
    sync::Arc,
};

mod error;
pub mod layout;
pub mod location;
mod logical;
#[cfg(windows)]
pub use error::RegistryError;
pub use error::{CreateDirError, DiscoverError, InstallDirError, Root};
pub use layout::{
    EnumerateError, ItemCodec, Membership, PathClass, PathEntry, ResolvedManifest, Skipped,
    SyncDocumentKind, SyncEnumeration, SyncItem, SyncRule,
};
pub use location::{
    DirSource, LOCATION_FILE, LocationFile, ResolvedDir, ShadowedSource, StorageEnvironment,
    StorageLocationError,
};
pub use logical::{LogicalPath, LogicalPathError};
#[cfg(windows)]
#[path = "windows.rs"]
mod platform;
#[cfg(not(windows))]
#[path = "unix.rs"]
mod platform;
#[cfg(windows)]
pub mod registry;
#[cfg(feature = "test-support")]
pub mod test_support;
pub mod usage;
#[cfg(any(windows, test))]
pub mod windows_path;

pub const CLASH_CFG_GUARD_OVERRIDES: &str = "clash-guard-overrides.yaml";
pub const NYANPASU_CONFIG: &str = "nyanpasu-config.yaml";
pub const PROFILE_YAML: &str = "profiles.yaml";
pub const SCRIPT_STORAGE_DB: &str = "script-storage.redb";
pub const STORAGE_DB: &str = "storage.db";

/// Files the application copies from its bundled resources into the data dir: geodata and,
/// on Windows, the TUN driver.
#[cfg(windows)]
pub const BUNDLED_RESOURCE_FILES: &[&str] =
    &["Country.mmdb", "geoip.dat", "geosite.dat", "wintun.dll"];
#[cfg(not(windows))]
pub const BUNDLED_RESOURCE_FILES: &[&str] = &["Country.mmdb", "geoip.dat", "geosite.dat"];

/// What a frontend knows about the host. Collected once; the resolver derives the rest.
#[derive(Debug)]
pub struct HostInputs {
    pub app_name: String,
    /// The directory the executable lives in. Resolved once by the frontend, which also
    /// derives `portable` from it.
    pub install_dir: Result<Utf8PathBuf, InstallDirError>,
    /// Whether the package keeps its config and data next to the executable. Only Windows
    /// has a portable layout.
    pub portable: bool,
    /// Binaries a development build runs from, keyed by executable name.
    pub development_binaries: BTreeMap<String, Utf8PathBuf>,
    /// The storage variables the frontend read, normally
    /// [`StorageEnvironment::from_process`].
    pub environment: StorageEnvironment,
}

/// Optional volatile and host-provided path overrides layered over the base config/data roots.
///
/// Leaving every field `None` / empty preserves the default desktop layout unchanged.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PathOverrides {
    /// Root for [`PathClass::Derived`] entries (`runtime/`, `clash.pid`).
    pub runtime_dir: Option<Utf8PathBuf>,
    /// Root for [`PathClass::Logs`] entries (`logs/`, `logs/core`, `migration.log`).
    pub logs_dir: Option<Utf8PathBuf>,
    /// Root for [`PathClass::Cache`] entries (`cache/`, `scripts/`, `sync/staging`).
    pub cache_dir: Option<Utf8PathBuf>,
    /// Explicit override for `jobs.redb` (high-churn [`PathClass::State`]).
    pub jobs_path: Option<Utf8PathBuf>,
    /// Explicit override for `traffic/` (high-churn [`PathClass::State`]).
    pub traffic_dir: Option<Utf8PathBuf>,
    /// Explicit override for the core working directory (`-d`, where core caches live).
    /// Defaults to `<runtime_dir>/core` when `runtime_dir` is set, otherwise `data_dir`.
    pub core_working_dir: Option<Utf8PathBuf>,
    /// Explicit read-only geodata directory override (e.g. `/usr/share/nyanpasu/geodata`).
    /// Defaults to `data_dir`.
    pub geodata_dir: Option<Utf8PathBuf>,
    /// Explicit per-executable core binary overrides (e.g. `"mihomo" -> "/usr/bin/mihomo"`),
    /// checked before `install_dir` and `development_binaries`.
    pub core_binaries: BTreeMap<String, Utf8PathBuf>,
    /// Fallback explicit core binary path override when no per-executable entry matches.
    pub default_core_binary: Option<Utf8PathBuf>,
}

#[derive(Debug)]
struct Context {
    config: ResolvedDir,
    data: ResolvedDir,
    location_file: Utf8PathBuf,
    install_dir: Result<Utf8PathBuf, InstallDirError>,
    development_binaries: BTreeMap<String, Utf8PathBuf>,
    overrides: PathOverrides,
}

/// The resolved directories of one application instance. Cloning shares them.
#[derive(Debug, Clone)]
pub struct PathResolver(Arc<Context>);

impl PathResolver {
    /// Resolve the config and data roots from the host, each by its first source: portable
    /// layout, environment variable, location file, the legacy registry value (config only,
    /// Windows) and the OS default; see [`location`]. Nothing is created: see
    /// [`PathResolver::create_base_dirs`].
    ///
    /// # Errors
    /// A root without a platform default or UTF-8 path, a portable layout without an
    /// install dir, and an explicit source naming an unusable directory: an invalid
    /// variable, a broken location file, or a location-file directory that does not exist.
    pub fn discover(inputs: HostInputs) -> Result<Self, DiscoverError> {
        let (default_config, default_data) = platform::default_dirs(&inputs.app_name);
        let portable = platform::portable_dirs(&inputs)?;
        // A portable package keeps working on a host without OS defaults.
        let (default_config, default_data) = match (&portable, default_config, default_data) {
            (_, Ok(config), Ok(data)) => (config, data),
            (Some((config, data)), _, _) => (config.clone(), data.clone()),
            (None, Err(error), _) | (None, _, Err(error)) => return Err(error),
        };
        let sources = location::Sources {
            app_name: &inputs.app_name,
            portable,
            environment: &inputs.environment,
            location_file: default_config.join(LOCATION_FILE),
            legacy_config: platform::legacy_config_dir(&inputs.app_name),
            default_config,
            default_data,
        };
        Self::from_sources(&sources, inputs.install_dir, inputs.development_binaries)
            .context(error::discover_error::StorageLocationSnafu)
    }

    fn from_sources(
        sources: &location::Sources<'_>,
        install_dir: Result<Utf8PathBuf, InstallDirError>,
        development_binaries: BTreeMap<String, Utf8PathBuf>,
    ) -> Result<Self, StorageLocationError> {
        let (config, data) = location::resolve(sources)?;
        Ok(Self(Arc::new(Context {
            config,
            data,
            location_file: sources.location_file.clone(),
            install_dir,
            development_binaries,
            overrides: PathOverrides::default(),
        })))
    }

    /// Explicit roots, for tests and tools that do not run from an installed executable.
    /// Each root is its own default, and the install dir is unknown.
    pub fn with_base_dirs(config_dir: Utf8PathBuf, data_dir: Utf8PathBuf) -> Self {
        Self(Arc::new(Context {
            location_file: config_dir.join(LOCATION_FILE),
            config: ResolvedDir::explicit(config_dir),
            data: ResolvedDir::explicit(data_dir),
            install_dir: Err(InstallDirError::Unknown),
            development_binaries: BTreeMap::new(),
            overrides: PathOverrides::default(),
        }))
    }

    /// Return a new resolver that looks for binaries in `install_dir` after the data dir, for
    /// a host that names its roots explicitly.
    #[must_use]
    pub fn with_install_dir(&self, install_dir: Utf8PathBuf) -> Self {
        Self(Arc::new(Context {
            config: self.0.config.clone(),
            data: self.0.data.clone(),
            location_file: self.0.location_file.clone(),
            install_dir: Ok(install_dir),
            development_binaries: self.0.development_binaries.clone(),
            overrides: self.0.overrides.clone(),
        }))
    }

    /// Return a new resolver with volatile and host-provided path overrides applied.
    #[must_use]
    pub fn with_overrides(&self, overrides: PathOverrides) -> Self {
        Self(Arc::new(Context {
            config: self.0.config.clone(),
            data: self.0.data.clone(),
            location_file: self.0.location_file.clone(),
            install_dir: self.0.install_dir.clone(),
            development_binaries: self.0.development_binaries.clone(),
            overrides,
        }))
    }

    pub fn app_config_dir(&self) -> &Utf8Path {
        &self.0.config.path
    }

    pub fn app_data_dir(&self) -> &Utf8Path {
        &self.0.data.path
    }

    /// How the config dir was chosen.
    pub fn config_location(&self) -> &ResolvedDir {
        &self.0.config
    }

    /// How the data dir was chosen.
    pub fn data_location(&self) -> &ResolvedDir {
        &self.0.data
    }

    /// How `root` was chosen.
    pub fn location(&self, root: Root) -> &ResolvedDir {
        match root {
            Root::Config => &self.0.config,
            Root::Data => &self.0.data,
        }
    }

    /// The location file, in the default config dir.
    pub fn location_file(&self) -> &Utf8Path {
        &self.0.location_file
    }

    /// The directory the executable lives in; sidecars are placed here.
    pub fn app_install_dir(&self) -> Result<&Utf8Path, InstallDirError> {
        self.0
            .install_dir
            .as_deref()
            .map_err(InstallDirError::clone)
    }

    pub fn app_profiles_dir(&self) -> Utf8PathBuf {
        self.app_config_dir().join("profiles")
    }

    pub fn profiles_path(&self) -> Utf8PathBuf {
        self.app_config_dir().join(PROFILE_YAML)
    }

    pub fn nyanpasu_config_path(&self) -> Utf8PathBuf {
        self.app_config_dir().join(NYANPASU_CONFIG)
    }

    pub fn application_config_path(&self) -> Utf8PathBuf {
        self.app_config_dir().join("application.yaml")
    }

    pub fn session_state_path(&self) -> Utf8PathBuf {
        self.app_config_dir().join("session-state.yaml")
    }

    pub fn clash_config_path(&self) -> Utf8PathBuf {
        self.app_config_dir().join("clash-config.yaml")
    }

    pub fn clash_guard_overrides_path(&self) -> Utf8PathBuf {
        self.app_config_dir().join(CLASH_CFG_GUARD_OVERRIDES)
    }

    pub fn storage_path(&self) -> Utf8PathBuf {
        self.app_data_dir().join(STORAGE_DB)
    }

    pub fn script_storage_path(&self) -> Utf8PathBuf {
        self.app_data_dir().join(SCRIPT_STORAGE_DB)
    }

    pub fn runtime_dir(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .runtime_dir
            .clone()
            .unwrap_or_else(|| self.app_config_dir().join("runtime"))
    }

    pub fn core_working_dir(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .core_working_dir
            .clone()
            .or_else(|| {
                self.0
                    .overrides
                    .runtime_dir
                    .as_ref()
                    .map(|dir| dir.join("core"))
            })
            .unwrap_or_else(|| self.app_data_dir().to_owned())
    }

    pub fn geodata_dir(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .geodata_dir
            .clone()
            .unwrap_or_else(|| self.app_data_dir().to_owned())
    }

    pub fn jobs_path(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .jobs_path
            .clone()
            .unwrap_or_else(|| self.app_data_dir().join("jobs.redb"))
    }

    pub fn traffic_dir(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .traffic_dir
            .clone()
            .unwrap_or_else(|| self.app_data_dir().join("traffic"))
    }

    pub fn backups_dir(&self) -> Utf8PathBuf {
        self.app_data_dir().join("backups")
    }

    pub fn clash_pid_path(&self) -> Utf8PathBuf {
        self.0.overrides.runtime_dir.as_ref().map_or_else(
            || self.app_data_dir().join("clash.pid"),
            |dir| dir.join("clash.pid"),
        )
    }

    pub fn app_logs_dir(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .logs_dir
            .clone()
            .unwrap_or_else(|| self.app_data_dir().join("logs"))
    }

    pub fn migration_log_path(&self) -> Utf8PathBuf {
        self.0.overrides.logs_dir.as_ref().map_or_else(
            || self.app_data_dir().join("migration.log"),
            |dir| dir.join("migration.log"),
        )
    }

    pub fn cache_dir(&self) -> Utf8PathBuf {
        self.0
            .overrides
            .cache_dir
            .clone()
            .unwrap_or_else(|| self.app_data_dir().join("cache"))
    }

    pub fn scripts_dir(&self) -> Utf8PathBuf {
        self.0.overrides.cache_dir.as_ref().map_or_else(
            || self.app_data_dir().join("scripts"),
            |dir| dir.join("scripts"),
        )
    }

    pub fn sync_staging_dir(&self) -> Utf8PathBuf {
        self.0.overrides.cache_dir.as_ref().map_or_else(
            || self.app_data_dir().join("sync/staging"),
            |dir| dir.join("sync/staging"),
        )
    }

    pub fn remote_access_dir(&self) -> Utf8PathBuf {
        self.app_data_dir().join("remote-access")
    }

    pub fn remote_access_secrets_path(&self) -> Utf8PathBuf {
        self.remote_access_dir().join("auth-secrets.json")
    }

    /// What a core's release archive ships beside the core, such as an agent skill and the
    /// executable it drives, laid out as in the archive. One directory per core, named by
    /// its binary name. It lives in the data dir, not beside the core: agents link the skill,
    /// and this path stays the same across application updates.
    pub fn core_data_dir(&self, core_binary_name: &str) -> Utf8PathBuf {
        self.app_data_dir().join("cores").join(core_binary_name)
    }

    /// Create the config dir, then the data dir, failing on either. The profiles, logs,
    /// cache, and any overridden volatile runtime directories are created best-effort:
    /// they are recreated by whoever uses them.
    pub fn create_base_dirs(&self) -> Result<(), CreateDirError> {
        create_dir_all(self.app_config_dir())?;
        create_dir_all(self.app_data_dir())?;
        let mut leaves = vec![
            self.app_profiles_dir(),
            self.app_logs_dir(),
            self.cache_dir(),
        ];
        if self.0.overrides.runtime_dir.is_some() {
            leaves.push(self.runtime_dir());
        }
        if self.0.overrides.core_working_dir.is_some() || self.0.overrides.runtime_dir.is_some() {
            leaves.push(self.core_working_dir());
        }
        for leaf in leaves {
            if let Err(error) = create_dir_all(&leaf) {
                log::error!(target: "app", "{error:#?}");
            }
        }
        Ok(())
    }

    /// The operator's explicit binary, without searching installation or development directories.
    #[must_use]
    pub fn core_binary_override(&self, executable_name: &str) -> Option<&Utf8Path> {
        let overrides = &self.0.overrides;
        [
            overrides.core_binaries.get(executable_name),
            overrides.default_core_binary.as_ref(),
        ]
        .into_iter()
        .flatten()
        .find(|path| path.exists())
        .map(Utf8PathBuf::as_path)
    }

    /// Search for a core binary: explicit override, install dir, then the
    /// development candidate. Checked on every call, because a binary may be downloaded
    /// after startup.
    pub fn find_binary_path(&self, executable_name: &str) -> io::Result<Utf8PathBuf> {
        if let Some(path) = self.core_binary_override(executable_name) {
            return Ok(path.to_owned());
        }
        self.find_bundled_binary(executable_name)
    }

    /// Search the application and development directories only for a known sidecar.
    pub fn find_bundled_binary(&self, executable_name: &str) -> io::Result<Utf8PathBuf> {
        let context = &*self.0;
        [
            context
                .install_dir
                .as_ref()
                .ok()
                .map(|dir| dir.join(executable_name)),
            context.development_binaries.get(executable_name).cloned(),
        ]
        .into_iter()
        .flatten()
        .find(|path| path.exists())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                format!("{executable_name} not found"),
            )
        })
    }

    /// Managed programs are outside the replaceable companion directory.
    pub fn core_bin_dir(&self) -> Utf8PathBuf {
        self.app_data_dir().join("core-bin")
    }

    /// The only commit point for the given binary name.
    pub fn core_record_path(&self, name: &str) -> Utf8PathBuf {
        self.core_bin_dir().join(name).join("current.json")
    }

    /// Resolve an executable using a validated slot name and SHA-256.
    pub fn managed_core_path(&self, name: &str, digest: &str) -> Utf8PathBuf {
        self.core_bin_dir()
            .join(name)
            .join(digest)
            .join(platform::executable_name(name))
    }
}

/// A root the OS suggested, as the UTF-8 value the resolver stores.
fn suggested(root: Root, dir: Option<PathBuf>) -> Result<Utf8PathBuf, DiscoverError> {
    let dir = dir.context(error::discover_error::NoPlatformDefaultSnafu { root })?;
    Utf8PathBuf::from_path_buf(dir).map_err(|path| DiscoverError::NotUtf8 { root, path })
}

/// The directory of a supplied executable, after canonicalization.
pub fn installation_dir(executable: &Path) -> Result<Utf8PathBuf, InstallDirError> {
    let executable =
        dunce::canonicalize(executable).map_err(|error| InstallDirError::Canonicalize {
            source: Arc::new(error),
        })?;
    let dir = executable
        .parent()
        .context(error::install_dir_error::NoParentSnafu)?;
    Utf8PathBuf::from_path_buf(dir.to_owned()).map_err(|path| InstallDirError::NotUtf8 { path })
}

/// Create `dir` and its parents. A file in the way is removed first.
pub fn create_dir_all(dir: &Utf8Path) -> Result<(), CreateDirError> {
    let create = || -> io::Result<()> {
        if let Ok(meta) = fs_err::metadata(dir) {
            if meta.is_dir() {
                return Ok(());
            }
            fs_err::remove_file(dir)?;
        }
        fs_extra::dir::create_all(dir, false).map_err(|error| {
            io::Error::other(format!(
                "failed to create dir: {:?}, kind: {:?}",
                error, error.kind
            ))
        })
    };
    create().map_err(|source| CreateDirError {
        path: dir.to_owned(),
        source,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf8(path: &Path) -> Utf8PathBuf {
        Utf8PathBuf::from_path_buf(path.to_owned()).unwrap()
    }

    fn resolver() -> PathResolver {
        PathResolver::with_base_dirs("/cfg".into(), "/data".into())
    }

    #[test]
    fn data_derived_paths_join_the_data_dir() {
        let r = resolver();
        assert_eq!(r.storage_path(), Utf8Path::new("/data").join(STORAGE_DB));
        assert_eq!(r.backups_dir(), Utf8Path::new("/data").join("backups"));
        assert_eq!(r.clash_pid_path(), Utf8Path::new("/data").join("clash.pid"));
        assert_eq!(r.app_logs_dir(), Utf8Path::new("/data").join("logs"));
        assert_eq!(r.cache_dir(), Utf8Path::new("/data").join("cache"));
        assert_eq!(r.scripts_dir(), Utf8Path::new("/data").join("scripts"));
    }

    #[test]
    #[ignore]
    fn test_dir_placeholder() {
        let placeholder = platform::directory_name("clash-nyanpasu");
        if cfg!(windows) {
            assert_eq!(placeholder, "Clash Nyanpasu");
        } else {
            assert_eq!(placeholder, "clash-nyanpasu");
        }
    }

    #[test]
    fn base_dirs_are_exposed_verbatim() {
        let r = resolver();
        assert_eq!(r.app_config_dir(), Utf8Path::new("/cfg"));
        assert_eq!(r.app_data_dir(), Utf8Path::new("/data"));
    }

    #[test]
    fn explicit_roots_know_no_install_dir() {
        assert!(matches!(
            resolver().app_install_dir(),
            Err(InstallDirError::Unknown)
        ));
    }

    #[test]
    fn binaries_prefer_install_then_development_and_ignore_loose_data_files() {
        let root = tempfile::tempdir().unwrap();
        let (data, install, development) = (
            utf8(&root.path().join("data")),
            utf8(&root.path().join("install")),
            utf8(&root.path().join("development")),
        );
        for dir in [&data, &install, &development] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let resolver = PathResolver(Arc::new(Context {
            config: ResolvedDir::explicit(utf8(&root.path().join("config"))),
            data: ResolvedDir::explicit(data.clone()),
            location_file: utf8(&root.path().join("config")).join(LOCATION_FILE),
            install_dir: Ok(install.clone()),
            development_binaries: BTreeMap::from([("core".into(), development.join("core"))]),
            overrides: PathOverrides::default(),
        }));

        assert_eq!(
            resolver.find_binary_path("core").unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
        std::fs::write(development.join("core"), "").unwrap();
        assert_eq!(
            resolver.find_binary_path("core").unwrap(),
            development.join("core")
        );
        std::fs::write(install.join("core"), "").unwrap();
        assert_eq!(
            resolver.find_binary_path("core").unwrap(),
            install.join("core")
        );
        std::fs::write(data.join("core"), "").unwrap();
        assert_eq!(
            resolver.find_binary_path("core").unwrap(),
            install.join("core")
        );
    }

    #[test]
    fn managed_files_do_not_overlap_the_companion_directory() {
        let root = tempfile::tempdir().unwrap();
        let (data, install) = (
            utf8(&root.path().join("data")),
            utf8(&root.path().join("install")),
        );
        std::fs::create_dir_all(&data).unwrap();
        let resolver = PathResolver(Arc::new(Context {
            config: ResolvedDir::explicit(utf8(&root.path().join("config"))),
            data: ResolvedDir::explicit(data.clone()),
            location_file: utf8(&root.path().join("config")).join(LOCATION_FILE),
            install_dir: Ok(install.clone()),
            development_binaries: BTreeMap::new(),
            overrides: PathOverrides::default(),
        }));
        let name = platform::executable_name("core");

        let slot = data.join("core-bin/core");
        assert_eq!(resolver.core_record_path("core"), slot.join("current.json"));
        assert_eq!(
            resolver.managed_core_path("core", "digest"),
            slot.join("digest").join(name)
        );
        assert_ne!(resolver.core_data_dir("core"), slot);
    }

    #[test]
    fn remote_access_secret_paths_reside_in_private_data_subdir() {
        let root = tempfile::tempdir().unwrap();
        let data = utf8(&root.path().join("data"));
        let config = utf8(&root.path().join("config"));
        let resolver = PathResolver::with_base_dirs(config, data.clone());

        assert_eq!(resolver.remote_access_dir(), data.join("remote-access"));
        assert_eq!(
            resolver.remote_access_secrets_path(),
            data.join("remote-access").join("auth-secrets.json")
        );
    }

    #[test]
    fn create_dir_all_replaces_a_file_in_the_way() {
        let root = tempfile::tempdir().unwrap();
        let dir = utf8(&root.path().join("a"));
        std::fs::write(&dir, "").unwrap();

        create_dir_all(&dir).unwrap();

        assert!(dir.is_dir());
        create_dir_all(&dir.join("b")).unwrap();
        assert!(dir.join("b").is_dir());
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_platform_roots_are_rejected_without_filesystem_access() {
        use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
        let path = PathBuf::from(OsStr::from_bytes(b"root\xff"));

        for root in [Root::Config, Root::Data] {
            assert!(matches!(
                suggested(root, Some(path.clone())),
                Err(DiscoverError::NotUtf8 { root: actual_root, path: actual_path })
                    if actual_root == root && actual_path == path
            ));
        }
    }

    // macOS filesystems reject this fixture before the resolver can inspect it.
    // Keep the filesystem integration on Linux; the pure UTF-8 check runs on all Unix hosts.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_non_utf8_executable_dir_is_rejected() {
        use std::{ffi::OsStr, os::unix::ffi::OsStrExt};
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join(OsStr::from_bytes(b"inst\xffall"));
        std::fs::create_dir(&dir).unwrap();
        let executable = dir.join("app");
        std::fs::write(&executable, "").unwrap();

        assert!(matches!(
            installation_dir(&executable),
            Err(InstallDirError::NotUtf8 { .. })
        ));
    }

    #[test]
    fn explicit_core_binary_overrides_take_precedence_over_default_search() {
        let root = tempfile::tempdir().unwrap();
        let data = utf8(&root.path().join("data"));
        let usr_bin = utf8(&root.path().join("usr/bin"));
        std::fs::create_dir_all(&data).unwrap();
        std::fs::create_dir_all(&usr_bin).unwrap();
        let data_mihomo = data.join("mihomo");
        let system_mihomo = usr_bin.join("mihomo");
        let fallback_bin = usr_bin.join("custom-core");
        std::fs::write(&data_mihomo, "").unwrap();
        std::fs::write(&system_mihomo, "").unwrap();
        std::fs::write(&fallback_bin, "").unwrap();

        let resolver = PathResolver::with_base_dirs(utf8(&root.path().join("cfg")), data)
            .with_overrides(PathOverrides {
                core_binaries: BTreeMap::from([("mihomo".into(), system_mihomo.clone())]),
                default_core_binary: Some(fallback_bin.clone()),
                ..PathOverrides::default()
            });

        assert_eq!(resolver.find_binary_path("mihomo").unwrap(), system_mihomo);
        assert_eq!(
            resolver.find_binary_path("mihomo-alpha").unwrap(),
            fallback_bin
        );
    }

    #[test]
    fn volatile_overrides_keep_base_dirs_free_of_volatile_subdirs() {
        let root = tempfile::tempdir().unwrap();
        let cfg = utf8(&root.path().join("etc/config"));
        let data = utf8(&root.path().join("etc/data"));
        let run = utf8(&root.path().join("tmp/run"));
        let logs = utf8(&root.path().join("tmp/logs"));
        let cache = utf8(&root.path().join("tmp/cache"));

        let resolver =
            PathResolver::with_base_dirs(cfg.clone(), data.clone()).with_overrides(PathOverrides {
                runtime_dir: Some(run.clone()),
                logs_dir: Some(logs.clone()),
                cache_dir: Some(cache.clone()),
                ..PathOverrides::default()
            });
        resolver.create_base_dirs().unwrap();

        assert!(run.is_dir());
        assert!(run.join("core").is_dir());
        assert!(logs.is_dir());
        assert!(cache.is_dir());
        assert!(!cfg.join("runtime").exists());
        assert!(!data.join("logs").exists());
        assert!(!data.join("cache").exists());
    }
}
