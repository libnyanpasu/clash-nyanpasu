//! Persists the explicit core start/stop intent outside the reconciler, which must not name
//! source-config clients.

use async_trait::async_trait;
use struct_patch::Patch as _;

use crate::client::{application::ApplicationClient, reconciler::ports::CoreRunIntentStore};

/// Persists explicit core start/stop intent into `application.yaml` through its serial owner.
pub(in crate::client) struct ApplicationCoreRunIntentStore {
    application: ApplicationClient,
}

impl ApplicationCoreRunIntentStore {
    pub(in crate::client) fn new(application: ApplicationClient) -> Self {
        Self { application }
    }
}

#[async_trait]
impl CoreRunIntentStore for ApplicationCoreRunIntentStore {
    async fn persist(
        &self,
        intent: nyanpasu_config::application::CoreRunIntent,
    ) -> Result<(), crate::state::config_error::ConfigError> {
        if self.application.snapshot().state.core_run_intent == intent {
            return Ok(());
        }
        let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
        patch.core_run_intent = Some(intent);
        self.application.patch(patch).await?;
        Ok(())
    }
}
