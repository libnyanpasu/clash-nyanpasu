//! Pure executable identity checks. Never derive a trusted digest from a record path.

use std::{
    fmt,
    io::{self, Read},
    str::FromStr,
};

use nyanpasu_config::application::ClashCore;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use snafu::Snafu;

/// Failure to bind a program to the expected slot and release.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Snafu)]
pub enum IdentityError {
    /// Digest strings are also directory components.
    #[snafu(display("Expected a lowercase SHA-256 digest"))]
    InvalidDigest,
    /// The slot and binary product, channel or version field disagree.
    #[snafu(display("Invalid version for {slot}"))]
    InvalidVersion { slot: ClashCore },
    /// The program reports a different release from the selected artifact.
    #[snafu(display("Version mismatch for {slot}"))]
    VersionMismatch { slot: ClashCore },
}

/// SHA-256 of the uncompressed executable, encoded as lowercase hex on disk.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct BinarySha256([u8; 32]);

impl BinarySha256 {
    /// Hash a program from its current stream position to EOF. Blocking I/O.
    pub fn read(mut input: impl Read) -> io::Result<Self> {
        let mut digest = Sha256::new();
        let mut buffer = [0; 32 * 1024];
        loop {
            let count = input.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            digest.update(&buffer[..count]);
        }
        Ok(Self(digest.finalize().into()))
    }
}

impl From<[u8; 32]> for BinarySha256 {
    fn from(digest: [u8; 32]) -> Self {
        Self(digest)
    }
}

impl FromStr for BinarySha256 {
    type Err = IdentityError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        if value.len() != 64 || value.bytes().any(|byte| byte.is_ascii_uppercase()) {
            return Err(IdentityError::InvalidDigest);
        }
        let mut bytes = [0; 32];
        hex::decode_to_slice(value, &mut bytes).map_err(|_| IdentityError::InvalidDigest)?;
        Ok(Self(bytes))
    }
}

impl TryFrom<String> for BinarySha256 {
    type Error = IdentityError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        value.parse()
    }
}

impl fmt::Display for BinarySha256 {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&hex::encode(self.0))
    }
}

impl From<BinarySha256> for String {
    fn from(value: BinarySha256) -> Self {
        value.to_string()
    }
}

/// Normalized release identity bound to a specific executable and channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "StoredIdentity")]
pub struct CoreIdentity {
    slot: ClashCore,
    version: String,
    binary_sha256: BinarySha256,
}

#[derive(Deserialize)]
struct StoredIdentity {
    slot: ClashCore,
    version: String,
    binary_sha256: BinarySha256,
}

impl TryFrom<StoredIdentity> for CoreIdentity {
    type Error = IdentityError;

    fn try_from(value: StoredIdentity) -> Result<Self, Self::Error> {
        let version = normalize(value.slot, &value.version)?;
        if version != value.version {
            return InvalidVersionSnafu { slot: value.slot }.fail();
        }
        Ok(Self {
            slot: value.slot,
            version,
            binary_sha256: value.binary_sha256,
        })
    }
}

impl CoreIdentity {
    /// Parse a verified program's first output line. The caller supplies its actual digest.
    /// A legacy bundled program has no manifest tag.
    ///
    /// # Errors
    /// Rejects wrong products, unknown syntax and any disagreement with the plan.
    pub fn from_banner(
        slot: ClashCore,
        binary_sha256: BinarySha256,
        banner: &str,
        planned: Option<&str>,
    ) -> Result<Self, IdentityError> {
        let version = banner_version(slot, banner)?;
        if let Some(tag) = planned
            && normalize(slot, tag)? != version
        {
            return VersionMismatchSnafu { slot }.fail();
        }
        Ok(Self {
            slot,
            version,
            binary_sha256,
        })
    }

    /// The installation slot this identity belongs to.
    #[must_use]
    pub fn slot(&self) -> ClashCore {
        self.slot
    }

    /// Channel-specific identity suitable for comparing with a normalized plan tag.
    #[must_use]
    pub fn version(&self) -> &str {
        &self.version
    }

    /// Stable installations may switch variants or move forward, never backwards.
    /// Rolling builds have no ordering and still require an exact policy match.
    #[must_use]
    pub fn allows_replacement(&self, slot: ClashCore, candidate: &str) -> bool {
        if slot != self.slot {
            return false;
        }
        slot.is_alpha()
            || stable_version(&self.version)
                .zip(stable_version(candidate))
                .is_some_and(|(installed, next)| !next.cmp_precedence(&installed).is_lt())
    }

    /// Expected digest of the executable at every subsequent read.
    #[must_use]
    pub fn binary_sha256(&self) -> BinarySha256 {
        self.binary_sha256
    }
}

fn commit(value: &str) -> Option<String> {
    ((7..=40).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| value.to_ascii_lowercase())
}

pub(super) fn stable_version(tag: &str) -> Option<Version> {
    let version = Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
    version.pre.is_empty().then_some(version)
}

fn alpha_version(value: &str) -> Option<Version> {
    let version = Version::parse(value).ok()?;
    (version.pre.as_str() == "alpha").then_some(version)
}

pub(super) fn normalize(slot: ClashCore, tag: &str) -> Result<String, IdentityError> {
    let invalid = IdentityError::InvalidVersion { slot };
    match slot {
        ClashCore::Mihomo | ClashCore::ClashRs | ClashCore::Meow => {
            Ok(stable_version(tag).ok_or(invalid)?.to_string())
        }
        ClashCore::ClashRsAlpha => {
            let version = alpha_version(tag).ok_or(invalid)?;
            version
                .build
                .as_str()
                .strip_prefix("sha.")
                .and_then(commit)
                .ok_or(invalid)?;
            Ok(version.to_string().to_ascii_lowercase())
        }
        ClashCore::MihomoAlpha | ClashCore::MeowAlpha => {
            let hash = tag.strip_prefix("alpha-").and_then(commit).ok_or(invalid)?;
            Ok(format!("alpha-{hash}"))
        }
    }
}

pub(super) fn banner_version(slot: ClashCore, banner: &str) -> Result<String, IdentityError> {
    let invalid = IdentityError::InvalidVersion { slot };
    let mut words = banner.lines().next().ok_or(invalid)?.split_whitespace();
    let product = words.next().ok_or(invalid)?;
    let tag = match slot {
        ClashCore::ClashRs | ClashCore::ClashRsAlpha if product == "clash-rs" => {
            words.next().ok_or(invalid)?
        }
        ClashCore::Meow | ClashCore::MeowAlpha
            if product == "Meow" && words.next() == Some("Meta") =>
        {
            let field = words.next().ok_or(invalid)?;
            if slot == ClashCore::MeowAlpha {
                let version = alpha_version(field).ok_or(invalid)?;
                let hash = commit(version.build.as_str()).ok_or(invalid)?;
                return Ok(format!("alpha-{hash}"));
            }
            field
        }
        ClashCore::Mihomo | ClashCore::MihomoAlpha
            if product == "Mihomo" && words.next() == Some("Meta") =>
        {
            words.next().ok_or(invalid)?
        }
        _ => return Err(invalid),
    };
    normalize(slot, tag)
}
