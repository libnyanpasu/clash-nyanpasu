//! Serialize the final update decision with core replacement without owning the installer.

use std::sync::Arc;

use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::{
    core_compat::{BlockReason, CorePolicy, POLICY_BYTES},
    core_version::{CoreOrigin, CoreVersionReader},
};
use nyanpasu_runtime_values::execution_host::ExecutionHost;
use ractor::rpc::CallResult;
use tokio::sync::{OwnedRwLockReadGuard, OwnedRwLockWriteGuard};

use super::{Message, RuntimeReconcilerClient, RuntimeReconcilerState};
use crate::client::app_update::UpgradeGate;

pub(crate) struct CoreUpgradeGate {
    pub(crate) runtime: RuntimeReconcilerClient,
    pub(crate) reader: Arc<dyn CoreVersionReader>,
}

impl RuntimeReconcilerState {
    pub(super) async fn check_upgrade(
        &self,
        reader: &dyn CoreVersionReader,
        target: &CorePolicy,
    ) -> Result<OwnedRwLockWriteGuard<()>, BlockReason> {
        let lease = self
            .handoff
            .clone()
            .try_write_owned()
            .map_err(|_| BlockReason::Busy)?;
        let lifecycle = &self.workflow.lifecycle;
        let app = &lifecycle.application.load().state;
        let core = app.core;
        let resolved = reader.resolve(core).await?;
        // Only the default core is guaranteed to be included in every future bundle.
        if !matches!(resolved.origin, CoreOrigin::Managed(_)) && core != ClashCore::Mihomo {
            return Err(BlockReason::Missing);
        }
        let installed: CorePolicy =
            serde_json::from_slice(POLICY_BYTES).map_err(|_| BlockReason::InvalidPolicy)?;
        installed.check(&resolved.identity)?;
        target.check(&resolved.identity)?;
        if app.enable_service_mode || lifecycle.core.core_status().host == ExecutionHost::Service {
            let endpoint = lifecycle
                .core
                .service_store()
                .await
                .map_err(|_| BlockReason::ServiceNotReady)?;
            endpoint
                .verify_enrollment(&resolved.identity)
                .await
                .map_err(|error| match error.kind {
                    Some(nyanpasu_core_manager::CoreErrorKind::Busy) => BlockReason::Busy,
                    Some(nyanpasu_core_manager::CoreErrorKind::UnsupportedSlot) => {
                        BlockReason::UnsupportedSlot
                    }
                    _ => BlockReason::ServiceNotReady,
                })?;
        }
        Ok(lease)
    }
}

impl RuntimeReconcilerClient {
    pub(crate) fn reserve_change(&self) -> Result<OwnedRwLockReadGuard<()>, BlockReason> {
        self.0
            .handoff
            .clone()
            .try_read_owned()
            .map_err(|_| BlockReason::Busy)
    }
}

#[async_trait::async_trait]
impl UpgradeGate for CoreUpgradeGate {
    async fn admit(&self, policy: &CorePolicy) -> Result<OwnedRwLockWriteGuard<()>, BlockReason> {
        let result = self
            .runtime
            .0
            .actor
            .call(
                |reply| Message::CheckUpgrade {
                    reader: self.reader.clone(),
                    target: policy.clone(),
                    reply,
                },
                None,
            )
            .await;
        match result {
            Ok(CallResult::Success(outcome)) => outcome,
            _ => Err(BlockReason::Busy),
        }
    }
}
