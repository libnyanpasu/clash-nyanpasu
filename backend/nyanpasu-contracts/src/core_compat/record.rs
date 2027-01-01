//! Current installation record. An artifact digest cannot identify the installed program.

use std::collections::BTreeSet;

use nyanpasu_config::application::ClashCore;
use serde::{Deserialize, Serialize};

use super::{BinarySha256, BlockReason, CoreIdentity};

/// Origin is informational. A service makes its own authorization decision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CoreProvenance {
    /// Verified signed catalog and exact selected tags. Only static checksums are anchored.
    Manifest {
        tags: BTreeSet<String>,
        anchored: bool,
    },
}

impl CoreProvenance {
    /// A checksum retrieved from upstream cannot be used to enroll a service core.
    #[must_use]
    pub fn is_local_only(&self) -> bool {
        matches!(
            self,
            Self::Manifest {
                anchored: false,
                ..
            }
        )
    }
}

/// Only the committed executable and provenance survive an installation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstalledCoreRecord {
    /// The normalized version and digest established during installation.
    pub identity: CoreIdentity,
    /// Source established by the installer.
    pub provenance: CoreProvenance,
}

impl InstalledCoreRecord {
    /// Maximum size accepted by the installer and offline diagnostics.
    pub const MAX_BYTES: u64 = 64 * 1024;

    /// Compare an independently computed destination digest with this slot's record.
    ///
    /// # Errors
    /// A mismatch requires repair and may never trigger a fallback to another program.
    pub fn verify(&self, slot: ClashCore, actual: BinarySha256) -> Result<(), BlockReason> {
        if self.identity.slot() != slot || self.identity.binary_sha256() != actual {
            return Err(BlockReason::InvalidRecord);
        }
        let CoreProvenance::Manifest { tags, anchored } = &self.provenance;
        if (!slot.is_alpha() && !anchored)
            || !tags.contains(slot.channel_tag())
            || tags
                .iter()
                .filter(|tag| tag.starts_with("channel:"))
                .count()
                != 1
        {
            return Err(BlockReason::InvalidRecord);
        }
        Ok(())
    }
}
