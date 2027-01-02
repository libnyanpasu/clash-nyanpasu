//! Backend-owned application update state and task lifecycle.

use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata, core_compat::BlockReason, net::SelfProxyPortSource,
};

use std::{any::Any, sync::Arc};

use anyhow::{Result, anyhow};
use async_trait::async_trait;
use jiff::Timestamp;
use nyanpasu_config::{
    application::{ReleaseChannel, UpdateSource},
    state::{AppUpdateCheckState, AppUpdateOfferHint},
};
use nyanpasu_runtime_values::{
    activity::TaskStep,
    app_update::{AppUpdatePhase, AppUpdateRelease, AppUpdateSnapshot},
};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort, SupervisionEvent};
use tokio::{sync::watch, time::Instant};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to spawn actor"))]
    SpawnActor { source: ractor::SpawnErr },
}

#[derive(Debug, Clone)]
pub struct AppUpdateSettings {
    pub channel: ReleaseChannel,
    pub sources: Vec<UpdateSource>,
    pub auto_check: bool,
    pub auto_download: bool,
}

/// Process-local updater context. This is intentionally not persisted; cached
/// package restoration can be added later behind a revalidation adapter.
#[derive(Clone)]
pub struct PreparedAppUpdate {
    pub release: AppUpdateRelease,
    pub declaration: UpdateDeclaration,
    /// Includes version, target, build identity, and signature for deduplication.
    pub identity: String,
    pub context: Arc<dyn Any + Send + Sync>,
}

#[derive(Debug, Clone)]
pub struct VerifiedAppUpdate {
    pub bytes: Arc<Vec<u8>>,
    pub source: UpdateSource,
}

#[derive(Debug, Clone, Copy)]
pub enum AppUpdateDownloadProgress {
    /// A download attempt started; progress and speed restart from zero.
    /// Sent exactly once per attempt.
    Attempt {
        source: UpdateSource,
    },
    /// Cumulative bytes of the current attempt.
    Chunk {
        downloaded: u64,
        total: Option<u64>,
    },
    Verifying,
}

#[async_trait]
pub trait AppUpdateBackend: Send + Sync + 'static {
    async fn check(
        &self,
        settings: &AppUpdateSettings,
        cancellation: CancellationToken,
    ) -> Result<Option<PreparedAppUpdate>>;
    async fn download(
        &self,
        update: PreparedAppUpdate,
        cancellation: CancellationToken,
        progress: Arc<dyn Fn(AppUpdateDownloadProgress) + Send + Sync>,
    ) -> Result<VerifiedAppUpdate>;
    async fn install(&self, update: PreparedAppUpdate, package: VerifiedAppUpdate) -> Result<()>;
}

pub type BackendFactory =
    dyn Fn(Arc<dyn SelfProxyPortSource>) -> Arc<dyn AppUpdateBackend> + Send + Sync;

pub trait AppUpdateEventSink: Send + Sync + 'static {
    fn publish(&self, snapshot: AppUpdateSnapshot);
}

mod declaration;
pub use declaration::UpdateDeclaration;
pub mod changelog;
pub mod endpoints;
pub mod policy;
mod progress;

use super::activity::{ActivityReporter, UpdateRun};

use progress::{ProgressSample, ProgressSampler, SAMPLE_INTERVAL};

pub struct NoopAppUpdateEventSink;
impl AppUpdateEventSink for NoopAppUpdateEventSink {
    fn publish(&self, _snapshot: AppUpdateSnapshot) {}
}

pub struct UnavailableAppUpdateBackend;
#[async_trait]
impl AppUpdateBackend for UnavailableAppUpdateBackend {
    async fn check(
        &self,
        _settings: &AppUpdateSettings,
        _cancellation: CancellationToken,
    ) -> Result<Option<PreparedAppUpdate>> {
        Err(anyhow!("application updater is unavailable"))
    }
    async fn download(
        &self,
        _update: PreparedAppUpdate,
        _cancellation: CancellationToken,
        _progress: Arc<dyn Fn(AppUpdateDownloadProgress) + Send + Sync>,
    ) -> Result<VerifiedAppUpdate> {
        Err(anyhow!("application updater is unavailable"))
    }
    async fn install(&self, _update: PreparedAppUpdate, _package: VerifiedAppUpdate) -> Result<()> {
        Err(anyhow!("application updater is unavailable"))
    }
}

/// Device-local check history. Saving a check must preserve unrelated session data.
#[async_trait]
pub trait CheckStore: Send + Sync {
    fn load(&self) -> AppUpdateCheckState;
    async fn save(&self, check: AppUpdateCheckState) -> Result<()>;
}

#[async_trait]
pub trait UpgradeGate: Send + Sync {
    /// A successful reservation is held only through installer handoff.
    async fn admit(
        &self,
        policy: &nyanpasu_contracts::core_compat::CorePolicy,
    ) -> Result<tokio::sync::OwnedRwLockWriteGuard<()>, BlockReason>;
}

#[derive(Clone)]
pub struct AppUpdateArgs {
    pub gate: Arc<dyn UpgradeGate>,
    pub clock: Arc<dyn Fn() -> Timestamp + Send + Sync>,
    pub jitter: fn() -> u32,
    pub check_store: Arc<dyn CheckStore>,
    pub schedule_auto_checks: bool,
    pub backend: Arc<dyn AppUpdateBackend>,
    pub events: Arc<dyn AppUpdateEventSink>,
    pub activity: Option<ActivityReporter>,
    pub settings: AppUpdateSettings,
    pub supported: bool,
    pub endpoints: Vec<String>,
    pub bundle_metadata: BundleMetadata,
    pub shutdown: CancellationToken,
}

enum OperationResult {
    Checked(Result<Option<PreparedAppUpdate>>),
    Downloaded(Result<VerifiedAppUpdate>),
    Installed(Result<()>),
}

enum OperationMessage {
    Check(AppUpdateSettings, RpcReplyPort<OperationResult>),
    Download(PreparedAppUpdate, RpcReplyPort<OperationResult>),
    Install(
        PreparedAppUpdate,
        VerifiedAppUpdate,
        tokio::sync::OwnedRwLockWriteGuard<()>,
        RpcReplyPort<OperationResult>,
    ),
}

struct OperationArgs {
    backend: Arc<dyn AppUpdateBackend>,
    cancellation: CancellationToken,
    parent: ActorRef<Message>,
    operation_id: u64,
}

struct OperationActor;

impl Actor for OperationActor {
    type Msg = OperationMessage;
    type State = OperationArgs;
    type Arguments = OperationArgs;

    async fn pre_start(
        &self,
        _myself: ActorRef<OperationMessage>,
        args: OperationArgs,
    ) -> Result<OperationArgs, ActorProcessingErr> {
        Ok(args)
    }

    async fn handle(
        &self,
        _myself: ActorRef<OperationMessage>,
        message: OperationMessage,
        state: &mut OperationArgs,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            OperationMessage::Check(settings, reply) => {
                let result = state
                    .backend
                    .check(&settings, state.cancellation.clone())
                    .await;
                let _ = reply.send(OperationResult::Checked(result));
            }
            OperationMessage::Download(update, reply) => {
                let parent = state.parent.clone();
                let operation_id = state.operation_id;
                // Guards only this download's sampler: the adapter records into it
                // from its callbacks while the tick below reads it.
                let sampler = Arc::new(std::sync::Mutex::new(ProgressSampler::new(
                    tokio::time::Instant::now(),
                )));
                let progress = Arc::new({
                    let sampler = sampler.clone();
                    let parent = parent.clone();
                    move |event| match event {
                        AppUpdateDownloadProgress::Attempt { source } => {
                            *sampler.lock().expect("progress sampler lock poisoned") =
                                ProgressSampler::new(tokio::time::Instant::now());
                            let _ = parent.cast(Message::Attempt(operation_id, source));
                        }
                        AppUpdateDownloadProgress::Chunk { downloaded, total } => sampler
                            .lock()
                            .expect("progress sampler lock poisoned")
                            .record(downloaded, total),
                        AppUpdateDownloadProgress::Verifying => {
                            let _ = parent.cast(Message::Verifying(operation_id));
                        }
                    }
                });
                let download = state
                    .backend
                    .download(update, state.cancellation.clone(), progress);
                tokio::pin!(download);
                // Progress is sampled on this task, so every message to the parent
                // leaves in order and an attempt reset cannot race a sample.
                let mut ticks = tokio::time::interval_at(
                    tokio::time::Instant::now() + SAMPLE_INTERVAL,
                    SAMPLE_INTERVAL,
                );
                ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                let result = loop {
                    tokio::select! {
                        result = &mut download => break result,
                        now = ticks.tick() => {
                            let sample = sampler
                                .lock()
                                .expect("progress sampler lock poisoned")
                                .sample(now);
                            let _ = parent.cast(Message::Progress(operation_id, sample));
                        }
                    }
                };
                let _ = reply.send(OperationResult::Downloaded(result));
            }
            OperationMessage::Install(update, package, _lease, reply) => {
                let result = state.backend.install(update, package).await;
                let _ = reply.send(OperationResult::Installed(result));
            }
        }
        Ok(())
    }
}

enum Message {
    Get(RpcReplyPort<Result<AppUpdateSnapshot>>),
    RecheckCore,
    Target(RpcReplyPort<Option<nyanpasu_contracts::core_compat::CorePolicy>>),
    Configure(AppUpdateSettings),
    Check(RpcReplyPort<Result<AppUpdateSnapshot>>),
    AutoCheckDue(Timestamp),
    OperationFinished(u64, OperationResult),
    OperationPanicked(u64),
    OperationFailed(u64, ActorProcessingErr),
    Attempt(u64, UpdateSource),
    Progress(u64, ProgressSample),
    Verifying(u64),
    Download {
        automatic: bool,
        reply: Option<RpcReplyPort<Result<AppUpdateSnapshot>>>,
    },
    Cancel(Option<u64>, RpcReplyPort<Result<AppUpdateSnapshot>>),
    Retry(u64, RpcReplyPort<Result<AppUpdateSnapshot>>),
    Install(RpcReplyPort<Result<AppUpdateSnapshot>>),
    Discard(RpcReplyPort<Result<AppUpdateSnapshot>>),
}

struct Operation {
    id: u64,
    cancellation: CancellationToken,
    child: ActorRef<OperationMessage>,
    monitor: Option<tokio::task::JoinHandle<()>>,
    /// Only a background check can be promoted. Downloads and installs stay exclusive.
    automatic: bool,
    installing: bool,
    install_after_download: bool,
    settings_revision: u64,
}

async fn supervise_operation(
    id: u64,
    child: ActorRef<OperationMessage>,
    child_task: tokio::task::JoinHandle<()>,
    parent: ActorRef<Message>,
    command: impl FnOnce(RpcReplyPort<OperationResult>) -> OperationMessage,
    failed: impl FnOnce(anyhow::Error) -> OperationResult,
) {
    let call_result = child.call(command, None).await;
    child.stop(None);
    match child_task.await {
        Ok(()) => match call_result {
            Ok(ractor::rpc::CallResult::Success(result)) => {
                let _ = parent.cast(Message::OperationFinished(id, result));
            }
            Ok(_) => {
                let _ = parent.cast(Message::OperationFinished(
                    id,
                    failed(anyhow!("application update operation owner stopped")),
                ));
            }
            Err(error) => {
                let _ = parent.cast(Message::OperationFinished(id, failed(anyhow!("{error}"))));
            }
        },
        Err(error) if error.is_panic() => {
            let _ = parent.cast(Message::OperationPanicked(id));
            std::panic::resume_unwind(error.into_panic());
        }
        Err(error) => {
            let _ = parent.cast(Message::OperationFailed(id, error.into()));
        }
    }
}

struct State {
    args: AppUpdateArgs,
    settings: AppUpdateSettings,
    settings_revision: u64,
    snapshot: AppUpdateSnapshot,
    offer: Option<PreparedAppUpdate>,
    package: Option<VerifiedAppUpdate>,
    operation: Option<Operation>,
    next_id: u64,
    activity_run: Option<UpdateRun>,
    cancelled_release: Option<String>,
    // Keep the most recent success per channel for rapid switches back and forth.
    successes: Vec<(ReleaseChannel, Timestamp)>,
    failures: u8,
    next_due: Timestamp,
    timer: watch::Sender<Option<Timestamp>>,
}

impl State {
    fn schedule(&mut self, switched: bool) {
        let channel = self.settings.channel;
        let last = self
            .successes
            .iter()
            .find(|(checked, _)| *checked == channel)
            .map(|(_, at)| *at);
        self.next_due = policy::next_check(
            (self.args.clock)(),
            channel,
            last,
            switched,
            (self.args.jitter)(),
        );
    }

    fn arm_timer(&self) {
        let enabled = self.args.schedule_auto_checks
            && self.snapshot.supported
            && self.settings.auto_check
            && self.operation.is_none()
            && self.snapshot.phase != AppUpdatePhase::Ready;
        let due = enabled.then_some(self.next_due);
        self.timer.send_if_modified(|current| {
            if *current == due {
                return false;
            }
            *current = due;
            true
        });
    }

    async fn record_success(&mut self, now: Timestamp, offer: Option<&PreparedAppUpdate>) {
        let channel = self.settings.channel;
        self.successes.retain(|(checked, _)| *checked != channel);
        self.successes.push((channel, now));
        self.failures = 0;
        self.schedule(false);
        let check = AppUpdateCheckState {
            checked_channel: Some(channel),
            last_successful_check_at: Some(now.to_string()),
            offer_hint: offer.map(|offer| AppUpdateOfferHint {
                sources: self.settings.sources.clone(),
                version: offer.release.version.clone(),
                published_at: offer.release.date.clone(),
            }),
        };
        if let Err(error) = self.args.check_store.save(check).await {
            tracing::warn!(%error, "could not persist application update check");
        }
    }
}

/// Replacing the deadline interrupts the current wait. After firing, wait for the
/// owner's next decision, even if a check takes several heartbeats to complete.
async fn run_timer(
    actor: ActorRef<Message>,
    mut timer: watch::Receiver<Option<Timestamp>>,
    clock: Arc<dyn Fn() -> Timestamp + Send + Sync>,
    jitter: fn() -> u32,
) {
    loop {
        let deadline = *timer.borrow_and_update();
        if let Some(due) = deadline {
            tokio::select! {
                changed = timer.changed() => match changed {
                    Ok(()) => continue,
                    Err(_) => break,
                },
                () = wait_until(due, &*clock, jitter) => {
                    if actor.cast(Message::AutoCheckDue(due)).is_err() { break; }
                }
            }
        }
        if timer.changed().await.is_err() {
            break;
        }
    }
}

async fn wait_until(
    mut due: Timestamp,
    clock: &(dyn Fn() -> Timestamp + Sync),
    jitter: fn() -> u32,
) {
    loop {
        let before = clock();
        if before >= due {
            return;
        }
        let remaining = due.duration_since(before).unsigned_abs();
        let sleep = remaining.min(policy::HEARTBEAT);
        let started = Instant::now();
        tokio::time::sleep(sleep).await;
        let now = clock();
        if now >= due
            && policy::resumed(
                now.duration_since(before).unsigned_abs(),
                started.elapsed(),
                sleep,
            )
        {
            due = now + policy::startup_delay(jitter());
        }
    }
}

enum DownloadIntent {
    Automatic,
    DownloadAndInstall,
    RetryDownload,
}

struct AppUpdateActor;

impl AppUpdateActor {
    fn update_snapshot(state: &mut State, change: impl FnOnce(&mut AppUpdateSnapshot)) {
        let previous = state.snapshot.core_compatibility;
        change(&mut state.snapshot);
        if let Some(reason) = state.snapshot.core_compatibility
            && previous != Some(reason)
            && state.activity_run.as_ref().is_none_or(UpdateRun::finished)
        {
            state.next_id = state.next_id.saturating_add(1);
            state.activity_run = Some(UpdateRun::new(
                state.next_id,
                TaskStep::Checking,
                false,
                false,
            ));
        }
        if previous.is_some() && state.snapshot.core_compatibility.is_none() {
            UpdateRun::resolve_block(state.args.activity.as_ref());
        }
        state.snapshot.revision = state.snapshot.revision.saturating_add(1);
        state.args.events.publish(state.snapshot.clone());
        if let Some(run) = &mut state.activity_run {
            run.publish(
                state.args.activity.as_ref(),
                &state.snapshot,
                state.operation.is_some(),
            );
        }
    }

    fn set_phase(state: &mut State, phase: AppUpdatePhase) {
        Self::update_snapshot(state, |snapshot| {
            snapshot.phase = phase;
            snapshot.error = None;
        });
    }

    /// Progress of an operation that ended or is being cancelled is stale.
    fn is_current_download(state: &State, id: u64) -> bool {
        state
            .operation
            .as_ref()
            .is_some_and(|operation| operation.id == id)
            && state.snapshot.phase != AppUpdatePhase::Cancelling
    }

    async fn start_operation(
        myself: ActorRef<Message>,
        state: &mut State,
        id: u64,
        cancellation: CancellationToken,
    ) -> Result<(ActorRef<OperationMessage>, tokio::task::JoinHandle<()>)> {
        let supervisor = myself.get_cell();
        let (child, task) = Actor::spawn_linked(
            None,
            OperationActor,
            OperationArgs {
                backend: state.args.backend.clone(),
                cancellation,
                parent: myself,
                operation_id: id,
            },
            supervisor,
        )
        .await?;
        Ok((child, task))
    }

    async fn start_check(
        myself: ActorRef<Message>,
        state: &mut State,
        automatic: bool,
        reply: Option<RpcReplyPort<Result<AppUpdateSnapshot>>>,
    ) -> Result<(), ActorProcessingErr> {
        if !state.snapshot.supported || state.args.shutdown.is_cancelled() {
            if let Some(reply) = reply {
                let _ = reply.send(Err(anyhow!(
                    "application updater is unsupported or shutting down"
                )));
            }
            return Ok(());
        }
        if let Some(operation) = &mut state.operation {
            if let Some(reply) = reply {
                if operation.automatic && operation.settings_revision == state.settings_revision {
                    operation.automatic = false;
                    state.activity_run = Some(UpdateRun::new(
                        operation.id,
                        TaskStep::Checking,
                        false,
                        false,
                    ));
                    state.cancelled_release = None;
                    Self::set_phase(state, AppUpdatePhase::Checking);
                    let _ = reply.send(Ok(state.snapshot.clone()));
                } else {
                    let _ = reply.send(Err(anyhow!("application update operation is busy")));
                }
            }
            return Ok(());
        }
        if !automatic {
            state.cancelled_release = None;
        }
        let id = state.next_id.saturating_add(1);
        state.next_id = id;
        let cancellation = state.args.shutdown.child_token();
        let (child, child_task) =
            Self::start_operation(myself.clone(), state, id, cancellation.clone()).await?;
        let settings = state.settings.clone();
        let monitor_actor = myself.clone();
        let monitor = tokio::spawn(supervise_operation(
            id,
            child.clone(),
            child_task,
            monitor_actor,
            move |reply| OperationMessage::Check(settings, reply),
            |error| OperationResult::Checked(Err(error)),
        ));
        state.operation = Some(Operation {
            id,
            cancellation,
            child,
            monitor: Some(monitor),
            automatic,
            installing: false,
            install_after_download: false,
            settings_revision: state.settings_revision,
        });
        if !automatic {
            state.activity_run = Some(UpdateRun::new(id, TaskStep::Checking, false, false));
            Self::set_phase(state, AppUpdatePhase::Checking);
        }
        if let Some(reply) = reply {
            let _ = reply.send(Ok(state.snapshot.clone()));
        }
        Ok(())
    }

    // Reconcile a retained offer without a feed request or automatic install.
    async fn recheck_core(state: &mut State, offline: Option<String>) {
        if state.operation.is_some() || state.args.shutdown.is_cancelled() {
            return;
        }
        let Some(offer) = &state.offer else { return };
        let blocked = state.args.gate.admit(&offer.declaration.policy).await.err();
        if offline.is_none() && blocked == state.snapshot.core_compatibility {
            return;
        }
        if blocked.is_some_and(|reason| reason != BlockReason::Busy) {
            state.cancelled_release = Some(offer.identity.clone());
        }
        let ready = state.package.is_some();
        let now = (state.args.clock)();
        Self::update_snapshot(state, |snapshot| {
            snapshot.core_compatibility = blocked;
            snapshot.phase = if blocked.is_some() {
                AppUpdatePhase::Failed
            } else if ready {
                AppUpdatePhase::Ready
            } else {
                AppUpdatePhase::Available
            };
            if offline.is_some() {
                snapshot.last_checked_at = Some(now.to_string());
            }
            snapshot.error = blocked.map(|reason| reason.to_string()).or(offline);
        });
    }

    async fn reserve(
        state: &mut State,
        offer: &PreparedAppUpdate,
    ) -> Option<tokio::sync::OwnedRwLockWriteGuard<()>> {
        match state.args.gate.admit(&offer.declaration.policy).await {
            Ok(lease) => {
                if state.snapshot.core_compatibility.is_some() {
                    Self::update_snapshot(state, |snapshot| snapshot.core_compatibility = None);
                }
                Some(lease)
            }
            Err(reason) => {
                if reason != BlockReason::Busy {
                    state.cancelled_release = Some(offer.identity.clone());
                }
                Self::update_snapshot(state, |snapshot| {
                    snapshot.core_compatibility = Some(reason);
                    snapshot.phase = AppUpdatePhase::Failed;
                    snapshot.error = Some(reason.to_string());
                });
                None
            }
        }
    }

    async fn start_download(
        myself: ActorRef<Message>,
        state: &mut State,
        intent: DownloadIntent,
        reply: Option<RpcReplyPort<Result<AppUpdateSnapshot>>>,
    ) -> Result<(), ActorProcessingErr> {
        let automatic = matches!(intent, DownloadIntent::Automatic);
        let install_after_download = matches!(intent, DownloadIntent::DownloadAndInstall);
        if !state.snapshot.supported || state.args.shutdown.is_cancelled() {
            if let Some(reply) = reply {
                let _ = reply.send(Err(anyhow!(
                    "application updater is unsupported or shutting down"
                )));
            }
            return Ok(());
        }
        if state.operation.is_some() {
            if let Some(reply) = reply {
                let _ = reply.send(Err(anyhow!("application update operation is busy")));
            }
            return Ok(());
        }
        let Some(offer) = state.offer.clone() else {
            if let Some(reply) = reply {
                let _ = reply.send(Err(anyhow!("check for an application update first")));
            }
            return Ok(());
        };
        if Self::reserve(state, &offer).await.is_none() {
            if let Some(reply) = reply {
                let _ = reply.send(Ok(state.snapshot.clone()));
            }
            return Ok(());
        }
        if let Some(package) = state.package.clone() {
            if install_after_download {
                Self::start_install(myself, state, offer, package).await?;
            }
            if let Some(reply) = reply {
                let _ = reply.send(Ok(state.snapshot.clone()));
            }
            return Ok(());
        }
        if automatic && state.cancelled_release.as_deref() == Some(&offer.identity) {
            if let Some(reply) = reply {
                let _ = reply.send(Ok(state.snapshot.clone()));
            }
            return Ok(());
        }
        if !automatic {
            state.cancelled_release = None;
        }
        let id = state.next_id.saturating_add(1);
        state.next_id = id;
        let cancellation = state.args.shutdown.child_token();
        let (child, child_task) =
            Self::start_operation(myself.clone(), state, id, cancellation.clone()).await?;
        let monitor = tokio::spawn(supervise_operation(
            id,
            child.clone(),
            child_task,
            myself.clone(),
            move |reply| OperationMessage::Download(offer, reply),
            |error| OperationResult::Downloaded(Err(error)),
        ));
        state.operation = Some(Operation {
            id,
            cancellation,
            child,
            monitor: Some(monitor),
            automatic: false,
            installing: false,
            install_after_download,
            settings_revision: state.settings_revision,
        });
        state.activity_run = Some(UpdateRun::new(
            id,
            TaskStep::Downloading,
            automatic,
            install_after_download,
        ));
        Self::update_snapshot(state, |snapshot| {
            snapshot.phase = AppUpdatePhase::Downloading;
            snapshot.downloaded = 0;
            snapshot.total = None;
            snapshot.speed = 0.0;
            snapshot.error = None;
        });
        if let Some(reply) = reply {
            let _ = reply.send(Ok(state.snapshot.clone()));
        }
        Ok(())
    }

    async fn start_install(
        myself: ActorRef<Message>,
        state: &mut State,
        offer: PreparedAppUpdate,
        package: VerifiedAppUpdate,
    ) -> Result<(), ActorProcessingErr> {
        let Some(lease) = Self::reserve(state, &offer).await else {
            return Ok(());
        };
        let id = state.next_id.saturating_add(1);
        state.next_id = id;
        let cancellation = state.args.shutdown.child_token();
        let (child, child_task) =
            Self::start_operation(myself.clone(), state, id, cancellation.clone()).await?;
        let monitor = tokio::spawn(supervise_operation(
            id,
            child.clone(),
            child_task,
            myself.clone(),
            move |reply| OperationMessage::Install(offer, package, lease, reply),
            |error| OperationResult::Installed(Err(error)),
        ));
        state.operation = Some(Operation {
            id,
            cancellation,
            child,
            monitor: Some(monitor),
            automatic: false,
            installing: true,
            install_after_download: false,
            settings_revision: state.settings_revision,
        });
        if !state
            .activity_run
            .as_ref()
            .is_some_and(UpdateRun::continues_install)
        {
            state.activity_run = Some(UpdateRun::new(id, TaskStep::Installing, false, false));
        }
        Self::set_phase(state, AppUpdatePhase::Installing);
        Ok(())
    }
}

impl Actor for AppUpdateActor {
    type Msg = Message;
    type State = State;
    type Arguments = AppUpdateArgs;

    async fn pre_start(
        &self,
        myself: ActorRef<Message>,
        args: AppUpdateArgs,
    ) -> Result<State, ActorProcessingErr> {
        let settings = args.settings.clone();
        let saved = args.check_store.load();
        let last = saved
            .last_successful_check_at
            .as_deref()
            .and_then(|value| value.parse::<Timestamp>().ok())
            .filter(|&at| at <= (args.clock)());
        let recheck = policy::should_recheck_offer(&saved, &settings, &args.bundle_metadata);
        let (timer, receiver) = watch::channel(None);
        if args.schedule_auto_checks && args.supported {
            tokio::spawn(run_timer(myself, receiver, args.clock.clone(), args.jitter));
        }
        let mut state = State {
            snapshot: AppUpdateSnapshot {
                core_compatibility: None,
                revision: 0,
                phase: AppUpdatePhase::Idle,
                release: None,
                downloaded: 0,
                total: None,
                speed: 0.0,
                source: None,
                error: None,
                last_checked_at: last.map(|at| at.to_string()),
                supported: args.supported,
                endpoints: args.endpoints.clone(),
            },
            args,
            settings,
            settings_revision: 0,
            offer: None,
            package: None,
            operation: None,
            next_id: 0,
            activity_run: None,
            cancelled_release: None,
            successes: saved.checked_channel.zip(last).into_iter().collect(),
            failures: 0,
            next_due: Timestamp::UNIX_EPOCH,
            timer,
        };
        if recheck {
            state.next_due = (state.args.clock)() + policy::startup_delay((state.args.jitter)());
        } else {
            state.schedule(false);
        }
        state.arm_timer();
        state.args.events.publish(state.snapshot.clone());
        Ok(state)
    }

    async fn handle(
        &self,
        myself: ActorRef<Message>,
        message: Message,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            Message::RecheckCore => Self::recheck_core(state, None).await,
            Message::Target(reply) => {
                let _ = reply.send(
                    state
                        .offer
                        .as_ref()
                        .map(|offer| offer.declaration.policy.clone()),
                );
            }
            Message::Get(reply) => {
                let _ = reply.send(Ok(state.snapshot.clone()));
            }
            Message::Configure(settings) => {
                let identity_changed = state.settings.channel != settings.channel
                    || state.settings.sources != settings.sources;
                let changed = identity_changed
                    || state.settings.auto_check != settings.auto_check
                    || state.settings.auto_download != settings.auto_download;
                if !changed {
                    return Ok(());
                }
                let enabled = !state.settings.auto_check && settings.auto_check;
                let download_enabled = !state.settings.auto_download && settings.auto_download;
                let installing = state
                    .operation
                    .as_ref()
                    .is_some_and(|operation| operation.installing);
                state.settings = settings;
                let channel = state.settings.channel;
                if identity_changed && !installing {
                    state.settings_revision = state.settings_revision.saturating_add(1);
                    state.failures = 0;
                    state.schedule(true);
                } else if enabled {
                    state.schedule(false);
                }
                let endpoints = endpoints::update_endpoints(
                    channel,
                    state.args.bundle_metadata.sourceforge_project,
                );
                Self::update_snapshot(state, |snapshot| {
                    snapshot.endpoints = endpoints;
                });
                if identity_changed && !installing {
                    state.offer = None;
                    state.package = None;
                    Self::update_snapshot(state, |snapshot| {
                        snapshot.core_compatibility = None;
                        snapshot.release = None;
                        snapshot.source = None;
                        snapshot.downloaded = 0;
                        snapshot.total = None;
                        snapshot.speed = 0.0;
                        if snapshot.phase != AppUpdatePhase::Installing {
                            snapshot.phase = AppUpdatePhase::Idle;
                        }
                    });
                    if let Some(operation) = state.operation.as_ref() {
                        operation.cancellation.cancel();
                        Self::set_phase(state, AppUpdatePhase::Cancelling);
                    }
                } else if download_enabled
                    && state.settings.auto_check
                    && state.snapshot.phase == AppUpdatePhase::Available
                    && state.operation.is_none()
                {
                    Self::start_download(myself.clone(), state, DownloadIntent::Automatic, None)
                        .await?;
                }
            }
            Message::Check(reply) => {
                Self::start_check(myself.clone(), state, false, Some(reply)).await?;
            }
            Message::AutoCheckDue(due) => {
                if *state.timer.borrow() == Some(due) {
                    Self::start_check(myself.clone(), state, true, None).await?;
                }
            }
            Message::OperationFinished(id, result) => {
                let Some(operation) = state.operation.as_ref() else {
                    return Ok(());
                };
                if operation.id != id {
                    return Ok(());
                }
                let automatic = operation.automatic;
                let stale = operation.settings_revision != state.settings_revision;
                let cancelled = operation.cancellation.is_cancelled();
                let installing = operation.installing;
                let install_after_download = operation.install_after_download;
                state.operation = None;
                match result {
                    OperationResult::Checked(result) => {
                        if stale {
                            Self::set_phase(state, AppUpdatePhase::Idle);
                        } else {
                            let now = (state.args.clock)();
                            if let Ok(offer) = &result {
                                state.record_success(now, offer.as_ref()).await;
                            }
                            let blocked = match &result {
                                Ok(Some(offer)) => {
                                    state.args.gate.admit(&offer.declaration.policy).await.err()
                                }
                                _ => None,
                            };
                            match result {
                                Ok(Some(offer))
                                    if blocked.is_none()
                                        && automatic
                                        && (state.snapshot.phase == AppUpdatePhase::Cancelled
                                            || (state.snapshot.phase
                                                == AppUpdatePhase::Available
                                                && !state.settings.auto_download))
                                        && state
                                            .offer
                                            .as_ref()
                                            .is_some_and(|old| old.identity == offer.identity) =>
                                {
                                    Self::update_snapshot(state, |snapshot| {
                                        snapshot.last_checked_at = Some(now.to_string());
                                    });
                                }
                                Ok(Some(offer)) => {
                                    // Report background checks only once there is a result. Failed
                                    // probes must not leave a running task in the activity center.
                                    if automatic {
                                        state.activity_run = Some(UpdateRun::new(
                                            id,
                                            TaskStep::Checking,
                                            true,
                                            false,
                                        ));
                                    }
                                    let same_release =
                                        state.offer.as_ref().is_some_and(|previous| {
                                            previous.identity == offer.identity
                                        });
                                    if !same_release {
                                        state.package = None;
                                    }
                                    if blocked.is_some_and(|reason| reason != BlockReason::Busy) {
                                        state.cancelled_release = Some(offer.identity.clone());
                                    }
                                    let release = offer.release.clone();
                                    state.offer = Some(offer);
                                    let package_ready = same_release && state.package.is_some();
                                    let package_size =
                                        state.package.as_ref().map(|p| p.bytes.len() as u64);
                                    let package_source = state.package.as_ref().map(|p| p.source);
                                    Self::update_snapshot(state, |snapshot| {
                                        snapshot.core_compatibility = blocked;
                                        snapshot.release = Some(release);
                                        snapshot.phase = if blocked.is_some() {
                                            AppUpdatePhase::Failed
                                        } else if package_ready {
                                            AppUpdatePhase::Ready
                                        } else {
                                            AppUpdatePhase::Available
                                        };
                                        snapshot.downloaded = package_size.unwrap_or(0);
                                        snapshot.total = package_size;
                                        snapshot.source = package_source;
                                        snapshot.error = blocked.map(|reason| reason.to_string());
                                        snapshot.last_checked_at = Some(now.to_string());
                                    });
                                    if blocked.is_none()
                                        && state.settings.auto_download
                                        && state.settings.auto_check
                                        && state.cancelled_release.as_deref()
                                            != state
                                                .offer
                                                .as_ref()
                                                .map(|offer| offer.identity.as_str())
                                        && state.package.is_none()
                                    {
                                        Self::start_download(
                                            myself.clone(),
                                            state,
                                            DownloadIntent::Automatic,
                                            None,
                                        )
                                        .await?;
                                    }
                                }
                                Ok(None) => {
                                    if automatic {
                                        state.activity_run = Some(UpdateRun::new(
                                            id,
                                            TaskStep::Checking,
                                            true,
                                            false,
                                        ));
                                    }
                                    state.offer = None;
                                    state.package = None;
                                    Self::update_snapshot(state, |snapshot| {
                                        snapshot.core_compatibility = None;
                                        snapshot.release = None;
                                        snapshot.phase = AppUpdatePhase::UpToDate;
                                        snapshot.downloaded = 0;
                                        snapshot.total = None;
                                        snapshot.speed = 0.0;
                                        snapshot.source = None;
                                        snapshot.error = None;
                                        snapshot.last_checked_at = Some(now.to_string());
                                    });
                                }
                                Err(error)
                                    if error.downcast_ref::<BlockReason>()
                                        == Some(&BlockReason::InvalidPolicy) =>
                                {
                                    // A malformed newer offer revokes any previously cached package.
                                    state.offer = None;
                                    state.package = None;
                                    state.schedule(false);
                                    Self::update_snapshot(state, |snapshot| {
                                        snapshot.release = None;
                                        snapshot.phase = AppUpdatePhase::Failed;
                                        snapshot.core_compatibility =
                                            Some(BlockReason::InvalidPolicy);
                                        snapshot.source = None;
                                        snapshot.downloaded = 0;
                                        snapshot.total = None;
                                        snapshot.speed = 0.0;
                                        snapshot.error = Some(error.to_string());
                                        snapshot.last_checked_at = Some(now.to_string());
                                    });
                                }
                                Err(error) if automatic => {
                                    state.failures = state.failures.saturating_add(1).min(5);
                                    let retry = policy::retry_delay(
                                        state.settings.channel,
                                        state.failures,
                                        (state.args.jitter)(),
                                    );
                                    state.next_due = now + retry;
                                    tracing::warn!(?retry, %error, "background application update check failed");
                                }
                                Err(error) => {
                                    if state.next_due <= now {
                                        state.schedule(false);
                                    }
                                    if state.package.is_some() {
                                        Self::recheck_core(state, Some(format!("{error:#}"))).await;
                                    } else {
                                        state.offer = None;
                                        Self::update_snapshot(state, |snapshot| {
                                            snapshot.phase = AppUpdatePhase::Failed;
                                            snapshot.core_compatibility = None;
                                            snapshot.release = None;
                                            snapshot.source = None;
                                            snapshot.downloaded = 0;
                                            snapshot.total = None;
                                            snapshot.speed = 0.0;
                                            snapshot.error = Some(format!("{error:#}"));
                                            snapshot.last_checked_at = Some(now.to_string());
                                        });
                                    }
                                }
                            }
                        }
                    }
                    OperationResult::Downloaded(result) => {
                        if stale || cancelled {
                            if !stale
                                && !installing
                                && let Some(offer) = &state.offer
                            {
                                state.cancelled_release = Some(offer.identity.clone());
                            }
                            Self::update_snapshot(state, |snapshot| {
                                snapshot.phase = if stale {
                                    AppUpdatePhase::Idle
                                } else {
                                    AppUpdatePhase::Cancelled
                                };
                                snapshot.downloaded = 0;
                                snapshot.total = None;
                                snapshot.speed = 0.0;
                                snapshot.error = None;
                            });
                        } else {
                            match result {
                                Ok(package) => {
                                    let source = package.source;
                                    let size = package.bytes.len() as u64;
                                    state.package = Some(package.clone());
                                    Self::update_snapshot(state, |snapshot| {
                                        snapshot.phase = AppUpdatePhase::Ready;
                                        snapshot.source = Some(source);
                                        snapshot.downloaded = size;
                                        snapshot.total = Some(size);
                                        snapshot.speed = 0.0;
                                        snapshot.error = None;
                                    });
                                    if install_after_download && !state.args.shutdown.is_cancelled()
                                    {
                                        let offer = state.offer.clone().expect(
                                            "a verified current download has a prepared update",
                                        );
                                        Self::start_install(myself.clone(), state, offer, package)
                                            .await?;
                                    } else {
                                        Self::recheck_core(state, None).await;
                                    }
                                }
                                Err(error) => Self::update_snapshot(state, |snapshot| {
                                    snapshot.phase = AppUpdatePhase::Failed;
                                    snapshot.error = Some(format!("{error:#}"));
                                }),
                            }
                        }
                    }
                    OperationResult::Installed(result) => {
                        if !installing {
                            return Ok(());
                        }
                        match result {
                            Ok(()) => Self::set_phase(state, AppUpdatePhase::Idle),
                            Err(error) => Self::update_snapshot(state, |snapshot| {
                                snapshot.phase = AppUpdatePhase::Ready;
                                snapshot.error = Some(format!("{error:#}"));
                            }),
                        }
                    }
                }
            }
            Message::OperationPanicked(id) => {
                if state
                    .operation
                    .as_ref()
                    .is_some_and(|operation| operation.id == id)
                {
                    panic!("application update operation child {id} panicked");
                }
            }
            Message::OperationFailed(id, error) => {
                if state
                    .operation
                    .as_ref()
                    .is_some_and(|operation| operation.id == id)
                {
                    return Err(error);
                }
            }
            Message::Attempt(id, source) => {
                if !Self::is_current_download(state, id) {
                    return Ok(());
                }
                Self::update_snapshot(state, |snapshot| {
                    if matches!(
                        snapshot.phase,
                        AppUpdatePhase::Downloading | AppUpdatePhase::Verifying
                    ) {
                        snapshot.phase = AppUpdatePhase::Downloading;
                        snapshot.source = Some(source);
                        snapshot.downloaded = 0;
                        snapshot.total = None;
                        snapshot.speed = 0.0;
                    }
                });
            }
            Message::Progress(id, sample) => {
                if !Self::is_current_download(state, id)
                    || state.snapshot.phase != AppUpdatePhase::Downloading
                {
                    return Ok(());
                }
                Self::update_snapshot(state, |snapshot| {
                    snapshot.downloaded = sample.downloaded;
                    snapshot.total = sample.total;
                    snapshot.speed = sample.speed;
                });
            }
            Message::Verifying(id) => {
                if !Self::is_current_download(state, id)
                    || state.snapshot.phase != AppUpdatePhase::Downloading
                {
                    return Ok(());
                }
                Self::update_snapshot(state, |snapshot| {
                    snapshot.phase = AppUpdatePhase::Verifying;
                    snapshot.speed = 0.0;
                    snapshot.error = None;
                });
            }
            Message::Download { automatic, reply } => {
                let intent = if automatic {
                    DownloadIntent::Automatic
                } else {
                    DownloadIntent::DownloadAndInstall
                };
                Self::start_download(myself.clone(), state, intent, reply).await?;
            }
            Message::Retry(expected, reply) => {
                if state.operation.is_none()
                    && state.snapshot.phase == AppUpdatePhase::Failed
                    && state.offer.is_some()
                    && state.package.is_none()
                    && state
                        .activity_run
                        .as_ref()
                        .is_some_and(|run| run.can_retry(expected))
                {
                    Self::start_download(myself, state, DownloadIntent::RetryDownload, Some(reply))
                        .await?;
                } else {
                    let _ = reply.send(Err(anyhow!("application update changed")));
                }
            }
            Message::Cancel(expected, reply) => match state.operation.as_ref() {
                Some(operation)
                    if expected.is_none_or(|id| id == operation.id)
                        && !operation.installing
                        && matches!(
                            state.snapshot.phase,
                            AppUpdatePhase::Downloading
                                | AppUpdatePhase::Cancelling
                                | AppUpdatePhase::Verifying
                        ) =>
                {
                    operation.cancellation.cancel();
                    Self::set_phase(state, AppUpdatePhase::Cancelling);
                    let _ = reply.send(Ok(state.snapshot.clone()));
                }
                _ => {
                    let _ = reply.send(Err(anyhow!("no cancellable application update download")));
                }
            },
            Message::Install(reply) => {
                if state.args.shutdown.is_cancelled() {
                    let _ = reply.send(Err(anyhow!("application is shutting down")));
                    return Ok(());
                }
                if state.operation.is_some() {
                    let _ = reply.send(Err(anyhow!("application update operation is busy")));
                    return Ok(());
                }
                if state.snapshot.phase != AppUpdatePhase::Ready {
                    let _ = reply.send(Err(anyhow!(
                        "application update package is not ready to install"
                    )));
                    return Ok(());
                }
                let (Some(offer), Some(package)) = (state.offer.clone(), state.package.clone())
                else {
                    let _ = reply.send(Err(anyhow!(
                        "no verified application update package is ready"
                    )));
                    return Ok(());
                };
                Self::start_install(myself.clone(), state, offer, package).await?;
                let _ = reply.send(Ok(state.snapshot.clone()));
            }
            Message::Discard(reply) => {
                if state.operation.is_some() || state.args.shutdown.is_cancelled() {
                    let _ = reply.send(Err(anyhow!(
                        "application update operation is busy or shutting down"
                    )));
                } else {
                    state.offer = None;
                    state.package = None;
                    Self::update_snapshot(state, |snapshot| {
                        snapshot.phase = AppUpdatePhase::Idle;
                        snapshot.core_compatibility = None;
                        snapshot.release = None;
                        snapshot.source = None;
                        snapshot.downloaded = 0;
                        snapshot.total = None;
                        snapshot.speed = 0.0;
                        snapshot.error = None;
                    });
                    let _ = reply.send(Ok(state.snapshot.clone()));
                }
            }
        }
        state.arm_timer();
        Ok(())
    }

    async fn handle_supervisor_evt(
        &self,
        _myself: ActorRef<Message>,
        event: SupervisionEvent,
        _state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        // Ordinary operation failures are returned through typed replies. An
        // actor failure is a lifecycle/invariant failure and stops this owner.
        if let SupervisionEvent::ActorFailed(_, error) = event {
            return Err(error);
        }
        Ok(())
    }

    async fn post_stop(
        &self,
        actor: ActorRef<Message>,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        if let Some(operation) = state.operation.take() {
            if operation.installing {
                // The platform installer can shut down this owner from its exit
                // hook. Its handoff must finish independently: keeping it linked
                // would let parent termination kill the install future before
                // the adapter's restart/recovery code runs.
                operation.child.unlink(actor.get_cell());
                drop(operation.monitor);
            } else {
                operation.cancellation.cancel();
                if let Some(monitor) = operation.monitor
                    && let Err(error) = monitor.await
                    && let Ok(panic) = error.try_into_panic()
                {
                    std::panic::resume_unwind(panic);
                }
            }
            operation.child.stop(None);
        }
        Ok(())
    }
}

struct Inner(ActorRef<Message>);
impl Drop for Inner {
    fn drop(&mut self) {
        self.0.stop(None);
    }
}

#[derive(Clone)]
pub struct AppUpdateClient(Arc<Inner>);

impl AppUpdateClient {
    pub async fn spawn(
        args: AppUpdateArgs,
        tasks: &TaskTracker,
    ) -> std::result::Result<Self, Error> {
        let (actor, _) = Actor::spawn(None, AppUpdateActor, args.clone())
            .await
            .map_err(|source| Error::SpawnActor { source })?;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, args.shutdown, actor.get_cell());
        Ok(Self(Arc::new(Inner(actor))))
    }

    async fn call(
        &self,
        make: impl FnOnce(RpcReplyPort<Result<AppUpdateSnapshot>>) -> Message,
    ) -> Result<AppUpdateSnapshot> {
        match self.0.0.call(make, None).await? {
            ractor::rpc::CallResult::Success(result) => result,
            _ => Err(anyhow!("application updater is unavailable")),
        }
    }

    /// Notify the update owner after the core or service lease has been released.
    pub(crate) fn recheck_core(&self) {
        let _ = self.0.0.cast(Message::RecheckCore);
    }

    pub(crate) async fn target_policy(
        &self,
    ) -> Result<Option<nyanpasu_contracts::core_compat::CorePolicy>> {
        match self.0.0.call(Message::Target, None).await? {
            ractor::rpc::CallResult::Success(result) => Ok(result),
            _ => Err(anyhow!("application update target unavailable")),
        }
    }

    pub async fn state(&self) -> Result<AppUpdateSnapshot> {
        self.call(Message::Get).await
    }
    pub async fn check(&self) -> Result<AppUpdateSnapshot> {
        self.call(Message::Check).await
    }
    pub async fn download(&self) -> Result<AppUpdateSnapshot> {
        self.call(|reply| Message::Download {
            automatic: false,
            reply: Some(reply),
        })
        .await
    }
    pub async fn cancel_download(&self) -> Result<AppUpdateSnapshot> {
        self.call(|reply| Message::Cancel(None, reply)).await
    }
    /// Cancel only if this operation is still the active download.
    pub async fn cancel_run(&self, id: u64) -> Result<AppUpdateSnapshot> {
        self.call(|reply| Message::Cancel(Some(id), reply)).await
    }
    /// Retry a failed download without attempting install, even if initiated manually.
    pub async fn retry_run(&self, id: u64) -> Result<AppUpdateSnapshot> {
        self.call(|reply| Message::Retry(id, reply)).await
    }
    pub async fn install(&self) -> Result<AppUpdateSnapshot> {
        self.call(Message::Install).await
    }
    pub async fn discard(&self) -> Result<AppUpdateSnapshot> {
        self.call(Message::Discard).await
    }
    pub fn configure(&self, settings: AppUpdateSettings) {
        let _ = self.0.0.cast(Message::Configure(settings));
    }
}

#[cfg(test)]
mod tests;
