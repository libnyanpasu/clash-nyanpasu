//! Where each base directory comes from.
//!
//! The config and data directories are resolved independently, each by the first source
//! that names it: the portable layout, an environment variable, a field of the location
//! file, the legacy registry value (config only, Windows) and the platform default. The
//! resolution reads the location file and checks that a directory it names exists; it
//! creates nothing.
//!
//! The location file is the one persistent source the application writes. It sits in the
//! default config dir, which no source can move, and one atomic write switches both
//! directories at once.

use std::{ffi::OsString, io};

use camino::{Utf8Path, Utf8PathBuf};
use serde::{Deserialize, Serialize};
use snafu::{ResultExt as _, Snafu};

use crate::Root;

/// The location file's name, inside the default config dir.
pub const LOCATION_FILE: &str = "storage-location.yaml";

/// The only location file format this version reads and writes.
const LOCATION_FILE_VERSION: u32 = 1;

const LOCATION_FILE_HEADER: &str = "# Written by Clash Nyanpasu: where the config and data \
                                    directories are.\n# An omitted field leaves that directory \
                                    at its default location.\n";

/// The source a base directory was resolved from, in priority order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DirSource {
    /// The portable layout beside the executable; it fixes both directories.
    Portable,
    /// An environment variable the host read for this process.
    Environment { variable: String },
    /// A field of the location file.
    LocationFile {
        #[cfg_attr(feature = "specta", specta(type = String))]
        file: Utf8PathBuf,
    },
    /// The registry value older versions wrote (`AppDir`); config only, Windows only.
    LegacyRegistry,
    /// The platform default.
    Default,
}

/// A lower-priority source that also names a directory, elsewhere.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ShadowedSource {
    pub source: DirSource,
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub path: Utf8PathBuf,
}

/// One resolved base directory and how it was chosen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedDir {
    pub path: Utf8PathBuf,
    pub source: DirSource,
    /// The directory the platform default would give.
    pub default: Utf8PathBuf,
    /// Lower-priority sources that were set to another directory, highest first.
    pub shadowed: Vec<ShadowedSource>,
}

impl ResolvedDir {
    /// A directory given explicitly, as its own default.
    pub(crate) fn explicit(path: Utf8PathBuf) -> Self {
        Self {
            default: path.clone(),
            path,
            source: DirSource::Default,
            shadowed: Vec::new(),
        }
    }
}

/// The two environment values a host read, unparsed. An empty value counts as unset.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StorageEnvironment {
    pub config: Option<OsString>,
    pub data: Option<OsString>,
}

impl StorageEnvironment {
    /// Reads this process's variables for `app_name`. Frontends call it once, while
    /// collecting [`crate::HostInputs`]; the resolver itself never reads the environment.
    pub fn from_process(app_name: &str) -> Self {
        Self {
            config: std::env::var_os(environment_variable(app_name, Root::Config)),
            data: std::env::var_os(environment_variable(app_name, Root::Data)),
        }
    }

    fn value(&self, root: Root) -> Option<&OsString> {
        match root {
            Root::Config => self.config.as_ref(),
            Root::Data => self.data.as_ref(),
        }
        .filter(|value| !value.is_empty())
    }
}

/// The variable that names `root` for `app_name`: `clash-nyanpasu` reads
/// `CLASH_NYANPASU_CONFIG_DIR` and `CLASH_NYANPASU_DATA_DIR`, and a development build
/// named `clash-nyanpasu-dev` reads its own pair.
pub fn environment_variable(app_name: &str, root: Root) -> String {
    let prefix = app_name.to_ascii_uppercase().replace('-', "_");
    match root {
        Root::Config => format!("{prefix}_CONFIG_DIR"),
        Root::Data => format!("{prefix}_DATA_DIR"),
    }
}

/// The content of the location file: at least one directory, each absolute.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LocationFile {
    pub config: Option<Utf8PathBuf>,
    pub data: Option<Utf8PathBuf>,
}

impl LocationFile {
    pub fn dir(&self, root: Root) -> Option<&Utf8Path> {
        match root {
            Root::Config => self.config.as_deref(),
            Root::Data => self.data.as_deref(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.config.is_none() && self.data.is_none()
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LocationDocument {
    version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    config: Option<Utf8PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    data: Option<Utf8PathBuf>,
}

/// A source named a directory that cannot be used. Startup stops: falling back to another
/// directory would start with other data and let two copies diverge.
#[derive(Debug, Snafu)]
#[snafu(module, visibility(pub(crate)))]
pub enum StorageLocationError {
    #[snafu(display(
        "{variable} must be an absolute UTF-8 path for the {root} dir, got {}",
        value.to_string_lossy()
    ))]
    InvalidEnvironment {
        root: Root,
        variable: String,
        value: OsString,
    },
    #[snafu(display("failed to read the storage location file {file}"))]
    UnreadableLocationFile {
        file: Utf8PathBuf,
        source: io::Error,
    },
    #[snafu(display("the storage location file {file} is malformed"))]
    MalformedLocationFile {
        file: Utf8PathBuf,
        source: yaml_serde::Error,
    },
    #[snafu(display("the storage location file {file} has unsupported version {version}"))]
    UnsupportedLocationFile { file: Utf8PathBuf, version: u32 },
    #[snafu(display("the storage location file {file} names no directory"))]
    EmptyLocationFile { file: Utf8PathBuf },
    #[snafu(display("the storage location file {file} names a relative {root} dir: {path}"))]
    RelativeLocation {
        file: Utf8PathBuf,
        root: Root,
        path: Utf8PathBuf,
    },
    #[snafu(display("the {root} dir {path} named by {file} is not available"))]
    DirUnavailable {
        root: Root,
        file: Utf8PathBuf,
        path: Utf8PathBuf,
    },
}

impl StorageLocationError {
    /// The directory or file the user has to look at.
    pub fn path(&self) -> Option<std::path::PathBuf> {
        match self {
            Self::InvalidEnvironment { .. } => None,
            Self::UnreadableLocationFile { file, .. }
            | Self::MalformedLocationFile { file, .. }
            | Self::UnsupportedLocationFile { file, .. }
            | Self::EmptyLocationFile { file }
            | Self::RelativeLocation { file, .. } => Some(file.clone().into_std_path_buf()),
            Self::DirUnavailable { path, .. } => Some(path.clone().into_std_path_buf()),
        }
    }

    /// The directory the error is about, when it is about one.
    pub fn root(&self) -> Option<Root> {
        match self {
            Self::InvalidEnvironment { root, .. }
            | Self::RelativeLocation { root, .. }
            | Self::DirUnavailable { root, .. } => Some(*root),
            _ => None,
        }
    }
}

/// Reads the location file. A missing file is `None`; anything else that is not a valid
/// version-1 file with at least one absolute directory is an error.
pub fn read(file: &Utf8Path) -> Result<Option<LocationFile>, StorageLocationError> {
    let raw = match fs_err::read_to_string(file) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(source) => {
            return Err(StorageLocationError::UnreadableLocationFile {
                file: file.to_owned(),
                source,
            });
        }
    };
    let document: LocationDocument = yaml_serde::from_str(&raw)
        .context(storage_location_error::MalformedLocationFileSnafu { file })?;
    snafu::ensure!(
        document.version == LOCATION_FILE_VERSION,
        storage_location_error::UnsupportedLocationFileSnafu {
            file,
            version: document.version
        }
    );
    let value = LocationFile {
        config: document.config,
        data: document.data,
    };
    snafu::ensure!(
        !value.is_empty(),
        storage_location_error::EmptyLocationFileSnafu { file }
    );
    for root in [Root::Config, Root::Data] {
        if let Some(path) = value.dir(root).filter(|path| !path.is_absolute()) {
            return storage_location_error::RelativeLocationSnafu { file, root, path }.fail();
        }
    }
    Ok(Some(value))
}

/// Replaces the location file atomically: readers see the old file or the new one, never
/// a mix, so both directories switch in the same instant. An empty value removes the file.
pub fn write(file: &Utf8Path, value: &LocationFile) -> io::Result<()> {
    if value.is_empty() {
        return match fs_err::remove_file(file) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        };
    }
    let document = LocationDocument {
        version: LOCATION_FILE_VERSION,
        config: value.config.clone(),
        data: value.data.clone(),
    };
    let body = yaml_serde::to_string(&document).map_err(io::Error::other)?;
    if let Some(parent) = file.parent() {
        fs_err::create_dir_all(parent)?;
    }
    atomicwrites::AtomicFile::new(file, atomicwrites::AllowOverwrite)
        .write(|out| {
            use io::Write as _;
            out.write_all(LOCATION_FILE_HEADER.as_bytes())?;
            out.write_all(body.as_bytes())
        })
        .map_err(|error| match error {
            atomicwrites::Error::Internal(error) | atomicwrites::Error::User(error) => error,
        })
}

/// Everything the resolution reads, collected by the platform module.
pub(crate) struct Sources<'a> {
    pub app_name: &'a str,
    /// Both directories of the portable layout, which overrides every other source.
    pub portable: Option<(Utf8PathBuf, Utf8PathBuf)>,
    pub environment: &'a StorageEnvironment,
    pub location_file: Utf8PathBuf,
    /// The registry's config dir, when set to an absolute path.
    pub legacy_config: Option<Utf8PathBuf>,
    pub default_config: Utf8PathBuf,
    pub default_data: Utf8PathBuf,
}

/// Resolves both directories. The location file is read only when a directory is not
/// already fixed by the portable layout or the environment, so a broken file does not stop
/// a host that does not use it.
pub(crate) fn resolve(
    sources: &Sources<'_>,
) -> Result<(ResolvedDir, ResolvedDir), StorageLocationError> {
    let environment = [
        environment_dir(sources, Root::Config)?,
        environment_dir(sources, Root::Data)?,
    ];
    let file_needed = sources.portable.is_none() && environment.iter().any(Option::is_none);
    let file = if file_needed {
        read(&sources.location_file)?
    } else {
        // Shadowed either way: only reported, so an unreadable file is simply not shown.
        read(&sources.location_file).ok().flatten()
    };
    let [config_environment, data_environment] = environment;
    let config = resolve_dir(sources, Root::Config, config_environment, file.as_ref())?;
    let data = resolve_dir(sources, Root::Data, data_environment, file.as_ref())?;
    Ok((config, data))
}

fn environment_dir(
    sources: &Sources<'_>,
    root: Root,
) -> Result<Option<ShadowedSource>, StorageLocationError> {
    let Some(value) = sources.environment.value(root) else {
        return Ok(None);
    };
    let variable = environment_variable(sources.app_name, root);
    let path = value
        .to_str()
        .map(Utf8PathBuf::from)
        .filter(|path| path.is_absolute());
    match path {
        Some(path) => Ok(Some(ShadowedSource {
            source: DirSource::Environment { variable },
            path,
        })),
        // The portable layout overrides the variable, so its value does not matter.
        None if sources.portable.is_some() => Ok(None),
        None => Err(StorageLocationError::InvalidEnvironment {
            root,
            variable,
            value: value.clone(),
        }),
    }
}

fn resolve_dir(
    sources: &Sources<'_>,
    root: Root,
    environment: Option<ShadowedSource>,
    file: Option<&LocationFile>,
) -> Result<ResolvedDir, StorageLocationError> {
    let (portable, default) = match root {
        Root::Config => (
            sources.portable.as_ref().map(|(config, _)| config),
            &sources.default_config,
        ),
        Root::Data => (
            sources.portable.as_ref().map(|(_, data)| data),
            &sources.default_data,
        ),
    };
    let mut candidates: Vec<ShadowedSource> = Vec::new();
    if let Some(path) = portable {
        candidates.push(ShadowedSource {
            source: DirSource::Portable,
            path: path.clone(),
        });
    }
    candidates.extend(environment);
    if let Some(path) = file.and_then(|file| file.dir(root)) {
        candidates.push(ShadowedSource {
            source: DirSource::LocationFile {
                file: sources.location_file.clone(),
            },
            path: path.to_owned(),
        });
    }
    if root == Root::Config
        && let Some(path) = &sources.legacy_config
    {
        candidates.push(ShadowedSource {
            source: DirSource::LegacyRegistry,
            path: path.clone(),
        });
    }
    let mut candidates = candidates.into_iter();
    let Some(chosen) = candidates.next() else {
        return Ok(ResolvedDir {
            path: default.clone(),
            source: DirSource::Default,
            default: default.clone(),
            shadowed: Vec::new(),
        });
    };
    // A removable drive that is not plugged in must not start the app on a blank default.
    if matches!(chosen.source, DirSource::LocationFile { .. }) && !chosen.path.is_dir() {
        return Err(StorageLocationError::DirUnavailable {
            root,
            file: sources.location_file.clone(),
            path: chosen.path,
        });
    }
    let shadowed = candidates
        .filter(|candidate| candidate.path != chosen.path)
        .collect();
    Ok(ResolvedDir {
        path: chosen.path,
        source: chosen.source,
        default: default.clone(),
        shadowed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        _root: tempfile::TempDir,
        base: Utf8PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir().unwrap();
            let base = Utf8PathBuf::from_path_buf(root.path().to_owned()).unwrap();
            Self { _root: root, base }
        }

        fn dir(&self, name: &str) -> Utf8PathBuf {
            let path = self.base.join(name);
            std::fs::create_dir_all(&path).unwrap();
            path
        }

        fn location_file(&self) -> Utf8PathBuf {
            self.base.join("default-config").join(LOCATION_FILE)
        }

        fn sources<'a>(&self, environment: &'a StorageEnvironment) -> Sources<'a> {
            Sources {
                app_name: "clash-nyanpasu",
                portable: None,
                environment,
                location_file: self.location_file(),
                legacy_config: None,
                default_config: self.base.join("default-config"),
                default_data: self.base.join("default-data"),
            }
        }

        fn write_file(&self, body: &str) {
            let file = self.location_file();
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, body).unwrap();
        }
    }

    fn env(config: Option<&Utf8Path>, data: Option<&Utf8Path>) -> StorageEnvironment {
        StorageEnvironment {
            config: config.map(|path| path.as_str().into()),
            data: data.map(|path| path.as_str().into()),
        }
    }

    #[test]
    fn variable_names_follow_the_app_name() {
        assert_eq!(
            environment_variable("clash-nyanpasu", Root::Config),
            "CLASH_NYANPASU_CONFIG_DIR"
        );
        assert_eq!(
            environment_variable("clash-nyanpasu-dev", Root::Data),
            "CLASH_NYANPASU_DEV_DATA_DIR"
        );
    }

    #[test]
    fn without_any_source_both_directories_are_their_defaults() {
        let fixture = Fixture::new();
        let environment = StorageEnvironment::default();

        let (config, data) = resolve(&fixture.sources(&environment)).unwrap();

        assert_eq!(config.source, DirSource::Default);
        assert_eq!(config.path, fixture.base.join("default-config"));
        assert_eq!(data.source, DirSource::Default);
        assert_eq!(data.default, fixture.base.join("default-data"));
        assert!(config.shadowed.is_empty() && data.shadowed.is_empty());
    }

    #[test]
    fn each_directory_takes_its_own_highest_source() {
        let fixture = Fixture::new();
        let env_config = fixture.dir("env-config");
        let file_data = fixture.dir("file-data");
        fixture.write_file(&format!("version: 1\ndata: '{file_data}'\n"));
        let environment = env(Some(&env_config), None);

        let (config, data) = resolve(&fixture.sources(&environment)).unwrap();

        assert_eq!(config.path, env_config);
        assert_eq!(
            config.source,
            DirSource::Environment {
                variable: "CLASH_NYANPASU_CONFIG_DIR".into()
            }
        );
        assert_eq!(data.path, file_data);
        assert_eq!(
            data.source,
            DirSource::LocationFile {
                file: fixture.location_file()
            }
        );
    }

    #[test]
    fn lower_sources_that_name_another_directory_are_shadowed() {
        let fixture = Fixture::new();
        let env_config = fixture.dir("env-config");
        let file_config = fixture.dir("file-config");
        let legacy = fixture.dir("legacy");
        fixture.write_file(&format!("version: 1\nconfig: '{file_config}'\n"));
        let environment = env(Some(&env_config), None);
        let mut sources = fixture.sources(&environment);
        sources.legacy_config = Some(legacy.clone());

        let (config, _) = resolve(&sources).unwrap();

        assert_eq!(config.path, env_config);
        assert_eq!(
            config.shadowed,
            vec![
                ShadowedSource {
                    source: DirSource::LocationFile {
                        file: fixture.location_file()
                    },
                    path: file_config,
                },
                ShadowedSource {
                    source: DirSource::LegacyRegistry,
                    path: legacy,
                },
            ]
        );
    }

    #[test]
    fn a_shadowed_source_naming_the_same_directory_is_not_reported() {
        let fixture = Fixture::new();
        let file_config = fixture.dir("file-config");
        fixture.write_file(&format!("version: 1\nconfig: '{file_config}'\n"));
        let environment = StorageEnvironment::default();
        let mut sources = fixture.sources(&environment);
        sources.legacy_config = Some(file_config.clone());

        let (config, _) = resolve(&sources).unwrap();

        assert!(matches!(config.source, DirSource::LocationFile { .. }));
        assert!(config.shadowed.is_empty());
    }

    #[test]
    fn the_location_file_overrides_the_legacy_registry_and_data_ignores_it() {
        let fixture = Fixture::new();
        let file_config = fixture.dir("file-config");
        let legacy = fixture.dir("legacy");
        fixture.write_file(&format!("version: 1\nconfig: '{file_config}'\n"));
        let environment = StorageEnvironment::default();
        let mut sources = fixture.sources(&environment);
        sources.legacy_config = Some(legacy);

        let (config, data) = resolve(&sources).unwrap();

        assert_eq!(config.path, file_config);
        assert_eq!(data.source, DirSource::Default);
    }

    #[test]
    fn the_legacy_registry_still_moves_the_config_dir_alone() {
        let fixture = Fixture::new();
        let legacy = fixture.base.join("legacy-missing-is-fine");
        let environment = StorageEnvironment::default();
        let mut sources = fixture.sources(&environment);
        sources.legacy_config = Some(legacy.clone());

        let (config, data) = resolve(&sources).unwrap();

        assert_eq!(config.path, legacy);
        assert_eq!(config.source, DirSource::LegacyRegistry);
        assert_eq!(data.source, DirSource::Default);
    }

    #[test]
    fn the_portable_layout_fixes_both_and_shadows_the_others() {
        let fixture = Fixture::new();
        let env_data = fixture.dir("env-data");
        fixture.write_file("not: [valid");
        let environment = StorageEnvironment {
            config: Some("relative".into()),
            data: Some(env_data.as_str().into()),
        };
        let mut sources = fixture.sources(&environment);
        let portable = (fixture.base.join("p/config"), fixture.base.join("p/data"));
        sources.portable = Some(portable.clone());

        let (config, data) = resolve(&sources).unwrap();

        assert_eq!((config.path, data.path), portable);
        assert_eq!(config.source, DirSource::Portable);
        assert!(config.shadowed.is_empty());
        assert_eq!(
            data.shadowed,
            vec![ShadowedSource {
                source: DirSource::Environment {
                    variable: "CLASH_NYANPASU_DATA_DIR".into()
                },
                path: env_data,
            }]
        );
    }

    #[test]
    fn an_empty_variable_counts_as_unset() {
        let fixture = Fixture::new();
        let environment = StorageEnvironment {
            config: Some(OsString::new()),
            data: None,
        };

        let (config, _) = resolve(&fixture.sources(&environment)).unwrap();

        assert_eq!(config.source, DirSource::Default);
    }

    #[test]
    fn a_relative_variable_fails_without_falling_back() {
        let fixture = Fixture::new();
        let environment = StorageEnvironment {
            config: None,
            data: Some("relative/data".into()),
        };

        let error = resolve(&fixture.sources(&environment)).unwrap_err();

        assert!(matches!(
            &error,
            StorageLocationError::InvalidEnvironment { root: Root::Data, variable, .. }
                if variable == "CLASH_NYANPASU_DATA_DIR"
        ));
        assert_eq!(error.root(), Some(Root::Data));
    }

    #[cfg(unix)]
    #[test]
    fn a_non_utf8_variable_fails() {
        use std::os::unix::ffi::OsStringExt as _;
        let fixture = Fixture::new();
        let environment = StorageEnvironment {
            config: Some(OsString::from_vec(b"/cfg\xff".to_vec())),
            data: None,
        };

        assert!(matches!(
            resolve(&fixture.sources(&environment)),
            Err(StorageLocationError::InvalidEnvironment {
                root: Root::Config,
                ..
            })
        ));
    }

    #[test]
    fn a_variable_naming_a_missing_directory_is_used_as_is() {
        let fixture = Fixture::new();
        let missing = fixture.base.join("created-later");
        let environment = env(None, Some(&missing));

        let (_, data) = resolve(&fixture.sources(&environment)).unwrap();

        assert_eq!(data.path, missing);
    }

    #[test]
    fn a_location_file_naming_a_missing_directory_fails_for_that_directory() {
        let fixture = Fixture::new();
        let missing = fixture.base.join("unplugged");
        fixture.write_file(&format!("version: 1\ndata: '{missing}'\n"));
        let environment = StorageEnvironment::default();

        let error = resolve(&fixture.sources(&environment)).unwrap_err();

        assert!(matches!(
            &error,
            StorageLocationError::DirUnavailable { root: Root::Data, path, .. } if *path == missing
        ));
        assert_eq!(error.path(), Some(missing.into_std_path_buf()));
    }

    #[test]
    fn invalid_location_files_fail() {
        let fixture = Fixture::new();
        let environment = StorageEnvironment::default();
        type Expected = fn(&StorageLocationError) -> bool;
        let cases: [(&str, Expected); 5] = [
            ("version: [", |error| {
                matches!(error, StorageLocationError::MalformedLocationFile { .. })
            }),
            ("version: 2\ndata: '/d'\n", |error| {
                matches!(
                    error,
                    StorageLocationError::UnsupportedLocationFile { version: 2, .. }
                )
            }),
            ("version: 1\n", |error| {
                matches!(error, StorageLocationError::EmptyLocationFile { .. })
            }),
            ("version: 1\nconfig: relative\n", |error| {
                matches!(
                    error,
                    StorageLocationError::RelativeLocation {
                        root: Root::Config,
                        ..
                    }
                )
            }),
            ("version: 1\nroot: '/r'\n", |error| {
                matches!(error, StorageLocationError::MalformedLocationFile { .. })
            }),
        ];
        for (body, expected) in cases {
            fixture.write_file(body);
            let error = resolve(&fixture.sources(&environment)).unwrap_err();
            assert!(expected(&error), "{body:?} gave {error:?}");
        }
    }

    #[test]
    fn a_broken_location_file_does_not_matter_when_both_come_from_the_environment() {
        let fixture = Fixture::new();
        fixture.write_file("version: [");
        let (config_dir, data_dir) = (fixture.dir("c"), fixture.dir("d"));
        let environment = env(Some(&config_dir), Some(&data_dir));

        let (config, data) = resolve(&fixture.sources(&environment)).unwrap();

        assert_eq!((config.path, data.path), (config_dir, data_dir));
    }

    #[test]
    fn the_location_file_round_trips_and_an_empty_value_removes_it() {
        let fixture = Fixture::new();
        let file = fixture.location_file();
        let value = LocationFile {
            config: Some(fixture.base.join("c")),
            data: Some(fixture.base.join("d")),
        };

        write(&file, &value).unwrap();
        assert_eq!(read(&file).unwrap(), Some(value.clone()));
        let only_data = LocationFile {
            config: None,
            ..value
        };
        write(&file, &only_data).unwrap();
        assert_eq!(read(&file).unwrap(), Some(only_data));
        assert!(
            std::fs::read_to_string(&file)
                .unwrap()
                .starts_with("# Written by Clash Nyanpasu")
        );

        write(&file, &LocationFile::default()).unwrap();
        assert!(!file.exists());
        assert_eq!(read(&file).unwrap(), None);
        write(&file, &LocationFile::default()).unwrap();
    }
}
