use anyhow::{Result, anyhow};
use nyanpasu_config::application::ClashCore;
pub use ports::CoreSelection;
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};

use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

pub mod artifact;
mod geodata;
mod instance;
pub(crate) mod ports;
pub use instance::{
    HttpUpdaterBackend, UpdaterProgressState, UpdaterProgressSummary, UpdaterState, UpdaterSummary,
};
use ports::{CoreUpdateInstaller, UpdaterBackend, UpdaterProgress};

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to spawn actor"))]
    SpawnActor { source: ractor::SpawnErr },
}

const RETENTION: Duration = Duration::from_secs(300);
const MAX_TASKS: usize = 64;

enum Message {
    Fetch(RpcReplyPort<Result<()>>),
    Fetched(Result<()>),
    Start(ClashCore, CoreSelection, RpcReplyPort<Result<usize>>),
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
    selection: CoreSelection,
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
    tasks: HashMap<usize, Task>,
    next_id: usize,
    fetch: Option<tokio::task::JoinHandle<()>>,
    fetch_waiters: Vec<RpcReplyPort<Result<()>>>,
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
                    state.fetch = Some(tokio::spawn(async move {
                        let result = backend.refresh().await;
                        let _ = actor.cast(Message::Fetched(result));
                    }));
                }
            }
            Message::Fetched(result) => {
                state.fetch.take();
                for reply in state.fetch_waiters.drain(..) {
                    let _ = reply.send(
                        result
                            .as_ref()
                            .cloned()
                            .map_err(|error| anyhow!("{error:#}")),
                    );
                }
            }
            Message::Start(core, selection, reply) => {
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
                    if task.selection != selection {
                        let _ = reply.send(Err(anyhow!(
                            "a different version or variant is being installed"
                        )));
                        return Ok(());
                    }
                    let _ = reply.send(Ok(task.summary.id));
                    return Ok(());
                }
                if state.tasks.len() >= MAX_TASKS {
                    let _ = reply.send(Err(anyhow!("too many retained updater tasks")));
                    return Ok(());
                }
                state.next_id += 1;
                let id = state.next_id;
                let backend = state.args.backend.clone();
                let installer = state.args.installer.clone();
                let progress_actor = actor.clone();
                let progress = UpdaterProgress::new(move |status, download| {
                    let _ = progress_actor.cast(Message::Progress(id, status, download));
                });
                let shutdown = state.args.shutdown.clone();
                let requested = selection.clone();
                let worker = tokio::spawn(async move {
                    let result = async {
                        let prepared = backend
                            .prepare(core, requested, progress, &shutdown)
                            .await?;
                        installer.install(prepared).await
                    }
                    .await;
                    let _ = actor.cast(Message::Finished(id, result));
                });
                state.tasks.insert(
                    id,
                    Task {
                        selection,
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
    pub async fn refresh(&self) -> Result<()> {
        self.call(Message::Fetch).await
    }
    pub async fn update(&self, core: ClashCore, selection: CoreSelection) -> Result<usize> {
        self.call(|reply| Message::Start(core, selection, reply))
            .await
    }
    pub async fn inspect(&self, id: usize) -> Result<UpdaterSummary> {
        self.call(|reply| Message::Inspect(id, reply)).await
    }
}

#[cfg(any(test, feature = "test-support"))]
pub mod test_support;

#[cfg(test)]
mod tests;
