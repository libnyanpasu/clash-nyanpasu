//! Serialize the final update decision with core replacement without owning the installer.

use std::sync::Arc;

use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::{
    core_compat::{BlockReason, CorePolicy, POLICY_BYTES},
    core_version::{CoreOrigin, CoreVersionReader},
};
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
        let core = self.workflow.lifecycle.application.load().state.core;
        let resolved = reader.resolve(core).await?;
        // Only the default core is guaranteed to be included in every future bundle.
        if !matches!(resolved.origin, CoreOrigin::Managed(_)) && core != ClashCore::Mihomo {
            return Err(BlockReason::Missing);
        }
        let installed: CorePolicy =
            serde_json::from_slice(POLICY_BYTES).map_err(|_| BlockReason::InvalidPolicy)?;
        installed.check(&resolved.identity)?;
        target.check(&resolved.identity)?;
        // The app update may itself supply the service needed to run this core.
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
