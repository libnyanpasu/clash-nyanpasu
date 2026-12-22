//! A service daemon that something else installs and supervises, observed over its IPC socket.

use std::{borrow::Cow, io::ErrorKind, time::Duration};

use nyanpasu_contracts::service::{ServiceCommand, ServiceCommandError, ServiceProcessControl};
use nyanpasu_ipc::{
    client::Client,
    types::{ServiceStatus, StatusInfo},
};

#[cfg(all(test, unix))]
mod tests;

/// The bound the service's own status command puts on the same request.
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);

pub(crate) struct IpcServiceProcessControl {
    client: Client,
}

impl IpcServiceProcessControl {
    pub(crate) fn new(client: Client) -> Self {
        Self { client }
    }
}

#[async_trait::async_trait]
impl ServiceProcessControl for IpcServiceProcessControl {
    async fn probe(&self) -> Result<String, ServiceCommandError> {
        let answer = tokio::time::timeout(PROBE_TIMEOUT, self.client.status())
            .await
            .map_err(|_| ServiceCommandError::TimedOut {
                limit_ms: PROBE_TIMEOUT.as_millis() as u64,
            })?;
        let (status, version, server) = match answer {
            Ok(server) => (ServiceStatus::Running, server.version.clone(), Some(server)),
            Err(error) => {
                let status = match error.io_error_kind() {
                    Some(ErrorKind::NotFound) => ServiceStatus::NotInstalled,
                    Some(ErrorKind::ConnectionRefused) => ServiceStatus::Stopped,
                    kind => {
                        return Err(ServiceCommandError::RunServiceStatus {
                            source: std::io::Error::new(kind.unwrap_or(ErrorKind::Other), error),
                        });
                    }
                };
                (status, Cow::Borrowed(""), None)
            }
        };
        let info = StatusInfo {
            name: Cow::Borrowed("nyanpasu-service"),
            version,
            status,
            server,
        };
        serde_json::to_string(&info)
            .map_err(|source| ServiceCommandError::ParseServiceStatus { source })
    }

    async fn install(&self) -> Result<(), ServiceCommandError> {
        externally_managed(ServiceCommand::Install)
    }

    async fn uninstall(&self) -> Result<(), ServiceCommandError> {
        externally_managed(ServiceCommand::Uninstall)
    }

    async fn start_daemon(&self) -> Result<(), ServiceCommandError> {
        externally_managed(ServiceCommand::Start)
    }

    async fn stop_daemon(&self) -> Result<(), ServiceCommandError> {
        externally_managed(ServiceCommand::Stop)
    }

    async fn update(&self) -> Result<(), ServiceCommandError> {
        externally_managed(ServiceCommand::Update)
    }
}

fn externally_managed(command: ServiceCommand) -> Result<(), ServiceCommandError> {
    Err(ServiceCommandError::ExternallyManaged { command })
}
