use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
    },
    time::Duration,
};

use anyhow::Result;
use async_trait::async_trait;
use nyanpasu_config::application::{ReleaseChannel, UpdateSource};
use tokio::sync::{Notify, watch};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::*;

struct Events(watch::Sender<Option<AppUpdateSnapshot>>);
impl AppUpdateEventSink for Events {
    fn publish(&self, snapshot: AppUpdateSnapshot) {
        self.0.send_replace(Some(snapshot));
    }
}

#[derive(Default)]
struct MemoryStore(parking_lot::Mutex<AppUpdateCheckState>);

#[async_trait]
impl CheckStore for MemoryStore {
    fn load(&self) -> AppUpdateCheckState {
        self.0.lock().clone()
    }

    async fn save(&self, check: AppUpdateCheckState) -> Result<()> {
        *self.0.lock() = check;
        Ok(())
    }
}

struct FakeBackend {
    check_count: AtomicUsize,
    check_started: Notify,
    hold_check: AtomicBool,
    continue_check: Notify,
    hold_download: bool,
    fallback_progress: bool,
    hold_install: bool,
    fallback_source: Notify,
    continue_fallback: Notify,
    install_started: Notify,
    continue_install: Notify,
    install_finished: Notify,
    download_count: AtomicUsize,
    install_count: AtomicUsize,
    download_started: Notify,
    cancellation_seen: Notify,
    allow_cleanup: Notify,
    busy: AtomicBool,
    incompatible: AtomicBool,
    invalid_policy: AtomicBool,
    fail_next_check: AtomicBool,
    up_to_date: AtomicBool,
    fail_next_download: AtomicBool,
    /// Chunks of `BURST_CHUNK` bytes reported before a held download waits.
    burst_chunks: AtomicU64,
}

const BURST_CHUNK: u64 = 256 * 1024;

#[async_trait]
impl UpgradeGate for FakeBackend {
    async fn admit(
        &self,
        _: &nyanpasu_contracts::core_compat::CorePolicy,
    ) -> Result<tokio::sync::OwnedRwLockWriteGuard<()>, BlockReason> {
        if self.busy.load(Ordering::SeqCst) {
            return Err(BlockReason::Busy);
        }
        if self.incompatible.load(Ordering::SeqCst) {
            return Err(BlockReason::TooOld);
        }
        Ok(Arc::new(tokio::sync::RwLock::new(())).write_owned().await)
    }
}

#[async_trait]
impl AppUpdateBackend for FakeBackend {
    async fn check(
        &self,
        _settings: &AppUpdateSettings,
        cancellation: CancellationToken,
    ) -> Result<Option<PreparedAppUpdate>> {
        self.check_count.fetch_add(1, Ordering::SeqCst);
        self.check_started.notify_one();
        if self.hold_check.swap(false, Ordering::SeqCst) {
            self.continue_check.notified().await;
        }
        if self.fail_next_check.swap(false, Ordering::SeqCst) {
            anyhow::bail!("temporary check network failure")
        }
        if cancellation.is_cancelled() {
            anyhow::bail!("check cancelled")
        }
        if self.up_to_date.load(Ordering::SeqCst) {
            return Ok(None);
        }
        if self.invalid_policy.load(Ordering::SeqCst) {
            return Err(BlockReason::InvalidPolicy.into());
        }
        Ok(Some(PreparedAppUpdate {
            declaration: UpdateDeclaration {
                policy: serde_json::from_slice(nyanpasu_contracts::core_compat::POLICY_BYTES)
                    .unwrap(),
                declaration_sha256: [1; 32].into(),
                package_sha256: [2; 32].into(),
            },
            release: AppUpdateRelease {
                version: "2.1.0".into(),
                date: None,
                body: None,
            },
            identity: "stable|x86_64|2.1.0|signature".into(),
            context: Arc::new(()),
        }))
    }

    async fn download(
        &self,
        _update: PreparedAppUpdate,
        cancellation: CancellationToken,
        progress: Arc<dyn Fn(AppUpdateDownloadProgress) + Send + Sync>,
    ) -> Result<VerifiedAppUpdate> {
        self.download_count.fetch_add(1, Ordering::SeqCst);
        progress(AppUpdateDownloadProgress::Attempt {
            source: UpdateSource::Github,
        });
        if self.hold_download {
            for chunk in 1..=self.burst_chunks.load(Ordering::SeqCst) {
                progress(AppUpdateDownloadProgress::Chunk {
                    downloaded: chunk * BURST_CHUNK,
                    total: None,
                });
            }
            self.download_started.notify_one();
            cancellation.cancelled().await;
            self.cancellation_seen.notify_one();
            self.allow_cleanup.notified().await;
            anyhow::bail!("cancelled after cleanup")
        }
        progress(AppUpdateDownloadProgress::Verifying);
        if self.fallback_progress {
            progress(AppUpdateDownloadProgress::Attempt {
                source: UpdateSource::Nyanpasu,
            });
            self.fallback_source.notify_one();
            self.continue_fallback.notified().await;
            progress(AppUpdateDownloadProgress::Chunk {
                downloaded: 2,
                total: Some(3),
            });
        }
        progress(AppUpdateDownloadProgress::Verifying);
        if self.fail_next_download.swap(false, Ordering::SeqCst) {
            anyhow::bail!("signature verification failed")
        }
        Ok(VerifiedAppUpdate {
            bytes: Arc::new(vec![1, 2, 3]),
            source: UpdateSource::Github,
        })
    }

    async fn install(&self, _update: PreparedAppUpdate, _package: VerifiedAppUpdate) -> Result<()> {
        self.install_count.fetch_add(1, Ordering::SeqCst);
        if self.hold_install {
            self.install_started.notify_one();
            self.continue_install.notified().await;
            self.install_finished.notify_one();
        }
        anyhow::bail!("not used by this test")
    }
}

async fn wait_for_phase(
    client: &AppUpdateClient,
    events: &mut watch::Receiver<Option<AppUpdateSnapshot>>,
    phase: AppUpdatePhase,
) -> AppUpdateSnapshot {
    loop {
        let snapshot = client.state().await.unwrap();
        if snapshot.phase == phase {
            return snapshot;
        }
        events.changed().await.unwrap();
    }
}

async fn wait_for_source(
    client: &AppUpdateClient,
    events: &mut watch::Receiver<Option<AppUpdateSnapshot>>,
    source: UpdateSource,
) -> AppUpdateSnapshot {
    loop {
        let snapshot = client.state().await.unwrap();
        if snapshot.source == Some(source) {
            return snapshot;
        }
        events.changed().await.unwrap();
    }
}

async fn wait_for_snapshot(
    client: &AppUpdateClient,
    events: &mut watch::Receiver<Option<AppUpdateSnapshot>>,
    matches: impl Fn(&AppUpdateSnapshot) -> bool,
) -> AppUpdateSnapshot {
    loop {
        let snapshot = client.state().await.unwrap();
        if matches(&snapshot) {
            return snapshot;
        }
        events.changed().await.unwrap();
    }
}

type TestClient = (
    AppUpdateClient,
    watch::Receiver<Option<AppUpdateSnapshot>>,
    Arc<FakeBackend>,
    CancellationToken,
    TaskTracker,
);

async fn test_client(
    hold_download: bool,
    fallback_progress: bool,
    hold_install: bool,
) -> TestClient {
    client_with(hold_download, fallback_progress, hold_install, |_| {}).await
}

async fn client_with(
    hold_download: bool,
    fallback_progress: bool,
    hold_install: bool,
    configure: impl FnOnce(&mut AppUpdateArgs),
) -> TestClient {
    let (events_tx, events) = watch::channel(None);
    let backend = Arc::new(FakeBackend {
        check_count: AtomicUsize::new(0),
        check_started: Notify::new(),
        hold_check: AtomicBool::new(false),
        continue_check: Notify::new(),
        hold_download,
        fallback_progress,
        hold_install,
        fallback_source: Notify::new(),
        continue_fallback: Notify::new(),
        install_started: Notify::new(),
        continue_install: Notify::new(),
        install_finished: Notify::new(),
        download_count: AtomicUsize::new(0),
        install_count: AtomicUsize::new(0),
        download_started: Notify::new(),
        cancellation_seen: Notify::new(),
        allow_cleanup: Notify::new(),
        busy: AtomicBool::new(false),
        incompatible: AtomicBool::new(false),
        invalid_policy: AtomicBool::new(false),
        fail_next_check: AtomicBool::new(false),
        up_to_date: AtomicBool::new(false),
        fail_next_download: AtomicBool::new(false),
        burst_chunks: AtomicU64::new(0),
    });
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let start = Instant::now();
    let mut args = AppUpdateArgs {
        gate: backend.clone(),
        clock: Arc::new(move || Timestamp::UNIX_EPOCH + start.elapsed()),
        jitter: || MIDPOINT,
        check_store: Arc::new(MemoryStore::default()),
        schedule_auto_checks: true,
        activity: None,
        backend: backend.clone(),
        events: Arc::new(Events(events_tx)),
        settings: AppUpdateSettings {
            channel: ReleaseChannel::Stable,
            sources: vec![UpdateSource::Github],
            auto_check: false,
            auto_download: false,
        },
        supported: true,
        endpoints: Vec::new(),
        bundle_metadata: BundleMetadata {
            is_portable: false,
            is_fixed_webview: false,
            release_channel: ReleaseChannel::Stable,
            sourceforge_project: None,
            ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
        },
        shutdown: shutdown.clone(),
    };
    configure(&mut args);
    let client = AppUpdateClient::spawn(args, &tasks).await.unwrap();
    (client, events, backend, shutdown, tasks)
}

#[tokio::test]
async fn cancellation_ack_is_separate_from_download_cleanup_completion() {
    let (client, mut events, backend, _, _) = test_client(true, false, false).await;
    assert_eq!(
        client.check().await.unwrap().phase,
        AppUpdatePhase::Checking
    );
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;

    assert_eq!(
        client.download().await.unwrap().phase,
        AppUpdatePhase::Downloading
    );
    backend.download_started.notified().await;
    assert_eq!(
        client.state().await.unwrap().phase,
        AppUpdatePhase::Downloading
    );

    assert_eq!(
        {
            assert!(client.cancel_run(1).await.is_err());
            client.cancel_run(2).await.unwrap().phase
        },
        AppUpdatePhase::Cancelling
    );
    backend.cancellation_seen.notified().await;
    assert_eq!(
        client.state().await.unwrap().phase,
        AppUpdatePhase::Cancelling
    );

    backend.allow_cleanup.notify_one();
    let cancelled = wait_for_phase(&client, &mut events, AppUpdatePhase::Cancelled).await;
    assert_eq!(cancelled.release.unwrap().version, "2.1.0");
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn manual_download_installs_after_verification_without_another_request() {
    let (client, mut events, backend, _, _) = test_client(false, true, true).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();

    backend.fallback_source.notified().await;
    wait_for_source(&client, &mut events, UpdateSource::Nyanpasu).await;
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
    backend.continue_fallback.notify_one();
    backend.install_started.notified().await;
    assert_eq!(
        client.state().await.unwrap().phase,
        AppUpdatePhase::Installing
    );
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);

    backend.continue_install.notify_one();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.error.as_deref(), Some("not used by this test"));
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn silent_download_waits_for_an_explicit_install_request() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.configure(AppUpdateSettings {
        channel: ReleaseChannel::Stable,
        sources: vec![UpdateSource::Github],
        auto_check: true,
        auto_download: true,
    });
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.downloaded, 3);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);

    client.install().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);

    // A manual download request racing a completed silent download reuses the package.
    client.download().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn failed_verification_does_not_install_but_manual_retry_does() {
    let (client, mut events, backend, _, _) = test_client(false, false, true).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    backend.fail_next_download.store(true, Ordering::SeqCst);
    client.download().await.unwrap();
    let failed = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(
        failed.error.as_deref(),
        Some("signature verification failed")
    );
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);

    client.download().await.unwrap();
    backend.install_started.notified().await;
    assert_eq!(
        client.state().await.unwrap().phase,
        AppUpdatePhase::Installing
    );
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 2);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);
    backend.continue_install.notify_one();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
}

#[tokio::test]
async fn targeted_retry_cannot_install_or_cancel_a_newer_download() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    backend.fail_next_download.store(true, Ordering::SeqCst);
    client.download().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert!(client.retry_run(1).await.is_err());
    assert_eq!(
        client.retry_run(2).await.unwrap().phase,
        AppUpdatePhase::Downloading
    );
    assert!(client.cancel_run(2).await.is_err());
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert!(client.retry_run(2).await.is_err());
    assert!(client.retry_run(3).await.is_err());
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 2);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn manual_cancel_suppresses_automatic_redownload_of_the_same_release() {
    let (client, mut events, backend, _, _) = test_client(true, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    backend.download_started.notified().await;
    client.cancel_download().await.unwrap();
    backend.cancellation_seen.notified().await;
    backend.allow_cleanup.notify_one();
    let cancelled = wait_for_phase(&client, &mut events, AppUpdatePhase::Cancelled).await;

    client.configure(AppUpdateSettings {
        channel: ReleaseChannel::Stable,
        sources: vec![UpdateSource::Github],
        auto_check: true,
        auto_download: true,
    });
    let rechecked = wait_for_snapshot(&client, &mut events, |snapshot| {
        snapshot.last_checked_at != cancelled.last_checked_at
    })
    .await;
    assert_eq!(rechecked.phase, AppUpdatePhase::Cancelled);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn changing_channel_during_download_cancels_stale_result_then_checks_new_settings() {
    let (client, mut events, backend, _, _) = test_client(true, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    backend.download_started.notified().await;

    client.configure(AppUpdateSettings {
        channel: ReleaseChannel::Beta,
        sources: vec![UpdateSource::Github],
        auto_check: true,
        auto_download: false,
    });
    backend.cancellation_seen.notified().await;
    backend.allow_cleanup.notify_one();
    let checked = wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(checked.phase, AppUpdatePhase::Available);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn checking_the_same_release_keeps_the_verified_package() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.downloaded, 3);

    client.check().await.unwrap();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.downloaded, 3);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn the_installer_rechecks_a_slot_changed_during_download() {
    let (client, mut events, backend, _, _) = test_client(false, true, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    backend.fallback_source.notified().await;
    backend.incompatible.store(true, Ordering::SeqCst);
    backend.continue_fallback.notify_one();
    let blocked = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(blocked.core_compatibility, Some(BlockReason::TooOld));
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
    backend.incompatible.store(false, Ordering::SeqCst);
    client.download().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn busy_does_not_cancel_automatic_download_of_the_retained_offer() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    backend.busy.store(true, Ordering::SeqCst);
    client.check().await.unwrap();
    let blocked = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(blocked.core_compatibility, Some(BlockReason::Busy));
    backend.busy.store(false, Ordering::SeqCst);
    client.recheck_core();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client
        .call(|reply| Message::Download {
            automatic: true,
            reply: Some(reply),
        })
        .await
        .unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn automatic_download_cannot_ignore_a_policy_refusal() {
    let (client, mut events, backend, _, _) = client_with(false, false, false, |args| {
        args.settings.auto_check = true;
        args.settings.auto_download = true;
    })
    .await;
    backend.incompatible.store(true, Ordering::SeqCst);
    client.check().await.unwrap();
    let blocked = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(blocked.core_compatibility, Some(BlockReason::TooOld));
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 0);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_changed_slot_blocks_the_offer_download_and_cached_install() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    backend.incompatible.store(true, Ordering::SeqCst);
    client.check().await.unwrap();
    let blocked = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(blocked.core_compatibility, Some(BlockReason::TooOld));
    assert!(client.target_policy().await.unwrap().is_some());
    client.download().await.unwrap();
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 0);
    backend.incompatible.store(false, Ordering::SeqCst);
    // An explicit check releases the block on automatic downloads for this offer.
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client
        .call(|reply| Message::Download {
            automatic: true,
            reply: Some(reply),
        })
        .await
        .unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    backend.incompatible.store(true, Ordering::SeqCst);
    let result = client.install().await.unwrap();
    assert_eq!(result.core_compatibility, Some(BlockReason::TooOld));
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn invalid_policy_revokes_cached_package_even_after_successful_download() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client
        .call(|reply| Message::Download {
            automatic: true,
            reply: Some(reply),
        })
        .await
        .unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    backend.invalid_policy.store(true, Ordering::SeqCst);
    client.check().await.unwrap();
    let snapshot = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(
        snapshot.core_compatibility,
        Some(BlockReason::InvalidPolicy)
    );
    assert!(snapshot.release.is_none());
    assert!(client.install().await.is_err());
    assert!(client.download().await.is_err());
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn failed_recheck_keeps_a_verified_package_ready_to_install() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.downloaded, 3);

    backend.fail_next_check.store(true, Ordering::SeqCst);
    client.check().await.unwrap();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.release.unwrap().version, "2.1.0");
    assert_eq!(ready.downloaded, 3);
    assert_eq!(
        ready.error.as_deref(),
        Some("temporary check network failure")
    );
}

#[tokio::test]
async fn fallback_source_after_verification_restarts_download_progress() {
    let (client, mut events, backend, _, _) = test_client(false, true, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    backend.fallback_source.notified().await;
    let fallback = wait_for_source(&client, &mut events, UpdateSource::Nyanpasu).await;
    assert_eq!(fallback.phase, AppUpdatePhase::Downloading);
    assert_eq!(fallback.source, Some(UpdateSource::Nyanpasu));
    assert_eq!(fallback.downloaded, 0);
    assert_eq!(fallback.total, None);
    assert_eq!(fallback.speed, 0.0);
    backend.continue_fallback.notify_one();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.downloaded, 3);
}

#[tokio::test]
async fn failed_install_keeps_the_verified_package_ready_for_retry() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.error.as_deref(), Some("not used by this test"));
    client.install().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn shutdown_waits_for_download_cleanup_before_draining_the_actor() {
    let (client, mut events, backend, shutdown, tasks) = test_client(true, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    backend.download_started.notified().await;

    shutdown.cancel();
    backend.cancellation_seen.notified().await;
    backend.allow_cleanup.notify_one();
    tasks.close();
    tasks.wait().await;
    assert!(client.state().await.is_err());
}

#[tokio::test(start_paused = true)]
async fn shutdown_hands_off_started_install_without_waiting_on_its_child() {
    let (client, mut events, backend, shutdown, tasks) = test_client(false, false, true).await;
    client.configure(AppUpdateSettings {
        channel: ReleaseChannel::Stable,
        sources: vec![UpdateSource::Github],
        auto_check: true,
        auto_download: true,
    });
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    client.install().await.unwrap();
    backend.install_started.notified().await;

    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
    backend.continue_install.notify_one();
    backend.install_finished.notified().await;
}

#[tokio::test(start_paused = true)]
async fn burst_progress_is_sampled_on_ticks_and_a_stall_reads_zero() {
    const CHUNKS: u64 = 1000;
    let (client, mut events, backend, _, _) = test_client(true, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    backend.burst_chunks.store(CHUNKS, Ordering::SeqCst);

    let started = client.download().await.unwrap();
    backend.download_started.notified().await;
    // Paused time keeps ticking, so a missing update fails at the timeout
    // instead of hanging.
    let sampled = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        wait_for_snapshot(&client, &mut events, |snapshot| {
            snapshot.downloaded == CHUNKS * BURST_CHUNK
        }),
    )
    .await
    .expect("sampled progress reaches the parent");
    // The attempt reset and one tick publish the whole burst, however many
    // chunks the adapter reported.
    assert!(sampled.revision - started.revision <= 2);
    // The burst arrived within the first 250ms window.
    assert_eq!(sampled.speed, (CHUNKS * BURST_CHUNK) as f64 / 0.25);

    let stalled = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        wait_for_snapshot(&client, &mut events, |snapshot| snapshot.speed == 0.0),
    )
    .await
    .expect("a stalled download keeps reporting its last speed");
    assert_eq!(stalled.phase, AppUpdatePhase::Downloading);
    assert_eq!(stalled.downloaded, CHUNKS * BURST_CHUNK);
}

const MIDPOINT: u32 = 1 << 31;
const HOUR: Duration = Duration::from_secs(3600);

fn automatic_settings(channel: ReleaseChannel) -> AppUpdateSettings {
    AppUpdateSettings {
        channel,
        sources: vec![UpdateSource::Github],
        auto_check: true,
        auto_download: false,
    }
}

#[test]
fn check_intervals_jitter_and_capped_backoff() {
    let now = Timestamp::UNIX_EPOCH;
    let stable = ReleaseChannel::Stable;
    let next = |channel, sample| policy::next_check(now, channel, Some(now), false, sample);
    assert_eq!(next(stable, MIDPOINT), now + HOUR * 24);
    assert_eq!(next(ReleaseChannel::Beta, MIDPOINT), now + HOUR * 6);
    assert_eq!(next(ReleaseChannel::Nightly, MIDPOINT), now + HOUR * 4);
    assert_eq!(next(stable, 0), now + HOUR * 24 * 9 / 10);
    assert_eq!(next(stable, u32::MAX), now + HOUR * 24 * 11 / 10);
    assert_eq!(policy::startup_delay(0), Duration::from_secs(30));
    assert_eq!(policy::startup_delay(30), Duration::from_secs(60));
    for (failure, minutes) in (1..).zip([15, 30, 60, 120, 240, 240]) {
        assert_eq!(
            policy::retry_delay(stable, failure, MIDPOINT),
            Duration::from_secs(minutes * 60)
        );
    }
    assert_eq!(policy::retry_delay(stable, 5, u32::MAX), HOUR * 4);
}

#[tokio::test(start_paused = true)]
async fn delayed_start_and_periodic_recheck_are_silent() {
    let start = Instant::now();
    let (client, mut events, backend, _, _) = client_with(false, false, false, |args| {
        args.settings.auto_check = true;
    })
    .await;
    assert_eq!(client.state().await.unwrap().phase, AppUpdatePhase::Idle);
    let first = wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(start.elapsed(), policy::startup_delay(MIDPOINT));
    let second = wait_for_snapshot(&client, &mut events, |snapshot| {
        snapshot.last_checked_at != first.last_checked_at
    })
    .await;
    assert_eq!(start.elapsed(), policy::startup_delay(MIDPOINT) + HOUR * 24);
    assert_eq!(second.revision, first.revision + 1);
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn silent_failure_keeps_available_offer_and_retries_without_publishing_an_error() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    let first = wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    backend.fail_next_check.store(true, Ordering::SeqCst);
    client.configure(automatic_settings(ReleaseChannel::Stable));
    let before = client.state().await.unwrap();
    let start = Instant::now();
    let retry = wait_for_snapshot(&client, &mut events, |snapshot| {
        snapshot.last_checked_at != first.last_checked_at
    })
    .await;
    assert_eq!(start.elapsed(), HOUR * 24 + Duration::from_secs(900));
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 3);
    assert_eq!(retry.revision, before.revision + 1);
    assert_eq!(retry.phase, AppUpdatePhase::Available);
    assert!(retry.error.is_none());
    assert_eq!(retry.release.unwrap().version, "2.1.0");
}

#[tokio::test(start_paused = true)]
async fn background_failure_leaves_no_activity_task_or_notice() {
    use crate::client::activity::{
        ActivityArgs, ActivityEventSink, ActivityLogClient, CommittedActivity, Producer,
        PublishFailure,
    };
    use nyanpasu_runtime_values::activity::ActivityChange;

    #[derive(Default)]
    struct Activity(parking_lot::Mutex<Vec<ActivityChange>>);
    impl ActivityEventSink for Activity {
        fn publish(&self, batch: &CommittedActivity) -> Result<(), PublishFailure> {
            self.0.lock().extend_from_slice(&batch.full.changes);
            Ok(())
        }
    }
    let events = Arc::new(Activity::default());
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let log = ActivityLogClient::spawn(
        ActivityArgs {
            shutdown: shutdown.clone(),
            events: Some(events.clone()),
            notifications: None,
            notifications_enabled: true,
        },
        &tasks,
    )
    .await
    .unwrap();
    let (client, mut snapshots, backend, _, _) = client_with(false, false, false, |args| {
        args.activity = Some(log.reporter(Producer::AppUpdate));
    })
    .await;
    backend.fail_next_check.store(true, Ordering::SeqCst);
    client.configure(automatic_settings(ReleaseChannel::Stable));
    wait_for_phase(&client, &mut snapshots, AppUpdatePhase::Available).await;
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
    let changes = events.0.lock();
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 2);
    assert!(!changes.iter().any(|change| matches!(
        change,
        ActivityChange::PutTask { .. } | ActivityChange::PutNotice { .. }
    )));
    assert_eq!(
        changes
            .iter()
            .filter(|change| matches!(change, ActivityChange::PutHistory { .. }))
            .count(),
        1
    );
}

#[tokio::test(start_paused = true)]
async fn a_manual_check_promotes_one_background_request_and_reports_its_failure() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    backend.hold_check.store(true, Ordering::SeqCst);
    backend.fail_next_check.store(true, Ordering::SeqCst);
    client.configure(automatic_settings(ReleaseChannel::Stable));
    backend.check_started.notified().await;
    assert_eq!(client.state().await.unwrap().phase, AppUpdatePhase::Idle);
    assert_eq!(
        client.check().await.unwrap().phase,
        AppUpdatePhase::Checking
    );
    assert!(
        client
            .check()
            .await
            .unwrap_err()
            .to_string()
            .contains("busy")
    );
    backend.continue_check.notify_one();
    let failed = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(
        failed.error.as_deref(),
        Some("temporary check network failure")
    );
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn enabling_download_uses_the_offer_and_ready_pauses_until_discard() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    let mut settings = automatic_settings(ReleaseChannel::Stable);
    client.configure(settings.clone());
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    settings.auto_download = true;
    client.configure(settings);
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 1);
    tokio::time::advance(HOUR * 48).await;
    assert_eq!(client.state().await.unwrap().phase, AppUpdatePhase::Ready);
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 1);
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 2);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    client.discard().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 3);
}

#[tokio::test(start_paused = true)]
async fn enabling_download_during_a_silent_recheck_uses_its_result() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    let mut settings = automatic_settings(ReleaseChannel::Stable);
    client.configure(settings.clone());
    backend.check_started.notified().await;
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    backend.hold_check.store(true, Ordering::SeqCst);
    backend.check_started.notified().await;
    settings.auto_download = true;
    client.configure(settings);
    assert_eq!(
        client.state().await.unwrap().phase,
        AppUpdatePhase::Available
    );
    backend.continue_check.notify_one();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn channel_switches_debounce_and_observe_the_previous_channels_minimum_gap() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    let start = Instant::now();
    client.configure(automatic_settings(ReleaseChannel::Beta));
    client.configure(automatic_settings(ReleaseChannel::Nightly));
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(start.elapsed(), Duration::from_secs(2));
    client.configure(automatic_settings(ReleaseChannel::Stable));
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(start.elapsed(), Duration::from_secs(600));
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 3);
}

#[tokio::test(start_paused = true)]
async fn restart_rechecks_an_offer_but_respects_cooldown_after_up_to_date() {
    let store = Arc::new(MemoryStore::default());
    let start = Instant::now();
    let setup = |args: &mut AppUpdateArgs| {
        args.clock = Arc::new(move || Timestamp::UNIX_EPOCH + start.elapsed());
        args.check_store = store.clone();
        args.settings.auto_check = true;
    };
    let (client, mut events, _, shutdown, tasks) = client_with(false, false, false, setup).await;
    client.check().await.unwrap();
    let first = wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(store.load().offer_hint.unwrap().version, "2.1.0");
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;

    let (client, mut events, backend, shutdown, tasks) =
        client_with(false, false, false, setup).await;
    backend.up_to_date.store(true, Ordering::SeqCst);
    let restored = client.state().await.unwrap();
    assert_eq!(restored.last_checked_at, first.last_checked_at);
    assert_eq!(restored.phase, AppUpdatePhase::Idle);
    assert!(restored.release.is_none());
    wait_for_phase(&client, &mut events, AppUpdatePhase::UpToDate).await;
    assert!(store.load().offer_hint.is_none());
    assert_eq!(start.elapsed(), policy::startup_delay(MIDPOINT));
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 1);
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;

    let checked = Instant::now();
    tokio::time::advance(HOUR * 23).await;
    let (client, mut events, _, _, _) = client_with(false, false, false, setup).await;
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(checked.elapsed(), HOUR * 24);
}

#[test]
fn only_a_nightly_build_leaving_nightly_also_asks_the_nightly_feed() {
    use ReleaseChannel::{Beta, Nightly, Stable};
    for (installed, channel, feeds) in [
        (Nightly, Nightly, vec![Nightly]),
        (Nightly, Beta, vec![Beta, Nightly]),
        (Nightly, Stable, vec![Stable, Nightly]),
        (Stable, Nightly, vec![Nightly]),
        (Beta, Stable, vec![Stable]),
    ] {
        assert_eq!(
            policy::update_feeds(installed, channel).collect::<Vec<_>>(),
            feeds,
            "{installed:?} -> {channel:?}"
        );
    }
}

#[test]
fn leaving_nightly_takes_a_higher_release_or_a_nightly_of_the_installed_version() {
    use ReleaseChannel::{Beta, Nightly, Stable};
    let local = semver::Version::parse("2.1.0-alpha+old").unwrap();
    for (feed, channel, version, offered) in [
        (Beta, Beta, "2.0.1", false),
        (Beta, Beta, "2.1.0-beta.1", true),
        (Stable, Stable, "2.1.0-beta.1", false),
        (Stable, Stable, "2.1.0", true),
        (Nightly, Beta, "2.1.0-alpha+new", true),
        // The base moved, so this build may hold code the awaited release does not.
        (Nightly, Beta, "2.1.1-alpha+new", false),
        // Staying on Nightly has no such limit.
        (Nightly, Nightly, "2.1.1-alpha+new", true),
    ] {
        let remote = semver::Version::parse(version).unwrap();
        assert_eq!(
            policy::is_newer_in_feed(feed, channel, &local, &remote, Timestamp::UNIX_EPOCH, None),
            offered,
            "{version} from {feed:?} for {channel:?}"
        );
    }
}

#[test]
fn a_saved_nightly_offer_is_rechecked_while_leaving_nightly() {
    let settings = automatic_settings(ReleaseChannel::Beta);
    let saved = AppUpdateCheckState {
        checked_channel: Some(settings.channel),
        last_successful_check_at: Some(Timestamp::UNIX_EPOCH.to_string()),
        offer_hint: Some(AppUpdateOfferHint {
            sources: settings.sources.clone(),
            version: "2.1.0-alpha+new".into(),
            published_at: None,
        }),
    };
    let bundle = BundleMetadata {
        app_version: "2.1.0-alpha+old",
        build_date: "2026-12-19T00:00:00Z",
        release_channel: ReleaseChannel::Nightly,
        ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
    };
    assert!(policy::should_recheck_offer(&saved, &settings, &bundle));
}

#[test]
fn an_offer_hint_only_matches_its_channel_and_ordered_sources() {
    let mut settings = automatic_settings(ReleaseChannel::Nightly);
    settings.sources.push(UpdateSource::Nyanpasu);
    let mut saved = AppUpdateCheckState {
        checked_channel: Some(settings.channel),
        last_successful_check_at: Some(Timestamp::UNIX_EPOCH.to_string()),
        offer_hint: Some(AppUpdateOfferHint {
            sources: settings.sources.clone(),
            version: "2.1.0-alpha+new".into(),
            published_at: Some("2026-12-20T00:00:00Z".into()),
        }),
    };
    let mut bundle = BundleMetadata {
        app_version: "2.1.0-alpha+old",
        build_date: "2026-12-19T00:00:00Z",
        ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
    };
    assert!(policy::should_recheck_offer(&saved, &settings, &bundle));
    settings.sources.reverse();
    assert!(!policy::should_recheck_offer(&saved, &settings, &bundle));
    settings.sources.reverse();
    saved.checked_channel = Some(ReleaseChannel::Beta);
    assert!(!policy::should_recheck_offer(&saved, &settings, &bundle));
    saved.checked_channel = Some(settings.channel);
    bundle.build_date = "2026-12-21T00:00:00Z";
    assert!(!policy::should_recheck_offer(&saved, &settings, &bundle));
}

#[tokio::test(start_paused = true)]
async fn changed_sources_or_an_installed_offer_keep_the_normal_interval() {
    for (version, source) in [
        ("2.0.0", UpdateSource::Nyanpasu),
        ("2.1.0", UpdateSource::Github),
        ("2.2.0", UpdateSource::Github),
    ] {
        let start = Instant::now();
        let (client, mut events, _, shutdown, tasks) = client_with(false, false, false, |args| {
            args.settings.auto_check = true;
            args.settings.sources = vec![source];
            args.bundle_metadata.app_version = version;
            args.check_store =
                Arc::new(MemoryStore(parking_lot::Mutex::new(AppUpdateCheckState {
                    checked_channel: Some(ReleaseChannel::Stable),
                    last_successful_check_at: Some(Timestamp::UNIX_EPOCH.to_string()),
                    offer_hint: Some(AppUpdateOfferHint {
                        sources: vec![UpdateSource::Github],
                        version: "2.1.0".into(),
                        published_at: None,
                    }),
                })));
        })
        .await;
        wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
        assert_eq!(start.elapsed(), HOUR * 24);
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }
}

#[tokio::test(start_paused = true)]
async fn a_ready_package_requires_a_new_check_and_verification_after_restart() {
    let store = Arc::new(MemoryStore::default());
    let start = Instant::now();
    let setup = |args: &mut AppUpdateArgs| {
        args.clock = Arc::new(move || Timestamp::UNIX_EPOCH + start.elapsed());
        args.check_store = store.clone();
        args.settings.auto_check = true;
        args.settings.auto_download = true;
    };
    let (client, mut events, _, shutdown, tasks) = client_with(false, false, false, setup).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;

    let (client, mut events, backend, _, _) = client_with(false, true, false, setup).await;
    assert_eq!(client.state().await.unwrap().phase, AppUpdatePhase::Idle);
    assert!(client.install().await.is_err());
    backend.fallback_source.notified().await;
    assert_eq!(start.elapsed(), policy::startup_delay(MIDPOINT));
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_ne!(client.state().await.unwrap().phase, AppUpdatePhase::Ready);
    backend.continue_fallback.notify_one();
    let ready = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(ready.downloaded, 3);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 0);
}

#[tokio::test(start_paused = true)]
async fn a_wall_clock_jump_past_the_deadline_defers_one_check_for_network_recovery() {
    let start = Instant::now();
    let offset = Arc::new(AtomicU64::new(0));
    let (client, mut events, backend, _, _) = client_with(false, false, false, |args| {
        let offset = offset.clone();
        args.clock = Arc::new(move || {
            Timestamp::UNIX_EPOCH
                + start.elapsed()
                + Duration::from_secs(offset.load(Ordering::SeqCst))
        });
        args.settings.auto_check = true;
    })
    .await;
    let first = wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    tokio::time::advance(Duration::from_secs(1)).await;
    offset.store(2 * 86400, Ordering::SeqCst);
    wait_for_snapshot(&client, &mut events, |snapshot| {
        snapshot.last_checked_at != first.last_checked_at
    })
    .await;
    assert_eq!(
        start.elapsed(),
        policy::startup_delay(MIDPOINT) * 2 + policy::HEARTBEAT
    );
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn repair_rechecks_the_offer_locally_and_keeps_the_verified_package_offline() {
    let (client, mut events, backend, _, _) = test_client(false, false, false).await;
    backend.incompatible.store(true, Ordering::SeqCst);
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    backend.incompatible.store(false, Ordering::SeqCst);
    client.recheck_core();
    let offer = wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(offer.core_compatibility, None);
    assert_eq!(backend.check_count.load(Ordering::SeqCst), 1);
    client.download().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    // A manual download includes one install attempt. Rechecking must never retry it.
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);
    backend.incompatible.store(true, Ordering::SeqCst);
    client.recheck_core();
    let blocked = wait_for_phase(&client, &mut events, AppUpdatePhase::Failed).await;
    assert_eq!(blocked.core_compatibility, Some(BlockReason::TooOld));
    backend.fail_next_check.store(true, Ordering::SeqCst);
    backend.incompatible.store(false, Ordering::SeqCst);
    client.check().await.unwrap();
    let cached = wait_for_phase(&client, &mut events, AppUpdatePhase::Ready).await;
    assert_eq!(cached.core_compatibility, None);
    assert_eq!(cached.downloaded, 3);
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
    assert_eq!(backend.install_count.load(Ordering::SeqCst), 1);
}
