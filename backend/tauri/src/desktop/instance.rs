//! The desktop's single-instance claim: run as the primary instance of a
//! configuration directory, or hand this launch to the one that already is.

use std::{
    path::{Path, PathBuf},
    time::Duration,
};

use nyanpasu_single_instance::{
    endpoint::Namespace,
    instance::{Claim, ClaimError, Launch, Launches, NotifyError, Primary, claim},
};
use snafu::Snafu;
use tauri::{AppHandle, Manager as _};
use tokio::time::Instant;

use super::{deep_link, first_run::EntryTrigger};
use crate::utils::exit::ExitBoundary;

/// How long a launch keeps trying to reach the primary. It covers a restart,
/// whose old process may still own the endpoint while the new one starts.
const HAND_OFF_BUDGET: Duration = Duration::from_secs(5);
const RETRY_INTERVAL: Duration = Duration::from_millis(250);
/// Wait slightly longer when a non-elevated launch observes a shutting-down primary so
/// a waiting elevated launch or relauncher gets first crack at claiming the endpoint.
const SHUTDOWN_RETRY_INTERVAL: Duration = Duration::from_millis(500);
/// How long a launch waits for a yielding or shutting-down primary to exit. The primary
/// stops its core and restores the system proxy first, which can take several seconds.
const YIELD_BUDGET: Duration = Duration::from_secs(30);

/// What this process does after [`acquire`].
#[derive(Debug)]
pub enum Acquired {
    /// This process is the primary; later launches arrive here.
    Primary(Launches),
    /// The primary instance took this launch; this process should exit.
    HandedOff,
    /// The claim itself failed, so no instance is protected; startup goes on.
    Unchecked(ClaimError),
}

/// Failure to hand this launch off to an existing primary or replace it.
#[derive(Debug, Snafu)]
pub enum HandOffError {
    #[snafu(display(
        "another instance owns {} but did not take this launch",
        root.display()
    ))]
    NotAcknowledged { root: PathBuf, source: NotifyError },
    #[snafu(display(
        "primary instance (pid {primary_pid}) for {} is exiting but did not release it within {timeout:?}",
        root.display()
    ))]
    NotReleased {
        root: PathBuf,
        primary_pid: u32,
        timeout: Duration,
    },
}

enum AcquireMode {
    HandOff { deadline: Instant },
    WaitingForExit { primary_pid: u32, deadline: Instant },
}

fn retry_interval(launch: &Launch, mode: &AcquireMode) -> Duration {
    if launch.elevated || matches!(mode, AcquireMode::HandOff { .. }) {
        RETRY_INTERVAL
    } else {
        SHUTDOWN_RETRY_INTERVAL
    }
}

/// Claims the instance of `root`, or hands this process's launch to its owner.
///
/// A primary that cannot be reached is retried for a few seconds, claiming the
/// endpoint again in case its owner was exiting. When a primary is yielding or
/// shutting down, we keep polling until the endpoint is released or a new
/// owner takes it over (for example, another elevated launch or a restart).
///
/// # Errors
/// Fails when another instance keeps the endpoint without taking the launch, or
/// starts exiting without releasing it within [`YIELD_BUDGET`].
pub async fn acquire(namespace: Namespace, root: &Path) -> Result<Acquired, HandOffError> {
    acquire_with(
        namespace,
        root,
        Launch::current(),
        HAND_OFF_BUDGET,
        YIELD_BUDGET,
    )
    .await
}

async fn acquire_with(
    namespace: Namespace,
    root: &Path,
    launch: Launch,
    hand_off_budget: Duration,
    yield_budget: Duration,
) -> Result<Acquired, HandOffError> {
    let mut mode = AcquireMode::HandOff {
        deadline: Instant::now() + hand_off_budget,
    };
    loop {
        let peer = match claim(namespace, root).await {
            Ok(Claim::Primary(primary)) => return Ok(Acquired::Primary(primary.into_launches())),
            Ok(Claim::AlreadyRunning(peer)) => peer,
            Err(error) => return Ok(Acquired::Unchecked(error)),
        };
        match peer.notify(&launch).await {
            Ok(acknowledged) if acknowledged.yielding || acknowledged.shutting_down => {
                match mode {
                    AcquireMode::WaitingForExit {
                        primary_pid,
                        deadline,
                    } if primary_pid == acknowledged.primary_pid => {
                        if Instant::now() >= deadline {
                            return Err(HandOffError::NotReleased {
                                root: root.to_owned(),
                                primary_pid,
                                timeout: yield_budget,
                            });
                        }
                    }
                    _ => {
                        mode = AcquireMode::WaitingForExit {
                            primary_pid: acknowledged.primary_pid,
                            deadline: Instant::now() + yield_budget,
                        };
                    }
                }
                tokio::time::sleep(retry_interval(&launch, &mode)).await;
            }
            Ok(_) => return Ok(Acquired::HandedOff),
            Err(source) => {
                match mode {
                    AcquireMode::HandOff { deadline } if Instant::now() >= deadline => {
                        return Err(HandOffError::NotAcknowledged {
                            root: root.to_owned(),
                            source,
                        });
                    }
                    AcquireMode::WaitingForExit {
                        primary_pid,
                        deadline,
                    } if Instant::now() >= deadline => {
                        return Err(HandOffError::NotReleased {
                            root: root.to_owned(),
                            primary_pid,
                            timeout: yield_budget,
                        });
                    }
                    _ => {
                        tracing::debug!(
                            error = %source,
                            "the primary instance did not take the launch; retrying"
                        );
                    }
                }
                tokio::time::sleep(retry_interval(&launch, &mode)).await;
            }
        }
    }
}

/// Waits until no process owns the instance of `root`, then owns it. `None`
/// when `budget` runs out first.
///
/// # Errors
/// Fails when the endpoint cannot be located or bound for another reason.
pub async fn wait_for_release(
    namespace: Namespace,
    root: &Path,
    budget: Option<Duration>,
) -> Result<Option<Primary>, ClaimError> {
    let deadline = budget.map(|budget| Instant::now() + budget);
    loop {
        if let Claim::Primary(primary) = claim(namespace, root).await? {
            return Ok(Some(primary));
        }
        if deadline.is_some_and(|deadline| Instant::now() >= deadline) {
            return Ok(None);
        }
        tokio::time::sleep(RETRY_INTERVAL).await;
    }
}

/// Shows the app entry window for every later launch and delivers the deep link
/// it carries. A launch acknowledged as yielding quits the app instead (clearing
/// any pending restart), and that launch then starts as the primary. Once
/// shutdown begins, new launches are answered as shutting down rather than
/// delivered into a tearing-down app.
pub fn serve(app_handle: AppHandle, mut launches: Launches) {
    let mut shutdown_rx = app_handle.state::<ExitBoundary>().subscribe_shutdown();
    if *shutdown_rx.borrow() {
        launches.begin_shutdown();
        tauri::async_runtime::spawn(async move {
            drain_until_exit(launches).await;
        });
        return;
    }
    // Allow replacement only now that setup has finished and the app can exit immediately.
    launches.allow_yield();
    // Detached rather than tracked with the owners: the task holds the instance
    // endpoint until the process ends. Releasing it when shutdown starts would
    // let a new launch start a second instance while the owners still stop,
    // and the restart bridge waits for exactly that release.
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                received = launches.recv() => {
                    let Some(received) = received else {
                        break;
                    };
                    if received.yielding {
                        tracing::info!("an elevated launch replaces this instance; quitting");
                        app_handle.state::<ExitBoundary>().cancel_restart();
                        crate::utils::help::quit_application(&app_handle);
                        // Keep the endpoint until the process ends, as above: the replacing
                        // launch claims it only once this process has stopped its owners.
                        drain_until_exit(launches).await;
                        break;
                    }
                    match deep_link::from_args(&received.launch.args) {
                        Some(url) => deep_link::deliver(&app_handle, &url),
                        None => deep_link::show_app_entry(&app_handle, EntryTrigger::User),
                    }
                }
                changed = shutdown_rx.changed() => {
                    if changed.is_ok() && *shutdown_rx.borrow() {
                        launches.begin_shutdown();
                        drain_until_exit(launches).await;
                        break;
                    }
                    if changed.is_err() {
                        break;
                    }
                }
            }
        }
    });
}

async fn drain_until_exit(mut launches: Launches) {
    while let Some(received) = launches.recv().await {
        if !received.yielding {
            tracing::warn!("discarded a launch queued before shutdown completed");
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use nyanpasu_single_instance::{
        endpoint::{Endpoint, EndpointListener, Namespace},
        instance::Launch,
    };
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

    use super::{Acquired, HandOffError, acquire_with};

    const TEST: Namespace = Namespace::new("nyanpasu-desktop-inst-test");
    const WIRE_VERSION: u8 = 1;

    fn elevated_launch() -> Launch {
        Launch {
            args: vec!["clash-nyanpasu".into()],
            cwd: None,
            elevated: true,
        }
    }

    fn ordinary_launch() -> Launch {
        Launch {
            args: vec!["clash-nyanpasu".into()],
            cwd: None,
            elevated: false,
        }
    }

    async fn respond_once(
        listener: &EndpointListener,
        pid: u32,
        yielding: bool,
        shutting_down: bool,
    ) {
        let mut stream = listener.accept().await.unwrap();
        let version = stream.read_u8().await.unwrap();
        assert_eq!(version, WIRE_VERSION);
        let len = stream.read_u32().await.unwrap() as usize;
        let mut body = vec![0; len];
        stream.read_exact(&mut body).await.unwrap();

        let ack = serde_json::to_vec(&serde_json::json!({
            "pid": pid,
            "yielding": yielding,
            "shutting_down": shutting_down,
        }))
        .unwrap();
        let mut frame = Vec::with_capacity(5 + ack.len());
        frame.push(WIRE_VERSION);
        frame.extend_from_slice(&(ack.len() as u32).to_be_bytes());
        frame.extend_from_slice(&ack);
        stream.write_all(&frame).await.unwrap();
        stream.flush().await.unwrap();
    }

    async fn bind_fake_primary(root: &std::path::Path) -> EndpointListener {
        let endpoint = Endpoint::discover(TEST, root, None).unwrap();
        EndpointListener::bind(&endpoint).await.unwrap()
    }

    #[tokio::test]
    async fn elevated_acquire_takes_over_when_yielding_primary_releases() {
        let root = tempfile::tempdir().unwrap();
        let listener = bind_fake_primary(root.path()).await;

        let responder = tokio::spawn(async move {
            respond_once(&listener, 1001, true, false).await;
            drop(listener);
        });

        let acquired = acquire_with(
            TEST,
            root.path(),
            elevated_launch(),
            Duration::from_secs(1),
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        responder.await.unwrap();
        assert!(matches!(acquired, Acquired::Primary(_)));
    }

    #[tokio::test]
    async fn elevated_acquire_reports_not_released_when_yielding_primary_never_exits() {
        let root = tempfile::tempdir().unwrap();
        let listener = bind_fake_primary(root.path()).await;

        let responder = tokio::spawn(async move {
            loop {
                respond_once(&listener, 1001, true, false).await;
            }
        });

        let error = acquire_with(
            TEST,
            root.path(),
            elevated_launch(),
            Duration::from_millis(100),
            Duration::from_millis(350),
        )
        .await
        .unwrap_err();
        responder.abort();

        match error {
            HandOffError::NotReleased { primary_pid, .. } => assert_eq!(primary_pid, 1001),
            other => panic!("expected NotReleased, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn elevated_acquire_hands_off_when_new_owner_does_not_yield() {
        let root = tempfile::tempdir().unwrap();
        let listener = bind_fake_primary(root.path()).await;

        let responder = tokio::spawn(async move {
            respond_once(&listener, 1001, true, false).await;
            // A second elevated launch won the race and refuses to yield.
            respond_once(&listener, 2002, false, false).await;
        });

        let acquired = acquire_with(
            TEST,
            root.path(),
            elevated_launch(),
            Duration::from_secs(1),
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        responder.await.unwrap();
        assert!(matches!(acquired, Acquired::HandedOff));
    }

    #[tokio::test]
    async fn elevated_acquire_waits_for_a_new_yielding_primary_after_restart_race() {
        let root = tempfile::tempdir().unwrap();
        let listener = bind_fake_primary(root.path()).await;

        let responder = tokio::spawn(async move {
            respond_once(&listener, 1001, true, false).await;
            // A non-elevated relaunch won the race first and also yields.
            respond_once(&listener, 2002, true, false).await;
            drop(listener);
        });

        let acquired = acquire_with(
            TEST,
            root.path(),
            elevated_launch(),
            Duration::from_secs(1),
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        responder.await.unwrap();
        assert!(matches!(acquired, Acquired::Primary(_)));
    }

    #[tokio::test]
    async fn ordinary_acquire_takes_over_after_primary_finishes_shutting_down() {
        let root = tempfile::tempdir().unwrap();
        let listener = bind_fake_primary(root.path()).await;

        let responder = tokio::spawn(async move {
            respond_once(&listener, 1001, false, true).await;
            drop(listener);
        });

        let acquired = acquire_with(
            TEST,
            root.path(),
            ordinary_launch(),
            Duration::from_secs(1),
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        responder.await.unwrap();
        assert!(matches!(acquired, Acquired::Primary(_)));
    }

    #[tokio::test]
    async fn ordinary_acquire_hands_off_to_replacement_after_shutdown_ack() {
        let root = tempfile::tempdir().unwrap();
        let listener = bind_fake_primary(root.path()).await;

        let responder = tokio::spawn(async move {
            respond_once(&listener, 1001, false, true).await;
            // A new primary (e.g. an elevated launch or relaunch) claimed the endpoint.
            respond_once(&listener, 2002, false, false).await;
        });

        let acquired = acquire_with(
            TEST,
            root.path(),
            ordinary_launch(),
            Duration::from_secs(1),
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        responder.await.unwrap();
        assert!(matches!(acquired, Acquired::HandedOff));
    }
}
