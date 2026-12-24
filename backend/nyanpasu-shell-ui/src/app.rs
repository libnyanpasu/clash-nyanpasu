use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    sync::mpsc,
    thread,
};

use futures_channel::mpsc::{UnboundedReceiver, UnboundedSender, unbounded};
use futures_util::StreamExt as _;
use nyanpasu_local_channel::RecvError;
use nyanpasu_material::{
    WindowTheme, configure_fonts,
    menu::{Menu, MenuEvent},
    set_font_language,
    toast::Toast,
};
use slint::PlatformError;
use snafu::ResultExt as _;

use crate::{
    RunEventLoopSnafu, ScheduleMessagesSnafu, ShellUiError, SpawnThreadSnafu,
    protocol::{
        HostMessage, HostReceiver, MenuNumber, ShellEvent, ShellEventSender, ShowMenu, ShowToast,
    },
};

/// How long the process may take to end after [`HostMessage::Stop`] before it
/// exits anyway.
const STOP_GRACE: std::time::Duration = std::time::Duration::from_secs(5);

pub(crate) fn run(messages: HostReceiver, events: ShellEventSender) -> Result<(), ShellUiError> {
    let shell = Shell::new(send_events(events)?);
    let (queue, queued) = unbounded();
    receive(messages, queue)?;
    slint::spawn_local(handle_messages(shell, queued)).context(ScheduleMessagesSnafu)?;
    // No window exists most of the time, and that must not end the loop.
    slint::run_event_loop_until_quit().context(RunEventLoopSnafu)
}

/// Reads messages on a thread of their own, because the channel blocks. The
/// application going away stops the process like [`HostMessage::Stop`].
fn receive(
    mut messages: HostReceiver,
    queue: UnboundedSender<HostMessage>,
) -> Result<(), ShellUiError> {
    let name = "shell-messages";
    thread::Builder::new()
        .name(name.to_owned())
        .spawn(move || {
            loop {
                match messages.recv() {
                    Ok(HostMessage::Stop) | Err(RecvError::Disconnected) => break,
                    Ok(message) => {
                        if queue.unbounded_send(message).is_err() {
                            break;
                        }
                    }
                    Err(error @ RecvError::Decode { .. }) => {
                        eprintln!("Failed to decode a message: {error}");
                    }
                    Err(error) => {
                        eprintln!("Failed to receive a message: {error}");
                        break;
                    }
                }
            }
            // Ends `handle_messages`, and with it the event loop.
            drop(queue);
            thread::sleep(STOP_GRACE);
            std::process::exit(0);
        })
        .context(SpawnThreadSnafu { name })?;
    Ok(())
}

/// Sends events on a thread of their own: the application can take its time to
/// read them, and the event loop must not wait for that.
fn send_events(events: ShellEventSender) -> Result<mpsc::Sender<ShellEvent>, ShellUiError> {
    let (queue, queued) = mpsc::channel();
    let name = "shell-events";
    thread::Builder::new()
        .name(name.to_owned())
        .spawn(move || {
            for event in queued {
                if let Err(error) = events.send(&event) {
                    eprintln!("Failed to send {event:?} to the application: {error}");
                    break;
                }
            }
        })
        .context(SpawnThreadSnafu { name })?;
    Ok(queue)
}

async fn handle_messages(shell: Shell, mut messages: UnboundedReceiver<HostMessage>) {
    while let Some(message) = messages.next().await {
        shell.handle(message);
    }
    drop(shell);
    if let Err(error) = slint::quit_event_loop() {
        eprintln!("Failed to quit the event loop: {error}");
    }
}

/// What the process shows. It belongs to the event loop's thread.
pub(crate) struct Shell {
    /// Created with the first menu, whose message brings the theme.
    menu: RefCell<Option<Rc<Menu>>>,
    toast: Toast,
    /// The menu that is open or was last.
    number: Rc<Cell<MenuNumber>>,
    language: RefCell<Option<String>>,
    events: mpsc::Sender<ShellEvent>,
}

impl Shell {
    pub(crate) fn new(events: mpsc::Sender<ShellEvent>) -> Self {
        Self {
            menu: RefCell::default(),
            toast: Toast::new("Clash Nyanpasu Toast"),
            number: Rc::default(),
            language: RefCell::default(),
            events,
        }
    }

    pub(crate) fn handle(&self, message: HostMessage) {
        match message {
            HostMessage::ShowMenu(show) => {
                self.toast.hide();
                let number = show.number;
                if let Err(error) = self.show_menu(*show) {
                    eprintln!("Failed to show the menu: {error}");
                    match self.menu().filter(|menu| menu.is_open()) {
                        // Reports that it closed.
                        Some(menu) => menu.close(),
                        None => {
                            let _ = self.events.send(ShellEvent::MenuHidden { number });
                        }
                    }
                }
            }
            HostMessage::UpdateMenu { number, page } => {
                if number != self.number.get() {
                    return;
                }
                if let Some(menu) = self.menu()
                    && let Err(error) = menu.update(page)
                {
                    eprintln!("Failed to update the menu: {error}");
                }
            }
            HostMessage::ShowToast(show) => {
                if let Err(error) = self.show_toast(*show) {
                    eprintln!("Failed to show the toast: {error}");
                }
            }
            // The receiving thread ends the queue instead.
            HostMessage::Stop => {}
        }
    }

    pub(crate) fn menu(&self) -> Option<Rc<Menu>> {
        self.menu.borrow().clone()
    }

    fn show_menu(&self, show: ShowMenu) -> Result<(), PlatformError> {
        self.use_language(show.language);
        let theme = WindowTheme::new(&show.appearance);
        // Before anything can be chosen in it.
        self.number.set(show.number);
        let menu = match self.menu() {
            Some(menu) => {
                menu.set_theme(theme);
                menu
            }
            None => {
                let menu = Rc::new(self.create_menu(theme));
                self.menu.replace(Some(menu.clone()));
                menu
            }
        };
        menu.show(show.page, show.anchor)
    }

    fn show_toast(&self, show: ShowToast) -> Result<(), PlatformError> {
        self.use_language(show.language);
        let theme = WindowTheme::new(&show.appearance);
        self.toast.show(&theme, &show.content, show.place)
    }

    fn create_menu(&self, theme: WindowTheme) -> Menu {
        let events = self.events.clone();
        let number = self.number.clone();
        Menu::new("Clash Nyanpasu Menu", theme, move |event| {
            let number = number.get();
            // The sending thread ends only with the application, and then the
            // process is about to stop as well.
            let _ = events.send(match event {
                MenuEvent::Activated(id) => ShellEvent::Activated { number, id },
                MenuEvent::Closed => ShellEvent::MenuHidden { number },
            });
        })
    }

    fn use_language(&self, language: String) {
        let previous = self.language.replace(Some(language.clone()));
        match previous {
            None => configure_fonts(&language),
            Some(previous) if previous != language => set_font_language(&language),
            Some(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use nyanpasu_material::{
        Appearance,
        menu::{MenuAnchor, MenuIcon, MenuItem, MenuPage},
        placement::{Point, Rect},
        testing::install_headless_platform,
        toast::{ToastContent, ToastPlace},
    };

    use super::*;

    fn show(number: MenuNumber) -> HostMessage {
        HostMessage::ShowMenu(Box::new(ShowMenu {
            number,
            page: MenuPage {
                width: 200,
                fixed: vec![MenuItem::Note(format!("menu {number}"))],
                scroll: Vec::new(),
            },
            anchor: MenuAnchor {
                pointer: Point { x: 100, y: 100 },
                work_area: Rect {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                scale: 1.0,
            },
            appearance: Appearance::default(),
            language: "en".to_owned(),
        }))
    }

    /// One test: the Slint platform is per process and the components belong
    /// to the thread that created them.
    #[test]
    fn a_menu_reports_under_its_own_number() {
        install_headless_platform();
        let (sender, events) = mpsc::channel();
        let shell = Shell::new(sender);
        let update = |number| HostMessage::UpdateMenu {
            number,
            page: MenuPage::default(),
        };

        shell.handle(HostMessage::ShowToast(Box::new(ShowToast {
            content: ToastContent {
                icon: MenuIcon::SettingsEthernet,
                label: "TUN".to_owned(),
                detail: String::new(),
                failed: false,
            },
            place: ToastPlace {
                work_area: Rect {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                scale: 1.0,
            },
            appearance: Appearance::default(),
            language: "en".to_owned(),
        })));
        assert!(shell.toast.is_shown());

        // Nothing is open yet.
        shell.handle(update(1));
        assert!(shell.menu().is_none());

        shell.handle(show(1));
        assert!(shell.menu().unwrap().is_open());
        assert!(!shell.toast.is_shown(), "the menu takes its place");
        // The second menu takes the place of the first, which was not closed.
        shell.handle(show(2));
        shell.handle(update(1));
        shell.handle(update(2));
        assert!(events.try_recv().is_err());

        shell.menu().unwrap().close();
        assert_eq!(events.try_recv(), Ok(ShellEvent::MenuHidden { number: 2 }));
        shell.handle(update(2));
        assert!(!shell.menu().unwrap().is_open());
        assert!(events.try_recv().is_err());
    }
}
