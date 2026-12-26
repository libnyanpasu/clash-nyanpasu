//! Autostart registration for an executable resolved by the shell.

use nyanpasu_contracts::system_proxy::{
    AutoLaunchError, AutoLaunchPort, CanonicalizeExecutableSnafu, ExecutableNameSnafu,
    ExecutablePathNotUtf8Snafu, ReadRegistrationSnafu, RegisterSnafu,
};
use snafu::{OptionExt as _, ResultExt as _};

/// Everything needed to address this installation's autostart entry. Resolved
/// in the composition root so nothing below it needs the Tauri environment.
#[derive(Debug, Clone)]
pub struct AutoLaunchConfig {
    pub app_name: String,
    pub app_path: String,
}

impl AutoLaunchConfig {
    /// `appimage` is the Tauri environment's AppImage path, passed in rather
    /// than looked up: on Linux the running binary lives inside a mount that
    /// disappears, so the AppImage itself is what an autostart entry must name.
    pub fn resolve(
        exe: &std::path::Path,
        appimage: Option<String>,
    ) -> Result<Self, AutoLaunchError> {
        let exe = dunce::canonicalize(exe).context(CanonicalizeExecutableSnafu { path: &exe })?;

        let app_name = exe
            .file_stem()
            .and_then(|stem| stem.to_str())
            .context(ExecutableNameSnafu { path: &exe })?
            .to_owned();
        let app_path = exe
            .as_os_str()
            .to_str()
            .context(ExecutablePathNotUtf8Snafu { path: &exe })?
            .to_owned();

        // Quoted so a path with spaces survives the registry value (issue #26).
        #[cfg(target_os = "windows")]
        let app_path = format!("\"{app_path}\"");

        // Register the bundle, not the binary inside it, so Login Items shows
        // the app and relaunching it goes through the normal app path.
        #[cfg(target_os = "macos")]
        let app_path = (|| -> Option<String> {
            let binary = std::path::PathBuf::from(&app_path);
            let bundle = binary.parent()?.parent()?.parent()?;
            if bundle.extension()?.to_str()? != "app" {
                return None;
            }
            Some(bundle.as_os_str().to_str()?.to_owned())
        })()
        .unwrap_or(app_path);

        // Issue #403: the extracted binary path is not stable across runs.
        #[cfg(target_os = "linux")]
        let app_path = appimage
            .or_else(|| std::env::var("APPIMAGE").ok())
            .unwrap_or(app_path);
        #[cfg(not(target_os = "linux"))]
        let _ = appimage;

        Ok(Self { app_name, app_path })
    }
}

pub struct AutoLaunchBackend {
    inner: platform::PlatformAutoLaunch,
}

impl AutoLaunchBackend {
    pub fn new(config: AutoLaunchConfig) -> Result<Self, AutoLaunchError> {
        let inner = platform::PlatformAutoLaunch::new(config)?;
        Ok(Self { inner })
    }
}

impl AutoLaunchPort for AutoLaunchBackend {
    fn is_enabled(&self) -> Result<bool, AutoLaunchError> {
        self.inner
            .is_enabled()
            .boxed()
            .context(ReadRegistrationSnafu)
    }

    fn set_enabled(&self, enabled: bool) -> Result<(), AutoLaunchError> {
        // A dev build shares the release build's autostart entry name; letting
        // it disable the entry would silently turn the user's setting off.
        #[cfg(feature = "verge-dev")]
        if !enabled {
            tracing::info!("skipping the auto-launch disable in a development build");
            return Ok(());
        }

        if !enabled {
            // A missing entry is already the desired state, so a failure to
            // remove one is not worth degrading the mutation over.
            if let Err(error) = self.inner.disable() {
                tracing::debug!(%error, "auto-launch was already off or could not be removed");
            }
            return Ok(());
        }

        // Replacing the entry rather than adding one: macOS otherwise
        // accumulates duplicate login items.
        #[cfg(target_os = "macos")]
        let _ = self.inner.disable();

        self.inner.enable().boxed().context(RegisterSnafu)
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use std::{
        ffi::OsStr,
        fs, io,
        path::{Path, PathBuf},
    };

    use nyanpasu_contracts::system_proxy::{AutoLaunchError, BuildRegistrationSnafu};
    use snafu::ResultExt as _;

    use super::AutoLaunchConfig;

    /// Writes an XDG autostart `.desktop` entry directly instead of using
    /// `auto-launch`'s Linux backend, which leaves `Exec` unquoted, ignores
    /// `XDG_CONFIG_HOME`, omits the space in `Comment`, and leaves a trailing
    /// space on `Exec` when no arguments are passed.
    pub(super) struct PlatformAutoLaunch {
        autostart_dir: PathBuf,
        app_name: String,
        app_path: String,
    }

    impl PlatformAutoLaunch {
        pub(super) fn new(config: AutoLaunchConfig) -> Result<Self, AutoLaunchError> {
            let autostart_dir = resolve_autostart_dir(
                std::env::var_os("XDG_CONFIG_HOME").as_deref(),
                std::env::var_os("HOME").as_deref(),
            )
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::NotFound,
                    "neither an absolute XDG_CONFIG_HOME nor HOME is set",
                )
            })
            .boxed()
            .context(BuildRegistrationSnafu {
                app_path: &config.app_path,
            })?;

            Ok(Self {
                autostart_dir,
                app_name: config.app_name,
                app_path: config.app_path,
            })
        }

        #[cfg(test)]
        pub(super) fn new_in_dir(autostart_dir: PathBuf, config: AutoLaunchConfig) -> Self {
            Self {
                autostart_dir,
                app_name: config.app_name,
                app_path: config.app_path,
            }
        }

        pub(super) fn is_enabled(&self) -> io::Result<bool> {
            self.desktop_file_path().try_exists()
        }

        pub(super) fn enable(&self) -> io::Result<()> {
            fs::create_dir_all(&self.autostart_dir)?;
            let contents = render_desktop_entry(&self.app_name, &self.app_path);
            fs::write(self.desktop_file_path(), contents)
        }

        pub(super) fn disable(&self) -> io::Result<()> {
            match fs::remove_file(self.desktop_file_path()) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(error),
            }
        }

        pub(super) fn desktop_file_path(&self) -> PathBuf {
            self.autostart_dir
                .join(format!("{}.desktop", self.app_name))
        }
    }

    /// Follows the XDG Base Directory Specification: `XDG_CONFIG_HOME` is
    /// accepted only when it is non-empty and absolute; otherwise fall back to
    /// `$HOME/.config`.
    pub(super) fn resolve_autostart_dir(
        xdg_config_home: Option<&OsStr>,
        home: Option<&OsStr>,
    ) -> Option<PathBuf> {
        if let Some(config_home) = xdg_config_home
            && !config_home.is_empty()
            && Path::new(config_home).is_absolute()
        {
            return Some(Path::new(config_home).join("autostart"));
        }

        let home = home.filter(|value| !value.is_empty())?;
        Some(Path::new(home).join(".config").join("autostart"))
    }

    /// Renders a Desktop Entry file for the executable at `app_path`.
    pub(super) fn render_desktop_entry(app_name: &str, app_path: &str) -> String {
        let escaped_name = escape_string_value(app_name);
        let escaped_exec = escape_exec_argument(app_path);
        format!(
            "[Desktop Entry]\n\
            Type=Application\n\
            Version=1.0\n\
            Name={escaped_name}\n\
            Comment={escaped_name} startup script\n\
            Exec={escaped_exec}\n\
            StartupNotify=false\n\
            Terminal=false\n"
        )
    }

    /// Encodes one `Exec` argument for a `.desktop` file: first applies the
    /// `Exec`-key rules (literal `%` doubled to `%%`, double-quoted with `"`,
    /// `` ` ``, `$`, and `\` escaped), then applies the general Desktop Entry
    /// string-value escaping that parsers decode before parsing `Exec`.
    pub(super) fn escape_exec_argument(argument: &str) -> String {
        let mut quoted = String::with_capacity(argument.len() + 2);
        quoted.push('"');
        for character in argument.chars() {
            match character {
                '%' => quoted.push_str("%%"),
                '"' | '`' | '$' | '\\' => {
                    quoted.push('\\');
                    quoted.push(character);
                }
                _ => quoted.push(character),
            }
        }
        quoted.push('"');
        escape_string_value(&quoted)
    }

    /// Applies general Desktop Entry `string`-value escaping so parsers
    /// recover the original value without splitting lines or trimming a
    /// leading space.
    fn escape_string_value(value: &str) -> String {
        let mut escaped = String::with_capacity(value.len());
        for (index, character) in value.chars().enumerate() {
            match character {
                ' ' if index == 0 => escaped.push_str(r"\s"),
                '\\' => escaped.push_str(r"\\"),
                '\n' => escaped.push_str(r"\n"),
                '\r' => escaped.push_str(r"\r"),
                '\t' => escaped.push_str(r"\t"),
                _ => escaped.push(character),
            }
        }
        escaped
    }
}

#[cfg(not(target_os = "linux"))]
mod platform {
    use auto_launch::{AutoLaunch, AutoLaunchBuilder};
    use nyanpasu_contracts::system_proxy::{AutoLaunchError, BuildRegistrationSnafu};
    use snafu::ResultExt as _;

    use super::AutoLaunchConfig;

    pub(super) struct PlatformAutoLaunch {
        inner: AutoLaunch,
    }

    impl PlatformAutoLaunch {
        pub(super) fn new(config: AutoLaunchConfig) -> Result<Self, AutoLaunchError> {
            let inner = AutoLaunchBuilder::new()
                .set_app_name(&config.app_name)
                .set_app_path(&config.app_path)
                .build()
                .boxed()
                .context(BuildRegistrationSnafu {
                    app_path: &config.app_path,
                })?;
            Ok(Self { inner })
        }

        pub(super) fn is_enabled(&self) -> auto_launch::Result<bool> {
            self.inner.is_enabled()
        }

        pub(super) fn enable(&self) -> auto_launch::Result<()> {
            self.inner.enable()
        }

        pub(super) fn disable(&self) -> auto_launch::Result<()> {
            self.inner.disable()
        }
    }
}

#[cfg(test)]
mod autostart_path_tests {
    use super::AutoLaunchConfig;

    #[test]
    fn autostart_path_parameterization_preserves_platform_paths() {
        let dir = tempfile::tempdir().unwrap();
        let executable = dir.path().join("Nyanpasu App.app/Contents/MacOS/nyanpasu");
        std::fs::create_dir_all(executable.parent().unwrap()).unwrap();
        std::fs::write(&executable, "executable").unwrap();
        let resolved =
            AutoLaunchConfig::resolve(&executable, Some("/apps/Nyanpasu.AppImage".into())).unwrap();
        assert_eq!(resolved.app_name, "nyanpasu");
        #[cfg(target_os = "windows")]
        assert_eq!(
            resolved.app_path,
            format!(
                "\"{}\"",
                dunce::canonicalize(&executable).unwrap().display()
            )
        );
        #[cfg(target_os = "macos")]
        assert_eq!(
            resolved.app_path,
            dunce::canonicalize(dir.path().join("Nyanpasu App.app"))
                .unwrap()
                .to_str()
                .unwrap()
        );
        #[cfg(target_os = "linux")]
        assert_eq!(resolved.app_path, "/apps/Nyanpasu.AppImage");
    }

    #[cfg(target_os = "linux")]
    mod linux {
        use std::{ffi::OsStr, path::PathBuf};

        use super::super::{
            AutoLaunchConfig,
            platform::{
                PlatformAutoLaunch, escape_exec_argument, render_desktop_entry,
                resolve_autostart_dir,
            },
        };

        /// Decodes a single `.desktop` `string` value and then parses the
        /// resulting single quoted `Exec` token as specified by XDG.
        fn decode_desktop_exec_single_arg(raw: &str) -> String {
            let mut string_decoded = String::new();
            let mut chars = raw.chars();
            while let Some(character) = chars.next() {
                if character == '\\' {
                    match chars.next().expect("dangling string escape") {
                        's' => string_decoded.push(' '),
                        'n' => string_decoded.push('\n'),
                        'r' => string_decoded.push('\r'),
                        't' => string_decoded.push('\t'),
                        '\\' => string_decoded.push('\\'),
                        other => panic!("unexpected string escape: \\{other}"),
                    }
                } else {
                    string_decoded.push(character);
                }
            }

            let mut exec_chars = string_decoded.chars();
            assert_eq!(exec_chars.next(), Some('"'));
            let mut argument = String::new();
            let mut closed = false;
            while let Some(character) = exec_chars.next() {
                match character {
                    '"' => {
                        closed = true;
                        break;
                    }
                    '\\' => match exec_chars.next().expect("dangling exec escape") {
                        escaped @ ('"' | '`' | '$' | '\\') => argument.push(escaped),
                        other => panic!("unexpected exec escape: \\{other}"),
                    },
                    '%' => {
                        assert_eq!(exec_chars.next(), Some('%'), "unescaped % field code");
                        argument.push('%');
                    }
                    _ => argument.push(character),
                }
            }
            assert!(closed, "unterminated quote in Exec value: {raw}");
            assert_eq!(exec_chars.next(), None, "unexpected trailing Exec content");
            argument
        }

        #[test]
        fn linux_desktop_entry_quotes_spaced_executable_path() {
            let entry = render_desktop_entry("Clash Nyanpasu", "/usr/bin/Clash Nyanpasu");
            assert_eq!(
                entry,
                "[Desktop Entry]\n\
                Type=Application\n\
                Version=1.0\n\
                Name=Clash Nyanpasu\n\
                Comment=Clash Nyanpasu startup script\n\
                Exec=\"/usr/bin/Clash Nyanpasu\"\n\
                StartupNotify=false\n\
                Terminal=false\n"
            );
        }

        #[test]
        fn linux_desktop_entry_round_trips_special_characters() {
            let paths = [
                "/usr/bin/Clash Nyanpasu",
                r#"/opt/my apps/a"b`c$d\e%f%u"#,
                "/opt/dir with\ttab\nand\rcr/app'()<>~|&;*?#",
                " leading/space/app",
            ];
            for path in paths {
                let encoded = escape_exec_argument(path);
                let decoded = decode_desktop_exec_single_arg(&encoded);
                assert_eq!(decoded, path, "encoded={encoded}");
            }
        }

        #[test]
        fn linux_desktop_entry_escapes_name_and_comment() {
            let entry = render_desktop_entry(" Clash\\Nyanpasu\nEvil=1", "/usr/bin/app");
            assert!(
                entry.contains("Name=\\sClash\\\\Nyanpasu\\nEvil=1\n"),
                "{entry}"
            );
            assert!(
                entry.contains("Comment=\\sClash\\\\Nyanpasu\\nEvil=1 startup script\n"),
                "{entry}"
            );
        }

        #[test]
        fn linux_autostart_dir_follows_xdg_config_home_rules() {
            assert_eq!(
                resolve_autostart_dir(
                    Some(OsStr::new("/custom/config")),
                    Some(OsStr::new("/home/alice")),
                ),
                Some(PathBuf::from("/custom/config/autostart"))
            );
            assert_eq!(
                resolve_autostart_dir(Some(OsStr::new("")), Some(OsStr::new("/home/alice"))),
                Some(PathBuf::from("/home/alice/.config/autostart"))
            );
            assert_eq!(
                resolve_autostart_dir(
                    Some(OsStr::new("relative/config")),
                    Some(OsStr::new("/home/alice")),
                ),
                Some(PathBuf::from("/home/alice/.config/autostart"))
            );
            assert_eq!(
                resolve_autostart_dir(None, Some(OsStr::new("/home/alice"))),
                Some(PathBuf::from("/home/alice/.config/autostart"))
            );
            assert_eq!(resolve_autostart_dir(None, None), None);
            assert_eq!(
                resolve_autostart_dir(Some(OsStr::new("")), Some(OsStr::new(""))),
                None
            );
        }

        #[test]
        fn linux_autostart_enable_check_and_disable_manage_desktop_file() {
            let dir = tempfile::tempdir().unwrap();
            let autostart_dir = dir.path().join("nested").join("autostart");
            let backend = PlatformAutoLaunch::new_in_dir(
                autostart_dir.clone(),
                AutoLaunchConfig {
                    app_name: "Clash Nyanpasu".into(),
                    app_path: "/usr/bin/Clash Nyanpasu".into(),
                },
            );

            assert!(!backend.is_enabled().unwrap());
            // Disabling when the entry does not exist is a no-op.
            backend.disable().unwrap();

            backend.enable().unwrap();
            assert!(backend.is_enabled().unwrap());
            let desktop_file = autostart_dir.join("Clash Nyanpasu.desktop");
            let contents = std::fs::read_to_string(&desktop_file).unwrap();
            assert!(
                contents.contains("Exec=\"/usr/bin/Clash Nyanpasu\"\n"),
                "{contents}"
            );

            backend.disable().unwrap();
            assert!(!backend.is_enabled().unwrap());
            assert!(!desktop_file.exists());
        }
    }
}
