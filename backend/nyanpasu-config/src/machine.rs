//! Pure installation identity and single-owner projection. A host fingerprint is
//! deliberately absent from the wire model.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use specta::Type;

/// A random installation id, independent of sync targets and subscription headers.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Type)]
#[serde(try_from = "String")]
#[specta(transparent)]
pub struct MachineId(String);

impl TryFrom<String> for MachineId {
    type Error = &'static str;

    fn try_from(id: String) -> Result<Self, Self::Error> {
        if id.strip_prefix("m_").is_some_and(|suffix| {
            (16..=64).contains(&suffix.len())
                && suffix
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        }) {
            Ok(Self(id))
        } else {
            Err("invalid machine id")
        }
    }
}

/// Stable identifier for display and equality, without revealing a hostname.
impl MachineId {
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Machine-specific settings with independent entries per installation.
pub type MachineMap<T> = BTreeMap<MachineId, T>;

/// A single owner's value. Only legacy records and new local requests omit the id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MachineBound<T> {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub machine_id: Option<MachineId>,
    #[serde(flatten)]
    pub value: T,
}

/// Resolving an unclaimed value never confers local authority.
#[derive(Debug, PartialEq, Eq)]
pub enum MachineActivation<'a, T> {
    Active(&'a T),
    Inactive { owner: Option<&'a MachineId> },
}

impl<T> MachineBound<T> {
    /// Compare only the stable owner key.
    #[must_use]
    pub fn resolve(&self, machine: &MachineId) -> MachineActivation<'_, T> {
        match self.machine_id.as_ref() {
            Some(owner) if owner == machine => MachineActivation::Active(&self.value),
            owner => MachineActivation::Inactive { owner },
        }
    }
}

/// Portable metadata with an optional local authorization payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SplitLocal<P, L> {
    #[serde(flatten)]
    pub portable: P,
    #[serde(rename = "target", skip_serializing_if = "Option::is_none")]
    pub local: Option<L>,
}

impl<P: Clone, L> MachineBound<SplitLocal<P, L>> {
    /// Erase the local payload type before encoding a vault item.
    #[must_use]
    pub fn to_portable(&self) -> MachineBound<P> {
        MachineBound {
            machine_id: self.machine_id.clone(),
            value: self.value.portable.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn projection_preserves_owner_without_authority() {
        let owner = MachineId::try_from("m_0123456789abcdef".to_owned()).unwrap();
        let other = MachineId::try_from("m_fedcba9876543210".to_owned()).unwrap();
        let binding = MachineBound {
            machine_id: Some(owner.clone()),
            value: SplitLocal {
                portable: json!({"mode":"mirror"}),
                local: Some("private"),
            },
        };
        assert!(matches!(
            binding.resolve(&owner),
            MachineActivation::Active(_)
        ));
        assert!(matches!(
            binding.resolve(&other),
            MachineActivation::Inactive { .. }
        ));
        assert_eq!(
            serde_json::to_value(binding.to_portable()).unwrap(),
            json!({"machine_id":owner,"mode":"mirror"})
        );
        for bad in ["m_", "m_0123456789abcdef/", "d_0123456789abcdef"] {
            assert!(serde_json::from_value::<MachineId>(json!(bad)).is_err());
        }
    }
}
