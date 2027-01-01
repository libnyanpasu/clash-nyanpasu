//! Pure compatibility checks for a complete six-slot policy snapshot.

use std::{
    cmp::Ordering,
    collections::{BTreeMap, BTreeSet},
};

use nyanpasu_config::application::ClashCore;
use semver::Version;
use serde::Deserialize;
use snafu::Snafu;
use strum::VariantArray as _;

use super::{CoreIdentity, identity};

/// A decoded policy must cover every known slot with the correct comparison domain.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(try_from = "PolicyDocument")]
pub struct CorePolicy {
    slots: BTreeMap<ClashCore, SlotRule>,
}

#[derive(Deserialize)]
struct PolicyDocument {
    schema: u32,
    slots: BTreeMap<String, SlotRule>,
}

/// The declared compatibility domain for one slot.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SlotRule {
    /// Half-open interval of stable SemVer releases.
    Stable {
        min: Version,
        max_exclusive: Version,
    },
    /// An exact allowlist by default. Older readers ignore the rolling opt-in
    /// and see an empty allowlist, so they can still evaluate stable slots.
    Exact {
        builds: BTreeSet<String>,
        #[serde(default)]
        allow_rolling: bool,
    },
    /// The application explicitly has no support for this slot.
    Unsupported,
}

/// Reasons a policy cannot be used even if its signature is valid.
#[derive(Debug, Snafu)]
pub enum PolicyError {
    /// New mandatory semantics require an upgraded client.
    #[snafu(display("Unsupported core compatibility schema {schema}"))]
    Schema { schema: u32 },
    /// Missing, inverted or incompatible rule.
    #[snafu(display("Missing or invalid compatibility rule for {slot}"))]
    InvalidRule { slot: ClashCore },
}

impl TryFrom<PolicyDocument> for CorePolicy {
    type Error = PolicyError;

    fn try_from(mut value: PolicyDocument) -> Result<Self, Self::Error> {
        if value.schema != 1 {
            return SchemaSnafu {
                schema: value.schema,
            }
            .fail();
        }
        let mut slots = BTreeMap::new();
        for &slot in ClashCore::VARIANTS {
            let Some(rule) = value.slots.remove(slot.binary_name()) else {
                return InvalidRuleSnafu { slot }.fail();
            };
            let valid = match &rule {
                SlotRule::Stable { min, max_exclusive } => {
                    !slot.is_alpha()
                        && min.pre.is_empty()
                        && max_exclusive.pre.is_empty()
                        && min.cmp_precedence(max_exclusive) == Ordering::Less
                }
                SlotRule::Exact {
                    builds,
                    allow_rolling,
                } => {
                    slot.is_alpha()
                        && (!allow_rolling || builds.is_empty())
                        && builds
                            .iter()
                            .all(|build| identity::normalize(slot, build).as_ref() == Ok(build))
                }
                SlotRule::Unsupported => true,
            };
            if !valid {
                return InvalidRuleSnafu { slot }.fail();
            }
            slots.insert(slot, rule);
        }
        Ok(Self { slots })
    }
}

/// A failed comparison with a syntactically valid policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, Deserialize, specta::Type, Snafu)]
#[serde(rename_all = "snake_case")]
pub enum BlockReason {
    /// A conflicting core change or application handoff is in progress.
    Busy,
    /// No installed or bundled program.
    Missing,
    /// Stable version falls below the inclusive minimum.
    TooOld,
    /// Stable version meets or exceeds the exclusive ceiling.
    TooNew,
    /// Alpha build has not been verified.
    UnknownBuild,
    /// Local identity or executable cannot be confirmed.
    InvalidRecord,
    /// The policy explicitly disables this slot.
    UnsupportedSlot,
    /// Target declaration is unavailable or invalid.
    InvalidPolicy,
    /// No verifiable version is currently available for both applications.
    NoCommonRelease,
    /// Service version, policy or stored binary is not ready.
    ServiceNotReady,
}

impl CorePolicy {
    /// Check whether a rolling release can be resolved without assuming a tag.
    pub fn check_rolling_slot(&self, slot: ClashCore) -> Result<(), BlockReason> {
        match &self.slots[&slot] {
            SlotRule::Exact {
                builds,
                allow_rolling: false,
            } if builds.is_empty() => Err(BlockReason::UnknownBuild),
            SlotRule::Exact { .. } => Ok(()),
            SlotRule::Stable { .. } | SlotRule::Unsupported => Err(BlockReason::UnsupportedSlot),
        }
    }

    /// Check the identity already bound to a verified executable.
    pub fn check(&self, installed: &CoreIdentity) -> Result<(), BlockReason> {
        self.check_tag(installed.slot(), installed.version())
    }

    /// Check a plan tag before attempting to download the corresponding bytes.
    ///
    /// # Errors
    /// Returns the specific reason the tag cannot be used with this application.
    pub fn check_tag(&self, slot: ClashCore, tag: &str) -> Result<(), BlockReason> {
        match &self.slots[&slot] {
            SlotRule::Stable { min, max_exclusive } => {
                let version = identity::stable_version(tag).ok_or(BlockReason::InvalidRecord)?;
                if version.cmp_precedence(min).is_lt() {
                    return Err(BlockReason::TooOld);
                }
                if version.cmp_precedence(max_exclusive).is_ge() {
                    return Err(BlockReason::TooNew);
                }
                Ok(())
            }
            SlotRule::Exact {
                builds,
                allow_rolling,
            } => {
                let build =
                    identity::normalize(slot, tag).map_err(|_| BlockReason::InvalidRecord)?;
                if !allow_rolling && !builds.contains(&build) {
                    return Err(BlockReason::UnknownBuild);
                }
                Ok(())
            }
            SlotRule::Unsupported => Err(BlockReason::UnsupportedSlot),
        }
    }
}
