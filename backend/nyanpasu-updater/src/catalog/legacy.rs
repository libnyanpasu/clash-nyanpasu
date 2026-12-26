//! Read-only projection for releases that still consume version.json.
//! Resolve rolling versions through the verified catalog just as the build host does.

use anyhow::{Context as _, ensure};
use manifest_core::DownloadOptions;
use manifest_metadata::{ResourceArtifactVersionTemplate, SupportedPlatform};
use manifest_parser::Limits;
use nyanpasu_config::application::ClashCore;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use strum::VariantArray as _;

use super::CoreCatalog;

/// Legacy wire document. Only the retired premium entry comes from the old file.
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct LegacyManifest {
    manifest_version: u8,
    latest: BTreeMap<String, String>,
    arch_template: BTreeMap<String, BTreeMap<SupportedPlatform, String>>,
    updated_at: String,
}

impl LegacyManifest {
    /// Derive all six slots and all platforms from the same verified snapshot.
    /// Return the exact URLs the old client would fetch so publication can check them.
    pub async fn project(
        &self,
        catalog: CoreCatalog,
        client: &reqwest::Client,
    ) -> anyhow::Result<(Self, Vec<String>)> {
        // The signed fallback may already have disappeared from a rolling release.
        let mut rolling = BTreeMap::new();
        for &slot in ClashCore::VARIANTS {
            if slot.is_alpha() {
                let plan = catalog.plan_sample(client, slot).await?;
                rolling.insert(slot, plan.version().to_owned());
            }
        }
        self.render(catalog, &rolling)
    }

    fn render(
        &self,
        mut catalog: CoreCatalog,
        rolling: &BTreeMap<ClashCore, String>,
    ) -> anyhow::Result<(Self, Vec<String>)> {
        const PREMIUM: &str = "clash_premium";
        ensure!(
            self.manifest_version == 1,
            "unexpected legacy manifest version"
        );
        let version = self
            .latest
            .get(PREMIUM)
            .context("missing premium version")?;
        let templates = self
            .arch_template
            .get(PREMIUM)
            .context("missing premium templates")?;
        ensure!(
            templates.len() == SupportedPlatform::VARIANTS.len() && !version.is_empty(),
            "incomplete premium placeholder"
        );
        let mut next = Self {
            manifest_version: 1,
            latest: BTreeMap::from([(PREMIUM.to_owned(), version.clone())]),
            arch_template: BTreeMap::from([(PREMIUM.to_owned(), templates.clone())]),
            updated_at: catalog.updated_at().to_rfc3339(),
        };
        let mut urls = Vec::new();
        for &slot in ClashCore::VARIANTS {
            let key = slot.to_string().replace('-', "_");
            for &platform in SupportedPlatform::VARIANTS {
                catalog.platform = platform;
                let variant = catalog.resolve(slot, None)?;
                let artifact = &variant.artifacts[&platform];
                let version = match &artifact.version {
                    ResourceArtifactVersionTemplate::Static { latest, .. } if !slot.is_alpha() => {
                        latest
                    }
                    ResourceArtifactVersionTemplate::Remote { .. } if slot.is_alpha() => {
                        rolling.get(&slot).context("missing live rolling version")?
                    }
                    _ => anyhow::bail!("missing signed release for {slot} on {platform:?}"),
                };
                if let Some(other) = next.latest.insert(key.clone(), version.clone()) {
                    ensure!(
                        other == *version,
                        "inconsistent platform versions for {slot}"
                    );
                }
                let selected = catalog.select(&slot.resource_id(), Some(&variant.id))?;
                let plan = manifest_core::plan_download(
                    &selected,
                    DownloadOptions {
                        version: Some(version),
                        ..Default::default()
                    },
                    &Limits::default(),
                )?;
                let template = artifact.artifact.replace("{version}", "{}");
                let filename = template.replace("{}", version);
                ensure!(
                    filename == plan.artifact(),
                    "unrepresentable legacy template for {slot}"
                );
                let url = legacy_url(slot, version, &filename)?;
                ensure!(
                    url == plan.request().canonical_url(),
                    "unsupported legacy URL for {slot} on {platform:?}"
                );
                next.arch_template
                    .entry(key.clone())
                    .or_default()
                    .insert(platform, template);
                urls.push(url);
            }
        }
        if self.latest == next.latest && self.arch_template == next.arch_template {
            next.updated_at.clone_from(&self.updated_at);
        }
        Ok((next, urls))
    }
}

// These are the URL rules hard-coded into 2.0.x, checked against manifest-core.
fn legacy_url(slot: ClashCore, version: &str, asset: &str) -> anyhow::Result<String> {
    let (repo, rolling_tag) = match slot.resource_id().as_str() {
        "mihomo" => ("MetaCubeX/mihomo", "Prerelease-Alpha"),
        "meow" => ("meow-rs/meow-rs", "Prerelease-Alpha"),
        "clash_rs" => ("oxi-proxy/clash-rs", "latest"),
        _ => anyhow::bail!("unsupported legacy resource {slot}"),
    };
    let tag = if slot.is_alpha() {
        rolling_tag
    } else {
        version
    };
    Ok(format!(
        "https://github.com/{repo}/releases/download/{tag}/{asset}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::SignedCatalog;

    #[test]
    fn projects_six_slots_from_the_signed_pair_and_preserves_premium() {
        let catalog = CoreCatalog::open(
            SignedCatalog {
                manifest: include_str!("../../tests/fixtures/manifest/resources.json").into(),
                signature: include_str!("../../tests/fixtures/manifest/resources.json.minisig")
                    .into(),
            },
            SupportedPlatform::WindowsX86_64,
            "2026-12-26T00:00:00Z".parse().unwrap(),
        )
        .unwrap();
        let prior: LegacyManifest =
            serde_json::from_str(include_str!("../../../../manifest/version.json")).unwrap();
        let mut rolling = BTreeMap::new();
        for &slot in ClashCore::VARIANTS {
            if slot.is_alpha() {
                rolling.insert(slot, "alpha-12345ab".to_owned());
            }
        }
        let (projected, urls) = prior.render(catalog, &rolling).unwrap();
        assert_eq!(projected.latest["meow_alpha"], "alpha-12345ab");
        assert_eq!(
            projected.latest["clash_premium"],
            prior.latest["clash_premium"]
        );
        assert_eq!(
            projected.arch_template["clash_premium"],
            prior.arch_template["clash_premium"]
        );
        assert_eq!(projected.latest["mihomo"], "v1.19.36");
        assert_eq!(
            urls.len(),
            ClashCore::VARIANTS.len() * SupportedPlatform::VARIANTS.len()
        );
        assert!(
            urls.iter()
                .any(|url| url.contains("/download/latest/clash-rs-aarch64-unknown-linux-musl"))
        );
    }
}
