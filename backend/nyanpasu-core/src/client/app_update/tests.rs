use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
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

struct FakeBackend {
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
    fail_next_check: AtomicBool,
    fail_next_download: AtomicBool,
    /// Chunks of `BURST_CHUNK` bytes reported before a held download waits.
    burst_chunks: AtomicU64,
}

const BURST_CHUNK: u64 = 256 * 1024;

#[async_trait]
impl AppUpdateBackend for FakeBackend {
    async fn check(
        &self,
        _settings: &AppUpdateSettings,
        cancellation: CancellationToken,
    ) -> Result<Option<PreparedAppUpdate>> {
        if self.fail_next_check.swap(false, Ordering::SeqCst) {
            anyhow::bail!("temporary check network failure")
        }
        if cancellation.is_cancelled() {
            anyhow::bail!("check cancelled")
        }
        Ok(Some(PreparedAppUpdate {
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

async fn test_client(
    hold_download: bool,
    fallback_progress: bool,
    hold_install: bool,
) -> (
    AppUpdateClient,
    watch::Receiver<Option<AppUpdateSnapshot>>,
    Arc<FakeBackend>,
    CancellationToken,
    TaskTracker,
) {
    let (events_tx, events) = watch::channel(None);
    let backend = Arc::new(FakeBackend {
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
        fail_next_check: AtomicBool::new(false),
        fail_next_download: AtomicBool::new(false),
        burst_chunks: AtomicU64::new(0),
    });
    let shutdown = CancellationToken::new();
    let tasks = TaskTracker::new();
    let client = AppUpdateClient::spawn(
        AppUpdateArgs {
            backend: backend.clone(),
            events: Arc::new(Events(events_tx)),
            activity: None,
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
        },
        &tasks,
    )
    .await
    .unwrap();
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

#[tokio::test]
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

#[tokio::test]
async fn manual_cancel_suppresses_automatic_redownload_of_the_same_release() {
    let (client, mut events, backend, _, _) = test_client(true, false, false).await;
    client.check().await.unwrap();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    client.download().await.unwrap();
    backend.download_started.notified().await;
    client.cancel_download().await.unwrap();
    backend.cancellation_seen.notified().await;
    backend.allow_cleanup.notify_one();
    wait_for_phase(&client, &mut events, AppUpdatePhase::Cancelled).await;

    client.configure(AppUpdateSettings {
        channel: ReleaseChannel::Stable,
        sources: vec![UpdateSource::Github],
        auto_check: true,
        auto_download: true,
    });
    wait_for_phase(&client, &mut events, AppUpdatePhase::Available).await;
    assert_eq!(backend.download_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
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

#[tokio::test]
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
