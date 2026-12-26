use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering},
};

use futures::StreamExt as _;
use nyanpasu_material::{
    menu::{MenuAnchor, MenuIcon, MenuItem, MenuPage},
    placement::{Point, Rect},
    toast::{ToastContent, ToastPlace},
};
use nyanpasu_shell_ui::protocol::{HostMessage, SendError, ShellEvent, ShellIpcError};
use nyanpasu_theme::{Appearance, AppearanceMode, ThemeOptions};
use tokio::sync::{mpsc, watch};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::{
    ShellUiArgs, ShellUiClient,
    actor::IDLE_STOP_DELAY,
    ports::{
        ConnectedShell, ShellLink, ShellUiError, ShellUiHost, SpawnedShell, StartTimedOutSnafu,
        TrayMenuCommands, TrayMenuSource,
    },
    tray_menu::{MenuProgress, TrayMenuCommand, TrayMenuFailure},
};
use crate::desktop::window_process::WindowProcess;

const ANCHOR: MenuAnchor = MenuAnchor {
    pointer: Point { x: 10, y: 10 },
    work_area: Rect {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    },
    scale: 1.0,
};

/// What the actor did to the outside, in order.
#[derive(Debug, Clone, PartialEq)]
enum Step {
    Spawned,
    Shown(u64),
    Toasted,
    /// The number of the menu and whether a delay test and an error show.
    Updated {
        number: u64,
        testing: bool,
        failed: bool,
    },
    Stopped,
    Ran(TrayMenuCommand),
    Notified(TrayMenuFailure),
}

/// A shell UI, a menu content and commands without anything behind them.
struct Fake {
    steps: mpsc::UnboundedSender<Step>,
    /// The connections the next spawns get; without one the start fails.
    startable: AtomicUsize,
    keeps_process: AtomicBool,
    /// Whether the next message is refused, as by a process that just died.
    refuses_next: AtomicBool,
    process: Mutex<Option<Process>>,
    /// Lets a running command finish with this outcome.
    outcomes: tokio::sync::Mutex<mpsc::UnboundedReceiver<Result<(), TrayMenuFailure>>>,
}

#[derive(Clone)]
struct Process {
    alive: Arc<watch::Sender<bool>>,
    /// `None` once the process has closed its end of the channel.
    events: Option<mpsc::UnboundedSender<ShellEvent>>,
}

struct Link {
    fake: Arc<Fake>,
    alive: Arc<watch::Sender<bool>>,
}

struct Child(watch::Receiver<bool>, Arc<watch::Sender<bool>>);

#[async_trait::async_trait]
impl WindowProcess for Child {
    fn try_exit(&mut self) -> std::io::Result<Option<String>> {
        Ok((!*self.0.borrow()).then(|| "exited".to_owned()))
    }

    async fn exited(&mut self) -> std::io::Result<String> {
        let _ = self.0.wait_for(|alive| !alive).await;
        Ok("exited".to_owned())
    }

    async fn kill(&mut self) -> std::io::Result<()> {
        self.1.send_replace(false);
        Ok(())
    }
}

struct Host(Arc<Fake>);

impl ShellUiHost for Host {
    fn spawn(&self) -> Result<SpawnedShell, ShellUiError> {
        let fake = self.0.clone();
        let _ = fake.steps.send(Step::Spawned);
        let (alive, observed) = watch::channel(true);
        let alive = Arc::new(alive);
        let connects = fake
            .startable
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |left| {
                left.checked_sub(1)
            })
            .is_ok();
        let (events, received) = mpsc::unbounded_channel();
        *fake.process.lock().unwrap() = Some(Process {
            alive: alive.clone(),
            events: Some(events),
        });
        Ok(SpawnedShell {
            process: Box::new(Child(observed, alive.clone())),
            handshake: Box::pin(async move {
                if !connects {
                    return StartTimedOutSnafu.fail();
                }
                Ok(ConnectedShell {
                    link: Arc::new(Link { fake, alive }),
                    events: futures::stream::unfold(received, async |mut received| {
                        Some((received.recv().await?, received))
                    })
                    .boxed(),
                })
            }),
        })
    }
}

fn shows(page: &MenuPage, wanted: impl Fn(&MenuItem) -> bool) -> bool {
    page.fixed.iter().any(wanted)
}

#[async_trait::async_trait]
impl ShellLink for Link {
    async fn send(&self, message: &HostMessage) -> Result<(), ShellIpcError> {
        if self.fake.refuses_next.swap(false, Ordering::SeqCst) {
            return Err(ShellIpcError::SendMessage {
                source: SendError::Disconnected,
            });
        }
        let step = match message {
            HostMessage::ShowMenu(show) => Step::Shown(show.number),
            HostMessage::UpdateMenu { number, page } => Step::Updated {
                number: *number,
                testing: shows(page, |item| matches!(item, MenuItem::Note(_))),
                failed: shows(page, |item| matches!(item, MenuItem::Error(_))),
            },
            HostMessage::ShowToast(_) => Step::Toasted,
            HostMessage::Stop => {
                self.alive.send_replace(false);
                Step::Stopped
            }
        };
        let _ = self.fake.steps.send(step);
        Ok(())
    }
}

struct Source(Arc<Fake>);

#[async_trait::async_trait]
impl TrayMenuSource for Source {
    fn page(&self, progress: &MenuProgress) -> MenuPage {
        let mut page = MenuPage::default();
        if !progress.testing.is_empty() {
            page.fixed.push(MenuItem::Note("testing".into()));
        }
        if progress.failure.is_some() {
            page.fixed.push(MenuItem::Error("failed".into()));
        }
        page
    }

    async fn appearance(&self) -> Appearance {
        Appearance {
            options: ThemeOptions::default(),
            mode: AppearanceMode::System,
        }
    }

    fn language(&self) -> String {
        "en".to_owned()
    }

    fn keeps_process(&self) -> bool {
        self.0.keeps_process.load(Ordering::SeqCst)
    }

    fn refresh_proxies(&self) {}
}

struct Commands(Arc<Fake>);

#[async_trait::async_trait]
impl TrayMenuCommands for Commands {
    async fn run(&self, command: TrayMenuCommand) -> Result<(), TrayMenuFailure> {
        let _ = self.0.steps.send(Step::Ran(command));
        self.0.outcomes.lock().await.recv().await.unwrap_or(Ok(()))
    }

    fn notify(&self, failure: TrayMenuFailure) {
        let _ = self.0.steps.send(Step::Notified(failure));
    }
}

struct Harness {
    client: ShellUiClient,
    fake: Arc<Fake>,
    steps: mpsc::UnboundedReceiver<Step>,
    outcomes: mpsc::UnboundedSender<Result<(), TrayMenuFailure>>,
    shutdown: CancellationToken,
    tasks: TaskTracker,
}

impl Harness {
    async fn new() -> Self {
        let (steps_tx, steps) = mpsc::unbounded_channel();
        let (outcomes, outcomes_rx) = mpsc::unbounded_channel();
        let fake = Arc::new(Fake {
            steps: steps_tx,
            startable: AtomicUsize::new(usize::MAX),
            keeps_process: AtomicBool::new(false),
            refuses_next: AtomicBool::new(false),
            process: Mutex::new(None),
            outcomes: tokio::sync::Mutex::new(outcomes_rx),
        });
        let shutdown = CancellationToken::new();
        let tasks = TaskTracker::new();
        let client = ShellUiClient::spawn(ShellUiArgs {
            host: Arc::new(Host(fake.clone())),
            source: Arc::new(Source(fake.clone())),
            commands: Arc::new(Commands(fake.clone())),
            shutdown: shutdown.clone(),
            tasks: tasks.clone(),
        })
        .await
        .unwrap();
        Self {
            client,
            fake,
            steps,
            outcomes,
            shutdown,
            tasks,
        }
    }

    async fn next(&mut self) -> Step {
        self.steps.recv().await.unwrap()
    }

    /// Opens a menu and takes the steps up to `Shown`.
    async fn open(&mut self) -> Vec<Step> {
        self.client.show_tray_menu(ANCHOR);
        let mut steps = Vec::new();
        loop {
            let step = self.next().await;
            let shown = matches!(step, Step::Shown(_));
            steps.push(step);
            if shown {
                return steps;
            }
        }
    }

    fn toast(&self) {
        let content = ToastContent {
            icon: MenuIcon::SettingsEthernet,
            label: "TUN".into(),
            detail: String::new(),
            failed: false,
        };
        let place = ToastPlace {
            work_area: ANCHOR.work_area,
            scale: ANCHOR.scale,
        };
        self.client.show_toast(content, place);
    }

    fn process(&self) -> Process {
        self.fake.process.lock().unwrap().clone().unwrap()
    }

    fn report(&self, event: ShellEvent) {
        self.process().events.unwrap().send(event).unwrap();
    }

    /// The process closes its end of the channel without having exited.
    fn disconnect(&self) {
        self.fake.process.lock().unwrap().as_mut().unwrap().events = None;
    }

    fn choose(&self, number: u64, command: &TrayMenuCommand) {
        let id = command.id();
        self.report(ShellEvent::Activated { number, id });
    }

    fn hide(&self, number: u64) {
        self.report(ShellEvent::MenuHidden { number });
    }

    /// Whether nothing happens for longer than an idle process stays.
    async fn is_quiet(&mut self) -> bool {
        tokio::time::timeout(IDLE_STOP_DELAY * 2, self.steps.recv())
            .await
            .is_err()
    }
}

fn test_latency() -> TrayMenuCommand {
    TrayMenuCommand::TestDelay {
        group: "Proxy".into(),
    }
}

#[tokio::test(start_paused = true)]
async fn a_closed_menu_takes_its_process_along_unless_it_is_kept() {
    let mut harness = Harness::new().await;
    assert_eq!(harness.open().await, [Step::Spawned, Step::Shown(1)]);
    harness.hide(1);
    assert_eq!(harness.next().await, Step::Stopped);

    harness.fake.keeps_process.store(true, Ordering::SeqCst);
    assert_eq!(harness.open().await, [Step::Spawned, Step::Shown(2)]);
    harness.hide(2);
    assert!(harness.is_quiet().await);

    // The setting changes while the process waits for the next menu.
    harness.fake.keeps_process.store(false, Ordering::SeqCst);
    harness.client.refresh();
    assert_eq!(harness.next().await, Step::Stopped);
}

#[tokio::test(start_paused = true)]
async fn a_menu_opened_again_soon_uses_the_same_process() {
    let mut harness = Harness::new().await;
    harness.open().await;
    harness.hide(1);
    tokio::time::sleep(IDLE_STOP_DELAY / 2).await;
    assert_eq!(harness.open().await, [Step::Shown(2)]);
    // Late news about the first menu does not touch the second.
    harness.hide(1);
    assert!(harness.is_quiet().await);
}

#[tokio::test(start_paused = true)]
async fn a_process_that_died_is_started_again() {
    let mut harness = Harness::new().await;
    harness.fake.keeps_process.store(true, Ordering::SeqCst);
    harness.open().await;
    harness.process().alive.send_replace(false);
    assert_eq!(harness.open().await, [Step::Spawned, Step::Shown(2)]);

    // This one refuses the message before its exit shows.
    harness.fake.refuses_next.store(true, Ordering::SeqCst);
    assert_eq!(
        harness.open().await,
        [Step::Stopped, Step::Spawned, Step::Shown(3)]
    );
}

#[tokio::test(start_paused = true)]
async fn a_process_that_leaves_on_its_own_is_cleaned_up() {
    let mut harness = Harness::new().await;
    harness.fake.keeps_process.store(true, Ordering::SeqCst);
    harness.open().await;
    harness.disconnect();
    assert_eq!(harness.next().await, Step::Stopped);
    assert_eq!(harness.open().await, [Step::Spawned, Step::Shown(2)]);
    // The end of the first process does not touch the second.
    assert!(harness.is_quiet().await);
}

#[tokio::test(start_paused = true)]
async fn a_new_process_that_refuses_the_menu_is_not_replaced() {
    let mut harness = Harness::new().await;
    harness.fake.refuses_next.store(true, Ordering::SeqCst);
    harness.client.show_tray_menu(ANCHOR);
    let steps = [
        harness.next().await,
        harness.next().await,
        harness.next().await,
    ];
    assert_eq!(
        steps,
        [
            Step::Spawned,
            Step::Stopped,
            Step::Notified(TrayMenuFailure::Menu)
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_menu_that_cannot_be_shown_is_reported() {
    let mut harness = Harness::new().await;
    harness.fake.startable.store(0, Ordering::SeqCst);
    harness.client.show_tray_menu(ANCHOR);
    assert_eq!(harness.next().await, Step::Spawned);
    assert_eq!(harness.next().await, Step::Notified(TrayMenuFailure::Menu));
    assert!(!*harness.process().alive.borrow());
}

#[tokio::test(start_paused = true)]
async fn a_delay_test_shows_until_it_is_done_and_runs_once() {
    let mut harness = Harness::new().await;
    harness.open().await;
    harness.choose(1, &test_latency());
    harness.choose(1, &test_latency());
    let mut steps = [harness.next().await, harness.next().await];
    steps.sort_by_key(|step| matches!(step, Step::Updated { .. }));
    let updated = |testing, failed| Step::Updated {
        number: 1,
        testing,
        failed,
    };
    assert_eq!(steps, [Step::Ran(test_latency()), updated(true, false)]);

    harness
        .outcomes
        .send(Err(TrayMenuFailure::TestDelay))
        .unwrap();
    assert_eq!(harness.next().await, updated(false, true));
    // The next choice clears the failure.
    harness.choose(1, &TrayMenuCommand::ToggleTunMode);
    let mut steps = [harness.next().await, harness.next().await];
    steps.sort_by_key(|step| matches!(step, Step::Updated { .. }));
    assert_eq!(
        steps,
        [
            Step::Ran(TrayMenuCommand::ToggleTunMode),
            updated(false, false)
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_failure_that_no_open_menu_shows_is_a_notification() {
    let mut harness = Harness::new().await;
    harness.fake.keeps_process.store(true, Ordering::SeqCst);
    harness.open().await;

    // This command closes the menu, which may not have said so yet.
    harness.choose(1, &TrayMenuCommand::RestartCore);
    assert_eq!(
        harness.next().await,
        Step::Ran(TrayMenuCommand::RestartCore)
    );
    harness
        .outcomes
        .send(Err(TrayMenuFailure::RestartCore))
        .unwrap();
    assert_eq!(
        harness.next().await,
        Step::Notified(TrayMenuFailure::RestartCore)
    );

    // The user closed the menu before this one was done.
    harness.choose(1, &TrayMenuCommand::ToggleTunMode);
    assert_eq!(
        harness.next().await,
        Step::Ran(TrayMenuCommand::ToggleTunMode)
    );
    harness.hide(1);
    assert!(harness.is_quiet().await);
    harness
        .outcomes
        .send(Err(TrayMenuFailure::TunMode))
        .unwrap();
    assert_eq!(
        harness.next().await,
        Step::Notified(TrayMenuFailure::TunMode)
    );
}

#[tokio::test(start_paused = true)]
async fn the_shutdown_stops_the_process_and_starts_no_other() {
    let mut harness = Harness::new().await;
    harness.open().await;
    harness.choose(1, &TrayMenuCommand::ToggleTunMode);
    assert_eq!(
        harness.next().await,
        Step::Ran(TrayMenuCommand::ToggleTunMode)
    );
    // Queued behind the shutdown.
    harness.shutdown.cancel();
    harness.client.show_tray_menu(ANCHOR);
    harness.tasks.close();
    assert_eq!(harness.next().await, Step::Stopped);
    // The change the user asked for is still carried out.
    assert!(!harness.tasks.is_empty());
    harness
        .outcomes
        .send(Err(TrayMenuFailure::TunMode))
        .unwrap();
    harness.tasks.wait().await;
    assert!(!*harness.process().alive.borrow());

    harness.client.show_tray_menu(ANCHOR);
    assert!(harness.is_quiet().await);
}

#[tokio::test(start_paused = true)]
async fn toasts_share_a_process_that_leaves_after_the_last_one() {
    let mut harness = Harness::new().await;
    harness.toast();
    assert_eq!(harness.next().await, Step::Spawned);
    assert_eq!(harness.next().await, Step::Toasted);
    tokio::time::sleep(IDLE_STOP_DELAY / 2).await;
    let shown = tokio::time::Instant::now();
    harness.toast();
    assert_eq!(harness.next().await, Step::Toasted);
    assert_eq!(harness.next().await, Step::Stopped);
    assert!(shown.elapsed() >= IDLE_STOP_DELAY);
}

#[tokio::test(start_paused = true)]
async fn an_open_menu_keeps_toasts_away() {
    let mut harness = Harness::new().await;
    harness.open().await;
    harness.toast();
    assert!(harness.is_quiet().await);
    harness.hide(1);
    // The clock moves once the actor has taken the news.
    tokio::time::sleep(IDLE_STOP_DELAY / 2).await;
    harness.toast();
    assert_eq!(harness.next().await, Step::Toasted);
}

#[tokio::test(start_paused = true)]
async fn a_toast_that_cannot_be_shown_bothers_nobody() {
    let mut harness = Harness::new().await;
    harness.fake.startable.store(0, Ordering::SeqCst);
    harness.toast();
    assert_eq!(harness.next().await, Step::Spawned);
    assert!(harness.is_quiet().await);
    assert!(!*harness.process().alive.borrow());
}
