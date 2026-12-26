pub(super) fn get_arch() -> anyhow::Result<&'static str> {
    let env = {
        let arch = std::env::consts::ARCH;
        let os = std::env::consts::OS;
        (arch, os)
    };

    match env {
        ("x86_64", "macos") => Ok("darwin-x64"),
        ("x86_64", "linux") => Ok("linux-amd64"),
        ("x86_64", "windows") => Ok("windows-x86_64"),
        ("aarch64", "macos") => Ok("darwin-arm64"),
        ("aarch64", "linux") => Ok("linux-aarch64"),
        ("aarch64", "windows") => Ok("windows-arm64"),
        _ => anyhow::bail!("unsupported platform"),
    }
}

/// Whether `version` names a rolling build as `alpha-<commit>`.
pub(super) fn is_alpha_version(version: &str) -> bool {
    version.strip_prefix("alpha-").is_some_and(|commit| {
        (7..=40).contains(&commit.len()) && commit.bytes().all(|byte| byte.is_ascii_hexdigit())
    })
}

/// Release identity used to resolve and verify a core artifact.
pub enum CoreTypeMeta {
    Mihomo(String),
    MihomoAlpha,
    ClashRs(String),
    ClashRsAlpha,
    Meow(String),
    MeowAlpha(String),
}
