//! The typed client the facade and RPC commands call.
//!
//! It hides the actor behind ordinary async methods: callers never see a
//! `ractor::ActorRef`, and an in-process call waits for the real result.

use std::sync::Arc;

use nyanpasu_contracts::sync::{ProviderKind, ProviderSecrets, RemoteStoreFactory, SyncSettings};
use nyanpasu_runtime_values::sync::{
    SyncConflict, SyncConnectionReport, SyncDevice, SyncResolution, SyncStatus,
};
use ractor::{ActorRef, RpcReplyPort};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use super::{
    actor::{Args, Message, SettingsReply, SyncActor, SyncFailure},
    engine::CycleReport,
    ports::SyncPorts,
};

#[derive(Debug, snafu::Snafu)]
#[snafu(visibility(pub))]
pub enum Error {
    #[snafu(display("failed to start the sync owner"))]
    Spawn { source: ractor::SpawnErr },
    #[snafu(display("the sync owner stopped before answering"))]
    Stopped,
    #[snafu(transparent)]
    Settings { source: SyncFailure },
}

#[derive(Clone)]
pub struct SyncClient {
    inner: Arc<ClientInner>,
}

struct ClientInner {
    actor: ActorRef<Message>,
}

impl Drop for ClientInner {
    fn drop(&mut self) {
        self.actor.stop(None);
    }
}

impl SyncClient {
    /// Starts the owner. `adapters` is `None` when the shell supplied no sync
    /// storage, which leaves every command answering `unsupported`.
    pub(crate) async fn spawn(
        ports: SyncPorts,
        settings: SyncSettings,
        adapters: Option<Arc<dyn RemoteStoreFactory>>,
        settings_tx: tokio::sync::watch::Sender<SyncSettings>,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, Error> {
        let actor = nyanpasu_owner_support::shutdown::spawn_tracked(
            tasks,
            shutdown.clone(),
            SyncActor,
            Args {
                ports,
                settings,
                settings_tx,
                adapters,
                shutdown,
            },
        )
        .await
        .map_err(|source| Error::Spawn { source })?;
        Ok(Self {
            inner: Arc::new(ClientInner { actor }),
        })
    }

    pub(crate) fn startup(&self) -> Result<(), Error> {
        self.inner
            .actor
            .cast(Message::Startup)
            .map_err(|_| Error::Stopped)
    }

    pub async fn status(&self) -> Result<SyncStatus, Error> {
        self.request(Message::Status).await
    }

    pub async fn settings(&self) -> Result<SettingsReply, Error> {
        self.request(Message::Settings).await?.map_err(Error::from)
    }

    pub(crate) async fn provider_kinds(&self) -> Result<Vec<ProviderKind>, Error> {
        self.request(Message::ProviderKinds).await
    }

    pub async fn conflicts(&self) -> Result<Vec<SyncConflict>, Error> {
        self.request(Message::Conflicts).await
    }

    pub async fn configure(
        &self,
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
    ) -> Result<(), SyncFailure> {
        self.call(|reply| Message::Configure {
            settings,
            secrets,
            reply,
        })
        .await
    }

    pub async fn enable(
        &self,
        strategy: nyanpasu_contracts::sync::JoinStrategy,
    ) -> Result<CycleReport, SyncFailure> {
        self.call(|reply| Message::Enable(strategy, reply)).await
    }

    pub async fn disable(&self) -> Result<(), SyncFailure> {
        self.call(Message::Disable).await
    }

    /// An explicit sync request; retries candidates the core refused.
    pub async fn sync_now(
        &self,
        confirm_revision: Option<u64>,
        strategy: Option<nyanpasu_contracts::sync::JoinStrategy>,
    ) -> Result<CycleReport, SyncFailure> {
        self.call(|reply| Message::SyncNow(confirm_revision, strategy, reply))
            .await
    }

    /// A scheduled or change-triggered run; does not retry refusals.
    pub async fn sync_scheduled(&self) -> Result<CycleReport, SyncFailure> {
        self.call(Message::SyncScheduled).await
    }

    /// Checks an endpoint without saving it and reports the vault it holds.
    pub async fn test_connection(
        &self,
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
    ) -> Result<SyncConnectionReport, SyncFailure> {
        self.call(|reply| Message::TestConnection {
            settings,
            secrets,
            reply,
        })
        .await
    }

    /// The devices that committed to the configured vault, newest first.
    pub async fn devices(&self) -> Result<Vec<SyncDevice>, SyncFailure> {
        self.call(Message::Devices).await
    }

    /// Records the choices and runs one cycle; an unknown id records none.
    pub async fn resolve_conflicts(
        &self,
        resolutions: Vec<SyncResolution>,
    ) -> Result<CycleReport, SyncFailure> {
        self.call(|reply| Message::ResolveConflicts { resolutions, reply })
            .await
    }

    /// Restore a snapshot through the serial sync owner.
    pub async fn restore_snapshot(
        &self,
        snapshot_id: String,
    ) -> Result<super::engine::RestoreReport, SyncFailure> {
        self.call(|reply| Message::RestoreSnapshot { snapshot_id, reply })
            .await
    }

    async fn request<T: Send + 'static>(
        &self,
        make: impl FnOnce(RpcReplyPort<T>) -> Message,
    ) -> Result<T, Error> {
        self.inner
            .actor
            .call(make, None)
            .await
            .map_err(|_| Error::Stopped)?
            .success_or(Error::Stopped)
    }

    async fn call<T, F>(&self, make: F) -> Result<T, SyncFailure>
    where
        T: Send + 'static,
        F: FnOnce(RpcReplyPort<Result<T, SyncFailure>>) -> Message,
    {
        self.request(make)
            .await
            .map_err(|error| SyncFailure::failed(&error))?
    }
}

pub use super::actor::provider_kinds;
