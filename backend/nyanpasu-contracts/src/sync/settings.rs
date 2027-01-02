//! The device-scoped sync settings document.
//!
//! These settings are stored in `<config>/local/sync.yaml` and are never part
//! of the synced vault: they name the endpoint this device writes to. The
//! credentials live apart, in the [`SecretStore`](super::SecretStore).
//!
//! They live here rather than in `nyanpasu-config` because they embed
//! [`ProviderConfig`], which this crate owns; the reverse dependency would be a
//! cycle.

use nyanpasu_config::sync::ConflictPolicy;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::ProviderConfig;

/// How sync reaches the provider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum SyncNetwork {
    Direct,
    #[default]
    System,
    /// Through the running core's proxy.
    ThroughCore,
}

/// What a device without a baseline does on its first cycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum JoinStrategy {
    #[default]
    PreferRemote,
    PreferLocal,
    Review,
}

/// Only mirrors receive automatic copies. Both roles may be promoted.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::EnumIter)]
#[serde(rename_all = "snake_case")]
pub enum ReplicaRole {
    Mirror,
    Standby,
}

/// A secondary endpoint. Its credential slot follows the ID across role changes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SyncReplica {
    pub id: String,
    pub provider: ProviderConfig,
    pub role: ReplicaRole,
    pub network: SyncNetwork,
}

/// The sync settings of one device, stored without secrets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SyncSettings {
    pub enabled: bool,
    pub provider: Option<ProviderConfig>,
    /// The original single provider keeps the empty ID and its original credential file.
    #[serde(default)]
    pub primary_id: String,
    /// A legacy address was redacted. Its stored credentials cannot be reused until repaired.
    #[serde(default)]
    pub primary_requires_repair: bool,
    #[serde(default)]
    pub replicas: Vec<SyncReplica>,
    pub device_name: String,
    pub conflict_policy: ConflictPolicy,
    /// `0` means manual only, as for remote profile refresh.
    pub interval_minutes: u64,
    pub sync_on_change: bool,
    pub network: SyncNetwork,
    #[serde(default)]
    pub join_strategy: JoinStrategy,
}

impl Default for SyncSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            provider: None,
            primary_id: String::new(),
            primary_requires_repair: false,
            replicas: Vec::new(),
            device_name: String::new(),
            conflict_policy: ConflictPolicy::Manual,
            interval_minutes: 15,
            sync_on_change: true,
            network: SyncNetwork::default(),
            join_strategy: JoinStrategy::default(),
        }
    }
}

impl SyncSettings {
    pub fn has_safe_endpoints(&self) -> bool {
        self.provider
            .as_ref()
            .is_none_or(ProviderConfig::has_safe_endpoint)
            && self
                .replicas
                .iter()
                .all(|target| target.provider.has_safe_endpoint())
    }

    /// Whether a provider is configured; sync cannot run without one.
    #[must_use]
    pub fn has_provider(&self) -> bool {
        self.provider.is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_settings_poll_but_existing_manual_settings_stay_manual() {
        let settings = SyncSettings::default();
        assert!(!settings.enabled);
        assert!(!settings.has_provider());
        assert_eq!(settings.conflict_policy, ConflictPolicy::Manual);
        assert_eq!(settings.interval_minutes, 15);
        let mut persisted = serde_json::to_value(settings).unwrap();
        persisted["interval_minutes"] = 0.into();
        assert_eq!(
            serde_json::from_value::<SyncSettings>(persisted)
                .unwrap()
                .interval_minutes,
            0
        );
    }

    #[test]
    fn settings_round_trip_with_a_provider() {
        let settings = SyncSettings {
            enabled: true,
            provider: Some(ProviderConfig::Fs {
                root: "/mnt/sync".to_owned(),
            }),
            device_name: "laptop".to_owned(),
            ..Default::default()
        };
        let json = serde_json::to_value(&settings).unwrap();
        assert_eq!(
            serde_json::from_value::<SyncSettings>(json).unwrap(),
            settings
        );
        assert!(
            !String::from_utf8(serde_json::to_vec(&settings).unwrap())
                .unwrap()
                .contains("secret")
        );
    }
}
