//! Admit only services that enforce the same executable policy as the application.

use nyanpasu_core_metadata::Sha256Hex;
use nyanpasu_ipc::types::{ServiceStatus, StatusInfo};
use nyanpasu_runtime_values::core_status::ServiceCompat;
use sha2::{Digest as _, Sha256};

/// Protocol generation with an independently verified core store.
pub const REQUIRED_SERVICE_MAJOR: u64 = 3;
/// First version implementing transactional ingestion and hash-bound execution.
pub const REQUIRED_SERVICE_MIN: &str = "3.0.0-rc.1";

/// Compare the bytes compiled into each host, independent of local configuration.
#[must_use]
pub fn policy_digest() -> Sha256Hex {
    Sha256Hex(Sha256::digest(nyanpasu_contracts::core_compat::POLICY_BYTES).into())
}

/// 纯函数：无 I/O、无全局状态、无 `Config::*()`。
pub fn classify(info: &StatusInfo<'_>) -> ServiceCompat {
    if info.status != ServiceStatus::Running {
        return ServiceCompat::Unknown;
    }

    let Some(server) = info.server.as_ref() else {
        return ServiceCompat::Unknown;
    };
    let server_version = server.version.to_string();
    let Some(_) = parse_service_version(&server_version) else {
        return ServiceCompat::Unparsable { server_version };
    };

    if !supports_store(server) {
        return ServiceCompat::Incompatible {
            server_version,
            required_major: REQUIRED_SERVICE_MAJOR,
            required_min: REQUIRED_SERVICE_MIN.to_owned(),
        };
    }

    ServiceCompat::Compatible { server_version }
}

pub(crate) fn supports_store(server: &nyanpasu_ipc::api::status::StatusResBody<'_>) -> bool {
    server.core_compat_sha256 == Some(policy_digest())
        && parse_service_version(&server.version).is_some_and(|version| {
            version.major == REQUIRED_SERVICE_MAJOR && version >= required_service_min()
        })
}

/// 唯一的放行判据。
pub fn allows_service_backend(compat: &ServiceCompat) -> bool {
    matches!(compat, ServiceCompat::Compatible { .. })
}

/// The running daemon's version and the bundled one, if the daemon is older.
/// Separate from [`classify`]: a compatible daemon can be outdated too. A
/// version that is missing or does not parse is not taken for an older one.
pub fn outdated(info: &StatusInfo<'_>) -> Option<(semver::Version, semver::Version)> {
    if info.status != ServiceStatus::Running {
        return None;
    }
    let running = parse_service_version(&info.server.as_ref()?.version)?;
    let bundled = parse_service_version(&info.version)?;
    (running < bundled).then_some((running, bundled))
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

/// 供 `ServiceCompat` 与启动时自动升级检查复用的唯一版本解析入口。
pub fn parse_service_version(raw: &str) -> Option<semver::Version> {
    semver::Version::parse(raw).ok()
}

/// [`REQUIRED_SERVICE_MIN`] 的解析结果。常量是编译期写死的字面量，解析不到
/// 说明常量本身写错了，属于构建时就该发现的错误而非运行时输入问题。
fn required_service_min() -> semver::Version {
    semver::Version::parse(REQUIRED_SERVICE_MIN)
        .expect("REQUIRED_SERVICE_MIN must be a valid semver version")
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
    use std::borrow::Cow;

    use nyanpasu_ipc::types::{ServiceStatus, StatusInfo};

    use super::{
        REQUIRED_SERVICE_MAJOR, REQUIRED_SERVICE_MIN, STATUS_V1_4_5_FIXTURE,
        STATUS_V2_0_0_RC1_FIXTURE, allows_service_backend, classify, parse_service_version,
        required_service_min,
    };
    use nyanpasu_runtime_values::core_status::ServiceCompat;

    fn parse_fixture(fixture: &'static str) -> StatusInfo<'static> {
        serde_json::from_str(fixture).expect("status fixture must decode")
    }

    #[test]
    fn v1_fixture_is_really_v1_shaped() {
        for key in ["controller", "health", "revision", "detail", "logs"] {
            assert!(
                !STATUS_V1_4_5_FIXTURE.contains(&format!("\"{key}\"")),
                "v1 fixture must not contain v2-only key {key}"
            );
        }
    }

    #[test]
    fn v1_payload_still_decodes_into_v2_struct() {
        let info = parse_fixture(STATUS_V1_4_5_FIXTURE);

        assert_eq!(
            info.server.as_ref().map(|server| server.version.as_ref()),
            Some("1.4.5")
        );
    }

    #[test]
    fn v1_daemon_is_incompatible() {
        let info = parse_fixture(STATUS_V1_4_5_FIXTURE);
        let compat = classify(&info);

        assert_eq!(
            compat,
            ServiceCompat::Incompatible {
                server_version: "1.4.5".to_owned(),
                required_major: REQUIRED_SERVICE_MAJOR,
                required_min: REQUIRED_SERVICE_MIN.to_owned(),
            }
        );
        assert!(!allows_service_backend(&compat));
    }

    /// 本卡的判据本身：主版本对不再等于放行。换线后 `/v2/core/*` 是唯一路径，
    /// 而 rc.1 没有那些路由，所以它必须和 v1 一样被挡在门外。
    #[test]
    fn an_rc_daemon_with_the_right_major_is_still_incompatible() {
        let info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        let compat = classify(&info);

        assert_eq!(
            compat,
            ServiceCompat::Incompatible {
                server_version: "2.0.0-rc.1".to_owned(),
                required_major: REQUIRED_SERVICE_MAJOR,
                required_min: REQUIRED_SERVICE_MIN.to_owned(),
            }
        );
        assert!(!allows_service_backend(&compat));
    }

    #[test]
    fn rc2_without_api_connection_is_incompatible() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server.as_mut().unwrap().version = Cow::Borrowed("2.0.0-rc.2");

        assert_eq!(
            classify(&info),
            ServiceCompat::Incompatible {
                server_version: "2.0.0-rc.2".to_owned(),
                required_major: REQUIRED_SERVICE_MAJOR,
                required_min: REQUIRED_SERVICE_MIN.to_owned(),
            }
        );
    }

    #[test]
    fn rc3_without_control_channel_settings_is_incompatible() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server.as_mut().unwrap().version = Cow::Borrowed("2.0.0-rc.3");
        assert!(!allows_service_backend(&classify(&info)));
    }

    #[test]
    fn rc4_before_control_channel_release_is_incompatible() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server.as_mut().unwrap().version = Cow::Borrowed("2.0.0-rc.4");
        assert!(!allows_service_backend(&classify(&info)));
    }

    #[test]
    fn daemons_without_windows_pipe_authorization_are_incompatible() {
        for version in ["2.0.0-rc.5", "2.0.0-rc.6", "2.0.0-rc.7"] {
            let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
            info.server.as_mut().unwrap().version = Cow::Borrowed(version);
            assert!(
                !allows_service_backend(&classify(&info)),
                "{version} must require an upgrade"
            );
        }
    }

    #[test]
    fn daemons_without_managed_native_storage_are_incompatible() {
        for version in ["2.0.0-rc.8", "2.0.0-rc.9"] {
            let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
            info.server.as_mut().unwrap().version = Cow::Borrowed(version);
            assert!(
                !allows_service_backend(&classify(&info)),
                "{version} must require an upgrade"
            );
        }
    }

    #[test]
    fn matching_policy_still_requires_the_supported_service_generation() {
        for (version, accepted) in [
            ("3.0.0-rc.0", false),
            ("3.0.0-rc.1", true),
            ("3.0.0", true),
            ("4.0.0", false),
        ] {
            let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
            let server = info.server.as_mut().unwrap();
            server.version = Cow::Borrowed(version);
            server.core_compat_sha256 = Some(super::policy_digest());
            assert_eq!(
                allows_service_backend(&classify(&info)),
                accepted,
                "{version}"
            );
        }
    }

    #[test]
    fn the_minimum_still_requires_a_matching_policy() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server
            .as_mut()
            .expect("running fixture must include server info")
            .version = Cow::Borrowed(REQUIRED_SERVICE_MIN);
        assert!(!allows_service_backend(&classify(&info)));
        info.server.as_mut().unwrap().core_compat_sha256 =
            Some(nyanpasu_core_metadata::Sha256Hex([0; 32]));
        assert!(!allows_service_backend(&classify(&info)));
        info.server.as_mut().unwrap().core_compat_sha256 = Some(super::policy_digest());
        let compat = classify(&info);

        assert_eq!(
            compat,
            ServiceCompat::Compatible {
                server_version: REQUIRED_SERVICE_MIN.to_owned(),
            }
        );
        assert!(allows_service_backend(&compat));
    }

    #[test]
    fn a_daemon_without_the_reused_pid_sweep_is_incompatible() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server
            .as_mut()
            .expect("running fixture must include server info")
            .version = Cow::Borrowed("2.0.1");
        let compat = classify(&info);

        assert_eq!(
            compat,
            ServiceCompat::Incompatible {
                server_version: "2.0.1".to_owned(),
                required_major: REQUIRED_SERVICE_MAJOR,
                required_min: REQUIRED_SERVICE_MIN.to_owned(),
            }
        );
        assert!(!allows_service_backend(&compat));
    }

    #[test]
    fn previous_release_without_transparent_proxy_is_incompatible() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server
            .as_mut()
            .expect("running fixture must include server info")
            .version = Cow::Borrowed("2.0.2");
        let compat = classify(&info);

        assert_eq!(
            compat,
            ServiceCompat::Incompatible {
                server_version: "2.0.2".to_owned(),
                required_major: REQUIRED_SERVICE_MAJOR,
                required_min: REQUIRED_SERVICE_MIN.to_owned(),
            }
        );
        assert!(!allows_service_backend(&compat));
    }

    /// 最低版本是编译期字面量，写错了要在测试里就炸，而不是等运行时 `expect`。
    #[test]
    fn the_minimum_is_valid_semver_inside_the_required_major() {
        let min = parse_service_version(REQUIRED_SERVICE_MIN)
            .expect("REQUIRED_SERVICE_MIN must parse as semver");

        assert_eq!(min.major, REQUIRED_SERVICE_MAJOR);
    }

    #[test]
    fn unparsable_version_is_fail_closed() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);
        info.server
            .as_mut()
            .expect("running fixture must include server info")
            .version = Cow::Borrowed("nightly");
        let compat = classify(&info);

        assert_eq!(
            compat,
            ServiceCompat::Unparsable {
                server_version: "nightly".to_owned(),
            }
        );
        assert!(!allows_service_backend(&compat));
    }

    #[test]
    fn stopped_or_not_installed_is_unknown() {
        let mut info = parse_fixture(STATUS_V2_0_0_RC1_FIXTURE);

        info.status = ServiceStatus::Stopped;
        let stopped = classify(&info);
        assert_eq!(stopped, ServiceCompat::Unknown);
        assert!(!allows_service_backend(&stopped));

        info.status = ServiceStatus::NotInstalled;
        let not_installed = classify(&info);
        assert_eq!(not_installed, ServiceCompat::Unknown);
        assert!(!allows_service_backend(&not_installed));
    }

    #[test]
    fn rc_prerelease_still_outranks_v1() {
        let rc = parse_service_version("2.0.0-rc.1").expect("rc version must parse");
        let v1 = parse_service_version("1.4.5").expect("v1 version must parse");

        assert!(rc > v1);
    }

    /// Reads the `version` key out of the `[package]` table of a Cargo manifest
    /// without pulling in a `toml` dependency, mirroring the line-scan approach
    /// `scripts/src/prepare/check.ts` uses to read the same manifest.
    fn parse_package_version(manifest: &str) -> semver::Version {
        let raw = manifest
            .lines()
            .skip_while(|line| line.trim() != "[package]")
            .skip(1)
            .take_while(|line| !line.trim_start().starts_with('['))
            .find_map(|line| {
                let rest = line.trim().strip_prefix("version")?;
                let rest = rest.trim_start().strip_prefix('=')?.trim();
                let rest = rest.strip_prefix('"')?;
                let end = rest.find('"')?;
                Some(rest[..end].to_owned())
            })
            .expect("[package] table must declare a version key");

        semver::Version::parse(&raw).expect("bundled nyanpasu-service version must be valid semver")
    }

    /// This is the tie the review finding asked for: `REQUIRED_SERVICE_MIN` is a
    /// hand-maintained constant, and the bundled daemon binary comes from
    /// whatever version `backend/nyanpasu-runtime/nyanpasu_service/Cargo.toml`
    /// currently declares. If the constant is ever bumped ahead of that
    /// manifest, every checkout would download and ship a daemon that this
    /// very gate then rejects at runtime. Deleting this assertion (or reading
    /// a different file) is the only way to make this test blind to that
    /// regression.
    #[test]
    fn required_min_never_exceeds_the_bundled_daemon_version() {
        const MANIFEST: &str =
            include_str!("../../../nyanpasu-runtime/nyanpasu_service/Cargo.toml");

        let bundled = parse_package_version(MANIFEST);

        assert!(
            required_service_min() <= bundled,
            "REQUIRED_SERVICE_MIN ({REQUIRED_SERVICE_MIN}) exceeds the bundled \
             nyanpasu-service crate version ({bundled}); the app would reject its \
             own daemon"
        );

        // The gate rejects a mismatched major in either direction, so a bundled
        // daemon with a higher major would also be refused.
        assert_eq!(bundled.major, REQUIRED_SERVICE_MAJOR);
    }
}
