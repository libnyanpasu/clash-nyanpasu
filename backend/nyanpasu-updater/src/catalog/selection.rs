//! Slot projection over an authenticated manifest, with no network access.

use std::collections::BTreeSet;

use manifest_core::{SelectedArtifact, VariantSelection};
use manifest_metadata::ResourceVariant;
use nyanpasu_config::application::ClashCore;
use snafu::{ResultExt as _, Snafu};

use super::{CoreCatalog, PlanError};

/// Data files prepared at build time with the same checksum policy as rolling releases.
#[derive(Debug, Clone, Copy, strum::EnumString, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum Geodata {
    /// Country.mmdb
    CountryMmdb,
    /// geoip.dat
    Geoip,
    /// geosite.dat
    Geosite,
}

/// Reasons a particular slot is unavailable. Other slots remain usable.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Snafu)]
pub enum SlotUnavailable {
    /// No matching core for this platform and channel.
    Missing,
    /// The manifest does not identify a single channel and base variant.
    InvalidChannel,
    /// An explicit choice disappeared. Never silently substitute a base variant.
    VariantUnavailable,
}

impl CoreCatalog {
    /// The platform of this executable. Cross builds must pass their target separately.
    pub fn native_platform() -> anyhow::Result<manifest_metadata::SupportedPlatform> {
        use manifest_metadata::SupportedPlatform;
        use std::env::consts::{ARCH, OS};
        Ok(match (OS, ARCH) {
            ("windows", "x86_64") => SupportedPlatform::WindowsX86_64,
            ("windows", "aarch64") => SupportedPlatform::WindowsArm64,
            ("linux", "x86_64") => SupportedPlatform::LinuxAmd64,
            ("linux", "aarch64") => SupportedPlatform::LinuxAarch64,
            ("macos", "x86_64") => SupportedPlatform::DarwinX64,
            ("macos", "aarch64") => SupportedPlatform::DarwinArm64,
            _ => anyhow::bail!("unsupported platform {OS}-{ARCH}"),
        })
    }

    /// Return only the supported channel's variants for the catalog platform.
    pub fn variants(&self, slot: ClashCore) -> Result<Vec<&ResourceVariant>, SlotUnavailable> {
        let resource = self
            .checked
            .manifest()
            .resources
            .get(&slot.resource_id())
            .filter(|r| r.category == "core")
            .ok_or(SlotUnavailable::Missing)?;
        let mut variants = Vec::new();
        for variant in &resource.variants {
            if !variant.artifacts.contains_key(&self.platform) {
                continue;
            }
            let mut channels = variant
                .tags
                .iter()
                .filter(|tag| tag.group.as_deref() == Some("channel"));
            let Some(channel) = channels.next() else {
                return InvalidChannelSnafu.fail();
            };
            if channels.next().is_some() {
                return InvalidChannelSnafu.fail();
            }
            if channel.id == slot.channel_tag() {
                variants.push(variant);
            }
        }
        if variants.is_empty() {
            return MissingSnafu.fail();
        }
        if variants
            .iter()
            .filter(|variant| variant.tags.len() == 1)
            .count()
            != 1
        {
            return InvalidChannelSnafu.fail();
        }
        Ok(variants)
    }

    /// Choose native musl when the channel offers it. Otherwise use the base build.
    #[must_use]
    pub fn default_tags(&self, slot: ClashCore) -> BTreeSet<String> {
        self.platform_tags(slot, cfg!(target_env = "musl"))
    }

    pub(super) fn platform_tags(&self, slot: ClashCore, musl: bool) -> BTreeSet<String> {
        let mut tags = BTreeSet::from([slot.channel_tag().to_owned()]);
        if musl
            && self.variants(slot).is_ok_and(|variants| {
                variants.iter().any(|variant| {
                    variant.tags.len() == 2 && variant.tags.iter().any(|tag| tag.id == "libc:musl")
                })
            })
        {
            tags.insert("libc:musl".to_owned());
        }
        tags
    }

    /// Resolve the complete case-sensitive tag set, independent of alias or input order.
    pub fn resolve(
        &self,
        slot: ClashCore,
        choice: Option<&BTreeSet<String>>,
    ) -> Result<&ResourceVariant, SlotUnavailable> {
        let defaults;
        let tags = match choice {
            Some(tags) => tags,
            None => {
                defaults = self.default_tags(slot);
                &defaults
            }
        };
        self.variants(slot)?
            .into_iter()
            .find(|variant| {
                tags.len() == variant.tags.len()
                    && variant.tags.iter().all(|tag| tags.contains(&tag.id))
            })
            .ok_or(SlotUnavailable::VariantUnavailable)
    }

    pub(super) fn select(
        &self,
        resource: &str,
        id: Option<&str>,
    ) -> Result<SelectedArtifact<'_>, PlanError> {
        manifest_core::select_variant(
            &self.checked,
            resource,
            self.platform,
            VariantSelection { id, tags: None },
        )
        .context(super::plan::ResolveSnafu)
    }
}
