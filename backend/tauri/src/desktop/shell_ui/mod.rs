//! The native tray menu and the toasts, shown by the process that `shell-ui`
//! starts.
//!
//! One actor owns the process, its channel and what the menu shows. The tray
//! hands it a place to open the menu at; what the user chooses there comes back
//! as an event and runs apart from the mailbox, so a slow command never keeps
//! the menu from being updated or opened again.

mod actor;
pub mod ports;
#[cfg(test)]
mod tests;
pub mod tray_menu;

use nyanpasu_material::{
    menu::MenuAnchor,
    toast::{ToastContent, ToastPlace},
};
use ractor::{Actor, ActorRef};
use snafu::{ResultExt as _, Snafu};
use tokio_util::task::TaskTracker;

pub use self::actor::Args as ShellUiArgs;
use self::actor::{Message, ShellUiActor};

#[derive(Debug, Snafu)]
pub enum Error {
    #[snafu(display("failed to spawn actor"))]
    SpawnActor { source: ractor::SpawnErr },
}

#[derive(Clone)]
pub struct ShellUiClient {
    actor: ActorRef<Message>,
}

impl ShellUiClient {
    /// The actor stops its process once `args.shutdown` is cancelled, and
    /// `args.tasks` waits for that.
    pub async fn spawn(args: ShellUiArgs) -> Result<Self, Error> {
        let shutdown = args.shutdown.clone();
        let tasks: TaskTracker = args.tasks.clone();
        let (actor, _handle) = Actor::spawn(None, ShellUiActor, args)
            .await
            .context(SpawnActorSnafu)?;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(&tasks, shutdown, actor.get_cell());
        Ok(Self { actor })
    }

    /// Opens the tray menu at `anchor`, in place of one that is open.
    pub fn show_tray_menu(&self, anchor: MenuAnchor) {
        self.tell(Message::ShowTrayMenu(anchor));
    }

    /// Shows a toast, unless the tray menu is open.
    pub fn show_toast(&self, content: ToastContent, place: ToastPlace) {
        self.tell(Message::ShowToast(content, place));
    }

    /// Something the menu shows, or whether its process is kept, may have
    /// changed.
    pub fn refresh(&self) {
        self.tell(Message::Refresh);
    }

    fn tell(&self, message: Message) {
        if self.actor.cast(message).is_err() {
            tracing::debug!("the shell UI has stopped, dropping the request");
        }
    }
}
