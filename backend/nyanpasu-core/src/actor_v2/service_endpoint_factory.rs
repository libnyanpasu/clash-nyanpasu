//! IPC endpoint construction after the application service version gate.

use std::sync::Arc;

use super::{
    endpoint::{EndpointHandle, ServiceEndpoint},
    service_actor::ServiceEndpointFactory,
};

/// Constructs the application endpoint only after the service version gate passes.
pub struct IpcServiceEndpointFactory {
    resources: Option<std::path::PathBuf>,
    build: Option<nyanpasu_core_metadata::Sha256Hex>,
    client: nyanpasu_ipc::client::Client,
}

impl IpcServiceEndpointFactory {
    pub async fn new(
        client: nyanpasu_ipc::client::Client,
        binary: &std::path::Path,
        resources: Option<std::path::PathBuf>,
    ) -> Self {
        use nyanpasu_contracts::core_compat::BinarySha256;
        let path = binary.to_owned();
        let build = tokio::task::spawn_blocking(move || {
            let file = std::fs::File::open(path).ok()?;
            BinarySha256::read(file).ok()?.to_string().parse().ok()
        })
        .await
        .map_err(nyanpasu_owner_support::blocking::resume_panic)
        .ok()
        .flatten();
        Self {
            client,
            build,
            resources,
        }
    }
}

impl ServiceEndpointFactory for IpcServiceEndpointFactory {
    fn bundled_build(&self) -> Option<nyanpasu_core_metadata::Sha256Hex> {
        self.build
    }

    fn endpoint(&self) -> EndpointHandle {
        Arc::new(ServiceEndpoint::new(
            self.client.clone(),
            self.build,
            self.resources.clone(),
        ))
    }
}
