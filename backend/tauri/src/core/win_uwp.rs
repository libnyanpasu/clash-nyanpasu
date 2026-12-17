#![cfg(target_os = "windows")]

use anyhow::{Result, bail};
use nyanpasu_config::application::I18nLanguage;
use runas::Command as RunasCommand;
use std::{mem::size_of, path::Path, process::Command as StdCommand, ptr::null_mut};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    Security::{GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation},
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

struct HandleGuard(HANDLE);

impl Drop for HandleGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: HandleGuard owns the token handle returned by OpenProcessToken.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

fn is_process_elevated() -> Result<bool> {
    let mut token: HANDLE = null_mut();
    // SAFETY: GetCurrentProcess returns a pseudo-handle; `token` is a valid out-pointer.
    let opened = unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) };
    if opened == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    let _guard = HandleGuard(token);

    let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
    let mut return_len: u32 = 0;
    // SAFETY: `token` is a valid TOKEN_QUERY handle and `elevation` matches TokenElevation.
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            (&raw mut elevation).cast(),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut return_len,
        )
    };
    if ok == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(elevation.TokenIsElevated != 0)
}

fn tool_language(language: I18nLanguage) -> &'static str {
    match language {
        I18nLanguage::English => "en",
        I18nLanguage::SimplifiedChinese => "zh-cn",
        I18nLanguage::TraditionalChinese => "zh-tw",
        I18nLanguage::Japanese => "ja",
        I18nLanguage::Korean => "ko",
        I18nLanguage::Russian => "ru",
    }
}

/// The tool checks its own Windows App Runtime and offers to install it, so it is
/// launched without a runtime check here.
pub async fn invoke_uwptools(resource_dir: &Path, language: I18nLanguage) -> Result<()> {
    let tool_path = resource_dir.join("enableLoopback.exe");

    if !tool_path.exists() {
        bail!("enableLoopback exe not found");
    }

    let args = ["--lang", tool_language(language)];
    if is_process_elevated()? {
        StdCommand::new(tool_path).args(args).status()?;
    } else {
        RunasCommand::new(tool_path).args(&args).status()?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_every_application_language_to_a_supported_tool_language() {
        for (language, expected) in [
            (I18nLanguage::English, "en"),
            (I18nLanguage::SimplifiedChinese, "zh-cn"),
            (I18nLanguage::TraditionalChinese, "zh-tw"),
            (I18nLanguage::Japanese, "ja"),
            (I18nLanguage::Korean, "ko"),
            (I18nLanguage::Russian, "ru"),
        ] {
            assert_eq!(tool_language(language), expected);
        }
    }
}
