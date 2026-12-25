//! Plan downloads from the verified catalog, keeping the signed evidence attached.

use std::{collections::BTreeSet, path::Path, process::Stdio, sync::Arc, time::Duration};

use manifest_core::{
    ChecksumKind, DownloadOptions, DownloadPlan, ResolvedChecksum, SelectedArtifact, VerifyPolicy,
    VersionOptions,
};
use manifest_parser::{Limits, ParseError};
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::core_compat::{BinarySha256, CoreIdentity, CorePolicy};
use reqwest::Client;
use semver::Version;
use snafu::{ResultExt as _, Snafu};
use tokio::io::{AsyncRead, AsyncReadExt as _};

use super::{CoreCatalog, Geodata, SignedCatalog, SlotUnavailable, TransferError, archive, http};

async fn probe_output(stream: impl AsyncRead + Unpin) -> std::io::Result<Vec<u8>> {
    const LIMIT: usize = 16 * 1024;
    let mut bytes = Vec::new();
    stream
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .await?;
    if bytes.len() > LIMIT {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "core version output exceeds 16 KiB",
        ));
    }
    Ok(bytes)
}

#[tokio::test]
async fn probe_rejects_overflow_before_the_writer_closes() {
    let (mut writer, reader) = tokio::io::duplex(32 * 1024);
    tokio::io::AsyncWriteExt::write_all(&mut writer, &[1; 16 * 1024 + 1])
        .await
        .unwrap();
    assert_eq!(
        probe_output(reader).await.unwrap_err().kind(),
        std::io::ErrorKind::InvalidData
    );
}

/// Planning failures preserve the structured upstream diagnostics.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub(super)))]
pub enum PlanError {
    /// No exact variant can be used.
    Slot { source: SlotUnavailable },
    /// No common release or verified alpha build.
    NoCommonRelease,
    /// Manifest selection or rendering failed.
    Resolve { source: manifest_core::ResolveError },
    /// A rolling version parser rejected its response.
    Version {
        source: manifest_core::FinishVersionError,
    },
    /// Failed to read the metadata response.
    Transfer { source: TransferError },
    /// A remote digest could not be parsed.
    Checksum { source: ParseError },
    /// No digest is available.
    MissingChecksum,
    /// Digest type or source violates the installation policy.
    Policy { source: manifest_core::VerifyError },
}

/// A single artifact and the exact evidence used to choose it.
#[derive(Debug)]
pub struct ArtifactPlan {
    pub(super) download: DownloadPlan,
    pub(super) checksum: ResolvedChecksum,
    pair: Arc<SignedCatalog>,
}

impl ArtifactPlan {
    pub(crate) fn artifact(&self) -> &str {
        self.download.artifact()
    }

    /// Immutable proof for service ingestion during the install transaction.
    #[must_use]
    pub fn evidence(&self) -> Arc<SignedCatalog> {
        Arc::clone(&self.pair)
    }

    /// Check the staged program's version on its native host after archive verification.
    pub async fn probe(
        &self,
        slot: ClashCore,
        source: &Path,
        digest: BinarySha256,
    ) -> anyhow::Result<CoreIdentity> {
        let argument = nyanpasu_contracts::core_compat::version_flag(slot);
        let mut command = tokio::process::Command::new(source);
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command
            .arg(argument)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let stdout = child.stdout.take().expect("probe stdout was piped");
        let stderr = child.stderr.take().expect("probe stderr was piped");
        let (status, stdout, _) = tokio::time::timeout(Duration::from_secs(10), async {
            tokio::try_join!(child.wait(), probe_output(stdout), probe_output(stderr))
        })
        .await??;
        anyhow::ensure!(status.success(), "core version probe failed");
        Ok(CoreIdentity::from_banner(
            slot,
            digest,
            std::str::from_utf8(&stdout)?,
            Some(self.version()),
        )?)
    }

    /// Original tag, including any upstream release prefix.
    #[must_use]
    pub fn version(&self) -> &str {
        self.download.version()
    }

    /// Expected archive digest, including the algorithm.
    #[must_use]
    pub fn checksum(&self) -> &str {
        self.checksum.checksum().as_str()
    }

    /// Only static digests are covered by the resource signature.
    #[must_use]
    pub fn anchored(&self) -> bool {
        self.checksum.kind() == ChecksumKind::Authoritative
    }

    /// Stream the artifact into a new staging path, verifying its declared digest.
    pub async fn download(
        &self,
        client: &Client,
        path: &Path,
        progress: impl FnMut(u64, Option<u64>),
    ) -> Result<(), TransferError> {
        archive::download(self, client, path, progress).await
    }

    /// Extract the only authorized program into a new file. Blocking I/O.
    pub fn extract(&self, archive: &Path, output: &Path) -> Result<(), TransferError> {
        archive::extract(&self.download, archive, output)
    }
}

impl CoreCatalog {
    /// Resolve an installed channel against the intersection of current and target rules.
    pub async fn plan_core(
        &self,
        client: &Client,
        slot: ClashCore,
        tags: Option<&BTreeSet<String>>,
        current: &CorePolicy,
        target: Option<&CorePolicy>,
        installed: Option<&CoreIdentity>,
    ) -> Result<ArtifactPlan, PlanError> {
        self.plan_slot(client, slot, tags, &[Some(current), target], installed)
            .await
    }

    /// Apply production rules to bundled programs except unapproved alpha samples.
    #[cfg(feature = "prepare-cli")]
    pub async fn plan_bundle(
        &self,
        client: &Client,
        slot: ClashCore,
        current: &CorePolicy,
    ) -> Result<ArtifactPlan, PlanError> {
        if current.needs_sample(slot) {
            self.plan_sample(client, slot).await
        } else {
            self.plan_core(client, slot, None, current, None, None)
                .await
        }
    }

    /// Prepare a base build for compatibility testing. This grants no launch permission.
    #[cfg(feature = "prepare-cli")]
    pub async fn plan_sample(
        &self,
        client: &Client,
        slot: ClashCore,
    ) -> Result<ArtifactPlan, PlanError> {
        self.plan_slot(client, slot, None, &[], None).await
    }

    async fn plan_slot(
        &self,
        client: &Client,
        slot: ClashCore,
        tags: Option<&BTreeSet<String>>,
        policies: &[Option<&CorePolicy>],
        installed: Option<&CoreIdentity>,
    ) -> Result<ArtifactPlan, PlanError> {
        let variant = self.resolve(slot, tags).context(SlotSnafu)?;
        let resource = slot.resource_id();
        let selected = self.select(&resource, Some(&variant.id))?;
        self.plan(
            client,
            &selected,
            |version| {
                installed.is_none_or(|id| id.allows_replacement(slot, version))
                    && policies
                        .iter()
                        .flatten()
                        .all(|policy| policy.check_tag(slot, version).is_ok())
            },
            slot.is_alpha(),
        )
        .await
    }

    /// Plan the platform's default geodata variant, accepting live SHA-2 results.
    pub async fn plan_geodata(
        &self,
        client: &Client,
        data: Geodata,
    ) -> Result<ArtifactPlan, PlanError> {
        let resource: &'static str = data.into();
        let selected = self.select(resource, None)?;
        self.plan(client, &selected, |_| true, true).await
    }

    async fn plan(
        &self,
        client: &Client,
        selected: &SelectedArtifact<'_>,
        allowed: impl Fn(&str) -> bool,
        allow_parsed: bool,
    ) -> Result<ArtifactPlan, PlanError> {
        let limits = Limits::default();
        let policy = VerifyPolicy {
            allow_parsed,
            allow_snapshot: false,
        };
        // Let manifest-core check registry support for every request. In particular
        // the release mirror cannot be used for clash-rs API requests.
        let version = manifest_core::plan_version(
            selected,
            VersionOptions {
                mirror: Some("nyanpasu"),
                ..Default::default()
            },
            &limits,
        )
        .or_else(|_| manifest_core::plan_version(selected, VersionOptions::default(), &limits))
        .context(ResolveSnafu)?;
        if let Some(remote) = version.remote() {
            let mut parts = Vec::new();
            for part in remote.parts() {
                parts.push(
                    http::parser_input(client, part.request(), &limits)
                        .await
                        .context(TransferSnafu)?,
                );
            }
            let responses = parts
                .iter()
                .map(http::ParserInput::response)
                .collect::<Vec<_>>();
            let tag = manifest_core::finish_version(remote, &responses).context(VersionSnafu)?;
            if !allowed(tag.as_ref()) {
                return NoCommonReleaseSnafu.fail();
            }
            let download = Self::render(selected, tag.as_ref())?;
            let checksum = download
                .checksum_request()
                .ok_or(PlanError::MissingChecksum)?;
            let input = http::parser_input(client, checksum.request(), &limits)
                .await
                .context(TransferSnafu)?;
            let checksum = manifest_core::finish_checksum(checksum, &input.response())
                .context(ChecksumSnafu)?;
            return self.bind(download, checksum, &policy);
        }

        self.static_plan(selected, version.releases(), allowed)
    }

    fn render(selected: &SelectedArtifact<'_>, tag: &str) -> Result<DownloadPlan, PlanError> {
        let limits = Limits::default();
        let options = DownloadOptions {
            version: Some(tag),
            ..Default::default()
        };
        manifest_core::plan_download(
            selected,
            DownloadOptions {
                mirror: Some("nyanpasu"),
                ..options
            },
            &limits,
        )
        .or_else(|_| manifest_core::plan_download(selected, options, &limits))
        .context(ResolveSnafu)
    }

    pub(super) fn static_plan(
        &self,
        selected: &SelectedArtifact<'_>,
        releases: &[manifest_metadata::ResourceStaticReleaseTemplate],
        allowed: impl Fn(&str) -> bool,
    ) -> Result<ArtifactPlan, PlanError> {
        let policy = VerifyPolicy {
            allow_parsed: false,
            allow_snapshot: false,
        };
        let mut releases = releases
            .iter()
            .filter_map(|release| {
                let tag = release.version.as_str();
                let parsed = Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
                (parsed.pre.is_empty() && allowed(tag)).then_some((parsed, tag))
            })
            .collect::<Vec<_>>();
        releases.sort_by(|a, b| b.0.cmp_precedence(&a.0));
        for (_, tag) in releases {
            let download = Self::render(selected, tag)?;
            let Some(checksum) = download.checksum().cloned() else {
                continue;
            };
            if let Ok(plan) = self.bind(download, checksum, &policy) {
                return Ok(plan);
            }
        }
        NoCommonReleaseSnafu.fail()
    }

    fn bind(
        &self,
        download: DownloadPlan,
        checksum: ResolvedChecksum,
        policy: &VerifyPolicy,
    ) -> Result<ArtifactPlan, PlanError> {
        manifest_core::check_policy(checksum.kind(), policy).context(PolicySnafu)?;
        manifest_core::check_algorithm(checksum.checksum().algorithm()).context(PolicySnafu)?;
        Ok(ArtifactPlan {
            download,
            checksum,
            pair: self.pair.clone(),
        })
    }
}
