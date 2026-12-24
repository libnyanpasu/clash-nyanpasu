//! The process of a native window, such as the widget or the tray menu, as the
//! owner that started it sees it.

use std::{future::Future, time::Duration};

use nyanpasu_core::client::effects::status::failure_text;
use tokio::time::Instant;

/// How long a running process gets to take the farewell, and then to leave.
const STOP_GRACE: Duration = Duration::from_millis(500);

#[async_trait::async_trait]
pub(crate) trait WindowProcess: Send + 'static {
    /// The exit status once the process has exited, `None` while it runs. An
    /// error means the status could not be read, which proves nothing.
    fn try_exit(&mut self) -> std::io::Result<Option<String>>;
    /// Resolves once the process has exited, describing how.
    async fn exited(&mut self) -> std::io::Result<String>;
    /// Kills the process and reaps it.
    async fn kill(&mut self) -> std::io::Result<()>;
}

/// Only a read exit status counts as an exit: a process whose status cannot
/// be read is treated as still running.
pub(crate) fn has_exited(process: &mut Box<dyn WindowProcess>) -> bool {
    match process.try_exit() {
        Ok(status) => status.is_some(),
        Err(error) => {
            tracing::warn!("failed to read the window process status: {error}");
            false
        }
    }
}

/// Kills the process unless it has exited, and says whether its exit is
/// confirmed by `deadline`.
pub(crate) async fn exit_confirmed(
    process: &mut Box<dyn WindowProcess>,
    deadline: Instant,
) -> bool {
    if has_exited(process) {
        return true;
    }
    match tokio::time::timeout_at(deadline, process.kill()).await {
        Ok(Ok(())) => true,
        Ok(Err(error)) => {
            tracing::warn!("failed to kill window process: {error}");
            has_exited(process)
        }
        Err(_) => false,
    }
}

/// Tells the process to leave through `farewell`, gives it a moment, and kills
/// it if it is still there. Says whether its exit is confirmed by `deadline`.
pub(crate) async fn stop<E>(
    process: &mut Box<dyn WindowProcess>,
    farewell: impl Future<Output = Result<(), E>>,
    deadline: Instant,
) -> bool
where
    E: std::error::Error + 'static,
{
    if !has_exited(process) {
        // A process that does not read must leave time for the kill.
        let told_by = deadline.min(Instant::now() + STOP_GRACE);
        match tokio::time::timeout_at(told_by, farewell).await {
            Ok(Ok(())) => {
                let grace = deadline.min(Instant::now() + STOP_GRACE);
                let _ = tokio::time::timeout_at(grace, process.exited()).await;
            }
            Ok(Err(error)) => tracing::warn!(
                "failed to tell a window process to leave: {}",
                failure_text(&error)
            ),
            Err(_) => tracing::warn!("a window process was not told to leave in time"),
        }
    }
    exit_confirmed(process, deadline).await
}

#[async_trait::async_trait]
impl WindowProcess for tokio::process::Child {
    fn try_exit(&mut self) -> std::io::Result<Option<String>> {
        Ok(self.try_wait()?.map(|status| status.to_string()))
    }

    async fn exited(&mut self) -> std::io::Result<String> {
        Ok(self.wait().await?.to_string())
    }

    async fn kill(&mut self) -> std::io::Result<()> {
        tokio::process::Child::kill(self).await
    }
}
