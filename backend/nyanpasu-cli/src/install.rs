//! `install`: link this executable into a directory on `PATH`, and the standalone copy an
//! AppImage needs for that.
//!
//! An AppImage runs from a temporary mount that disappears with the app, so a link to the
//! executable or the skill folder inside it would dangle. The CLI copies both out to a
//! stable directory and links that copy instead.

use std::{
    ffi::OsStr,
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;

#[cfg(unix)]
use crate::placement::same_path;
use crate::{
    error::CliError,
    placement::{Placed, copy_directory, io_failure, place_link},
    skill::SKILL_NAME,
};

/// The name the executable has on `PATH`.
pub const EXECUTABLE_NAME: &str = "nyanpasu-cli";

/// The system-wide directory whose link needs elevation; `install` only prints its command.
const SYSTEM_BIN_DIR: &str = "/usr/local/bin";

/// A running AppImage and the stable directory its standalone copy goes to.
#[derive(Debug, Clone)]
pub struct AppImage {
    /// The temporary mount (`APPDIR`) the bundled files live under.
    pub mount: PathBuf,
    /// Receives the copied executable and, below `skills/`, the copied skill folder, so
    /// that the copy finds its skill the same way a Windows or portable bundle does.
    pub standalone_dir: PathBuf,
}

impl AppImage {
    /// Whether `executable` runs from this AppImage's mount.
    pub fn runs(&self, executable: &Path) -> bool {
        let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_owned());
        real(executable).starts_with(real(&self.mount))
    }

    /// Copies the executable out of the mount, replacing an earlier copy. The copy is
    /// swapped in by a rename, so a copy that is running keeps working.
    ///
    /// # Errors
    /// Fails on a filesystem error.
    pub fn standalone_executable(&self, executable: &Path) -> Result<PathBuf, CliError> {
        let destination = self.standalone_dir.join(EXECUTABLE_NAME);
        let incoming = self.standalone_dir.join(format!("{EXECUTABLE_NAME}.new"));
        fs::create_dir_all(&self.standalone_dir)
            .and_then(|()| fs::copy(executable, &incoming))
            .and_then(|_| fs::rename(&incoming, &destination))
            .map_err(|error| io_failure("copy the executable to", &destination, error))?;
        Ok(destination)
    }

    /// Copies the skill folder out of the mount, replacing an earlier copy.
    ///
    /// # Errors
    /// Fails on a filesystem error.
    pub fn standalone_skill(&self, skill: &Path) -> Result<PathBuf, CliError> {
        let destination = self.standalone_dir.join("skills").join(SKILL_NAME);
        match fs::remove_dir_all(&destination) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
        .and_then(|()| copy_directory(skill, &destination))
        .map_err(|error| io_failure("copy the skill to", &destination, error))?;
        Ok(destination)
    }
}

/// What `install` placed, which the app's "install the command-line tool" action reads
/// from `--json`.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Installed {
    /// The link on `PATH`.
    pub link: PathBuf,
    /// The executable the link points at.
    pub target: PathBuf,
    /// The link already pointed there, so nothing changed.
    pub already_linked: bool,
    /// Whether the link's directory is on `PATH` of this process.
    pub on_path: bool,
    /// A command that links the executable for every user, which needs elevation.
    pub system_command: String,
}

/// Quotes a path as one POSIX shell word.
fn shell_quote(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', r"'\''"))
}

/// The elevated command that links `target` for every user.
fn system_command(target: &Path) -> String {
    format!(
        "sudo ln -sf {} {SYSTEM_BIN_DIR}/{EXECUTABLE_NAME}",
        shell_quote(target)
    )
}

/// Whether the tool can be called by name, which `install --check` reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, strum::IntoStaticStr)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum CliPathState {
    /// The executable's own directory is on `PATH`: an installer or package put it there.
    OnPath,
    /// `<dir>/nyanpasu-cli` links to this executable or, in an AppImage, to an up-to-date
    /// copy of it.
    Linked,
    /// The link or the AppImage copy belongs to an app that was moved or updated.
    Stale,
    /// Nothing is placed.
    NotInstalled,
    /// `<dir>/nyanpasu-cli` is a file or link this tool did not place.
    Conflict,
}

/// What `install --check --json` prints.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct CliPathReport {
    /// This executable.
    pub executable: PathBuf,
    /// Whether it can be called by name.
    pub state: CliPathState,
    /// `<dir>/nyanpasu-cli`, on platforms that link.
    pub link: Option<PathBuf>,
    /// Whether the directory that makes it callable is on `PATH`. On Windows that is the
    /// stored user or system `PATH` or this process's; elsewhere this process's.
    pub on_path: bool,
    /// A command that makes it callable: on Windows the PowerShell line that appends the
    /// executable's directory to the user `PATH`, elsewhere the shell line that puts the
    /// link's directory on `PATH`.
    pub path_command: Option<String>,
    /// Where the tool links: the elevated command that links it for every user.
    pub system_command: Option<String>,
}

/// Reports whether `executable` can be called by name, changing nothing.
///
/// Windows reads the stored user and system `PATH` too, because the app's environment
/// does not see a `PATH` changed after it started.
///
/// # Errors
/// Never on Windows; elsewhere, fails when the link cannot be inspected.
#[cfg(windows)]
pub fn check(
    executable: &Path,
    _dir: &Path,
    search_path: Option<&OsStr>,
    _appimage: Option<&AppImage>,
) -> Result<CliPathReport, CliError> {
    let directory = executable.parent().unwrap_or(executable);
    let mut lists = registry::stored_paths();
    lists.extend(search_path.map(|paths| paths.to_string_lossy().into_owned()));
    let on_path = path_lists_contain(&lists, &directory.to_string_lossy(), |name| {
        std::env::var(name).ok()
    });
    let state = if on_path {
        CliPathState::OnPath
    } else {
        CliPathState::NotInstalled
    };
    Ok(CliPathReport {
        executable: executable.to_owned(),
        state,
        link: None,
        on_path,
        path_command: (!on_path).then(|| powershell_path_command(directory)),
        system_command: None,
    })
}

/// Reports whether `executable` can be called by name, changing nothing.
///
/// An executable in a directory on `PATH` (a package) is callable as it is; otherwise
/// `dir/nyanpasu-cli` must link to it or, in an AppImage, to a copy that matches it.
///
/// # Errors
/// Fails when the link cannot be inspected.
#[cfg(unix)]
pub fn check(
    executable: &Path,
    dir: &Path,
    search_path: Option<&OsStr>,
    appimage: Option<&AppImage>,
) -> Result<CliPathReport, CliError> {
    let on_search_path = |directory: &Path| {
        search_path
            .is_some_and(|paths| std::env::split_paths(paths).any(|entry| entry == directory))
    };
    if appimage.is_none() && executable.parent().is_some_and(on_search_path) {
        return Ok(CliPathReport {
            executable: executable.to_owned(),
            state: CliPathState::OnPath,
            link: None,
            on_path: true,
            path_command: None,
            system_command: None,
        });
    }
    let link = dir.join(EXECUTABLE_NAME);
    let target = match appimage {
        Some(image) => image.standalone_dir.join(EXECUTABLE_NAME),
        None => executable.to_owned(),
    };
    let state = link_state(&link, &target, appimage.map(|_| executable))
        .map_err(|error| io_failure("inspect", &link, error))?;
    let on_path = on_search_path(dir);
    Ok(CliPathReport {
        executable: executable.to_owned(),
        state,
        link: Some(link),
        on_path,
        path_command: (!on_path).then(|| format!("export PATH={}:\"$PATH\"", shell_quote(dir))),
        system_command: Some(system_command(&target)),
    })
}

/// What `link` is for an executable placed at `target`. An AppImage's copy must also
/// match `copied_from`, the executable in the running mount.
#[cfg(unix)]
fn link_state(
    link: &Path,
    target: &Path,
    copied_from: Option<&Path>,
) -> std::io::Result<CliPathState> {
    let metadata = match fs::symlink_metadata(link) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(CliPathState::NotInstalled);
        }
        Err(error) => return Err(error),
    };
    if !metadata.file_type().is_symlink() {
        return Ok(CliPathState::Conflict);
    }
    if !link.exists() {
        return Ok(CliPathState::Stale);
    }
    if !same_path(&fs::read_link(link)?, target) {
        return Ok(CliPathState::Conflict);
    }
    if let Some(executable) = copied_from
        && fs::read(target)? != fs::read(executable)?
    {
        return Ok(CliPathState::Stale);
    }
    Ok(CliPathState::Linked)
}

/// Whether one of the `;`-separated `PATH` lists names `directory`, as Windows compares
/// them: `%NAME%` expanded through `lookup`, quotes and a trailing separator dropped, case
/// ignored.
#[cfg(any(windows, test))]
fn path_lists_contain(
    lists: &[String],
    directory: &str,
    lookup: impl Fn(&str) -> Option<String>,
) -> bool {
    let normalize = |entry: &str| {
        expand_variables(entry.trim().trim_matches('"'), &lookup)
            .trim_end_matches(['\\', '/'])
            .to_lowercase()
    };
    let wanted = normalize(directory);
    lists
        .iter()
        .flat_map(|list| list.split(';'))
        .filter(|entry| !entry.trim().is_empty())
        .any(|entry| normalize(entry) == wanted)
}

/// Expands `%NAME%` references through `lookup`; an unknown name stays as written, as
/// Windows leaves it.
#[cfg(any(windows, test))]
fn expand_variables(text: &str, lookup: impl Fn(&str) -> Option<String>) -> String {
    let mut expanded = String::new();
    let mut rest = text;
    while let Some(start) = rest.find('%') {
        expanded.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else {
            expanded.push_str(&rest[start..]);
            return expanded;
        };
        let name = &after[..end];
        match lookup(name).filter(|_| !name.is_empty()) {
            Some(value) => {
                expanded.push_str(&value);
                rest = &after[end + 1..];
            }
            None => {
                expanded.push('%');
                expanded.push_str(name);
                rest = &after[end..];
            }
        }
    }
    expanded.push_str(rest);
    expanded
}

/// The PowerShell line that appends `directory` to the user `PATH`.
#[cfg(any(windows, test))]
fn powershell_path_command(directory: &Path) -> String {
    let directory = directory.to_string_lossy().replace('\'', "''");
    format!(
        "[Environment]::SetEnvironmentVariable('Path', \
         [Environment]::GetEnvironmentVariable('Path', 'User') + ';{directory}', 'User')"
    )
}

/// The stored `PATH` values, read without the app's environment.
#[cfg(windows)]
mod registry {
    use std::{ffi::OsStr, os::windows::ffi::OsStrExt as _, ptr};

    use windows_sys::Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{
            HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_NOEXPAND, RRF_RT_REG_EXPAND_SZ,
            RRF_RT_REG_SZ, RegGetValueW,
        },
    };

    /// The user's and the system's `Path` as stored, with `%NAME%` references unexpanded;
    /// one that cannot be read is left out.
    pub fn stored_paths() -> Vec<String> {
        [
            (HKEY_CURRENT_USER, "Environment"),
            (
                HKEY_LOCAL_MACHINE,
                r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
            ),
        ]
        .into_iter()
        .filter_map(|(root, key)| read_string(root, key, "Path"))
        .collect()
    }

    fn wide(text: &str) -> Vec<u16> {
        OsStr::new(text).encode_wide().chain(Some(0)).collect()
    }

    fn read_string(root: HKEY, key: &str, name: &str) -> Option<String> {
        let key = wide(key);
        let name = wide(name);
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND;
        let mut size = 0u32;
        // SAFETY: both names are null-terminated UTF-16 strings that outlive the call, and a
        // null data pointer asks only for the size, which is written to `size`.
        let status = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                name.as_ptr(),
                flags,
                ptr::null_mut(),
                ptr::null_mut(),
                &mut size,
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let mut buffer = vec![0u16; (size as usize).div_ceil(2)];
        // SAFETY: as above; `buffer` holds the `size` bytes the first call reported, and the
        // call fails rather than writing more.
        let status = unsafe {
            RegGetValueW(
                root,
                key.as_ptr(),
                name.as_ptr(),
                flags,
                ptr::null_mut(),
                buffer.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let length = buffer
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(buffer.len());
        Some(String::from_utf16_lossy(&buffer[..length]))
    }
}

/// Links `target` as `dir/nyanpasu-cli`.
///
/// An existing entry is never overwritten, except that `force` replaces a symlink and a
/// link to an app that is gone is replaced without it.
///
/// # Errors
/// Fails on a conflicting entry, a filesystem error or a platform without symlinks.
pub fn install(
    target: &Path,
    dir: &Path,
    search_path: Option<&OsStr>,
    force: bool,
) -> Result<Installed, CliError> {
    fs::create_dir_all(dir).map_err(|error| io_failure("create", dir, error))?;
    let link = dir.join(EXECUTABLE_NAME);
    let already_linked = match place_link(target, &link, force)? {
        Placed::Linked => false,
        Placed::AlreadyLinked => true,
        Placed::Refused(error) => return Err(io_failure("link", &link, error)),
    };
    Ok(Installed {
        on_path: search_path
            .is_some_and(|paths| std::env::split_paths(paths).any(|entry| entry == dir)),
        system_command: system_command(target),
        link,
        target: target.to_owned(),
        already_linked,
    })
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;

    use super::*;

    fn appimage(root: &Path) -> AppImage {
        AppImage {
            mount: root.join("mount"),
            standalone_dir: root.join("data/nyanpasu-cli"),
        }
    }

    #[test]
    fn a_windows_path_entry_matches_ignoring_case_separators_quotes_and_variables() {
        let lookup = |name: &str| {
            name.eq_ignore_ascii_case("ProgramFiles")
                .then(|| r"C:\Program Files".to_owned())
        };
        let directory = r"C:\Program Files\Clash Nyanpasu";
        for list in [
            r"C:\Windows;C:\Program Files\Clash Nyanpasu",
            r"c:\program files\clash nyanpasu\",
            r"%ProgramFiles%\Clash Nyanpasu",
            r#"C:\Windows;"C:\Program Files\Clash Nyanpasu";"#,
        ] {
            assert!(
                path_lists_contain(&[list.to_owned()], directory, lookup),
                "{list}"
            );
        }
        for list in [
            r"C:\Program Files\Clash Nyanpasu Old",
            r"%Missing%\Clash Nyanpasu",
            "",
        ] {
            assert!(
                !path_lists_contain(&[list.to_owned()], directory, lookup),
                "{list}"
            );
        }
        // The user, the system and the process lists are searched alike.
        assert!(path_lists_contain(
            &[r"C:\Tools".to_owned(), directory.to_owned()],
            directory,
            lookup
        ));
    }

    #[test]
    fn unknown_variables_stay_as_written() {
        assert_eq!(
            expand_variables(r"%A%\x;%B%;50%", |name| (name == "A")
                .then(|| "a".to_owned())),
            r"a\x;%B%;50%"
        );
    }

    #[test]
    fn the_powershell_command_appends_the_directory_to_the_user_path() {
        assert_eq!(
            powershell_path_command(Path::new(r"C:\Program Files\Clash Nyanpasu")),
            r"[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';C:\Program Files\Clash Nyanpasu', 'User')"
        );
        assert!(
            powershell_path_command(Path::new(r"C:\Users\O'Brien\Apps"))
                .contains(r"';C:\Users\O''Brien\Apps'"),
            "a single quote is doubled inside the PowerShell string"
        );
    }

    #[test]
    fn the_check_report_has_the_field_names_the_app_reads() {
        let report = CliPathReport {
            executable: PathBuf::from("/opt/app/nyanpasu-cli"),
            state: CliPathState::NotInstalled,
            link: Some(PathBuf::from("/home/u/.local/bin/nyanpasu-cli")),
            on_path: false,
            path_command: Some("export PATH='/home/u/.local/bin':\"$PATH\"".to_owned()),
            system_command: None,
        };
        assert_eq!(
            serde_json::to_value(&report).unwrap(),
            serde_json::json!({
                "executable": "/opt/app/nyanpasu-cli",
                "state": "not_installed",
                "link": "/home/u/.local/bin/nyanpasu-cli",
                "on_path": false,
                "path_command": "export PATH='/home/u/.local/bin':\"$PATH\"",
                "system_command": null,
            })
        );
        assert_eq!(<&str>::from(CliPathState::OnPath), "on_path");
    }

    #[cfg(unix)]
    #[test]
    fn check_reports_a_packaged_executable_as_on_path() {
        let root = tempfile::tempdir().unwrap();
        let executable = root.path().join("usr/bin/nyanpasu-cli");
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::write(&executable, "binary").unwrap();
        let search: OsString = std::env::join_paths([root.path().join("usr/bin")]).unwrap();

        let report = check(
            &executable,
            &root.path().join("home/.local/bin"),
            Some(&search),
            None,
        )
        .unwrap();
        assert_eq!(report.state, CliPathState::OnPath);
        assert!(report.on_path);
        assert_eq!(report.link, None);
        assert_eq!(report.path_command, None);
        assert_eq!(report.system_command, None);
    }

    #[cfg(unix)]
    #[test]
    fn check_tells_the_states_of_the_link_without_changing_it() {
        let root = tempfile::tempdir().unwrap();
        let executable = root.path().join("App.app/Contents/MacOS/nyanpasu-cli");
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::write(&executable, "binary").unwrap();
        let dir = root.path().join("home/.local/bin");
        let link = dir.join("nyanpasu-cli");
        let state = || check(&executable, &dir, None, None).unwrap().state;

        let report = check(&executable, &dir, None, None).unwrap();
        assert_eq!(report.state, CliPathState::NotInstalled);
        assert_eq!(report.link.as_deref(), Some(link.as_path()));
        assert!(!report.on_path);
        assert_eq!(
            report.path_command.unwrap(),
            format!("export PATH='{}':\"$PATH\"", dir.display())
        );
        assert!(report.system_command.unwrap().starts_with("sudo ln -sf '"));
        assert!(!dir.exists(), "the check creates nothing");

        install(&executable, &dir, None, false).unwrap();
        assert_eq!(state(), CliPathState::Linked);

        fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(root.path().join("Old.app/nyanpasu-cli"), &link).unwrap();
        assert_eq!(state(), CliPathState::Stale, "the app it linked is gone");

        let other = root.path().join("other");
        fs::write(&other, "other").unwrap();
        fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(&other, &link).unwrap();
        assert_eq!(state(), CliPathState::Conflict);

        fs::remove_file(&link).unwrap();
        fs::write(&link, "a real executable").unwrap();
        assert_eq!(state(), CliPathState::Conflict);
        assert_eq!(fs::read_to_string(&link).unwrap(), "a real executable");

        let search: OsString = std::env::join_paths([&dir]).unwrap();
        let report = check(&executable, &dir, Some(&search), None).unwrap();
        assert!(report.on_path);
        assert_eq!(report.path_command, None);
    }

    #[cfg(unix)]
    #[test]
    fn check_compares_an_appimage_copy_with_the_running_executable() {
        let root = tempfile::tempdir().unwrap();
        let image = appimage(root.path());
        let executable = image.mount.join("usr/bin/nyanpasu-cli");
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::write(&executable, "v1").unwrap();
        let dir = root.path().join("home/.local/bin");
        // The mount's own directory on PATH does not make an AppImage callable.
        let search: OsString = std::env::join_paths([image.mount.join("usr/bin")]).unwrap();
        let state = || check(&executable, &dir, Some(&search), Some(&image)).unwrap();

        assert_eq!(state().state, CliPathState::NotInstalled);
        let copy = image.standalone_executable(&executable).unwrap();
        install(&copy, &dir, None, false).unwrap();
        let report = state();
        assert_eq!(report.state, CliPathState::Linked);
        assert!(report.system_command.unwrap().contains("data/nyanpasu-cli"));

        fs::write(&executable, "v2").unwrap();
        assert_eq!(state().state, CliPathState::Stale, "the app was updated");
    }

    #[test]
    fn quoting_survives_spaces_and_single_quotes() {
        assert_eq!(
            shell_quote(Path::new("/Applications/Clash Nyanpasu.app/x")),
            "'/Applications/Clash Nyanpasu.app/x'"
        );
        assert_eq!(shell_quote(Path::new("/a'b")), r"'/a'\''b'");
    }

    #[cfg(unix)]
    #[test]
    fn install_links_the_executable_and_reports_the_path() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("App.app/Contents/MacOS/nyanpasu-cli");
        let dir = root.path().join("home/.local/bin");
        let on_path: OsString = std::env::join_paths([Path::new("/usr/bin"), &dir]).unwrap();

        let first = install(&target, &dir, Some(&on_path), false).unwrap();
        assert_eq!(first.link, dir.join("nyanpasu-cli"));
        assert_eq!(fs::read_link(&first.link).unwrap(), target);
        assert!(!first.already_linked);
        assert!(first.on_path);
        assert!(first.system_command.starts_with("sudo ln -sf '"));
        assert!(
            first
                .system_command
                .ends_with("/usr/local/bin/nyanpasu-cli")
        );

        let second = install(&target, &dir, Some(OsStr::new("/usr/bin")), false).unwrap();
        assert!(second.already_linked);
        assert!(!second.on_path, "the directory is not on this PATH");
        assert!(!install(&target, &dir, None, false).unwrap().on_path);
    }

    #[cfg(unix)]
    #[test]
    fn install_never_overwrites_a_foreign_entry() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("bundle/nyanpasu-cli");
        let dir = root.path().join("bin");
        fs::create_dir_all(&dir).unwrap();
        let link = dir.join("nyanpasu-cli");

        let other = root.path().join("other");
        fs::write(&other, "other").unwrap();
        std::os::unix::fs::symlink(&other, &link).unwrap();
        assert!(install(&target, &dir, None, false).is_err());
        assert_eq!(fs::read_link(&link).unwrap(), other, "nothing changed");
        install(&target, &dir, None, true).unwrap();
        assert_eq!(fs::read_link(&link).unwrap(), target);

        fs::remove_file(&link).unwrap();
        fs::write(&link, "a real executable").unwrap();
        assert!(
            install(&target, &dir, None, true).is_err(),
            "a real file is never replaced, even with --force"
        );
        assert_eq!(fs::read_to_string(&link).unwrap(), "a real executable");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_an_unmounted_app_is_replaced_without_force() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("data/nyanpasu-cli/nyanpasu-cli");
        let dir = root.path().join("bin");
        fs::create_dir_all(&dir).unwrap();
        std::os::unix::fs::symlink(
            root.path().join("tmp/.mount_gone/usr/bin/nyanpasu-cli"),
            dir.join("nyanpasu-cli"),
        )
        .unwrap();

        install(&target, &dir, None, false).unwrap();
        assert_eq!(fs::read_link(dir.join("nyanpasu-cli")).unwrap(), target);
    }

    #[test]
    fn an_appimage_owns_what_runs_from_its_mount() {
        let root = tempfile::tempdir().unwrap();
        let image = appimage(root.path());
        fs::create_dir_all(image.mount.join("usr/bin")).unwrap();
        fs::write(image.mount.join("usr/bin/nyanpasu-cli"), "binary").unwrap();

        assert!(image.runs(&image.mount.join("usr/bin/nyanpasu-cli")));
        assert!(!image.runs(&root.path().join("data/nyanpasu-cli/nyanpasu-cli")));
        assert!(!image.runs(&root.path().join("mount-other/nyanpasu-cli")));
    }

    #[test]
    fn the_standalone_copy_replaces_the_previous_one_and_finds_its_skill() {
        let root = tempfile::tempdir().unwrap();
        let image = appimage(root.path());
        let executable = image.mount.join("usr/bin/nyanpasu-cli");
        let skill = image
            .mount
            .join("usr/lib/Clash Nyanpasu/skills/nyanpasu-cli");
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::create_dir_all(skill.join("references")).unwrap();
        fs::write(&executable, "v1").unwrap();
        fs::write(skill.join("SKILL.md"), "skill v1").unwrap();
        fs::write(skill.join("references/commands.md"), "commands").unwrap();

        let copied = image.standalone_executable(&executable).unwrap();
        let copied_skill = image.standalone_skill(&skill).unwrap();
        assert_eq!(fs::read_to_string(&copied).unwrap(), "v1");
        assert_eq!(
            fs::read_to_string(copied_skill.join("references/commands.md")).unwrap(),
            "commands"
        );
        assert!(
            !image.runs(&copied),
            "the copy no longer depends on the mount"
        );
        assert_eq!(
            crate::skill::locate(None, Some(&copied)).unwrap(),
            dunce::canonicalize(&copied_skill).unwrap(),
            "the copy finds the skill beside it"
        );

        // A newer app replaces both, and a file the new skill dropped does not linger.
        fs::write(&executable, "v2").unwrap();
        fs::write(skill.join("SKILL.md"), "skill v2").unwrap();
        fs::remove_file(skill.join("references/commands.md")).unwrap();
        image.standalone_executable(&executable).unwrap();
        image.standalone_skill(&skill).unwrap();
        assert_eq!(fs::read_to_string(&copied).unwrap(), "v2");
        assert_eq!(
            fs::read_to_string(copied_skill.join("SKILL.md")).unwrap(),
            "skill v2"
        );
        assert!(!copied_skill.join("references/commands.md").exists());
        assert!(!image.standalone_dir.join("nyanpasu-cli.new").exists());
    }

    #[cfg(unix)]
    #[test]
    fn the_standalone_executable_keeps_its_execute_bit() {
        use std::os::unix::fs::PermissionsExt as _;

        let root = tempfile::tempdir().unwrap();
        let image = appimage(root.path());
        let executable = root.path().join("nyanpasu-cli");
        fs::write(&executable, "binary").unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();

        let copied = image.standalone_executable(&executable).unwrap();
        assert_eq!(
            fs::metadata(copied).unwrap().permissions().mode() & 0o111,
            0o111
        );
    }
}
