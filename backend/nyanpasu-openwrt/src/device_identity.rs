//! Persistent OpenWrt device identity without `/etc/machine-id` (F11).
//!
//! OpenWrt routers normally lack systemd's `/etc/machine-id`. To keep subscription HWID headers
//! stable across reboots without collapsing every router onto a single global fallback hash, this
//! module reads or creates a persistent 32-hex device ID under `<config_dir>/local/openwrt-device-id`
//! and parses `/etc/openwrt_release` and `/tmp/sysinfo/model`.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

const DEVICE_ID_REL_PATH: &str = "local/openwrt-device-id";

/// OpenWrt host identity used for subscription HTTP headers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenWrtDeviceIdentity {
    /// Stable 32-char lowercase hex hardware/installation identifier.
    pub hwid: String,
    /// Always `"OpenWrt"` (or `"ImmortalWrt"` when reported by `/etc/openwrt_release`).
    pub device_os: String,
    /// Parsed `DISTRIB_RELEASE` (or `"unknown"`).
    pub os_version: String,
    /// Router board model from `/tmp/sysinfo/model` or `/proc/device-tree/model`.
    pub device_model: String,
}

/// Parsed fields from `/etc/openwrt_release`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OpenWrtRelease {
    pub distrib_id: Option<String>,
    pub distrib_release: Option<String>,
    pub distrib_target: Option<String>,
}

/// Parses key/value pairs from `/etc/openwrt_release` text.
#[must_use]
pub fn parse_openwrt_release(content: &str) -> OpenWrtRelease {
    let mut release = OpenWrtRelease::default();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, raw_val)) = line.split_once('=') else {
            continue;
        };
        let val = raw_val
            .trim()
            .trim_matches('\'')
            .trim_matches('"')
            .trim()
            .to_owned();
        if val.is_empty() {
            continue;
        }
        match key.trim() {
            "DISTRIB_ID" => release.distrib_id = Some(val),
            "DISTRIB_RELEASE" => release.distrib_release = Some(val),
            "DISTRIB_TARGET" => release.distrib_target = Some(val),
            _ => {}
        }
    }
    release
}

/// Computes a salted 32-hex HWID from an arbitrary stable raw identifier.
#[must_use]
pub fn hash_hwid(raw_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"clash-nyanpasu:openwrt:");
    hasher.update(raw_id.as_bytes());
    let digest = hasher.finalize();
    hex::encode(&digest[..16])
}

/// Resolves (and persists if needed) the OpenWrt device identity rooted at `config_dir`.
#[must_use]
pub fn resolve_device_identity(config_dir: &Path) -> OpenWrtDeviceIdentity {
    let release = std::fs::read_to_string("/etc/openwrt_release")
        .map(|text| parse_openwrt_release(&text))
        .unwrap_or_default();
    let device_os = release.distrib_id.unwrap_or_else(|| "OpenWrt".to_owned());
    let os_version = release
        .distrib_release
        .unwrap_or_else(|| "unknown".to_owned());
    let device_model = read_trimmed_first(&[
        "/tmp/sysinfo/model",
        "/proc/device-tree/model",
        "/sys/devices/virtual/dmi/id/product_name",
    ])
    .unwrap_or_else(|| "OpenWrt Router".to_owned());

    let hwid = resolve_or_create_hwid(config_dir);
    OpenWrtDeviceIdentity {
        hwid,
        device_os,
        os_version,
        device_model,
    }
}

fn resolve_or_create_hwid(config_dir: &Path) -> String {
    // 1. Reuse standard machine-id if present on the host.
    if let Some(id) = read_trimmed_first(&["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
        return hash_hwid(&id);
    }

    // 2. Reuse persisted per-installation device ID under `<config_dir>/local/openwrt-device-id`.
    let id_path = config_dir.join(DEVICE_ID_REL_PATH);
    if let Some(existing) = read_valid_hex_id(&id_path) {
        return existing;
    }

    // 3. Mint a fresh random 32-hex ID (or deterministic hardware fallback if CSPRNG fails) and
    //    persist it atomically with 0600 permissions.
    let created = generate_device_id(&id_path);
    let _ = persist_device_id(&id_path, &created);
    created
}

fn read_valid_hex_id(path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(path).ok()?;
    let trimmed = raw.trim();
    if trimmed.len() == 32 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(trimmed.to_ascii_lowercase())
    } else {
        None
    }
}

fn generate_device_id(id_path: &Path) -> String {
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_ok() {
        return hex::encode(bytes);
    }
    let fallback_seed = read_trimmed_first(&[
        "/sys/class/net/br-lan/address",
        "/sys/class/net/eth0/address",
        "/tmp/sysinfo/board_name",
    ])
    .unwrap_or_else(|| id_path.display().to_string());
    hash_hwid(&fallback_seed)
}

fn persist_device_id(path: &Path, id: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    nyanpasu_persistence::write::atomic_write(path, format!("{id}\n").as_bytes())
        .map_err(|error| std::io::Error::other(error.to_string()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn read_trimmed_first(paths: &[&str]) -> Option<String> {
    for raw_path in paths {
        let path = PathBuf::from(raw_path);
        if let Ok(text) = std::fs::read_to_string(path) {
            let trimmed = text.trim_matches(|c: char| c.is_whitespace() || c == '\0');
            if !trimmed.is_empty() {
                return Some(trimmed.to_owned());
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_openwrt_and_immortalwrt_release_files() {
        let sample = r#"
DISTRIB_ID='ImmortalWrt'
DISTRIB_RELEASE='24.10.4'
DISTRIB_REVISION='r33160-123456'
DISTRIB_TARGET='armsr/armv8'
"#;
        let parsed = parse_openwrt_release(sample);
        assert_eq!(parsed.distrib_id.as_deref(), Some("ImmortalWrt"));
        assert_eq!(parsed.distrib_release.as_deref(), Some("24.10.4"));
        assert_eq!(parsed.distrib_target.as_deref(), Some("armsr/armv8"));
    }

    #[test]
    fn persists_and_reloads_stable_device_id_without_machine_id() {
        let dir = tempfile::tempdir().unwrap();
        let id_path = dir.path().join(DEVICE_ID_REL_PATH);
        let first = generate_device_id(&id_path);
        assert_eq!(first.len(), 32);
        persist_device_id(&id_path, &first).unwrap();
        let reloaded = read_valid_hex_id(&id_path).unwrap();
        assert_eq!(reloaded, first);
    }
}
