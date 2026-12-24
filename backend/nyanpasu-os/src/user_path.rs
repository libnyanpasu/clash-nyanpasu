//! Windows search path adapter. Read the persisted scopes, never the GUI's inherited PATH.

use std::{ffi::OsString, io};

use nyanpasu_paths::windows_path;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE,
};
use winreg::{
    RegKey,
    enums::{KEY_QUERY_VALUE, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ, RegType},
    transaction::Transaction,
    types::{FromRegValue as _, ToRegValue as _},
};

const USER: &str = "Environment";
const SYSTEM: &str = r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment";

/// The user entry takes precedence here because only that entry can be removed.
#[derive(Debug, PartialEq, Eq)]
pub enum Scope {
    User,
    System,
    Missing,
}

struct SearchPath {
    text: String,
    kind: RegType,
}

impl SearchPath {
    fn read(key: &RegKey) -> io::Result<Self> {
        let raw = match key.get_raw_value("Path") {
            Ok(raw) => raw,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Ok(Self {
                    text: String::new(),
                    kind: REG_EXPAND_SZ,
                });
            }
            Err(e) => return Err(e),
        };
        // Refuse malformed values instead of silently replacing bytes on the next write.
        if !matches!(raw.vtype, REG_SZ | REG_EXPAND_SZ) || !raw.bytes.len().is_multiple_of(2) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let text = OsString::from_reg_value(&raw)?
            .into_string()
            .map_err(|_| io::ErrorKind::InvalidData)?;
        if text.contains('\0') {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Self {
            text,
            kind: raw.vtype,
        })
    }

    fn contains(&self, list: &str, directory: &str) -> bool {
        windows_path::contains(list, directory, |name| {
            if self.kind == REG_EXPAND_SZ {
                std::env::var(name).ok()
            } else {
                None
            }
        })
    }

    fn change(&self, directory: &str, enabled: bool) -> io::Result<Option<String>> {
        if directory.is_empty() || directory.contains([';', '\0']) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        if self.contains(&self.text, directory) == enabled {
            return Ok(None);
        }
        if !enabled {
            let kept: Vec<_> = self
                .text
                .split(';')
                .filter(|entry| !self.contains(entry, directory))
                .collect();
            return Ok(Some(kept.join(";")));
        }
        let separator = if self.text.is_empty() { "" } else { ";" };
        let next = format!("{}{separator}{directory}", self.text);
        if next.encode_utf16().count() >= 32_767 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "user PATH is too long",
            ));
        }
        Ok(Some(next))
    }
}

fn contains(root: &RegKey, subkey: &str, directory: &str) -> io::Result<bool> {
    let key = match root.open_subkey_with_flags(subkey, KEY_QUERY_VALUE) {
        Ok(key) => key,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    let path = SearchPath::read(&key)?;
    Ok(path.contains(&path.text, directory))
}

/// Finds a directory in the user's or system's persisted PATH without launching a shell.
pub async fn scope(directory: String) -> io::Result<Scope> {
    crate::blocking::join(
        tokio::task::spawn_blocking(move || {
            if contains(winreg::HKCU, USER, &directory)? {
                Ok(Scope::User)
            } else if contains(winreg::HKLM, SYSTEM, &directory)? {
                Ok(Scope::System)
            } else {
                Ok(Scope::Missing)
            }
        })
        .await,
    )
}

fn update(key: &RegKey, directory: &str, enabled: bool) -> io::Result<bool> {
    let path = SearchPath::read(key)?;
    let Some(next) = path.change(directory, enabled)? else {
        return Ok(false);
    };
    let mut value = next.to_reg_value();
    value.vtype = path.kind;
    key.set_raw_value("Path", &value)?;
    Ok(true)
}

/// Changes only HKCU and notifies desktop applications after a successful change.
/// A notification timeout does not undo a committed registry write.
pub async fn set_enabled(directory: String, enabled: bool) -> io::Result<()> {
    crate::blocking::join(
        tokio::task::spawn_blocking(move || {
            if enabled && contains(winreg::HKLM, SYSTEM, &directory)? {
                return Ok(());
            }
            let transaction = Transaction::new()?;
            let (key, _) = winreg::HKCU.create_subkey_transacted_with_flags(
                USER,
                &transaction,
                KEY_QUERY_VALUE | KEY_SET_VALUE,
            )?;
            if update(&key, &directory, enabled)? {
                transaction.commit()?;
                broadcast_change();
            }
            Ok(())
        })
        .await,
    )
}

fn broadcast_change() {
    // SAFETY: WM_SETTINGCHANGE takes a null-terminated, static UTF-16 section name.
    // There is no result pointer and unresponsive windows have a bounded wait.
    let sent = unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            windows_sys::w!("Environment") as isize,
            SMTO_ABORTIFHUNG,
            1000,
            std::ptr::null_mut(),
        )
    };
    if sent == 0 {
        tracing::warn!("user PATH was saved but some applications may need restarting");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_only_matching_entries_and_preserves_long_unexpanded_values() {
        let tx = Transaction::new().unwrap();
        // Never commit this private scratch key, even if an assertion fails.
        let (key, _) = winreg::HKCU
            .create_subkey_transacted(
                format!(r"Software\NyanpasuPathTest-{}", std::process::id()),
                &tx,
            )
            .unwrap();
        let directory = r"C:\测试\Clash Nyanpasu";
        assert!(!update(&key, directory, false).unwrap());
        assert!(update(&key, directory, true).unwrap());
        assert_eq!(key.get_raw_value("Path").unwrap().vtype, REG_EXPAND_SZ);
        assert!(!update(&key, directory, true).unwrap());
        assert!(update(&key, directory, false).unwrap());
        assert_eq!(key.get_value::<String, _>("Path").unwrap(), "");

        let original = format!(r"%TEMP%;;{};{} Old;", r"C:\Other;".repeat(500), directory);
        for kind in [REG_SZ, REG_EXPAND_SZ] {
            let mut raw = original.to_reg_value();
            raw.vtype = kind;
            key.set_raw_value("Path", &raw).unwrap();
            assert!(update(&key, directory, true).unwrap());
            assert!(!update(&key, r#""c:/测试/Clash Nyanpasu/""#, true).unwrap());
            assert!(update(&key, directory, false).unwrap());
            assert!(!update(&key, directory, false).unwrap());
            assert_eq!(key.get_raw_value("Path").unwrap(), raw);
        }
        key.set_value("Path", &123u32).unwrap();
        assert_eq!(
            update(&key, directory, true).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(key.get_value::<u32, _>("Path").unwrap(), 123);
    }

    #[test]
    fn removes_all_matches_and_refuses_ambiguous_or_oversized_additions() {
        let mut path = SearchPath {
            text: r#"C:\App;C:\Apps;"C:\APP\""#.into(),
            kind: REG_SZ,
        };
        assert_eq!(
            path.change(r"C:\App", false).unwrap().as_deref(),
            Some(r"C:\Apps")
        );
        assert_eq!(
            path.change("a;b", true).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
        path.text = "a".repeat(32766);
        assert_eq!(
            path.change(r"C:\App", true).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
    }
}
