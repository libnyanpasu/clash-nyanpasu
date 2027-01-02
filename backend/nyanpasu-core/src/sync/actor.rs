//! The sync owner: settings, status and one cycle at a time.
//!
//! It is an actor because it owns long-lived mutable state (settings, the
//! status revision, whether a cycle runs) and a long-running operation. The
//! mailbox is what keeps two triggers from starting two cycles; planning and
//! merging stay in the pure engine.

use std::{collections::BTreeMap, sync::Arc};

mod replicas;

use nyanpasu_contracts::{
    auth::SecretString,
    sync::{
        JoinStrategy, ProviderConfig, ProviderKind, ProviderSecrets, RemoteError, RemoteStore,
        RemoteStoreFactory, ReplicaRole, SecretStore, SyncNetwork, SyncSettings,
    },
};
use nyanpasu_runtime_values::{
    activity::Origin,
    sync::{
        ConflictChoice, SyncAvailability, SyncConflict, SyncConnectionReport, SyncDevice,
        SyncError, SyncOutcome, SyncPhase, SyncResolution, SyncStatus,
    },
};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use tokio_util::sync::CancellationToken;

use super::{
    engine::{
        CycleApproval, CycleError, CycleReport, Rejoin, fetch_head, list_commits, open_store,
        restore_snapshot, run_cycle,
    },
    ports::SyncPorts,
    state::SyncMeta,
};

const PENDING_CREDENTIALS: &str = "__nyanpasu_sync_pending";

#[must_use]
pub fn provider_kinds(adapters: Option<&Arc<dyn RemoteStoreFactory>>) -> Vec<ProviderKind> {
    adapters
        .map(|adapters| adapters.kinds())
        .unwrap_or_default()
}

pub(super) enum Message {
    Startup,
    SaveReplica {
        id: Option<String>,
        provider: ProviderConfig,
        role: ReplicaRole,
        network: SyncNetwork,
        secrets: Option<ProviderSecrets>,
        reply: RpcReplyPort<Result<(), SyncFailure>>,
    },
    RemoveReplica(String, RpcReplyPort<Result<(), SyncFailure>>),
    TestReplica(String, RpcReplyPort<Result<(), SyncFailure>>),
    Mirror(String, RpcReplyPort<Result<(), SyncFailure>>),
    Promote(String, RpcReplyPort<Result<(), SyncFailure>>),
    Mirrored {
        id: String,
        cancel: CancellationToken,
        result: Result<super::commit::CommitManifest, SyncFailure>,
    },
    Status(RpcReplyPort<SyncStatus>),
    ProviderKinds(RpcReplyPort<Vec<ProviderKind>>),
    Settings(RpcReplyPort<Result<SettingsReply, SyncFailure>>),
    Configure {
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
        reply: RpcReplyPort<Result<(), SyncFailure>>,
    },
    Enable(JoinStrategy, RpcReplyPort<Result<CycleReport, SyncFailure>>),
    Disable(RpcReplyPort<Result<(), SyncFailure>>),
    /// An explicit request from the user: retries refused candidates.
    SyncNow(
        Option<u64>,
        Option<JoinStrategy>,
        RpcReplyPort<Result<CycleReport, SyncFailure>>,
    ),
    /// A scheduled or change-triggered run: it does not retry a refusal whose
    /// content has not changed.
    SyncScheduled(RpcReplyPort<Result<CycleReport, SyncFailure>>),
    TestConnection {
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
        reply: RpcReplyPort<Result<SyncConnectionReport, SyncFailure>>,
    },
    /// Records every choice, then runs one cycle that consumes them all.
    ResolveConflicts {
        resolutions: Vec<SyncResolution>,
        reply: RpcReplyPort<Result<CycleReport, SyncFailure>>,
    },
    Conflicts(RpcReplyPort<Vec<SyncConflict>>),
    /// The devices that committed to the configured vault, newest first.
    Devices(RpcReplyPort<Result<Vec<SyncDevice>, SyncFailure>>),
    RestoreSnapshot {
        snapshot_id: String,
        reply: RpcReplyPort<Result<super::engine::RestoreReport, SyncFailure>>,
    },
}

/// What `sync_settings` answers: the settings and whether a secret exists.
#[derive(Debug, Clone)]
pub struct SettingsReply {
    pub settings: SyncSettings,
    pub credentials_present: bool,
    pub replica_credentials: Vec<String>,
    pub provider_kinds: Vec<ProviderKind>,
}

/// A failure the actor reports to a caller.
#[derive(Debug, Clone, PartialEq, Eq, snafu::Snafu)]
#[snafu(visibility(pub))]
pub enum SyncFailure {
    #[snafu(display("sync is not available in this build"))]
    Unsupported,
    #[snafu(display("sync is not enabled"))]
    NotConfigured,
    #[snafu(display("the remote is unreachable"))]
    Unreachable,
    #[snafu(display("the remote rejected the credentials"))]
    Unauthorized,
    #[snafu(display("the vault was written by a newer application"))]
    VaultTooNew { found: u32, supported: u32 },
    #[snafu(display("the sync storage target cannot be used"))]
    InvalidTarget { error: SyncError },
    #[snafu(display("sync requires confirmation on this device"))]
    Confirmation { review: SyncError },
    #[snafu(display("sync failed: {reason}"))]
    Failed { reason: String },
}

impl SyncFailure {
    pub(super) fn failed(error: &(dyn std::error::Error + 'static)) -> Self {
        Self::Failed {
            reason: describe(error),
        }
    }
}

pub struct Args {
    pub(crate) ports: SyncPorts,
    /// The facade watches this to keep the job schedule in step.
    pub(crate) settings_tx: tokio::sync::watch::Sender<SyncSettings>,
    pub(crate) settings: SyncSettings,
    /// `None` when the shell supplied no sync adapters.
    pub(crate) adapters: Option<Arc<dyn RemoteStoreFactory>>,
    pub(crate) shutdown: CancellationToken,
    pub(crate) tasks: tokio_util::task::TaskTracker,
}

pub(super) struct State {
    ports: SyncPorts,
    tasks: tokio_util::task::TaskTracker,
    actor: ActorRef<Message>,
    mirrors: BTreeMap<String, replicas::CopyTask>,
    /// Publishes committed settings so the facade can follow them.
    settings_tx: tokio::sync::watch::Sender<SyncSettings>,
    settings: SyncSettings,
    adapters: Option<Arc<dyn RemoteStoreFactory>>,
    shutdown: CancellationToken,
    status: SyncStatus,
    conflicts: Vec<SyncConflict>,
    /// Consume the startup signal once, even if sync is disabled.
    startup_handled: bool,
    /// Explicit sync-now retries an unchanged refused candidate.
    retry_blocked: bool,
    /// Retained only while the backed-up rejoin awaits its deletion review.
    pending_rejoin: Option<Rejoin>,
}

pub(super) struct SyncActor;

impl State {
    fn publish(&mut self) {
        self.status.revision = self.status.revision.wrapping_add(1);
        self.ports.status.publish(&self.status);
    }

    fn fail(&mut self, failure: &SyncFailure) {
        if let SyncFailure::Confirmation { review } = failure
            && self.status.last_error.as_ref() == Some(review)
        {
            return;
        }
        self.status.last_result = Some(SyncOutcome::Failed);
        self.status.last_error = Some(to_error(failure));
        self.status.phase = SyncPhase::Idle;
        self.status.progress = None;
        self.publish();
    }
}

impl SyncActor {
    fn availability(state: &State) -> SyncAvailability {
        if state.adapters.is_none() {
            SyncAvailability::Unsupported
        } else if state.settings.enabled {
            SyncAvailability::Enabled
        } else {
            SyncAvailability::Disabled
        }
    }

    fn slot(state: &State, id: &str) -> Result<Arc<dyn SecretStore>, SyncFailure> {
        if id.is_empty() {
            Ok(state.ports.secrets.clone())
        } else {
            state
                .ports
                .secrets
                .for_target(id)
                .map_err(|error| SyncFailure::failed(&error))
        }
    }

    async fn credential_record(
        secrets: Arc<dyn SecretStore>,
        provider: &ProviderConfig,
    ) -> Result<ProviderSecrets, SyncFailure> {
        if Self::credential_key(Some(provider)).is_none() {
            return Ok(ProviderSecrets::default());
        }
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || secrets.load()).await,
        )
        .map(Option::unwrap_or_default)
        .map_err(|_| SyncFailure::Failed {
            reason: "failed to read the sync credentials".to_owned(),
        })
    }

    async fn secrets(
        state: &State,
        settings: &SyncSettings,
    ) -> Result<ProviderSecrets, SyncFailure> {
        if state.settings.primary_requires_repair {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint,
            });
        }
        if !Self::same_credential_target(
            state.settings.provider.as_ref(),
            settings.provider.as_ref(),
        ) {
            return Ok(ProviderSecrets::default());
        }
        let Some(provider) = &settings.provider else {
            return Ok(ProviderSecrets::default());
        };
        Self::read_credentials(Self::slot(state, &state.settings.primary_id)?, provider).await
    }

    async fn read_credentials(
        slot: Arc<dyn SecretStore>,
        provider: &ProviderConfig,
    ) -> Result<ProviderSecrets, SyncFailure> {
        let secrets = Self::credential_record(slot, provider).await?;
        if secrets.get(PENDING_CREDENTIALS).is_some() {
            return Err(SyncFailure::Failed {
                reason: "sync setup was interrupted; save the sync credentials again".to_owned(),
            });
        }
        Ok(Self::provider_credentials(Some(provider), &secrets))
    }

    fn credential_key(provider: Option<&ProviderConfig>) -> Option<&'static str> {
        match provider {
            Some(ProviderConfig::Webdav {
                username: Some(username),
                ..
            }) if !username.is_empty() => Some("password"),
            Some(ProviderConfig::S3 { .. }) => Some("secret_access_key"),
            Some(ProviderConfig::Webdav { .. } | ProviderConfig::Fs { .. }) | None => None,
        }
    }

    fn provider_credentials(
        provider: Option<&ProviderConfig>,
        record: &ProviderSecrets,
    ) -> ProviderSecrets {
        let secrets = ProviderSecrets::default();
        match Self::credential_key(provider)
            .and_then(|key| record.get(key).map(|value| (key, value)))
        {
            Some((key, value)) => secrets.with(key, value.clone()),
            None => secrets,
        }
    }

    fn same_credential_target(
        saved: Option<&ProviderConfig>,
        requested: Option<&ProviderConfig>,
    ) -> bool {
        match (saved, requested) {
            (
                Some(ProviderConfig::Webdav {
                    endpoint, username, ..
                }),
                Some(ProviderConfig::Webdav {
                    endpoint: requested_endpoint,
                    username: requested_username,
                    ..
                }),
            ) => endpoint == requested_endpoint && username == requested_username,
            (
                Some(ProviderConfig::S3 {
                    endpoint,
                    region,
                    bucket,
                    access_key_id,
                    virtual_host_style,
                    ..
                }),
                Some(ProviderConfig::S3 {
                    endpoint: requested_endpoint,
                    region: requested_region,
                    bucket: requested_bucket,
                    access_key_id: requested_key,
                    virtual_host_style: requested_style,
                    ..
                }),
            ) => {
                endpoint == requested_endpoint
                    && access_key_id == requested_key
                    && region == requested_region
                    && bucket == requested_bucket
                    && virtual_host_style == requested_style
            }
            _ => Self::credential_key(saved).is_none() && Self::credential_key(requested).is_none(),
        }
    }

    /// Runs a cycle. An exclusive generation claimed elsewhere, or an owner
    /// that moved during the cycle, is retried once: nothing local is
    /// discarded, so replanning against the current state converges.
    async fn cycle(
        state: &mut State,
        origin: Origin,
        approval: Option<&CycleApproval>,
    ) -> Result<CycleReport, SyncFailure> {
        if approval.is_none()
            && state.pending_rejoin.is_some()
            && let Some(review @ SyncError::MassDeletion { .. }) = &state.status.last_error
        {
            return Err(SyncFailure::Confirmation {
                review: review.clone(),
            });
        }
        state.ports.status.started(origin);
        state.retry_blocked = origin == Origin::User;
        let mut result = Self::run_once(state, approval).await;
        if result
            .as_ref()
            .is_ok_and(|report| report.contended || report.replan)
        {
            state.retry_blocked = false;
            result = Self::run_once(state, approval).await;
        }
        let failed = match &result {
            Err(_) => true,
            Ok(report) => {
                report.contended
                    || report.replan
                    || matches!(
                        report.outcome,
                        Some(SyncOutcome::Failed | SyncOutcome::Degraded)
                    )
            }
        };
        state
            .ports
            .status
            .finished(failed, state.status.open_conflicts);
        result
    }

    async fn open_remote(
        adapters: Arc<dyn RemoteStoreFactory>,
        settings: SyncSettings,
        secrets: ProviderSecrets,
    ) -> Result<Arc<dyn RemoteStore>, SyncFailure> {
        if settings
            .provider
            .as_ref()
            .is_some_and(|p| !p.has_safe_endpoint())
        {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint,
            });
        }
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || open_store(&adapters, &settings, &secrets)).await,
        )
        .map_err(|error| to_failure(&error))
    }

    async fn run_once(
        state: &mut State,
        approval: Option<&CycleApproval>,
    ) -> Result<CycleReport, SyncFailure> {
        let adapters = state.adapters.clone().ok_or(SyncFailure::Unsupported)?;
        if !state.settings.enabled {
            return Err(SyncFailure::NotConfigured);
        }
        if state.shutdown.is_cancelled() {
            return Err(SyncFailure::Failed {
                reason: "the application is shutting down".to_owned(),
            });
        }
        let secrets = Self::secrets(state, &state.settings).await?;
        let store = Self::open_remote(adapters, state.settings.clone(), secrets).await?;
        let mut status = state.status.clone();
        status.availability = SyncAvailability::Enabled;
        let report = run_cycle(super::engine::CycleInput {
            ports: &state.ports,
            store: store.clone(),
            settings: &state.settings,
            status: &mut status,
            retry_blocked: state.retry_blocked,
            approval,
        })
        .await
        .map_err(|error| to_failure(&error))?;
        state.status = status;
        state.status.availability = SyncAvailability::Enabled;
        state.conflicts = report.conflicts.clone();
        state.status.open_conflicts = state
            .conflicts
            .iter()
            .filter(|conflict| conflict.resolution.is_none())
            .count() as u32;
        state.publish();
        if !report.replan
            && let Some((vault, commit)) = &report.confirmed
        {
            Self::mirror_automatically(state, store, vault, commit);
        }
        Ok(report)
    }

    /// Checks the endpoint, then reads the head of the vault it holds. The
    /// endpoint may hold a vault this device never joined, so the head is read
    /// without this device's vault identity.
    async fn describe_endpoint(
        store: &dyn nyanpasu_contracts::sync::RemoteStore,
    ) -> Result<SyncConnectionReport, SyncFailure> {
        store
            .check()
            .await
            .map_err(|source| to_failure(&CycleError::Remote { source }))?;
        let head = fetch_head(store, &SyncMeta::default())
            .await
            .map_err(|error| to_failure(&error))?;
        Ok(SyncConnectionReport {
            head: head.as_ref().map(super::status::summarize_head),
        })
    }

    async fn list_devices(state: &State) -> Result<Vec<SyncDevice>, SyncFailure> {
        let adapters = state.adapters.clone().ok_or(SyncFailure::Unsupported)?;
        if !state.settings.enabled {
            return Err(SyncFailure::NotConfigured);
        }
        let secrets = Self::secrets(state, &state.settings).await?;
        let store = Self::open_remote(adapters, state.settings.clone(), secrets).await?;
        let commits = list_commits(store.as_ref())
            .await
            .map_err(|error| to_failure(&error))?;
        let store = state.ports.state.clone();
        let meta = nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || store.load()).await,
        )
        .map_err(|error| SyncFailure::Failed {
            reason: error.to_string(),
        })?
        .meta;
        let machine = &state.ports.machine;
        let this_device = meta.device_id.filter(|_| {
            meta.machine_id
                .as_ref()
                .map_or(machine.cloned_from.is_none(), |id| id == &machine.id)
        });
        let mut devices: Vec<SyncDevice> = Vec::new();
        // Commits come newest first, so the first one seen per device wins.
        for commit in commits {
            if devices
                .iter()
                .any(|device| device.id == commit.device.id.as_str())
            {
                continue;
            }
            devices.push(SyncDevice {
                id: commit.device.id.as_str().to_owned(),
                name: commit.device.name,
                last_commit_at: commit.created_at,
                generation: commit.generation,
                machine_id: commit.device.machine_id.map(|id| id.as_str().to_owned()),
                this_device: this_device.as_ref() == Some(&commit.device.id),
            });
        }
        Ok(devices)
    }

    async fn backup(state: &State) -> Result<(), SyncFailure> {
        if state.adapters.is_none() {
            return Err(SyncFailure::Unsupported);
        }
        let backup = state.ports.backup.clone();
        nyanpasu_owner_support::blocking::join(tokio::task::spawn_blocking(move || backup()).await)
            .map_err(|error| SyncFailure::failed(&error))
    }

    async fn save_settings(
        state: &mut State,
        settings: SyncSettings,
        secrets: Option<ProviderSecrets>,
    ) -> Result<(), SyncFailure> {
        let provider = settings.provider.clone();
        let saved = state.settings.provider.clone();
        let slot = Self::slot(state, &state.settings.primary_id)?;
        Self::persist(
            state,
            settings,
            slot,
            saved.as_ref(),
            provider.as_ref(),
            secrets,
        )
        .await
    }

    async fn persist(
        state: &mut State,
        settings: SyncSettings,
        secret_store: Arc<dyn SecretStore>,
        saved_provider: Option<&ProviderConfig>,
        provider: Option<&ProviderConfig>,
        secrets: Option<ProviderSecrets>,
    ) -> Result<(), SyncFailure> {
        if !settings.has_safe_endpoints() {
            return Err(SyncFailure::InvalidTarget {
                error: SyncError::UnsafeEndpoint,
            });
        }
        let settings_target_is_primary = provider == settings.provider.as_ref();
        // Even if the cleaned URL compares equal, never let a failed replacement
        // re-enable the legacy credential against that address.
        let repairing = state.settings.primary_requires_repair && !settings.primary_requires_repair;
        let same_target = !repairing && Self::same_credential_target(saved_provider, provider);
        let saved_provider_uses_credentials = Self::credential_key(saved_provider).is_some();
        let secrets = match secrets {
            Some(secrets) if Self::credential_key(provider).is_some() => {
                Some(Self::provider_credentials(provider, &secrets))
            }
            _ if !same_target => Some(ProviderSecrets::default()),
            _ => None,
        };
        let settings_store = Arc::clone(&state.ports.settings);
        let saved_settings = settings.clone();
        let outcome = nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || -> Result<Result<(), SyncFailure>, SyncFailure> {
                let unreadable_credentials = |_| SyncFailure::Failed {
                    reason: if saved_provider_uses_credentials {
                        "could not read the saved sync credentials. Re-enter them for the current connection"
                    } else {
                        "could not read the saved sync credentials. Check access to the local credential file, then retry"
                    }
                    .to_owned(),
                };
                let previous = match &secrets {
                    Some(_) if !same_target => {
                        let previous = secret_store.load().map_err(unreadable_credentials)?;
                        let pending = ProviderSecrets::default()
                            .with(PENDING_CREDENTIALS, SecretString::new("1"));
                        secret_store
                            .save(&pending)
                            .map_err(|_| SyncFailure::Failed {
                                reason: "failed to save the sync credentials".to_owned(),
                            })?;
                        Some(previous)
                    }
                    Some(secrets) if secrets.is_empty() => {
                        secret_store.load().map_err(unreadable_credentials)?;
                        None
                    }
                    _ => None,
                };
                if let Err(error) = settings_store.save(&saved_settings) {
                    let restored = match previous {
                        Some(Some(previous)) => secret_store.save(&previous),
                        Some(None) => secret_store.clear(),
                        None => Ok(()),
                    };
                    let mut reason = describe(&error);
                    if restored.is_err() {
                        reason.push_str("; failed to restore the previous sync credentials");
                    }
                    return Err(SyncFailure::Failed { reason });
                }
                if let Some(secrets) = &secrets
                    && secret_store.save(secrets).is_err()
                {
                    return Ok(Err(SyncFailure::Failed {
                        reason:
                            "sync settings saved, but credentials were not saved; enter them again"
                                .to_owned(),
                    }));
                }
                Ok(Ok(()))
            })
            .await,
        )?;
        if settings.provider != state.settings.provider
            || settings.network != state.settings.network
        {
            state.status.targets.remove(&settings.primary_id);
            state.status.head = None;
            state.status.last_success_at = None;
            state.status.last_changes = None;
        }
        if settings.provider != state.settings.provider || !settings.enabled {
            state.cancel_all();
            state.status.last_error = None;
            state.status.last_result = None;
            state.pending_rejoin = None;
        }
        state.settings = settings;
        state.status.availability = Self::availability(state);
        if let Err(failure) = outcome {
            if settings_target_is_primary {
                state.fail(&failure);
            } else {
                state.publish();
            }
            Self::publish_settings(state);
            return Err(failure);
        }
        Ok(())
    }

    /// Tells the facade the committed settings, so it can re-register the job.
    fn publish_settings(state: &State) {
        state.settings_tx.send_replace(state.settings.clone());
    }

    async fn settings_reply(state: &State) -> Result<SettingsReply, SyncFailure> {
        let credentials_present = Self::secrets(state, &state.settings)
            .await
            .is_ok_and(|secrets| !secrets.is_empty());
        let mut replica_credentials = Vec::new();
        for target in &state.settings.replicas {
            if let Ok(slot) = Self::slot(state, &target.id)
                && Self::read_credentials(slot, &target.provider)
                    .await
                    .is_ok_and(|record| !record.is_empty())
            {
                replica_credentials.push(target.id.clone());
            }
        }
        let mut settings = state.settings.clone();
        for provider in settings
            .provider
            .iter_mut()
            .chain(settings.replicas.iter_mut().map(|r| &mut r.provider))
        {
            provider.redact_endpoint();
        }
        Ok(SettingsReply {
            replica_credentials,
            settings,
            credentials_present,
            provider_kinds: provider_kinds(state.adapters.as_ref()),
        })
    }
}

impl Actor for SyncActor {
    type Msg = Message;
    type State = State;
    type Arguments = Args;

    async fn pre_start(
        &self,
        actor: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        let settings = args.settings.clone();
        let saved = args.ports.settings.clone();
        let secrets = args.ports.secrets.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                // Never sweep credentials using the disabled fallback for unreadable settings.
                if saved
                    .load()
                    .is_ok_and(|current| current.as_ref() == Some(&settings))
                {
                    let active = std::iter::once(settings.primary_id)
                        .chain(settings.replicas.into_iter().map(|r| r.id))
                        .collect::<Vec<_>>();
                    if secrets.retain_targets(&active).is_err() {
                        tracing::warn!("could not clear all unused sync credential slots");
                    }
                }
            })
            .await,
        );
        let state_store = Arc::clone(&args.ports.state);
        let mut loaded = nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || state_store.load()).await,
        )
        .ok();
        let availability = if args.adapters.is_some() {
            if args.settings.enabled {
                SyncAvailability::Enabled
            } else {
                SyncAvailability::Disabled
            }
        } else {
            SyncAvailability::Unsupported
        };
        let mut status = SyncStatus {
            availability,
            ..SyncStatus::default()
        };
        if let Some(loaded) = &mut loaded {
            for conflict in &mut loaded.conflicts {
                if conflict.resolution == Some(ConflictChoice::KeepBoth) {
                    conflict.resolution = None;
                }
            }
            status.open_conflicts = loaded
                .conflicts
                .iter()
                .filter(|conflict| conflict.resolution.is_none())
                .count() as u32;
            status.targets = std::mem::take(&mut loaded.meta.targets);
            let versions = replicas::fingerprints(&args.settings);
            status.targets.retain(|id, _| {
                versions
                    .get(id)
                    .is_some_and(|version| loaded.meta.target_fingerprints.get(id) == Some(version))
            });
            if loaded.meta.primary_id == args.settings.primary_id
                && versions
                    .get(&args.settings.primary_id)
                    .is_some_and(|version| {
                        loaded.meta.primary_fingerprint.as_ref() == Some(version)
                    })
            {
                status.last_success_at = loaded.meta.last_success_at;
                status.head = loaded.meta.last_head.take();
            } else if let Some(primary) = status.targets.get(&args.settings.primary_id) {
                status.last_success_at = primary.last_success_at;
                status.head.clone_from(&primary.head);
            } else if loaded.meta.primary_fingerprint.is_none()
                && loaded.meta.primary_id.is_empty()
                && args.settings.primary_id.is_empty()
            {
                // Legacy single-provider baselines recorded only a timestamp.
                status.last_success_at = loaded.meta.last_success_at;
            }
        }
        let conflicts = loaded.map(|loaded| loaded.conflicts).unwrap_or_default();
        Ok(State {
            ports: args.ports,
            mirrors: BTreeMap::new(),
            tasks: args.tasks,
            actor,
            settings_tx: args.settings_tx,
            settings: args.settings,
            adapters: args.adapters,
            shutdown: args.shutdown,
            status,
            conflicts,
            startup_handled: false,
            pending_rejoin: None,
            retry_blocked: true,
        })
    }

    async fn handle(
        &self,
        _myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            Message::SaveReplica {
                id,
                provider,
                role,
                network,
                secrets,
                reply,
            } => {
                let _ = reply
                    .send(Self::save_replica(state, id, provider, role, network, secrets).await);
            }
            Message::RemoveReplica(id, reply) => {
                let _ = reply.send(Self::remove_replica(state, &id).await);
            }
            Message::TestReplica(id, reply) => {
                let _ = reply.send(Self::test_replica(state, &id).await);
            }
            Message::Mirror(id, reply) => {
                Self::mirror_now(state, &id, reply).await;
            }
            Message::Promote(id, reply) => {
                let _ = reply.send(Self::promote(state, &id).await);
            }
            Message::Mirrored { id, cancel, result } => {
                if !cancel.is_cancelled() {
                    state.complete_copy(&id, result).await;
                }
            }
            Message::Status(reply) => {
                let _ = reply.send(state.status.clone());
            }
            Message::ProviderKinds(reply) => {
                let _ = reply.send(provider_kinds(state.adapters.as_ref()));
            }
            Message::Settings(reply) => {
                let _ = reply.send(Self::settings_reply(state).await);
            }
            Message::Configure {
                mut settings,
                secrets,
                reply,
            } => {
                if settings.primary_id != state.settings.primary_id
                    || (!state.settings.replicas.is_empty() && settings.provider.is_none())
                {
                    let _ = reply.send(Err(SyncFailure::Confirmation {
                        review: SyncError::PlanChanged,
                    }));
                    return Ok(());
                }
                if settings.provider.as_ref().is_some_and(|provider| {
                    state
                        .settings
                        .replicas
                        .iter()
                        .any(|target| target.provider.same_location(provider))
                }) {
                    let _ = reply.send(Err(SyncFailure::InvalidTarget {
                        error: SyncError::DuplicateStorage,
                    }));
                    return Ok(());
                }
                settings.replicas.clone_from(&state.settings.replicas);
                if settings.enabled != state.settings.enabled {
                    let _ = reply.send(Err(SyncFailure::Failed {
                        reason: "use enable or disable to change sync availability".to_owned(),
                    }));
                    return Ok(());
                }
                // A settings round-trip is not consent to move or clear the old password.
                // The repair flag is owned by the actor, never accepted from RPC.
                if state.settings.primary_requires_repair {
                    let provider = settings.provider.as_ref();
                    let repair = match Self::credential_key(provider) {
                        Some(key) => secrets
                            .as_ref()
                            .and_then(|s| s.get(key))
                            .is_some_and(|s| !s.expose_secret().is_empty()),
                        None => {
                            matches!(provider, Some(ProviderConfig::Fs { .. }))
                                || (provider.is_some() && secrets.is_some())
                        }
                    };
                    if !repair {
                        let _ = reply.send(Err(SyncFailure::InvalidTarget {
                            error: SyncError::UnsafeEndpoint,
                        }));
                        return Ok(());
                    }
                }
                settings.primary_requires_repair = false;
                // Only explicit enablement selects the future rejoin strategy.
                settings.join_strategy = state.settings.join_strategy;
                let result = Self::save_settings(state, settings, secrets).await;
                if result.is_ok() {
                    state.publish();
                    Self::publish_settings(state);
                }
                let _ = reply.send(result);
            }
            Message::Enable(strategy, reply) => {
                if state.settings.primary_requires_repair {
                    let _ = reply.send(Err(SyncFailure::InvalidTarget {
                        error: SyncError::UnsafeEndpoint,
                    }));
                    return Ok(());
                }
                if let Err(failure) = Self::backup(state).await {
                    let _ = reply.send(Err(failure));
                    return Ok(());
                }
                let settings = SyncSettings {
                    enabled: true,
                    join_strategy: strategy,
                    ..state.settings.clone()
                };
                let result = match Self::save_settings(state, settings, None).await {
                    Ok(()) => Self::cycle(state, Origin::User, None).await,
                    Err(failure) => Err(failure),
                };
                Self::publish_settings(state);
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::Disable(reply) => {
                let settings = SyncSettings {
                    enabled: false,
                    ..state.settings.clone()
                };
                let result = Self::save_settings(state, settings, None).await;
                if result.is_ok() {
                    state.publish();
                    Self::publish_settings(state);
                }
                let _ = reply.send(result);
            }
            Message::SyncNow(revision, strategy, reply) => {
                let review = revision
                    .filter(|revision| *revision == state.status.revision)
                    .and(state.status.last_error.clone());
                let approval = match review {
                    Some(
                        target @ (SyncError::VaultCleared { .. } | SyncError::VaultMismatch { .. }),
                    ) => {
                        if let Err(failure) = Self::backup(state).await {
                            let _ = reply.send(Err(failure));
                            return Ok(());
                        }
                        Some(CycleApproval {
                            rejoin: Some(Rejoin {
                                target,
                                strategy: strategy.unwrap_or(state.settings.join_strategy),
                            }),
                            deletion: None,
                        })
                    }
                    Some(SyncError::MassDeletion { plan_id, .. }) => Some(CycleApproval {
                        rejoin: state.pending_rejoin.take(),
                        deletion: Some(plan_id),
                    }),
                    _ if revision.is_none() => None,
                    _ => {
                        let _ = reply.send(Err(SyncFailure::Failed {
                            reason: "sync status changed, review the current plan".to_owned(),
                        }));
                        return Ok(());
                    }
                };
                let result = Self::cycle(state, Origin::User, approval.as_ref()).await;
                if let Err(failure) = &result {
                    if matches!(
                        failure,
                        SyncFailure::Confirmation {
                            review: SyncError::MassDeletion { .. }
                        }
                    ) && let Some(approval) = approval
                    {
                        state.pending_rejoin = approval.rejoin;
                    }
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::Startup => {
                if !std::mem::replace(&mut state.startup_handled, true)
                    && state.adapters.is_some()
                    && state.settings.enabled
                    && let Err(failure) = Self::cycle(state, Origin::System, None).await
                {
                    state.fail(&failure);
                }
            }
            Message::SyncScheduled(reply) => {
                let result = Self::cycle(state, Origin::Schedule, None).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::TestConnection {
                settings,
                secrets,
                reply,
            } => {
                let result = async {
                    let adapters = state.adapters.clone().ok_or(SyncFailure::Unsupported)?;
                    let secrets = match secrets {
                        Some(secrets) => {
                            Self::provider_credentials(settings.provider.as_ref(), &secrets)
                        }
                        None => Self::secrets(state, &settings).await?,
                    };
                    let store = Self::open_remote(adapters, settings, secrets).await?;
                    Self::describe_endpoint(store.as_ref()).await
                }
                .await;
                let _ = reply.send(result);
            }
            Message::ResolveConflicts { resolutions, reply } => {
                if resolutions
                    .iter()
                    .any(|resolution| resolution.choice == ConflictChoice::KeepBoth)
                {
                    let _ = reply.send(Err(SyncFailure::Failed {
                        reason: "keeping both versions is unsupported".to_owned(),
                    }));
                    return Ok(());
                }
                // Every id must name an open conflict before any choice is
                // recorded, so a stale batch changes nothing.
                if let Some(unknown) = resolutions.iter().find(|resolution| {
                    !state
                        .conflicts
                        .iter()
                        .any(|conflict| conflict.id == resolution.conflict_id)
                }) {
                    let failure = SyncFailure::Failed {
                        reason: format!("no open conflict {:?}", unknown.conflict_id),
                    };
                    let _ = reply.send(Err(failure));
                    return Ok(());
                }
                for resolution in &resolutions {
                    for conflict in &mut state.conflicts {
                        if conflict.id == resolution.conflict_id {
                            conflict.resolution = Some(resolution.choice);
                        }
                    }
                }
                state.status.open_conflicts = state
                    .conflicts
                    .iter()
                    .filter(|conflict| conflict.resolution.is_none())
                    .count() as u32;
                let state_store = Arc::clone(&state.ports.state);
                let conflicts = state.conflicts.clone();
                if let Err(error) = nyanpasu_owner_support::blocking::join(
                    tokio::task::spawn_blocking(move || state_store.save_conflicts(&conflicts))
                        .await,
                ) {
                    let failure = SyncFailure::Failed {
                        reason: error.to_string(),
                    };
                    state.fail(&failure);
                    let _ = reply.send(Err(failure));
                    return Ok(());
                }
                state.publish();
                let result = Self::cycle(state, Origin::Resolution, None).await;
                if let Err(failure) = &result {
                    state.fail(failure);
                }
                let _ = reply.send(result);
            }
            Message::Conflicts(reply) => {
                let _ = reply.send(state.conflicts.clone());
            }
            Message::Devices(reply) => {
                let _ = reply.send(Self::list_devices(state).await);
            }
            Message::RestoreSnapshot { snapshot_id, reply } => {
                let result = restore_snapshot(&state.ports, &snapshot_id)
                    .await
                    .map_err(|error| SyncFailure::failed(&error));
                if result.is_ok() {
                    state.ports.dirty.mark();
                }
                let _ = reply.send(result);
            }
        }
        Ok(())
    }
}

fn to_failure(error: &CycleError) -> SyncFailure {
    match error {
        CycleError::ReplicaIncomplete => SyncFailure::InvalidTarget {
            error: SyncError::ReplicaIncomplete,
        },
        CycleError::ReplicaDiverged => SyncFailure::InvalidTarget {
            error: SyncError::ReplicaDiverged,
        },
        CycleError::PlanChanged => SyncFailure::Confirmation {
            review: SyncError::PlanChanged,
        },
        CycleError::VaultCleared { head, shared } => SyncFailure::Confirmation {
            review: SyncError::VaultCleared {
                head: head.clone(),
                shared: *shared,
            },
        },
        CycleError::VaultMismatch { found, .. } => SyncFailure::Confirmation {
            review: SyncError::VaultMismatch {
                found: found.clone(),
            },
        },
        CycleError::MassDeletion {
            items,
            total_files,
            plan_id,
        } => SyncFailure::Confirmation {
            review: SyncError::MassDeletion {
                items: items.clone(),
                total_files: *total_files,
                plan_id: plan_id.clone(),
            },
        },
        CycleError::Remote { source } => match source {
            RemoteError::Unauthorized { .. } => SyncFailure::Unauthorized,
            RemoteError::Unavailable { .. } | RemoteError::Other { .. } => SyncFailure::Unreachable,
            RemoteError::Unsupported { .. } => SyncFailure::Unsupported,
            other => SyncFailure::failed(other),
        },
        CycleError::VaultTooNew { found, supported } => SyncFailure::VaultTooNew {
            found: *found,
            supported: *supported,
        },
        other => SyncFailure::failed(other),
    }
}

fn describe(error: &(dyn std::error::Error + 'static)) -> String {
    snafu::CleanedErrorText::new(error)
        .map(|(_, text, _)| text)
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join(": ")
}

fn to_error(failure: &SyncFailure) -> SyncError {
    match failure {
        SyncFailure::InvalidTarget { error: review } | SyncFailure::Confirmation { review } => {
            review.clone()
        }
        SyncFailure::Unauthorized => SyncError::Unauthorized,
        SyncFailure::Unreachable | SyncFailure::Unsupported | SyncFailure::NotConfigured => {
            SyncError::Unreachable
        }
        SyncFailure::VaultTooNew { found, supported } => SyncError::VaultTooNew {
            found: *found,
            supported: *supported,
        },
        SyncFailure::Failed { reason } => SyncError::Storage {
            reason: reason.clone(),
        },
    }
}
