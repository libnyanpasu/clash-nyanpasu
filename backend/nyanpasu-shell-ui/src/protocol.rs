//! The channel between the application and the shell UI process, over
//! [`nyanpasu_local_channel`]. The application binds the server and passes its
//! [`Bootstrap`] in [`Bootstrap::ENV`]; the process connects, receives
//! [`HostMessage`]s and sends [`ShellEvent`]s back.

use nyanpasu_local_channel::{AcceptError, ConnectError, ServerError, blocking, tokio};
pub use nyanpasu_local_channel::{Bootstrap, RecvError, SendError};
use nyanpasu_material::{
    Appearance,
    menu::{EntryId, MenuAnchor, MenuPage},
    toast::{ToastContent, ToastPlace},
};
use serde::{Deserialize, Serialize};
use snafu::{ResultExt as _, Snafu};

/// Counts the menus the application asked for, so that what arrives late about
/// one menu never touches the next.
pub type MenuNumber = u64;

/// From the application to the process.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum HostMessage {
    ShowMenu(Box<ShowMenu>),
    /// New content for the menu if it is still open.
    UpdateMenu {
        number: MenuNumber,
        page: MenuPage,
    },
    /// A toast that hides itself, in place of one that shows.
    ShowToast(Box<ShowToast>),
    /// Ends the process.
    Stop,
}

/// A menu to open, in place of one that is open.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShowMenu {
    pub number: MenuNumber,
    pub page: MenuPage,
    pub anchor: MenuAnchor,
    pub appearance: Appearance,
    /// The application's language tag, to choose fonts by.
    pub language: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShowToast {
    pub content: ToastContent,
    pub place: ToastPlace,
    pub appearance: Appearance,
    /// The application's language tag, to choose fonts by.
    pub language: String,
}

/// From the process to the application.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ShellEvent {
    /// The user chose an entry.
    Activated { number: MenuNumber, id: EntryId },
    /// The menu is no longer open, or could not be shown.
    MenuHidden { number: MenuNumber },
}

/// What the process receives the application's messages on.
pub type HostReceiver = blocking::Receiver<HostMessage>;
/// What the process sends events on.
pub type ShellEventSender = blocking::Sender<ShellEvent>;
/// The server one process connects to, once.
pub type ShellServer = tokio::OneShotServer<HostMessage, ShellEvent>;
/// What the application sends messages on.
pub type HostSender = tokio::Sender<HostMessage>;
/// What the application receives events on.
pub type ShellEventReceiver = tokio::Receiver<ShellEvent>;

/// Why an end of the channel could not be set up or used.
#[derive(Debug, Snafu)]
pub enum ShellIpcError {
    #[snafu(display("could not connect to the application"))]
    ConnectApplication { source: ConnectError },
    #[snafu(display("could not create the shell UI channel"))]
    CreateServer { source: ServerError },
    #[snafu(display("the shell UI did not connect to the channel"))]
    AcceptShell { source: AcceptError },
    #[snafu(display("could not send the message to the shell UI"))]
    SendMessage { source: SendError },
}

/// Connects the process to the application whose server `bootstrap` names.
pub fn connect(bootstrap: &Bootstrap) -> Result<(ShellEventSender, HostReceiver), ShellIpcError> {
    blocking::connect(bootstrap).context(ConnectApplicationSnafu)
}

/// Starts listening for one process. Call it inside a Tokio runtime and pass
/// the [`Bootstrap`] to the process in [`Bootstrap::ENV`].
pub fn create_server() -> Result<(ShellServer, Bootstrap), ShellIpcError> {
    ShellServer::new("nyanpasu-shell").context(CreateServerSnafu)
}

/// Waits for the process to connect. Dropping the future stops listening.
pub async fn accept(
    server: ShellServer,
) -> Result<(HostSender, ShellEventReceiver), ShellIpcError> {
    server.accept().await.context(AcceptShellSnafu)
}

/// Sends `message` to the process.
pub async fn send_message(sender: &HostSender, message: &HostMessage) -> Result<(), ShellIpcError> {
    sender.send(message).await.context(SendMessageSnafu)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_ends_understand_each_other_until_one_leaves() {
        // `::tokio`: the channel's module of that name is in scope.
        let runtime = ::tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (server, bootstrap) = create_server().unwrap();
            let shell = std::thread::spawn(move || {
                let (events, mut messages) = connect(&bootstrap).unwrap();
                let message = messages.recv().unwrap();
                events.send(&ShellEvent::MenuHidden { number: 7 }).unwrap();
                message
            });
            let (sender, mut events) = accept(server).await.unwrap();
            let message = HostMessage::UpdateMenu {
                number: 7,
                page: MenuPage {
                    width: 200,
                    ..MenuPage::default()
                },
            };
            send_message(&sender, &message).await.unwrap();
            assert_eq!(
                events.recv().await.unwrap(),
                ShellEvent::MenuHidden { number: 7 }
            );
            assert_eq!(shell.join().unwrap(), message);
            assert!(matches!(events.recv().await, Err(RecvError::Disconnected)));
        });
    }
}
