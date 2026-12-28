//! Tracks owner drains and boundary producers until their shutdown token is cancelled.

use std::future::Future;

use ractor::{Actor, ActorCell, ActorRef, SpawnErr};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

/// Register the drain before handing the newly started owner to callers.
pub async fn spawn_tracked<A: Actor>(
    tasks: &TaskTracker,
    token: CancellationToken,
    actor: A,
    args: A::Arguments,
) -> Result<ActorRef<A::Msg>, SpawnErr> {
    let (owner, _) = A::spawn(None, actor, args).await?;
    drain_on_shutdown(tasks, token, owner.get_cell());
    Ok(owner)
}

/// Spawns the tracked task that drains `cell` once `token` is cancelled: what
/// is already queued is still handled, anything sent later is refused, and the
/// task ends once the actor, its `post_stop` included, has stopped.
pub fn drain_on_shutdown(tasks: &TaskTracker, token: CancellationToken, cell: ActorCell) {
    tasks.spawn(async move {
        token.cancelled().await;
        // An actor that has already stopped refuses the drain, and there is
        // nothing left to wait for.
        let _ = cell.drain_and_wait(None).await;
    });
}

/// Wraps a boundary producer so that it ends once `token` is cancelled.
/// Tracking starts here rather than when the returned future is spawned, and a
/// producer wrapped after the cancel never runs.
pub fn track_until_shutdown<F>(
    tasks: &TaskTracker,
    token: &CancellationToken,
    producer: F,
) -> impl Future<Output = ()> + Send + 'static
where
    F: Future<Output = ()> + Send + 'static,
{
    let token = token.clone();
    tasks.track_future(async move {
        tokio::select! {
            biased;
            () = token.cancelled() => {}
            () = producer => {}
        }
    })
}
