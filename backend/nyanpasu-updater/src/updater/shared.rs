pub(super) fn get_arch() -> anyhow::Result<&'static str> {
    Ok(crate::catalog::CoreCatalog::native_platform()?.as_str())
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
