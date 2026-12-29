use std::collections::HashMap;

use nyanpasu_config::application::ClashCore;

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

/// Whether the releases of `core` have a build this process's platform can run.
pub(super) fn runs_here(core: ClashCore) -> bool {
    has_build(core, std::env::consts::ARCH, cfg!(target_env = "musl"))
}

/// clash-rs links its `aarch64` Linux build against glibc.
fn has_build(core: ClashCore, arch: &str, musl: bool) -> bool {
    !(musl && arch == "aarch64" && matches!(core, ClashCore::ClashRs | ClashCore::ClashRsAlpha))
}

/// Whether the CPU runs Go's `GOAMD64=v2` builds, which crash at startup without
/// these features. Go also requires LAHF/SAHF, which `std` cannot detect but every
/// CPU with SSE4.2 has.
#[cfg(target_arch = "x86_64")]
pub(super) fn supports_x86_64_v2() -> bool {
    use std::arch::is_x86_feature_detected;

    is_x86_feature_detected!("sse3")
        && is_x86_feature_detected!("ssse3")
        && is_x86_feature_detected!("sse4.1")
        && is_x86_feature_detected!("sse4.2")
        && is_x86_feature_detected!("popcnt")
        && is_x86_feature_detected!("cmpxchg16b")
}

#[cfg(not(target_arch = "x86_64"))]
pub(super) fn supports_x86_64_v2() -> bool {
    false
}

/// The mihomo archive name for `arch`: its x86-64-v2 build when the CPU
/// `supports_v2` and the manifest has one, otherwise the baseline build.
pub(super) fn mihomo_template<'a>(
    templates: &'a HashMap<String, String>,
    arch: &str,
    supports_v2: bool,
) -> Option<&'a str> {
    supports_v2
        .then(|| templates.get(&format!("{arch}-v2")))
        .flatten()
        .or_else(|| templates.get(arch))
        .map(String::as_str)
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

pub(super) fn get_download_path(core_type: CoreTypeMeta, artifact: &str) -> String {
    match core_type {
        CoreTypeMeta::Mihomo(tag) => {
            format!("MetaCubeX/mihomo/releases/download/{tag}/{artifact}")
        }
        CoreTypeMeta::MihomoAlpha => {
            format!("MetaCubeX/mihomo/releases/download/Prerelease-Alpha/{artifact}")
        }
        CoreTypeMeta::ClashRs(tag) => {
            format!("oxi-proxy/clash-rs/releases/download/{tag}/{artifact}")
        }
        CoreTypeMeta::ClashRsAlpha => {
            format!("oxi-proxy/clash-rs/releases/download/latest/{artifact}")
        }
        CoreTypeMeta::Meow(tag) => {
            format!("meow-rs/meow-rs/releases/download/{tag}/{artifact}")
        }
        CoreTypeMeta::MeowAlpha(_) => {
            format!("meow-rs/meow-rs/releases/download/Prerelease-Alpha/{artifact}")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_clash_rs_lacks_a_build_for_musl_on_aarch64() {
        for core in [ClashCore::ClashRs, ClashCore::ClashRsAlpha] {
            assert!(!has_build(core, "aarch64", true));
            assert!(has_build(core, "x86_64", true));
            assert!(has_build(core, "aarch64", false));
        }
        assert!(has_build(ClashCore::Mihomo, "aarch64", true));
        assert!(has_build(ClashCore::Meow, "aarch64", true));
    }

    #[test]
    fn mihomo_uses_the_v2_build_only_on_a_capable_cpu() {
        let mut templates = HashMap::from([("windows-x86_64".to_owned(), "v1".to_owned())]);
        // A manifest without a v2 build still offers the baseline.
        assert_eq!(
            mihomo_template(&templates, "windows-x86_64", true),
            Some("v1")
        );

        templates.insert("windows-x86_64-v2".into(), "v2".into());
        assert_eq!(
            mihomo_template(&templates, "windows-x86_64", true),
            Some("v2")
        );
        assert_eq!(
            mihomo_template(&templates, "windows-x86_64", false),
            Some("v1")
        );
        assert_eq!(mihomo_template(&templates, "linux-amd64", true), None);
    }

    #[test]
    fn meow_alpha_uses_the_fixed_prerelease_tag() {
        assert_eq!(
            get_download_path(
                CoreTypeMeta::MeowAlpha("alpha-3c27aca".into()),
                "meow-alpha-3c27aca-aarch64-apple-darwin.tar.gz",
            ),
            "meow-rs/meow-rs/releases/download/Prerelease-Alpha/meow-alpha-3c27aca-aarch64-apple-darwin.tar.gz"
        );
    }
}
