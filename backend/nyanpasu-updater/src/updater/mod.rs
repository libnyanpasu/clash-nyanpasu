use anyhow::{Result, anyhow};
use nyanpasu_config::application::ClashCore;
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use serde::{Deserialize, Serialize};
pub use shared::CoreTypeMeta;
use shared::get_arch;
use specta::Type;
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

pub mod artifact;
mod geodata;
mod instance;
mod mirrors;
pub(crate) mod ports;
mod shared;
mod space;
pub use instance::{
    HttpUpdaterBackend, UpdaterProgressState, UpdaterProgressSummary, UpdaterState, UpdaterSummary,
};
use ports::{CoreUpdateInstaller, UpdaterBackend, UpdaterProgress};

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to spawn actor"))]
    SpawnActor { source: ractor::SpawnErr },
}

#[derive(Deserialize, Serialize, Clone, Debug)]
pub struct ManifestVersion {
    manifest_version: u64,
    latest: ManifestVersionLatest,
    arch_template: ArchTemplate,
    updated_at: String,
}

// TODO: manifest v2 should be kebad-case
#[derive(Deserialize, Serialize, Clone, Debug, Type)]
pub struct ManifestVersionLatest {
    mihomo: String,
    mihomo_alpha: String,
    clash_rs: String,
    clash_rs_alpha: String,
    meow: String,
    #[serde(default)]
    meow_alpha: String,
}

#[derive(Deserialize, Serialize, Default, Clone, Debug)]
pub struct ArchTemplate {
    mihomo: HashMap<String, String>,
    mihomo_alpha: HashMap<String, String>,
    clash_rs: HashMap<String, String>,
    clash_rs_alpha: HashMap<String, String>,
    meow: HashMap<String, String>,
    #[serde(default)]
    meow_alpha: HashMap<String, String>,
}

impl Default for ManifestVersion {
    fn default() -> Self {
        Self {
            manifest_version: 0,
            latest: ManifestVersionLatest::default(),
            arch_template: ArchTemplate::default(),
            updated_at: "".to_string(),
        }
    }
}

impl Default for ManifestVersionLatest {
    fn default() -> Self {
        Self {
            mihomo: "".to_string(),
            mihomo_alpha: "".to_string(),
            clash_rs: "".to_string(),
            clash_rs_alpha: "".to_string(),
            meow: "".to_string(),
            meow_alpha: "".to_string(),
        }
    }
}

impl ManifestVersion {
    pub(self) fn get_matches(&self, core_type: &ClashCore) -> Option<(String, CoreTypeMeta)> {
        if !shared::runs_here(*core_type) {
            return None;
        }
        let arch = get_arch().ok()?;
        match core_type {
            ClashCore::Mihomo => Some((
                shared::mihomo_template(
                    &self.arch_template.mihomo,
                    arch,
                    shared::supports_x86_64_v2(),
                )?
                .replace("{}", &self.latest.mihomo),
                CoreTypeMeta::Mihomo(self.latest.mihomo.clone()),
            )),
            ClashCore::MihomoAlpha => Some((
                shared::mihomo_template(
                    &self.arch_template.mihomo_alpha,
                    arch,
                    shared::supports_x86_64_v2(),
                )?
                .replace("{}", &self.latest.mihomo_alpha),
                CoreTypeMeta::MihomoAlpha,
            )),
            ClashCore::ClashRs => Some((
                self.arch_template
                    .clash_rs
                    .get(arch)?
                    .clone()
                    .replace("{}", &self.latest.clash_rs),
                CoreTypeMeta::ClashRs(self.latest.clash_rs.clone()),
            )),
            ClashCore::ClashRsAlpha => Some((
                self.arch_template
                    .clash_rs_alpha
                    .get(arch)?
                    .clone()
                    .replace("{}", &self.latest.clash_rs_alpha),
                CoreTypeMeta::ClashRsAlpha,
            )),
            ClashCore::Meow => Some((
                self.arch_template
                    .meow
                    .get(arch)?
                    .clone()
                    .replace("{}", &self.latest.meow),
                CoreTypeMeta::Meow(self.latest.meow.clone()),
            )),
            ClashCore::MeowAlpha => {
                if !shared::is_alpha_version(&self.latest.meow_alpha) {
                    return None;
                }
                Some((
                    self.arch_template
                        .meow_alpha
                        .get(arch)?
                        .clone()
                        .replace("{}", &self.latest.meow_alpha),
                    CoreTypeMeta::MeowAlpha(self.latest.meow_alpha.clone()),
                ))
            }
        }
    }
}

const RETENTION: Duration = Duration::from_secs(300);
const MAX_TASKS: usize = 64;

enum Message {
    Fetch(RpcReplyPort<Result<ManifestVersionLatest>>),
    Fetched(Box<Result<(ManifestVersion, (String, Instant))>>),
    Start(ClashCore, RpcReplyPort<Result<usize>>),
    Inspect(usize, RpcReplyPort<Result<UpdaterSummary>>),
    Progress(usize, UpdaterState, Option<crate::download::DownloadStatus>),
    Finished(usize, Result<()>),
    Prune(Instant),
}

/// Receives admitted jobs and authoritative progress without raw download errors.
/// Implementations must not block the updater mailbox.
pub trait UpdaterObserver: Send + Sync + 'static {
    /// Called in owner order. Only the worker result can publish a terminal frame.
    fn changed(&self, core: ClashCore, summary: UpdaterProgressSummary);
}

struct Task {
    last_progress: Option<Instant>,
    core: ClashCore,
    summary: UpdaterSummary,
    worker: Option<tokio::task::JoinHandle<()>>,
    finished: Option<Instant>,
}
struct Args {
    observer: Option<Arc<dyn UpdaterObserver>>,
    backend: Arc<dyn UpdaterBackend>,
    installer: Arc<dyn CoreUpdateInstaller>,
    /// Once cancelled, nothing new is admitted and fetches and downloads end;
    /// an extraction or install that already started is awaited.
    shutdown: CancellationToken,
}
struct State {
    args: Args,
    manifest: ManifestVersion,
    mirror: Option<(String, Instant)>,
    tasks: HashMap<usize, Task>,
    next_id: usize,
    fetch: Option<tokio::task::JoinHandle<()>>,
    fetch_waiters: Vec<RpcReplyPort<Result<ManifestVersionLatest>>>,
    timer: tokio::task::JoinHandle<()>,
}
impl Drop for State {
    fn drop(&mut self) {
        self.timer.abort();
        if let Some(task) = self.fetch.take() {
            task.abort();
        }
        for task in self.tasks.values_mut() {
            if let Some(worker) = task.worker.take() {
                worker.abort();
            }
        }
    }
}
struct UpdaterActor;
impl Actor for UpdaterActor {
    type Msg = Message;
    type State = State;
    type Arguments = Args;
    async fn pre_start(
        &self,
        actor: ActorRef<Message>,
        args: Args,
    ) -> Result<State, ActorProcessingErr> {
        let timer = tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
                if actor.cast(Message::Prune(Instant::now())).is_err() {
                    break;
                }
            }
        });
        Ok(State {
            args,
            manifest: ManifestVersion::default(),
            mirror: None,
            tasks: HashMap::new(),
            next_id: 0,
            fetch: None,
            fetch_waiters: Vec::new(),
            timer,
        })
    }
    async fn handle(
        &self,
        actor: ActorRef<Message>,
        message: Message,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            Message::Fetch(reply) => {
                if reply.is_closed() {
                    return Ok(());
                }
                if state.args.shutdown.is_cancelled() || state.fetch_waiters.len() >= MAX_TASKS {
                    let _ = reply.send(Err(anyhow!("updater is shutting down or busy")));
                    return Ok(());
                }
                state.fetch_waiters.push(reply);
                if state.fetch.is_none() {
                    let backend = state.args.backend.clone();
                    let mirror = state.mirror.clone();
                    state.fetch = Some(tokio::spawn(async move {
                        let result = backend.fetch_manifest(mirror).await;
                        let _ = actor.cast(Message::Fetched(Box::new(result)));
                    }));
                }
            }
            Message::Fetched(result) => {
                state.fetch.take();
                let result = (*result).map(|(mut manifest, mirror)| {
                    // An empty version offers no download.
                    for (core, version) in [
                        (ClashCore::ClashRs, &mut manifest.latest.clash_rs),
                        (ClashCore::ClashRsAlpha, &mut manifest.latest.clash_rs_alpha),
                    ] {
                        if !shared::runs_here(core) {
                            version.clear();
                        }
                    }
                    state.manifest = manifest;
                    state.mirror = Some(mirror);
                    state.manifest.latest.clone()
                });
                for reply in state.fetch_waiters.drain(..) {
                    let _ = reply.send(
                        result
                            .as_ref()
                            .cloned()
                            .map_err(|error| anyhow!("{error:#}")),
                    );
                }
            }
            Message::Start(core, reply) => {
                if reply.is_closed() {
                    return Ok(());
                }
                if state.args.shutdown.is_cancelled() {
                    let _ = reply.send(Err(anyhow!("updater is shutting down")));
                    return Ok(());
                }
                // A repeated request observes the admitted operation instead of downloading/installing twice.
                if let Some(task) = state
                    .tasks
                    .values()
                    .find(|task| task.core == core && task.finished.is_none())
                {
                    let _ = reply.send(Ok(task.summary.id));
                    return Ok(());
                }
                if state.tasks.len() >= MAX_TASKS {
                    let _ = reply.send(Err(anyhow!("too many retained updater tasks")));
                    return Ok(());
                }
                if !shared::runs_here(core) {
                    let _ = reply.send(Err(anyhow!(
                        "{core} publishes no build that runs on this platform"
                    )));
                    return Ok(());
                }
                let Some((artifact, tag)) = state.manifest.get_matches(&core) else {
                    let _ = reply.send(Err(anyhow!(
                        "fetch latest versions before updating {core:?}"
                    )));
                    return Ok(());
                };
                let Some((mirror, _)) = state.mirror.clone() else {
                    let _ = reply.send(Err(anyhow!("updater mirror is unavailable")));
                    return Ok(());
                };
                state.next_id += 1;
                let id = state.next_id;
                let backend = state.args.backend.clone();
                let installer = state.args.installer.clone();
                let progress_actor = actor.clone();
                let progress = UpdaterProgress::new(move |status, download| {
                    let _ = progress_actor.cast(Message::Progress(id, status, download));
                });
                let shutdown = state.args.shutdown.clone();
                let worker = tokio::spawn(async move {
                    let result = async {
                        let prepared = backend
                            .prepare(core, mirror, artifact, tag, progress, &shutdown)
                            .await?;
                        installer.install(prepared).await
                    }
                    .await;
                    let _ = actor.cast(Message::Finished(id, result));
                });
                state.tasks.insert(
                    id,
                    Task {
                        core,
                        summary: UpdaterSummary {
                            id,
                            state: UpdaterState::Idle,
                            downloader: crate::download::DownloadStatus {
                                state: Default::default(),
                                downloaded: 0,
                                total: 0,
                                speed: 0.0,
                            },
                        },
                        worker: Some(worker),
                        last_progress: None,
                        finished: None,
                    },
                );
                if let Some(observer) = &state.args.observer {
                    observer.changed(core, (&state.tasks[&id].summary).into())
                }
                let _ = reply.send(Ok(id));
            }
            Message::Inspect(id, reply) => {
                let _ = reply.send(
                    state
                        .tasks
                        .get(&id)
                        .map(|task| task.summary.clone())
                        .ok_or_else(|| anyhow!("updater does not exist")),
                );
            }
            Message::Progress(id, progress, download) => {
                if let Some(task) = state.tasks.get_mut(&id) {
                    // The worker owns installation. Ignore optimistic terminal reports and
                    // callbacks arriving after the worker released its slot.
                    if task.finished.is_some()
                        || matches!(
                            progress,
                            UpdaterState::Done | UpdaterState::Failed(_) | UpdaterState::Idle
                        )
                    {
                        return Ok(());
                    }
                    let step_changed = UpdaterProgressState::from(&task.summary.state)
                        != UpdaterProgressState::from(&progress);
                    task.summary.state = progress;
                    if let Some(download) = download {
                        task.summary.downloader = download;
                    }
                    if let Some(observer) = &state.args.observer
                        && (step_changed
                            || task
                                .last_progress
                                .is_none_or(|last| last.elapsed() >= Duration::from_millis(250)))
                    {
                        task.last_progress = Some(Instant::now());
                        observer.changed(task.core, (&task.summary).into());
                    }
                }
            }
            Message::Finished(id, result) => {
                if let Some(task) = state.tasks.get_mut(&id) {
                    if task.worker.take().is_none() {
                        return Ok(());
                    }
                    task.summary.state = match result {
                        Ok(()) => UpdaterState::Done,
                        Err(error) => UpdaterState::Failed(format!("{error:#}")),
                    };
                    task.finished = Some(Instant::now());
                    if let Some(observer) = &state.args.observer {
                        observer.changed(task.core, (&task.summary).into())
                    }
                }
            }
            Message::Prune(now) if !state.args.shutdown.is_cancelled() => {
                state.tasks.retain(|_, task| {
                    task.worker.is_some()
                        || task.finished.is_none_or(|finished| {
                            now.saturating_duration_since(finished) < RETENTION
                        })
                });
            }
            Message::Prune(_) => {}
        }
        Ok(())
    }

    /// Ends the fetch and waits for every worker: a download ends with the
    /// shutdown token, and an extraction or install that started finishes
    /// first.
    async fn post_stop(
        &self,
        _actor: ActorRef<Message>,
        state: &mut State,
    ) -> Result<(), ActorProcessingErr> {
        state.timer.abort();
        if let Some(fetch) = state.fetch.take() {
            fetch.abort();
            let _ = fetch.await;
        }
        for waiter in state.fetch_waiters.drain(..) {
            let _ = waiter.send(Err(anyhow!("updater is shutting down")));
        }
        for task in state.tasks.values_mut() {
            if let Some(worker) = task.worker.take()
                && let Err(error) = worker.await
                && let Ok(panic) = error.try_into_panic()
            {
                std::panic::resume_unwind(panic);
            }
        }
        Ok(())
    }
}
struct ClientInner(ActorRef<Message>);
impl Drop for ClientInner {
    fn drop(&mut self) {
        self.0.stop(None);
    }
}
#[derive(Clone)]
/// Typed owner client; shutdown cancels downloads and waits for extraction and installation.
pub struct UpdaterClient(Arc<ClientInner>);
impl UpdaterClient {
    pub async fn spawn(
        observer: Option<Arc<dyn UpdaterObserver>>,
        backend: Arc<dyn UpdaterBackend>,
        installer: Arc<dyn CoreUpdateInstaller>,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> std::result::Result<Self, Error> {
        let (actor, _) = Actor::spawn(
            None,
            UpdaterActor,
            Args {
                observer,
                backend,
                installer,
                shutdown: shutdown.clone(),
            },
        )
        .await
        .map_err(|source| Error::SpawnActor { source })?;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, actor.get_cell());
        Ok(Self(Arc::new(ClientInner(actor))))
    }
    async fn call<T: Send + 'static>(
        &self,
        message: impl FnOnce(RpcReplyPort<Result<T>>) -> Message,
    ) -> Result<T> {
        match self.0.0.call(message, None).await? {
            ractor::rpc::CallResult::Success(result) => result,
            _ => Err(anyhow!("updater is unavailable")),
        }
    }
    pub async fn fetch_latest(&self) -> Result<ManifestVersionLatest> {
        self.call(Message::Fetch).await
    }
    pub async fn update(&self, core: ClashCore) -> Result<usize> {
        self.call(|reply| Message::Start(core, reply)).await
    }
    pub async fn inspect(&self, id: usize) -> Result<UpdaterSummary> {
        self.call(|reply| Message::Inspect(id, reply)).await
    }
}

#[cfg(any(test, feature = "test-support"))]
pub mod test_support;

#[cfg(test)]
mod tests;
