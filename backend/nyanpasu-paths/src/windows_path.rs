//! Pure Windows PATH comparison and manual setup shared by the CLI and desktop.

use std::path::Path;

/// Whether a `;`-separated `PATH` list names `directory`, as Windows compares
/// them: `%NAME%` expanded through `lookup`, quotes and a trailing separator dropped, case
/// ignored.
#[must_use]
pub fn contains(list: &str, directory: &str, lookup: impl Fn(&str) -> Option<String>) -> bool {
    let normalize = |entry: &str| {
        expand_variables(entry.trim().trim_matches('"'), &lookup)
            .replace('/', r"\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    let wanted = normalize(directory);
    list.split(';')
        .filter(|entry| !entry.trim().is_empty())
        .any(|entry| normalize(entry) == wanted)
}

/// Expands `%NAME%` references through `lookup`; an unknown name stays as written, as
/// Windows leaves it.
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
#[must_use]
pub fn powershell_path_command(directory: &Path) -> String {
    let directory = directory.to_string_lossy().replace('\'', "''");
    format!(
        "[Environment]::SetEnvironmentVariable('Path', \
         [Environment]::GetEnvironmentVariable('Path', 'User') + ';{directory}', 'User')"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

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
            assert!(contains(list, directory, lookup), "{list}");
        }
        for list in [
            r"C:\Program Files\Clash Nyanpasu Old",
            r"%Missing%\Clash Nyanpasu",
            "",
        ] {
            assert!(!contains(list, directory, lookup), "{list}");
        }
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
}
