//! Offline projection of authorized releases. A parser snapshot is a hint, never a download plan.

use super::CoreCatalog;
use manifest_core::{ChecksumKind, artifact_checksum_kind};
use manifest_metadata::{ResourceArtifactVersionTemplate, ResourceTag, ResourceVariant};
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::core_compat::{BlockReason, CorePolicy};
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CoreVariantInfo {
    pub tags: Vec<ResourceTag>,
    pub checksum: ChecksumKind,
    pub version: Option<String>,
    pub blocked: Option<BlockReason>,
}

impl CoreCatalog {
    /// Render signed tag metadata and check the strongest usable release for this variant.
    #[must_use]
    pub fn describe_variant(
        &self,
        slot: ClashCore,
        variant: &ResourceVariant,
        current: &CorePolicy,
        target: Option<&CorePolicy>,
        installed: Option<&nyanpasu_contracts::core_compat::CoreIdentity>,
    ) -> CoreVariantInfo {
        let allowed = |version: &str| {
            current.check_tag(slot, version)?;
            if let Some(target) = target {
                target.check_tag(slot, version)?;
            }
            if installed.is_some_and(|id| !id.allows_replacement(slot, version)) {
                return Err(BlockReason::NoCommonRelease);
            }
            Ok::<_, BlockReason>(())
        };
        let Some(artifact) = variant.artifacts.get(&self.platform) else {
            return CoreVariantInfo {
                tags: variant.tags.clone(),
                checksum: ChecksumKind::None,
                version: None,
                blocked: Some(BlockReason::UnsupportedSlot),
            };
        };
        let mut checksum = artifact_checksum_kind(artifact);
        let (version, blocked) = match &artifact.version {
            ResourceArtifactVersionTemplate::Static { releases, .. } => {
                let version = self
                    .select(&slot.resource_id(), Some(&variant.id))
                    .and_then(|selected| {
                        self.static_plan(&selected, releases, |tag| allowed(tag).is_ok())
                    })
                    .ok()
                    .map(|plan| plan.version().to_owned());
                if version.is_some() {
                    checksum = ChecksumKind::Authoritative
                }
                let blocked = version.is_none().then_some(BlockReason::NoCommonRelease);
                (version, blocked)
            }
            ResourceArtifactVersionTemplate::Remote { fallback, .. } => {
                let version = fallback.as_ref().map(|release| release.version.clone());
                let blocked = if checksum != ChecksumKind::Parsed {
                    Some(BlockReason::NoCommonRelease)
                } else {
                    version
                        .as_deref()
                        .map_or(Some(BlockReason::UnknownBuild), |tag| allowed(tag).err())
                };
                (version, blocked)
            }
        };
        CoreVariantInfo {
            tags: variant.tags.clone(),
            checksum,
            version,
            blocked,
        }
    }
}
