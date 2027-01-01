//! Pure executable identity checks. Never derive a trusted digest from a record path.

use std::{
    fmt,
    io::{self, Read},
    str::FromStr,
};

use nyanpasu_config::application::ClashCore;
use nyanpasu_core_metadata::{ClashCoreKind, CoreIdentity as ReleaseIdentity};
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
        let version = ReleaseIdentity::from_banner(kind(slot), slot.is_alpha(), banner)
            .ok_or(IdentityError::InvalidVersion { slot })?;
        let version = version.version().to_owned();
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
    /// Rolling builds have no ordering. The slot policy decides which builds are allowed.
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

fn kind(slot: ClashCore) -> ClashCoreKind {
    let name = slot.binary_name().trim_end_matches("-alpha");
    ClashCoreKind::deserialize(
        serde::de::value::StrDeserializer::<serde::de::value::Error>::new(name),
    )
    .expect("each slot names a runtime core family")
}

/// Command-line flag defined by the runtime for this core family.
#[must_use]
pub fn version_flag(slot: ClashCore) -> &'static str {
    use strum::EnumProperty as _;
    kind(slot)
        .get_str("VersionFlag")
        .expect("each core family declares its version flag")
}

pub(super) fn stable_version(tag: &str) -> Option<Version> {
    let version = Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
    version.pre.is_empty().then_some(version)
}

pub(super) fn normalize(slot: ClashCore, tag: &str) -> Result<String, IdentityError> {
    ReleaseIdentity::from_tag(kind(slot), slot.is_alpha(), tag)
        .map(|identity| identity.version().to_owned())
        .ok_or(IdentityError::InvalidVersion { slot })
}
