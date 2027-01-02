//! The daemon must match the bundled service, independently of local core policy.
use nyanpasu_core_metadata::Sha256Hex;
use nyanpasu_ipc::{
    api::status::StatusResBody,
    types::{ServiceStatus, StatusInfo},
};
use nyanpasu_runtime_values::core_status::{ServiceCompat, ServiceMismatch};
use sha2::{Digest as _, Sha256};

/// Pinned alongside the runtime gitlink and checked against its package manifest.
pub const BUNDLED_VERSION: &str = "3.0.0-rc.4";

#[must_use]
pub fn policy_digest() -> Sha256Hex {
    Sha256Hex(Sha256::digest(include_bytes!("../../../nyanpasu-runtime/core-compat.json")).into())
}

pub(crate) fn mismatch(
    server: &StatusResBody<'_>,
    build: Option<Sha256Hex>,
) -> Option<ServiceMismatch> {
    if server.version != BUNDLED_VERSION {
        Some(ServiceMismatch::Version)
    } else if server.core_compat_sha256 != Some(policy_digest()) {
        Some(ServiceMismatch::Policy)
    } else if build.is_some() && build != server.build_id {
        Some(ServiceMismatch::Build)
    } else {
        None
    }
}

pub(crate) fn classify(info: &StatusInfo<'_>, build: Option<Sha256Hex>) -> ServiceCompat {
    let Some(server) = info.server.as_ref() else {
        return ServiceCompat::Unknown;
    };
    if info.status != ServiceStatus::Running || info.ipc_reachable == Some(false) {
        return ServiceCompat::Unknown;
    }
    let server_version = server.version.to_string();
    if semver::Version::parse(&server_version).is_err() {
        return ServiceCompat::Unparsable { server_version };
    }
    let reason = if info.version == BUNDLED_VERSION {
        mismatch(server, build)
    } else {
        Some(ServiceMismatch::InvalidBundle)
    };
    match reason {
        Some(reason) => ServiceCompat::Incompatible {
            server_version,
            bundled_version: semver::Version::parse(&info.version)
                .ok()
                .map(|v| v.to_string()),
            reason,
        },
        None => ServiceCompat::Compatible { server_version },
    }
}

/// Whether the daemon was installed for this instance. Every instance of the
/// app reaches the same daemon, but each installs it with its own config dir,
/// which the daemon reports back; a dev build next to a release is another
/// instance. The Unix install passes the dir wrapped in quotes, so those are
/// not part of the identity.
pub(crate) fn serves_instance(
    server: &nyanpasu_ipc::api::status::StatusResBody<'_>,
    instance_config_dir: &std::path::Path,
) -> bool {
    let reported = server.runtime_infos.nyanpasu_config_dir.as_os_str();
    reported.to_str().map_or(reported, |reported| {
        std::ffi::OsStr::new(reported.trim_matches('"'))
    }) == instance_config_dir.as_os_str()
}

/// Source: nyanpasu-runtime @ tag v1.4.5 —
/// `nyanpasu_ipc/src/{types,api}/status.rs`.
/// 用途：证明 v1 daemon 的 `/status` 会静默解码成 v2 结构，因此兼容门必须做显式
/// semver 比较。
#[cfg(test)]
pub(super) const STATUS_V1_4_5_FIXTURE: &str = include_str!("fixtures/status_v1_4_5.json");

#[cfg(test)]
pub(super) const STATUS_V2_0_0_RC1_FIXTURE: &str = include_str!("fixtures/status_v2_0_0_rc1.json");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_identity_is_required_even_for_newer_or_rebuilt_services() {
        let build = Sha256Hex([1; 32]);
        for fixture in [STATUS_V1_4_5_FIXTURE, STATUS_V2_0_0_RC1_FIXTURE] {
            let mut info: StatusInfo<'_> = serde_json::from_str(fixture).unwrap();
            info.version = BUNDLED_VERSION.into();
            assert!(matches!(
                classify(&info, None),
                ServiceCompat::Incompatible {
                    reason: ServiceMismatch::Version,
                    ..
                }
            ));
            for version in ["3.0.0-rc.3", "3.0.0", "3.0.0-rc.4+build"] {
                info.server.as_mut().unwrap().version = version.into();
                assert!(matches!(
                    classify(&info, None),
                    ServiceCompat::Incompatible {
                        reason: ServiceMismatch::Version,
                        ..
                    }
                ));
            }
            let server = info.server.as_mut().unwrap();
            server.version = BUNDLED_VERSION.into();
            assert_eq!(mismatch(server, None), Some(ServiceMismatch::Policy));
            server.core_compat_sha256 = Some(Sha256Hex([3; 32]));
            assert_eq!(mismatch(server, None), Some(ServiceMismatch::Policy));
            server.core_compat_sha256 = Some(policy_digest());
            assert_eq!(mismatch(server, Some(build)), Some(ServiceMismatch::Build));
            server.build_id = Some(Sha256Hex([2; 32]));
            assert_eq!(mismatch(server, Some(build)), Some(ServiceMismatch::Build));
            server.build_id = Some(build);
            assert!(matches!(
                classify(&info, Some(build)),
                ServiceCompat::Compatible { .. }
            ));
            info.version = "broken".into();
            assert!(matches!(
                classify(&info, None),
                ServiceCompat::Incompatible {
                    reason: ServiceMismatch::InvalidBundle,
                    bundled_version: None,
                    ..
                }
            ));
        }
    }
    #[test]
    fn pin_matches_the_bundled_package() {
        let manifest = include_str!("../../../nyanpasu-runtime/nyanpasu_service/Cargo.toml");
        assert!(
            manifest
                .lines()
                .any(|line| line == format!("version = {BUNDLED_VERSION:?}"))
        );
        semver::Version::parse(BUNDLED_VERSION).unwrap();
    }
}
