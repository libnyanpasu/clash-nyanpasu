//! The owner of the shell UI process and of what it shows.

use std::{sync::Arc, time::Duration};

use futures::{StreamExt as _, stream::BoxStream};
use nyanpasu_core::client::effects::status::failure_text;
use nyanpasu_material::{
    menu::{MenuAnchor, MenuPage},
    toast::{ToastContent, ToastPlace},
};
use nyanpasu_owner_support::shutdown::track_until_shutdown;
use nyanpasu_shell_ui::protocol::{HostMessage, MenuNumber, ShellEvent, ShowMenu, ShowToast};
use nyanpasu_theme::Appearance;
use ractor::{Actor, ActorProcessingErr, ActorRef};
use snafu::{IntoError as _, ResultExt as _};
use tokio::time::Instant;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::{
    ports::{
        ConnectedShell, SendToShellSnafu, ShellExitedSnafu, ShellLink, ShellSendTimedOutSnafu,
        ShellShutdownSnafu, ShellUiError, ShellUiHost, StartTimedOutSnafu, TrayMenuCommands,
        TrayMenuSource, WaitShellSnafu,
    },
    tray_menu::{MenuProgress, ShownFailure, TrayMenuCommand, TrayMenuFailure},
};
use crate::desktop::window_process::{self, WindowProcess, exit_confirmed, has_exited};

/// How long the process gets to start and connect.
const START_BOUND: Duration = Duration::from_secs(10);
/// How long the process gets to take a message before it counts as stuck.
const SEND_BOUND: Duration = Duration::from_secs(3);
/// How long a stop waits for the process to leave.
const STOP_BOUND: Duration = Duration::from_secs(3);
/// How long the process stays after the menu closed or a toast appeared, so that
/// the next one soon after does not wait for a start. Longer than a toast shows.
pub(super) const IDLE_STOP_DELAY: Duration = Duration::from_secs(5);

/// Counts the processes, so that what arrives late from one never touches the
/// next.
type Generation = u64;

pub(super) enum Message {
    ShowTrayMenu(MenuAnchor),
    ShowToast(ToastContent, ToastPlace),
    Refresh,
    Event {
        generation: Generation,
        event: ShellEvent,
    },
    /// The process closed its end of the channel.
    Gone(Generation),
    CommandDone {
        command: TrayMenuCommand,
        outcome: Result<(), TrayMenuFailure>,
    },
    /// Nothing was shown for [`IDLE_STOP_DELAY`]. Stale once another wait
    /// started or the menu opened.
    Idle(u64),
}

pub struct Args {
    pub host: Arc<dyn ShellUiHost>,
    pub source: Arc<dyn TrayMenuSource>,
    pub commands: Arc<dyn TrayMenuCommands>,
    /// Once cancelled, no process starts and `post_stop` stops the owned one.
    pub shutdown: CancellationToken,
    /// Tracks the event reader, the running commands and the idle wait.
    pub tasks: TaskTracker,
}

struct RunningShell {
    generation: Generation,
    process: Box<dyn WindowProcess>,
    link: Arc<dyn ShellLink>,
}

/// How a usable process came about.
enum Started {
    Now,
    Reused,
}

struct OpenMenu {
    number: MenuNumber,
    /// What the process was last told to show.
    page: MenuPage,
}

pub(super) struct State {
    args: Args,
    myself: ActorRef<Message>,
    shell: Option<RunningShell>,
    generation: Generation,
    menu: Option<OpenMenu>,
    number: MenuNumber,
    progress: MenuProgress,
    /// Names the current idle wait; `None` while there is none.
    idle: Option<u64>,
    idle_waits: u64,
}

pub(super) struct ShellUiActor;

impl Actor for ShellUiActor {
    type Msg = Message;
    type State = State;
    type Arguments = Args;

    async fn pre_start(
        &self,
        myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        Ok(State {
            args,
            myself,
            shell: None,
            generation: 0,
            menu: None,
            number: 0,
            progress: MenuProgress::default(),
            idle: None,
            idle_waits: 0,
        })
    }

    async fn handle(
        &self,
        _myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        // What is still queued gets no process, no menu and no notification.
        if state.args.shutdown.is_cancelled() {
            return Ok(());
        }
        match message {
            Message::ShowTrayMenu(anchor) => state.show(anchor).await,
            Message::ShowToast(content, place) => state.toast(content, place).await,
            Message::Refresh => {
                state.update().await;
                state.await_idle();
            }
            Message::Event { generation, event } => {
                if state.is_current(generation) {
                    state.handle_event(event).await;
                }
            }
            Message::Gone(generation) => {
                if state.is_current(generation) {
                    tracing::warn!("the shell UI is gone");
                    state.stop().await;
                }
            }
            Message::CommandDone { command, outcome } => state.finish(command, outcome).await,
            Message::Idle(wait) => {
                if state.idle == Some(wait) {
                    state.idle = None;
                    if !state.args.source.keeps_process() {
                        state.stop().await;
                    }
                }
            }
        }
        Ok(())
    }

    async fn post_stop(
        &self,
        _myself: ActorRef<Self::Msg>,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        state.stop().await;
        Ok(())
    }
}

impl State {
    fn is_current(&self, generation: Generation) -> bool {
        self.shell
            .as_ref()
            .is_some_and(|shell| shell.generation == generation)
    }

    async fn show(&mut self, anchor: MenuAnchor) {
        self.idle = None;
        self.progress.failure = None;
        self.number += 1;
        let Some((started, appearance)) = self.prepare().await else {
            return;
        };
        let source = self.args.source.clone();
        let page = source.page(&self.progress);
        let message = HostMessage::ShowMenu(Box::new(ShowMenu {
            number: self.number,
            page: page.clone(),
            anchor,
            appearance,
            language: source.language(),
        }));
        match self.deliver(started, &message).await {
            Ok(()) => {
                self.menu = Some(OpenMenu {
                    number: self.number,
                    page,
                });
                source.refresh_proxies();
            }
            Err(ShellUiError::ShellShutdown) => {}
            Err(error) => {
                tracing::error!("could not show the tray menu: {}", failure_text(&error));
                self.stop().await;
                self.args.commands.notify(TrayMenuFailure::Menu);
            }
        }
    }

    async fn toast(&mut self, content: ToastContent, place: ToastPlace) {
        // The menu shows the change itself.
        if self.menu.is_some() {
            return;
        }
        self.idle = None;
        let Some((started, appearance)) = self.prepare().await else {
            return;
        };
        let message = HostMessage::ShowToast(Box::new(ShowToast {
            content,
            place,
            appearance,
            language: self.args.source.language(),
        }));
        match self.deliver(started, &message).await {
            Ok(()) => self.await_idle(),
            Err(ShellUiError::ShellShutdown) => {}
            Err(error) => {
                tracing::warn!("could not show a toast: {}", failure_text(&error));
                self.stop().await;
            }
        }
    }

    /// Starts the process if needed while asking for the colors; `None` once
    /// the application shuts down.
    async fn prepare(&mut self) -> Option<(Result<Started, ShellUiError>, Appearance)> {
        let source = self.args.source.clone();
        let shutdown = self.args.shutdown.clone();
        // The system can take its time to name its accent color.
        let appearance = async {
            tokio::select! {
                appearance = source.appearance() => Some(appearance),
                () = shutdown.cancelled() => None,
            }
        };
        let (started, appearance) = tokio::join!(self.ensure_shell(), appearance);
        Some((started, appearance?))
    }

    async fn deliver(
        &mut self,
        started: Result<Started, ShellUiError>,
        message: &HostMessage,
    ) -> Result<(), ShellUiError> {
        match started? {
            Started::Reused => self.send_or_restart(message).await,
            Started::Now => self.send(message).await,
        }
    }

    /// Sends `message` to a process that has been running, or to a new one if
    /// it does not take it: it may have died without anyone noticing yet.
    async fn send_or_restart(&mut self, message: &HostMessage) -> Result<(), ShellUiError> {
        let Err(error) = self.send(message).await else {
            return Ok(());
        };
        tracing::warn!("starting the shell UI again: {}", failure_text(&error));
        self.stop().await;
        self.ensure_shell().await?;
        self.send(message).await
    }

    // `&mut` because a `&State` cannot be held across the await: the process
    // is `Send` only.
    async fn send(&mut self, message: &HostMessage) -> Result<(), ShellUiError> {
        match &self.shell {
            Some(shell) => send(shell.link.as_ref(), message).await,
            None => Ok(()),
        }
    }

    /// Starts the process unless it runs.
    async fn ensure_shell(&mut self) -> Result<Started, ShellUiError> {
        if let Some(shell) = &mut self.shell {
            if !has_exited(&mut shell.process) {
                return Ok(Started::Reused);
            }
            self.shell = None;
        }
        self.menu = None;
        if self.args.shutdown.is_cancelled() {
            return ShellShutdownSnafu.fail();
        }
        let spawned = self.args.host.spawn()?;
        let mut process = spawned.process;
        let connected = tokio::select! {
            connected = spawned.handshake => connected,
            exited = process.exited() => match exited {
                Ok(status) => ShellExitedSnafu { status }.fail(),
                Err(source) => Err(WaitShellSnafu.into_error(source)),
            },
            () = tokio::time::sleep(START_BOUND) => StartTimedOutSnafu.fail(),
            () = self.args.shutdown.cancelled() => ShellShutdownSnafu.fail(),
        };
        match connected {
            Ok(ConnectedShell { link, events }) => {
                self.generation += 1;
                self.shell = Some(RunningShell {
                    generation: self.generation,
                    process,
                    link,
                });
                self.read_events(events);
                Ok(Started::Now)
            }
            Err(error) => {
                if !exit_confirmed(&mut process, Instant::now() + STOP_BOUND).await {
                    tracing::warn!("a shell UI that did not start may still be running");
                }
                Err(error)
            }
        }
    }

    fn read_events(&self, mut events: BoxStream<'static, ShellEvent>) {
        let generation = self.generation;
        let myself = self.myself.clone();
        self.spawn(async move {
            while let Some(event) = events.next().await {
                if myself.cast(Message::Event { generation, event }).is_err() {
                    return;
                }
            }
            let _ = myself.cast(Message::Gone(generation));
        });
    }

    async fn handle_event(&mut self, event: ShellEvent) {
        match event {
            ShellEvent::Activated { id, .. } => match TrayMenuCommand::from_id(&id) {
                Some(command) => self.run(command).await,
                None => tracing::warn!(%id, "the tray menu reported an unknown entry"),
            },
            ShellEvent::MenuHidden { number } => {
                if self.menu.as_ref().is_some_and(|menu| menu.number == number) {
                    self.menu = None;
                    self.await_idle();
                }
            }
        }
    }

    async fn run(&mut self, command: TrayMenuCommand) {
        if let TrayMenuCommand::TestDelay { group } = &command
            && !self.progress.testing.insert(group.clone())
        {
            return;
        }
        self.progress.failure = None;
        let commands = self.args.commands.clone();
        let myself = self.myself.clone();
        let outlives_shutdown = command.outlives_shutdown();
        let run = async move {
            let outcome = commands.run(command.clone()).await;
            let _ = myself.cast(Message::CommandDone { command, outcome });
        };
        if outlives_shutdown {
            self.args.tasks.spawn(run);
        } else {
            self.spawn(run);
        }
        self.update().await;
    }

    async fn finish(&mut self, command: TrayMenuCommand, outcome: Result<(), TrayMenuFailure>) {
        let group = match &command {
            TrayMenuCommand::TestDelay { group } => {
                self.progress.testing.remove(group);
                Some(group.clone())
            }
            _ => None,
        };
        if let Err(failure) = outcome {
            // A menu that closes with the command may not have said so yet.
            if self.menu.is_some() && command.keeps_menu_open() {
                self.progress.failure = Some(ShownFailure { failure, group });
            } else {
                self.args.commands.notify(failure);
            }
        }
        self.update().await;
    }

    /// Brings the open menu up to date.
    async fn update(&mut self) {
        let Some(menu) = &self.menu else {
            return;
        };
        let page = self.args.source.page(&self.progress);
        if page == menu.page {
            return;
        }
        let number = menu.number;
        let message = HostMessage::UpdateMenu {
            number,
            page: page.clone(),
        };
        match self.send(&message).await {
            Ok(()) => self.menu = Some(OpenMenu { number, page }),
            Err(error) => {
                tracing::warn!("the shell UI missed a change: {}", failure_text(&error));
                self.stop().await;
            }
        }
    }

    /// Waits to stop a process that nothing keeps, unless a wait is running.
    fn await_idle(&mut self) {
        if self.shell.is_none()
            || self.menu.is_some()
            || self.idle.is_some()
            || self.args.source.keeps_process()
        {
            return;
        }
        self.idle_waits += 1;
        let wait = self.idle_waits;
        self.idle = Some(wait);
        let myself = self.myself.clone();
        self.spawn(async move {
            tokio::time::sleep(IDLE_STOP_DELAY).await;
            let _ = myself.cast(Message::Idle(wait));
        });
    }

    /// Stops the process, if there is one.
    async fn stop(&mut self) {
        self.menu = None;
        self.idle = None;
        let Some(RunningShell {
            mut process, link, ..
        }) = self.shell.take()
        else {
            return;
        };
        let farewell = send(link.as_ref(), &HostMessage::Stop);
        // Dropping the process below kills it as a last resort.
        if !window_process::stop(&mut process, farewell, Instant::now() + STOP_BOUND).await {
            tracing::warn!("the shell UI may still be running");
        }
    }

    fn spawn(&self, task: impl Future<Output = ()> + Send + 'static) {
        tokio::spawn(track_until_shutdown(
            &self.args.tasks,
            &self.args.shutdown,
            task,
        ));
    }
}

async fn send(link: &dyn ShellLink, message: &HostMessage) -> Result<(), ShellUiError> {
    match tokio::time::timeout(SEND_BOUND, link.send(message)).await {
        Ok(sent) => sent.context(SendToShellSnafu),
        Err(_) => ShellSendTimedOutSnafu.fail(),
    }
}
