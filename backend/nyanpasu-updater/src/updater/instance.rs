use std::{
    ffi::OsStr,
    io::Read,
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use anyhow::Context as _;
use async_trait::async_trait;
use nyanpasu_contracts::core_compat::{
    BinarySha256, CorePolicy, CoreProvenance, InstalledCoreRecord, POLICY_BYTES,
};
use serde::Serialize;
use specta::Type;
#[cfg(target_family = "unix")]
use std::os::unix::fs::PermissionsExt;
use tempfile::TempDir;
use tokio_util::sync::CancellationToken;

use super::{
    CoreSelection,
    artifact::{PreparedCoreBinary, PreparedCoreCompanion},
    geodata,
    ports::{UpdaterBackend, UpdaterProgress},
};
use crate::{
    download::{DownloadProgressSummary, DownloadStatus, DownloaderState},
    space,
};
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::{bundle_metadata::BundleMetadata, net::SelfProxyPortSource};
use nyanpasu_paths::PathResolver;

#[derive(Debug, Clone, Serialize, Default, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum UpdaterState {
    #[default]
    Idle,
    Downloading,
    Decompressing,
    Replacing,
    Restarting,
    Done,
    Failed(String),
}

#[derive(Debug, Clone, Serialize, Type)]
pub struct UpdaterSummary {
    pub id: usize,
    pub state: UpdaterState,
    pub downloader: DownloadStatus,
}

/// Safe core updater state without raw failure strings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum UpdaterProgressState {
    Idle,
    Downloading,
    Decompressing,
    Replacing,
    Restarting,
    Done,
    Failed,
}

impl From<&UpdaterState> for UpdaterProgressState {
    fn from(state: &UpdaterState) -> Self {
        match state {
            UpdaterState::Idle => Self::Idle,
            UpdaterState::Downloading => Self::Downloading,
            UpdaterState::Decompressing => Self::Decompressing,
            UpdaterState::Replacing => Self::Replacing,
            UpdaterState::Restarting => Self::Restarting,
            UpdaterState::Done => Self::Done,
            UpdaterState::Failed(_) => Self::Failed,
        }
    }
}

/// Safe core updater progress snapshot for callers without `Scope::SensitiveRead`.
#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize, Type)]
pub struct UpdaterProgressSummary {
    pub id: usize,
    pub state: UpdaterProgressState,
    pub downloader: DownloadProgressSummary,
}

impl From<&UpdaterSummary> for UpdaterProgressSummary {
    fn from(summary: &UpdaterSummary) -> Self {
        let UpdaterSummary {
            id,
            state,
            downloader,
        } = summary;
        Self {
            id: *id,
            state: state.into(),
            downloader: downloader.into(),
        }
    }
}

/// Prepares core artifacts using the session proxy source and bundle metadata.
pub struct HttpUpdaterBackend {
    proxy_port: Arc<dyn SelfProxyPortSource>,
    /// Resolves where the agent skills a core archive ships go.
    paths: PathResolver,
    bundle_metadata: BundleMetadata,
    /// A host without bundled resources, such as a router.
    unbundled: bool,
}

impl HttpUpdaterBackend {
    pub fn new(
        paths: PathResolver,
        proxy_port: Arc<dyn SelfProxyPortSource>,
        bundle_metadata: BundleMetadata,
    ) -> Self {
        Self {
            proxy_port,
            paths,
            bundle_metadata,
            unbundled: false,
        }
    }

    /// For a host whose package brings no geo databases and which has little flash: a core
    /// download also fetches the databases that are missing, and leaves out the agent skills.
    #[must_use]
    pub fn unbundled(mut self) -> Self {
        self.unbundled = true;
        self
    }

    fn http_client(&self) -> anyhow::Result<reqwest::Client> {
        let mut builder = reqwest::Client::builder()
            .user_agent(format!(
                "clash-nyanpasu/{}",
                self.bundle_metadata.package_version
            ))
            .timeout(Duration::from_secs(120));
        if let Some(port) = self.proxy_port.mixed_port() {
            builder = builder.proxy(reqwest::Proxy::all(format!("http://127.0.0.1:{port}"))?);
        }
        Ok(builder.build()?)
    }
}

#[async_trait]
impl UpdaterBackend for HttpUpdaterBackend {
    async fn refresh(&self) -> anyhow::Result<()> {
        let cache = self.paths.cache_dir().join("manifest/catalog.json");
        crate::catalog::CoreCatalog::refresh(
            &self.http_client()?,
            cache.as_std_path(),
            crate::catalog::CoreCatalog::native_platform()?,
        )
        .await?;
        Ok(())
    }

    async fn prepare(
        &self,
        core_type: ClashCore,
        selection: CoreSelection,
        progress: UpdaterProgress,
        shutdown: &CancellationToken,
    ) -> anyhow::Result<PreparedCoreBinary> {
        let client = self.http_client()?;
        let cache = self.paths.cache_dir().join("manifest/catalog.json");
        let policy: CorePolicy = serde_json::from_slice(POLICY_BYTES)?;
        let (catalog, plan) = tokio::select! {
            result = async {
                let platform = crate::catalog::CoreCatalog::native_platform()?;
                let catalog = crate::catalog::CoreCatalog::refresh(&client, cache.as_std_path(), platform).await?;
                let plan = catalog.plan_core(
                    &client, core_type, selection.tags.as_ref(), &policy,
                    selection.target.as_ref(), selection.installed.as_ref(),
                ).await?;
                Ok::<_, anyhow::Error>((catalog, plan))
            } => result?,
            () = shutdown.cancelled() => anyhow::bail!("updater shut down"),
        };
        let staging = Arc::new(if self.unbundled {
            // OpenWrt sets TMPDIR to the RAM-backed cache to avoid staging on flash.
            TempDir::new()?
        } else {
            let parent = self.paths.core_bin_dir().join(".staging");
            tokio::fs::create_dir_all(&parent).await?;
            TempDir::new_in(&parent)?
        });
        let archive = staging.path().join("archive");
        let started = Instant::now();
        let mut last = None;
        let report = |downloaded, total: Option<u64>| {
            if last.is_some_and(|at: Instant| at.elapsed() < Duration::from_millis(250))
                && total != Some(downloaded)
            {
                return;
            }
            last = Some(Instant::now());
            progress.report(
                UpdaterState::Downloading,
                Some(DownloadStatus {
                    state: DownloaderState::Downloading,
                    downloaded,
                    total: total.unwrap_or_default(),
                    speed: downloaded as f64 / started.elapsed().as_secs_f64().max(0.001),
                }),
            );
        };
        tokio::select! {
            result = plan.download(&client, &archive,report) => result?,
            () = shutdown.cancelled() => anyhow::bail!("updater shut down"),
        }
        progress.report(UpdaterState::Decompressing, None);
        let source = staging.path().join(format!(
            "{}{}",
            core_type.binary_name(),
            std::env::consts::EXE_SUFFIX
        ));
        let destination = self
            .paths
            .core_data_dir(core_type.binary_name())
            .into_std_path_buf();
        let unbundled = self.unbundled;
        let (staging, source, digest, companion, plan) = tokio::task::spawn_blocking(move || {
            // The archive is already staged. Leave room to extract and publish it.
            let size = std::fs::metadata(&archive)?.len();
            space::require(staging.path(), size.saturating_mul(3))?;
            plan.extract(&archive, &source)?;
            let digest = BinarySha256::read(std::fs::File::open(&source)?)?;
            let skills = core_type.agent_skills();
            let companion = if skills.is_empty() || unbundled {
                None
            } else {
                stage_companion(&archive, plan.artifact(), skills, destination).unwrap_or_else(
                    |error| {
                        tracing::warn!(%error, core=%core_type,"could not stage companion files");
                        None
                    },
                )
            };
            Ok::<_, anyhow::Error>((staging, source, digest, companion, plan))
        })
        .await
        .map_err(nyanpasu_owner_support::blocking::resume_panic)??;
        let identity = tokio::select! {
            identity = plan.probe(core_type,&source,digest) => identity?,
            () = shutdown.cancelled() => anyhow::bail!("updater shut down"),
        };
        if self.unbundled {
            let core_size = tokio::fs::metadata(&source).await?.len();
            progress.report(UpdaterState::Downloading, None);
            let directory = self.paths.geodata_dir();
            tokio::select! {
                () = geodata::fetch_missing(
                    &client,
                    &catalog,
                    directory.as_std_path(),
                    core_size,
                ) => {}
                () = shutdown.cancelled() => anyhow::bail!("updater shut down"),
            }
        }
        let record = InstalledCoreRecord {
            identity,
            provenance: CoreProvenance::Manifest {
                tags: selection
                    .tags
                    .unwrap_or_else(|| catalog.default_tags(core_type)),
                anchored: plan.anchored(),
            },
        };
        if !self.unbundled && plan.anchored() {
            tokio::fs::write(
                staging.path().join("catalog.json"),
                serde_json::to_vec(plan.evidence().as_ref())?,
            )
            .await?;
        }
        progress.report(UpdaterState::Replacing, None);
        Ok(PreparedCoreBinary {
            evidence: Some(plan.evidence()),
            target: core_type,
            source,
            record,
            staging,
            progress: Arc::new(progress),
            companion,
        })
    }
}

/// Where `path`, a file in a core release archive, belongs among the core's
/// agent skills: one of the `skills` executables, or a file of one of their
/// folders under `skills/`. The archive's top-level directory is dropped, and
/// so is every other file.
fn companion_member(path: &Path, skills: &[&str]) -> Option<PathBuf> {
    let names = path
        .components()
        .map(|component| match component {
            Component::Normal(name) => Some(name),
            _ => None,
        })
        .collect::<Option<Vec<_>>>()?;
    for skill in skills {
        let folder = [OsStr::new("skills"), OsStr::new(skill)];
        if let Some(start) = names.windows(2).position(|pair| pair == folder) {
            return (names.len() > start + 2).then(|| names[start..].iter().collect());
        }
    }
    let file = names.last()?.to_str()?;
    skills
        .iter()
        .any(|skill| file == format!("{skill}{}", std::env::consts::EXE_SUFFIX))
        .then(|| PathBuf::from(file))
}

/// Extracts the agent `skills` and their executables from a core release archive
/// into `destination`. Returns whether the archive has all of them: releases
/// before the skills ship the core alone.
fn extract_companion(
    archive_path: &Path,
    artifact: &str,
    skills: &[&str],
    destination: &Path,
) -> anyhow::Result<bool> {
    let mut found = Vec::new();
    let mut remaining = 64 * 1024 * 1024;
    let mut extract = |path: &Path, contents: &mut dyn Read| -> anyhow::Result<()> {
        let Some(member) = companion_member(path, skills) else {
            return Ok(());
        };
        let target = destination.join(&member);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let size = std::io::copy(
            &mut contents.take(remaining + 1),
            &mut std::fs::File::create_new(&target)?,
        )?;
        remaining = remaining
            .checked_sub(size)
            .context("oversized companion files")?;
        #[cfg(target_family = "unix")]
        if !member.starts_with("skills") {
            std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755))?;
        }
        found.push(member);
        Ok(())
    };
    let source = std::fs::File::open(archive_path)?;
    if artifact.ends_with(".tar.gz") {
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(source));
        for entry in archive.entries()? {
            let mut entry = entry?;
            if entry.header().entry_type().is_file() {
                let path = entry.path()?.into_owned();
                extract(&path, &mut entry)?;
            }
        }
    } else if artifact.ends_with(".zip") {
        let mut archive = zip::ZipArchive::new(source)?;
        for index in 0..archive.len() {
            let mut file = archive.by_index(index)?;
            if let Some(path) = file.enclosed_name().filter(|_| file.is_file()) {
                extract(&path, &mut file)?;
            }
        }
    }
    Ok(skills.iter().all(|skill| {
        found.contains(&PathBuf::from(format!(
            "{skill}{}",
            std::env::consts::EXE_SUFFIX
        ))) && found.contains(&Path::new("skills").join(skill).join("SKILL.md"))
    }))
}

/// Stages the agent `skills` of a core release archive beside `destination`, for
/// the installer to publish there. An archive without them stages nothing, which
/// leaves the installed ones in place.
fn stage_companion(
    archive_path: &Path,
    artifact: &str,
    skills: &[&str],
    destination: PathBuf,
) -> anyhow::Result<Option<PreparedCoreCompanion>> {
    let (parent, name) = destination
        .parent()
        .zip(destination.file_name())
        .ok_or_else(|| anyhow::anyhow!("the core data directory has no parent"))?;
    std::fs::create_dir_all(parent)?;
    let mut prefix = name.to_os_string();
    prefix.push(".staging-");
    let companion = PreparedCoreCompanion {
        staging: Arc::new(
            tempfile::Builder::new()
                .prefix(&prefix)
                .tempdir_in(parent)?,
        ),
        destination,
    };
    let complete = extract_companion(archive_path, artifact, skills, &companion.staged())?;
    Ok(complete.then_some(companion))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    struct ProxyPort(std::sync::atomic::AtomicU16);

    fn test_paths(dir: &TempDir) -> PathResolver {
        let root = camino::Utf8PathBuf::from_path_buf(dir.path().to_path_buf()).unwrap();
        PathResolver::with_base_dirs(root.join("config"), root.join("data"))
    }

    impl SelfProxyPortSource for ProxyPort {
        fn mixed_port(&self) -> Option<u16> {
            Some(self.0.load(std::sync::atomic::Ordering::SeqCst))
        }
    }

    async fn proxy_reply(listener: &tokio::net::TcpListener, body: &str) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut request = Vec::new();
        loop {
            let mut buffer = [0; 1024];
            let read = socket.read(&mut buffer).await.unwrap();
            assert_ne!(read, 0);
            request.extend_from_slice(&buffer[..read]);
            if request.windows(4).any(|window| window == b"\r\n\r\n") {
                break;
            }
        }
        assert!(
            String::from_utf8(request)
                .unwrap()
                .starts_with("GET http://updater.invalid/artifact HTTP/1.1")
        );
        socket
            .write_all(
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .as_bytes(),
            )
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn new_http_operation_uses_latest_actual_proxy_port() {
        let first = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let second = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = Arc::new(ProxyPort(std::sync::atomic::AtomicU16::new(
            first.local_addr().unwrap().port(),
        )));
        let dir = TempDir::new().unwrap();
        let backend = HttpUpdaterBackend::new(
            test_paths(&dir),
            port.clone(),
            nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA,
        );
        for (listener, expected) in [(&first, "first core"), (&second, "restarted core")] {
            port.0.store(
                listener.local_addr().unwrap().port(),
                std::sync::atomic::Ordering::SeqCst,
            );
            let client = backend.http_client().unwrap();
            let (response, ()) = tokio::time::timeout(Duration::from_secs(5), async {
                tokio::join!(
                    async {
                        client
                            .get("http://updater.invalid/artifact")
                            .send()
                            .await
                            .unwrap()
                            .text()
                            .await
                            .unwrap()
                    },
                    proxy_reply(listener, expected),
                )
            })
            .await
            .unwrap();
            assert_eq!(response, expected);
        }
    }

    /// A mirror that answers the download's HEAD probes, unless `stall_probe`,
    /// and then stalls: it reports the stalled request and never finishes it.
    async fn stalling_mirror(
        listener: tokio::net::TcpListener,
        stall_probe: bool,
        stalled: tokio::sync::mpsc::UnboundedSender<()>,
    ) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let stalled = stalled.clone();
            tokio::spawn(async move {
                loop {
                    let mut request = Vec::new();
                    while !request.windows(4).any(|window| window == b"\r\n\r\n") {
                        let mut buffer = [0; 1024];
                        match socket.read(&mut buffer).await {
                            Ok(0) | Err(_) => return,
                            Ok(read) => request.extend_from_slice(&buffer[..read]),
                        }
                    }
                    let head = b"HTTP/1.1 200 OK\r\nContent-Length: 1024\r\n\r\n";
                    let probe = request.starts_with(b"HEAD ");
                    if probe && !stall_probe {
                        if socket.write_all(head).await.is_err() {
                            return;
                        }
                        continue;
                    }
                    if !probe {
                        let _ = socket.write_all(head).await;
                        let _ = socket.write_all(b"partial").await;
                    }
                    let _ = stalled.send(());
                    std::future::pending::<()>().await;
                }
            });
        }
    }

    /// Prepares against a mirror that stalls, cancels the token once it has
    /// stalled, and returns the preparation's error.
    async fn prepare_cancelled_at_the_stall(stall_probe: bool) -> anyhow::Error {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = Arc::new(ProxyPort(std::sync::atomic::AtomicU16::new(
            listener.local_addr().unwrap().port(),
        )));
        let (stalled, mut stall) = tokio::sync::mpsc::unbounded_channel();
        let mirror = tokio::spawn(stalling_mirror(listener, stall_probe, stalled));
        let dir = TempDir::new().unwrap();
        let backend = HttpUpdaterBackend::new(
            test_paths(&dir),
            port,
            nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA,
        );
        let token = CancellationToken::new();
        let prepare = tokio::spawn({
            let token = token.clone();
            async move {
                backend
                    .prepare(
                        ClashCore::Mihomo,
                        CoreSelection::default(),
                        UpdaterProgress::new(|_, _| {}),
                        &token,
                    )
                    .await
            }
        });
        tokio::time::timeout(Duration::from_secs(5), stall.recv())
            .await
            .unwrap()
            .unwrap();

        token.cancel();
        let error = tokio::time::timeout(Duration::from_secs(5), prepare)
            .await
            .expect("the token ends the download")
            .unwrap()
            .err()
            .unwrap();
        mirror.abort();
        error
    }

    #[tokio::test]
    async fn the_shutdown_ends_a_download_whose_body_never_finishes() {
        let error = prepare_cancelled_at_the_stall(false).await;
        assert_eq!(error.to_string(), "updater shut down");
    }

    #[tokio::test]
    async fn the_shutdown_ends_a_download_whose_probe_never_returns() {
        let error = prepare_cancelled_at_the_stall(true).await;
        assert_eq!(error.to_string(), "updater shut down");
    }

    fn write_tar_gz(path: &Path, files: &[(&str, &[u8])]) {
        let encoder = flate2::write::GzEncoder::new(
            std::fs::File::create(path).unwrap(),
            flate2::Compression::default(),
        );
        let mut archive = tar::Builder::new(encoder);
        for (name, contents) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(contents.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            archive.append_data(&mut header, name, *contents).unwrap();
        }
        archive.into_inner().unwrap().finish().unwrap();
    }

    const MEOW_SKILLS: &[&str] = &["meow-cli"];

    #[test]
    fn companion_members_keep_the_archive_layout_without_its_top_directory() {
        let executable = format!("meow-cli{}", std::env::consts::EXE_SUFFIX);
        let member = |path: &str| companion_member(Path::new(path), MEOW_SKILLS);

        assert_eq!(
            member(&format!("meow-alpha-8793af9/{executable}")),
            Some(PathBuf::from(&executable))
        );
        assert_eq!(
            member("meow-alpha-8793af9/skills/meow-cli/SKILL.md"),
            Some(PathBuf::from("skills/meow-cli/SKILL.md"))
        );
        assert_eq!(
            member("meow-alpha-8793af9/skills/meow-cli/references/api.md"),
            Some(PathBuf::from("skills/meow-cli/references/api.md"))
        );
        for other in [
            "meow-alpha-8793af9/meow",
            "meow-alpha-8793af9/README.md",
            "meow-alpha-8793af9/skills/other/SKILL.md",
            "meow-alpha-8793af9/skills/meow-cli",
            "../skills/meow-cli/SKILL.md",
        ] {
            assert_eq!(member(other), None, "{other}");
        }
    }

    #[test]
    fn staging_leaves_the_installed_companion_untouched() {
        let dir = TempDir::new().unwrap();
        let executable = format!("meow-cli{}", std::env::consts::EXE_SUFFIX);
        let archive = dir.path().join("meow.tar.gz");
        write_tar_gz(
            &archive,
            &[
                ("meow-alpha/meow", b"meow executable"),
                (&format!("meow-alpha/{executable}"), b"new meow-cli"),
                ("meow-alpha/skills/meow-cli/SKILL.md", b"new skill"),
            ],
        );
        let destination = dir.path().join("data/cores/meow-alpha");
        std::fs::create_dir_all(destination.join("skills/meow-cli")).unwrap();
        std::fs::write(destination.join("skills/meow-cli/SKILL.md"), "old skill").unwrap();

        let companion = stage_companion(
            &archive,
            "meow-alpha-x.tar.gz",
            MEOW_SKILLS,
            destination.clone(),
        )
        .unwrap()
        .expect("the archive ships meow-cli");

        // The installer publishes it; until then the installed one stays.
        assert_eq!(
            std::fs::read(destination.join("skills/meow-cli/SKILL.md")).unwrap(),
            b"old skill"
        );
        assert_eq!(companion.destination, destination);
        let staged = companion.staged();
        assert_eq!(
            std::fs::read(staged.join(&executable)).unwrap(),
            b"new meow-cli"
        );
        assert_eq!(
            std::fs::read(staged.join("skills/meow-cli/SKILL.md")).unwrap(),
            b"new skill"
        );
        assert!(!staged.join("meow").exists());
        // Beside the destination, so that publishing it is a rename on one file system.
        assert_eq!(companion.staging.path().parent(), destination.parent());
        #[cfg(target_family = "unix")]
        assert_eq!(
            std::fs::metadata(staged.join(&executable))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o755
        );
        // Dropping it, as a failed core installation does, removes the staged files.
        drop(companion);
        assert_eq!(
            std::fs::read_dir(dir.path().join("data/cores"))
                .unwrap()
                .count(),
            1
        );
    }

    #[test]
    fn an_archive_without_the_skills_stages_nothing() {
        let dir = TempDir::new().unwrap();
        let archive = dir.path().join("meow.tar.gz");
        write_tar_gz(&archive, &[("meow-v0.26.1/meow", b"meow executable")]);
        let destination = dir.path().join("data/cores/meow");

        let companion = stage_companion(
            &archive,
            "meow-v0.26.1.tar.gz",
            MEOW_SKILLS,
            destination.clone(),
        )
        .unwrap();

        assert!(companion.is_none());
        assert_eq!(
            std::fs::read_dir(dir.path().join("data/cores"))
                .unwrap()
                .count(),
            0
        );
    }

    #[test]
    fn a_companion_stages_from_a_zip_archive() {
        let dir = TempDir::new().unwrap();
        let executable = format!("meow-cli{}", std::env::consts::EXE_SUFFIX);
        let archive_path = dir.path().join("meow.zip");
        let mut archive = zip::ZipWriter::new(std::fs::File::create(&archive_path).unwrap());
        archive
            .add_directory(
                "meow-alpha/skills/",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        for (name, contents) in [
            (format!("meow-alpha/{executable}"), "meow-cli"),
            ("meow-alpha/skills/meow-cli/SKILL.md".to_owned(), "skill"),
        ] {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(contents.as_bytes()).unwrap();
        }
        archive.finish().unwrap();

        let companion = stage_companion(
            &archive_path,
            "meow-alpha-x.zip",
            MEOW_SKILLS,
            dir.path().join("cores/meow-alpha"),
        )
        .unwrap()
        .expect("the archive ships meow-cli");

        let staged = companion.staged();
        assert_eq!(
            std::fs::read(staged.join(&executable)).unwrap(),
            b"meow-cli"
        );
        assert_eq!(
            std::fs::read(staged.join("skills/meow-cli/SKILL.md")).unwrap(),
            b"skill"
        );
    }
}
