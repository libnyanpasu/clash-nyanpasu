//! Slot identities and compatibility policy are pure values shared by update and launch.

mod identity;
mod policy;
mod record;
#[cfg(test)]
mod tests;

pub use identity::{BinarySha256, CoreIdentity, IdentityError, version_flag};
pub use policy::{BlockReason, CorePolicy, PolicyError, SlotRule};
pub use record::{CoreProvenance, InstalledCoreRecord};

/// Reviewed bytes shared by offline checks and release tooling.
pub const POLICY_BYTES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/core-compat.json"));
