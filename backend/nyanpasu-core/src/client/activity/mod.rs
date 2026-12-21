//! Process-local activity log. The actor serializes owner reports, view state and
//! history edits, independently of webview and event-delivery lifetimes.

mod actor;
mod configuration;
mod core_download;
mod model;
pub mod policy;
mod runtime;
mod summary;
mod synchronization;
mod tasks;
#[cfg(test)]
mod tests;
mod updates;

use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use nyanpasu_runtime_values::activity::{
    ActionReceipt, ActionRequest, ActivityDelta, ActivityReceipt, ActivitySnapshot,
    ActivitySummary, ActivitySummaryDelta, ClearReceipt, ClearRequest, NoticeVersion, ReadThrough,
    RestoreReceipt, RestoreRequest,
};
use ractor::{Actor, ActorRef, RpcReplyPort, rpc::CallResult};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use self::actor::{ActivityActor, Message};
pub(crate) use self::synchronization::Cycle;
pub(super) use self::updates::UpdateRun;
pub use self::{
    model::{Fact, NoticeFact, Producer},
    tasks::{TaskFact, TaskUpdate},
};
use super::NyanpasuClient;

/// Fixed public failures. No production error or untrusted request text crosses this boundary.
#[derive(Debug, Clone, Copy, PartialEq, Eq, snafu::Snafu, serde::Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ActivityError {
    #[snafu(display("activity log unavailable"))]
    Unavailable,
    #[snafu(display("activity instance changed"))]
    EpochMismatch,
    #[snafu(display("activity target changed"))]
    StaleTarget,
    #[snafu(display("invalid activity selection"))]
    InvalidSelection,
    #[snafu(display("undo unavailable or expired"))]
    UndoExpired,
    #[snafu(display("undo belongs to another caller"))]
    WrongOwner,
}

/// Both projections are committed before either output is attempted.
pub struct CommittedActivity {
    pub full: ActivityDelta,
    pub summary: Option<ActivitySummaryDelta>,
}

/// Deliver both streams independently. Failure must not alter committed state.
pub trait ActivityEventSink: Send + Sync + 'static {
    /// Each projection can be resynchronized independently after a lost frame.
    fn publish(&self, batch: &CommittedActivity) -> Result<(), PublishFailure>;
}

/// A committed batch could not reach at least one destination.
#[derive(Debug, snafu::Snafu)]
#[snafu(display("activity delivery failed"))]
pub struct PublishFailure;

/// The desktop policy owner accepts changes by cast, without waiting for a window.
pub trait ActivityNotificationSink: Send + Sync + 'static {
    /// Reconcile notification candidates with a committed desktop transaction.
    fn changed(&self, delta: &ActivityDelta) -> Result<(), PublishFailure>;
}

/// Hosts create the owner before starting any producers.
pub struct ActivityArgs {
    pub shutdown: CancellationToken,
    pub events: Option<Arc<dyn ActivityEventSink>>,
    pub notifications: Option<Arc<dyn ActivityNotificationSink>>,
    pub notifications_enabled: bool,
}

/// Read and command handle retained by the facade.
#[derive(Clone)]
pub struct ActivityLogClient {
    actor: ActorRef<Message>,
}

/// Write-only handle scoped to a single generation of a serial producer.
#[derive(Clone)]
pub struct ActivityReporter {
    actor: ActorRef<Message>,
    source: Producer,
    instance: String,
    sequence: Arc<AtomicU64>,
}

impl ActivityReporter {
    /// Deliver one owner transaction. Sequence numbers start at one.
    pub fn observe(&self, sequence: u64, facts: Vec<Fact>) {
        self.send(sequence, actor::Observation::Facts(facts));
    }

    fn report(&self, observation: actor::Observation) {
        self.send(self.sequence.fetch_add(1, Ordering::Relaxed), observation);
    }

    fn send(&self, sequence: u64, observation: actor::Observation) {
        if self
            .actor
            .cast(Message::Observe {
                source: self.source,
                instance: self.instance.clone(),
                sequence,
                observation,
            })
            .is_err()
        {
            tracing::warn!(target:"nyanpasu::activity",source=?self.source,outcome="unavailable");
        }
    }
}

impl ActivityLogClient {
    pub(super) fn notifications(&self, enabled: bool) {
        if self.actor.cast(Message::Notifications(enabled)).is_err() {
            tracing::warn!(target:"nyanpasu::activity",outcome="unavailable");
        }
    }
    /// Spawn one journal and register its drain with the host.
    pub async fn spawn(args: ActivityArgs, tasks: &TaskTracker) -> Result<Self, ractor::SpawnErr> {
        let shutdown = args.shutdown.clone();
        let (actor, _handle) = Actor::spawn(None, ActivityActor, args).await?;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, actor.get_cell());
        Ok(Self { actor })
    }

    /// Replaces the previous reporter for this source before any new facts arrive.
    pub fn reporter(&self, source: Producer) -> ActivityReporter {
        let instance = nanoid::nanoid!();
        if self
            .actor
            .cast(Message::Register {
                source,
                instance: instance.clone(),
            })
            .is_err()
        {
            tracing::warn!(target:"nyanpasu::activity",?source,outcome="unavailable");
        }
        ActivityReporter {
            actor: self.actor.clone(),
            source,
            instance,
            sequence: Arc::new(AtomicU64::new(1)),
        }
    }

    async fn call<T: Send + 'static>(
        &self,
        message: impl FnOnce(RpcReplyPort<Result<T, ActivityError>>) -> Message,
    ) -> Result<T, ActivityError> {
        match self.actor.call(message, None).await {
            Ok(CallResult::Success(result)) => result,
            _ => Err(ActivityError::Unavailable),
        }
    }
}

#[derive(Clone, Copy)]
enum TaskCommand {
    Cancel,
    Retry,
}

impl NyanpasuClient {
    /// Cancel only the operation identified by the clicked task.
    pub async fn cancel_task(
        &self,
        request: ActionRequest,
    ) -> Result<ActionReceipt, ActivityError> {
        self.run_action(request, TaskCommand::Cancel).await
    }

    /// Re-download a failed package. Installation requires a separate explicit action.
    pub async fn retry_task(&self, request: ActionRequest) -> Result<ActionReceipt, ActivityError> {
        self.run_action(request, TaskCommand::Retry).await
    }

    #[tracing::instrument(target = "nyanpasu::activity", level = "debug", skip_all)]
    async fn run_action(
        &self,
        request: ActionRequest,
        command: TaskCommand,
    ) -> Result<ActionReceipt, ActivityError> {
        let run = self
            .inner
            .activity
            .call(|reply| Message::Validate(request.clone(), command, reply))
            .await?;
        let updater = &self.inner.app_updater;
        match command {
            TaskCommand::Cancel => updater.cancel_run(run).await,
            TaskCommand::Retry => updater.retry_run(run).await,
        }
        .map_err(|_| ActivityError::StaleTarget)?;
        tracing::debug!(target:"nyanpasu::activity",task_id=%request.task_id.0,outcome="accepted");
        Ok(ActionReceipt {
            epoch: request.epoch,
            task_id: request.task_id,
            accepted_run: request.expected_run,
        })
    }
    /// Reads the complete desktop projection.
    pub async fn get_activity(&self) -> Result<ActivitySnapshot, ActivityError> {
        self.inner.activity.call(Message::Snapshot).await
    }

    /// Reads only the system subset.
    pub async fn get_activity_summary(&self) -> Result<ActivitySummary, ActivityError> {
        self.inner.activity.call(Message::Summary).await
    }

    /// Advances the shared desktop read cursor.
    #[tracing::instrument(target = "nyanpasu::activity", level = "debug", skip_all)]
    pub async fn mark_activity_read(
        &self,
        request: ReadThrough,
    ) -> Result<ActivityReceipt, ActivityError> {
        self.inner
            .activity
            .call(|reply| Message::Read(request, reply))
            .await
    }

    /// Suppresses one occurrence without resolving it.
    #[tracing::instrument(target = "nyanpasu::activity", level = "debug", skip_all)]
    pub async fn dismiss_notice(
        &self,
        request: NoticeVersion,
    ) -> Result<ActivityReceipt, ActivityError> {
        self.inner
            .activity
            .call(|reply| Message::Dismiss(request, reply))
            .await
    }

    /// Freezes an undo copy for the trusted caller.
    #[tracing::instrument(target = "nyanpasu::activity", level = "debug", skip_all)]
    pub async fn clear_activity_history(
        &self,
        owner: String,
        request: ClearRequest,
    ) -> Result<ClearReceipt, ActivityError> {
        self.inner
            .activity
            .call(|reply| Message::Clear(owner, request, reply))
            .await
    }

    /// Merges a single-use undo copy into current history.
    #[tracing::instrument(target = "nyanpasu::activity", level = "debug", skip_all)]
    pub async fn restore_activity_history(
        &self,
        owner: String,
        request: RestoreRequest,
    ) -> Result<RestoreReceipt, ActivityError> {
        self.inner
            .activity
            .call(|reply| Message::Restore(owner, request, reply))
            .await
    }
}
