//! Host-side build preparation. Output paths are supplied by prepare:check, never the catalog.

use std::{
    fs::{self, File},
    io::{self, Write as _},
    path::{Path, PathBuf},
    time::Duration,
};

use anyhow::{Context as _, ensure};
use clap::Parser;
use manifest_metadata::SupportedPlatform;
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::core_compat::{BinarySha256, CorePolicy, POLICY_BYTES};
use nyanpasu_updater::catalog::{ArtifactPlan, CoreCatalog, Geodata};
use reqwest::{Client, header, redirect};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

#[derive(Parser)]
struct Args {
    #[arg(long)]
    platform: String,
    #[arg(long)]
    cache: PathBuf,
    /// Retain the signed source for installations outside trusted system directories.
    #[arg(long)]
    service_archives: Option<PathBuf>,
    /// Repeat for each requested slot or geodata ID and its exact destination.
    #[arg(long, required = true, value_name = "ID=PATH")]
    asset: Vec<String>,
    #[arg(long)]
    force: bool,
    /// Native CI only. Check the product and version banner before publication.
    #[arg(long)]
    probe: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Stamp {
    manifest_sha256: String,
    platform: String,
    resource: String,
    tags: Vec<String>,
    version: String,
    checksum: String,
    output_sha256: String,
    archive_sha256: Option<String>,
}

fn digest(path: &Path) -> io::Result<String> {
    BinarySha256::read(File::open(path)?).map(String::from)
}

fn hit(path: &Path, stamp: &Path, expected: &Stamp) -> bool {
    let Ok(raw) = fs::read(stamp) else {
        return false;
    };
    let Ok(mut saved) = serde_json::from_slice::<Stamp>(&raw) else {
        return false;
    };
    let hash = std::mem::take(&mut saved.output_sha256);
    saved == *expected && digest(path).is_ok_and(|actual| actual == hash)
}

async fn prepare(
    client: &Client,
    catalog: &CoreCatalog,
    plan: ArtifactPlan,
    args: &Args,
    id: &str,
    output: &Path,
    slot: Option<ClashCore>,
) -> anyhow::Result<()> {
    let parent = output.parent().context("missing output directory")?;
    fs::create_dir_all(parent)?;
    // Tauri bundles everything under resources, including any adjacent cache files.
    let cache_dir = args.cache.parent().context("missing cache directory")?;
    let stamp = cache_dir.join(format!("{id}.manifest.json"));
    let mut expected = Stamp {
        manifest_sha256: hex::encode(Sha256::digest(catalog.manifest_bytes())),
        platform: args.platform.clone(),
        resource: id.to_owned(),
        tags: slot
            .map(|core| catalog.default_tags(core).into_iter().collect())
            .unwrap_or_default(),
        version: plan.version().to_owned(),
        checksum: plan.checksum().to_owned(),
        output_sha256: String::new(),
        archive_sha256: None,
    };
    let enrollment = slot.and_then(|core| {
        args.service_archives
            .as_ref()
            .map(|root| root.join(core.binary_name()))
    });
    let evidence = serde_json::to_vec(plan.evidence().as_ref())?;
    if let Some(dir) = &enrollment {
        ensure!(
            plan.anchored(),
            "the bundled service core requires a signed archive checksum"
        );
        expected.archive_sha256 = digest(&dir.join("archive")).ok();
    }
    if !args.force
        && enrollment.as_ref().is_none_or(|dir| {
            expected.archive_sha256.is_some()
                && fs::read(dir.join("catalog.json")).is_ok_and(|pair| pair == evidence)
        })
        && hit(output, &stamp, &expected)
    {
        if args.probe
            && let Some(core) = slot
        {
            plan.probe(core, output, BinarySha256::read(File::open(output)?)?)
                .await?;
        }
        println!("{id} {} cached", plan.version());
        return Ok(());
    }

    let dir = tempfile::tempdir_in(parent)?;
    let archive = dir.path().join("artifact");
    let staged = dir
        .path()
        .join(format!("output{}", std::env::consts::EXE_SUFFIX));
    plan.download(client, &archive, |_, _| {}).await?;
    plan.extract(&archive, &staged)?;
    let hash = BinarySha256::read(File::open(&staged)?)?;
    if args.probe
        && let Some(core) = slot
    {
        plan.probe(core, &staged, hash).await?;
    }
    if let Some(dir) = enrollment {
        fs::create_dir_all(&dir)?;
        expected.archive_sha256 = Some(digest(&archive)?);
        fs::copy(&archive, dir.join("archive"))?;
        fs::write(dir.join("catalog.json"), evidence)?;
    }
    expected.output_sha256 = hash.into();
    let mut metadata = tempfile::NamedTempFile::new_in(cache_dir)?;
    metadata.write_all(&serde_json::to_vec(&expected)?)?;
    metadata.as_file().sync_all()?;
    fs::rename(staged, output)?;
    ensure!(
        digest(output)? == expected.output_sha256,
        "destination digest mismatch"
    );
    metadata.persist(stamp)?;
    println!("{id} {} verified", plan.version());
    Ok(())
}

fn github_api_client() -> anyhow::Result<Option<Client>> {
    let Ok(token) = std::env::var("NYANPASU_PREPARE_GITHUB_TOKEN") else {
        return Ok(None);
    };
    let mut value = header::HeaderValue::from_str(&format!("Bearer {token}"))?;
    value.set_sensitive(true);
    let mut headers = header::HeaderMap::new();
    headers.insert(header::AUTHORIZATION, value);
    let client = Client::builder()
        .user_agent("nyanpasu-manifest-prepare")
        .timeout(Duration::from_secs(120))
        .redirect(redirect::Policy::none())
        .default_headers(headers)
        .build()?;
    Ok(Some(client))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let platform: SupportedPlatform = serde_json::from_value(args.platform.clone().into())?;
    if args.probe {
        ensure!(
            platform == CoreCatalog::native_platform()?,
            "cannot run a foreign core"
        );
    }
    let client = Client::builder()
        .user_agent("nyanpasu-manifest-prepare")
        .timeout(Duration::from_secs(120))
        .build()?;
    let github_api = github_api_client()?;
    let catalog = CoreCatalog::refresh(&client, &args.cache, platform).await?;
    let policy: CorePolicy = serde_json::from_slice(POLICY_BYTES)?;
    for asset in &args.asset {
        let (id, path) = asset.split_once('=').context("expected ID=PATH")?;
        let (plan, slot) = if let Ok(slot) = id.parse::<ClashCore>() {
            let plan = catalog
                .plan_core(&client, slot, None, &policy, None, None)
                .await?;
            (plan, Some(slot))
        } else {
            let data: Geodata = id.parse()?;
            (
                catalog
                    .plan_geodata(&client, data, github_api.as_ref())
                    .await?,
                None,
            )
        };
        prepare(&client, &catalog, plan, &args, id, Path::new(path), slot)
            .await
            .with_context(|| format!("preparing {id}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_requires_bound_metadata_and_current_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("binary");
        let stamp = dir.path().join("stamp");
        fs::write(&output, b"program").unwrap();
        let mut expected = Stamp {
            manifest_sha256: "catalog".into(),
            platform: "linux-amd64".into(),
            resource: "mihomo".into(),
            tags: vec!["channel:stable".into()],
            version: "v1.19.35".into(),
            checksum: "digest".into(),
            output_sha256: String::new(),
            archive_sha256: None,
        };
        assert!(!hit(&output, &stamp, &expected));
        expected.output_sha256 = digest(&output).unwrap();
        fs::write(&stamp, serde_json::to_vec(&expected).unwrap()).unwrap();
        expected.output_sha256.clear();
        assert!(hit(&output, &stamp, &expected));
        expected.archive_sha256 = Some("different archive".into());
        assert!(!hit(&output, &stamp, &expected));
        expected.archive_sha256 = None;
        expected.tags.push("cpu:x86-64-v3".into());
        assert!(!hit(&output, &stamp, &expected));
        expected.tags.pop();
        fs::write(&output, b"replacement").unwrap();
        assert!(!hit(&output, &stamp, &expected));
    }
}
