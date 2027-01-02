pub mod clash_info;
pub mod convergence;

use crate::{client::clash_info::ClashInfo, state::mutation::MutationCoordinator};
use nyanpasu_contracts::{
    auth::Principal,
    bundle_metadata::BundleMetadata,
    net::{
        ChangelogHttp, DirectEgress, DirectEgressProbe, NetworkDiagnostics, ProbeSources,
        StunServerTest,
    },
};
use nyanpasu_migration::{
    backup,
    backup::{
        BackupError, BackupInfo, BackupKind, BackupRequest, KEEP_MANUAL_BACKUPS, MANUAL_PREFIX,
        StorageSnapshot, StorageSource,
    },
};
use nyanpasu_observers::{
    logs::CoreLogsClient,
    traffic::{TrafficClient, TrafficFeed, TrafficOwnerFactory, TrafficStartArgs},
};
use nyanpasu_paths::PathResolver;
pub mod activity;
pub mod agent_skills;
mod app_lifecycle;
pub mod app_update;
pub mod application;
pub mod artifact_snapshot;
mod candidate_inspection;
mod clash_api;
pub(crate) mod clash_config;
mod clash_streams;
pub mod configuration_status;
pub mod core_catalog;
pub mod core_lifecycle;
mod core_run_intent;
pub mod effects;
mod error;
mod event_sink;
pub mod first_run;
pub mod frontend_events;
mod geo_mode;
#[cfg(test)]
mod headless_tests;
pub mod host_adapters;
pub mod hotkey;
pub mod http_server;
pub mod jobs;
pub mod local_socket;
pub mod logs;
pub mod network_automation;
#[cfg(test)]
mod network_tests;
pub mod node_probe;
pub(crate) mod ports;
pub mod profiles;
pub mod reconciler;
mod refused_changes;
mod remote_access;
pub mod rule_provider_content;
pub mod runtime;
pub mod runtime_build;
pub mod runtime_error;
pub mod runtime_inspection;
pub mod runtime_recovery;
mod session_state;
#[cfg(test)]
mod startup_recovery_tests;
pub mod storage;
pub mod sync;
pub mod system_proxy;
#[cfg(any(test, feature = "test-support"))]
pub mod test_support;
mod theme;
mod traffic;
pub(crate) mod traffic_frames;
mod transparent_proxy;

use self::{
    application::ApplicationClient,
    clash_config::ClashConfigClient,
    host_adapters::ClientHostAdapters,
    http_server::{HttpServerControlError, HttpServerStatus},
    local_socket::{LocalSocketControlError, LocalSocketStatus},
    remote_access::{RemoteAccessArgs, RemoteAccessClient},
    session_state::SessionStateClient,
};
pub use self::{
    remote_access::{
        Error as RemoteAccessSpawnError, LaunchUrlError, MAX_SECRET_RECORD_BYTES,
        RemoteAccessAuthClient, RemoteAccessAuthPorts, RemoteAccessCertificateError,
        RemoteAuthError, SetRemoteAccessError,
    },
    theme::theme_options,
};
use crate::{
    actor_v2::{
        CoreClient as CoreClientV2, CoreStatusProjection,
        facade::{ReconcileReport, StopReport},
        service_actor::ServiceClient,
    },
    state::{
        config_error::ConfigError,
        profiles::{CommitReport, ReorderOp},
    },
};
use nyanpasu_config::{
    application::{
        ApplicationSettings, IpLookupProvider, IpLookupProviderInfo, NyanpasuAppConfig,
        NyanpasuAppConfigPatch, ReleaseChannel, RemoteAccessConfig,
    },
    clash::{
        config::{ClashConfig, ClashConfigPatch, ClashSettings},
        features::ConfigFeatures,
    },
    profile::{
        FolderId, NewProfileRequest, ProfileDefinition, ProfileId, ProfileLayout, ProfileMetadata,
        ProfileMetadataPatch, Profiles, ProxyGroupLayout, RemoteProfileOptions,
        RemoteProfileOptionsPatch, TransformKind,
    },
    runtime::executor::ResolvedPortBindings,
};
use nyanpasu_contracts::{net::SelfProxyPortSource, profiles::ports::ProfileFsPort};
use nyanpasu_runtime_values::{
    app_update::AppUpdateSnapshot,
    configuration::EffectKind,
    core_status::ServiceHostStatus,
    effects::EffectsError,
    profiles::{
        ProfileHasNoFileSnafu, ProfileNotFoundSnafu, ProfilesError, ReadProfileFileSnafu,
        RemoteProfileNeedsImportSnafu,
    },
    runtime_error::RuntimeError,
};
use nyanpasu_updater::{BackendFactory, BackendFactoryError, PreparedCoreBinary};
use snafu::ResultExt as _;
use std::{path::PathBuf, sync::Arc};
use struct_patch::Patch as _;
use strum::VariantArray as _;

#[cfg(test)]
mod script_options_tests;

pub use error::{
    ClashReadError, ClientError, CoreLogReadError, ProfileSyncReadError, Result, ScriptOptionsError,
};
pub use event_sink::{StateChanged, UiEventSink};
use nyanpasu_contracts::system_dns::{SystemDnsCache, SystemDnsError};
pub use ports::SessionPortResolver;
pub use runtime::RuntimePaths;
pub struct ClientSetupArgs {
    /// Created by the host before spawning the first reporting owner.
    pub activity: activity::ActivityLogClient,
    pub host_adapters: ClientHostAdapters,
    pub jobs: nyanpasu_jobs::JobsClient,
    pub bundle_metadata: BundleMetadata,
    pub logging: logs::LoggingSetup,
    pub paths: PathResolver,
    /// Opened by the composition root, which also manages the same instance
    /// for the storage commands.
    pub storage: Arc<dyn StorageSnapshot>,
    /// Isolated script storage shared with the script runner adapter.
    pub script_storage: Option<Arc<crate::script_storage::ScriptStorage>>,
    pub runtime_paths: RuntimePaths,
    /// The infrastructure of the remote-access authentication owner: time, randomness and the
    /// owner-only secret file.
    pub remote_auth: RemoteAccessAuthPorts,
    pub ui_sink: Arc<dyn UiEventSink>,
    /// Built after the session proxy source and the runtime reconciler exist.
    pub updater_backend_factory: Arc<BackendFactory>,
    /// Built after the active proxy-port source exists in the composition root.
    pub app_update_backend_factory: Option<Arc<app_update::BackendFactory>>,
    pub app_update_event_sink: Option<Arc<dyn app_update::AppUpdateEventSink>>,
    pub core_v2: CoreClientV2,
    pub service: ServiceClient,
    pub system_dns: Arc<dyn SystemDnsCache>,
    pub direct_egress: Arc<dyn DirectEgressProbe>,
    pub node_entry_resolver: Arc<dyn nyanpasu_contracts::node_probe::NodeEntryResolver>,
    pub geo_index: Arc<dyn nyanpasu_observers::geo::CountryIndexSource>,
    /// `None` on hosts without an OS desktop proxy (e.g. headless routers).
    pub os_proxy: Option<Arc<dyn nyanpasu_contracts::system_proxy::OsProxyPort>>,
    pub binary_installer: Arc<dyn nyanpasu_contracts::core_install::BinaryInstaller>,
    pub core_versions: Arc<dyn nyanpasu_contracts::core_version::CoreVersionReader>,
    pub effects: Arc<dyn effects::ports::ApplicationEffectsPort>,
    pub window: Option<Arc<dyn hotkey::ports::WindowControl>>,
    /// The shell supplies this if and only if its presentation executor registers hotkeys.
    pub accelerators: Option<Arc<dyn hotkey::ports::AcceleratorValidator>>,
    /// `None` disables traffic recording: the store could not be opened.
    pub traffic_store: Option<Arc<dyn TrafficOwnerFactory>>,
    /// `None` keeps every sync command registered and answering `unsupported`.
    pub sync_adapters: Option<crate::client::sync::SyncAdapterFactory>,
    /// The root shutdown token. The composition root owns it because some
    /// owners are spawned before the client; the client cancels it.
    pub shutdown: tokio_util::sync::CancellationToken,
    /// Every owner the shutdown waits for.
    pub tasks: tokio_util::task::TaskTracker,
}

#[derive(Debug, snafu::Snafu)]
pub enum SetupError {
    #[snafu(display("failed to load application"))]
    LoadApplication { source: application::Error },
    #[snafu(display("failed to load session state"))]
    LoadSessionState { source: session_state::Error },
    #[snafu(display("failed to load clash config"))]
    LoadClashConfig { source: clash_config::Error },
    #[snafu(display("failed to load profiles"))]
    LoadProfiles { source: profiles::Error },
    #[snafu(display("failed to cleanup candidates"))]
    CleanupCandidates { source: runtime::Error },
    #[snafu(display("failed to start http server"))]
    StartHttpServer { source: http_server::Error },
    #[snafu(display("failed to start local socket"))]
    StartLocalSocket { source: local_socket::Error },
    #[snafu(display("failed to start the remote access owner"))]
    StartRemoteAccess { source: RemoteAccessSpawnError },
    #[snafu(display("failed to start the remote authentication owner"))]
    StartRemoteAuth { source: RemoteAuthError },
    #[snafu(display("failed to start core logs"))]
    StartCoreLogs {
        source: nyanpasu_observers::logs::SpawnError,
    },
    #[snafu(display("failed to start streams"))]
    StartStreams { source: crate::clash::ws::Error },
    #[snafu(display("failed to start app logs"))]
    StartAppLogs { source: nyanpasu_logging::LogError },
    #[snafu(display("failed to start effects"))]
    StartEffects { source: effects::actor::Error },
    #[snafu(display("failed to start workflow"))]
    StartWorkflow { source: reconciler::Error },
    #[snafu(display("failed to start updater"))]
    StartUpdater { source: nyanpasu_updater::Error },
    #[snafu(display("failed to start app updater"))]
    StartAppUpdater { source: app_update::Error },
    #[snafu(display("failed to start proxies"))]
    StartProxies { source: crate::proxies::Error },
    #[snafu(display("failed to start node probe"))]
    StartNodeProbe { source: node_probe::NodeProbeError },
    #[snafu(display("failed to start geo index"))]
    StartGeoIndex {
        source: nyanpasu_observers::geo::SpawnError,
    },
    #[snafu(display("failed to start network automation"))]
    StartNetworkAutomation { source: network_automation::Error },
    #[snafu(display("failed to start configuration sync"))]
    StartSync { source: crate::client::sync::Error },
    #[snafu(display("failed to locate executable"))]
    LocateExecutable { source: std::io::Error },
    #[snafu(display("executable has no parent directory"))]
    LocateExecutableParent,
}

#[derive(Clone)]
pub struct NyanpasuClient {
    inner: Arc<NyanpasuClientInner>,
}

/// Weak handle to a [`NyanpasuClient`] that avoids keeping the application alive across
/// transport adapters stored inside the client graph.
#[derive(Clone)]
pub struct WeakNyanpasuClient(std::sync::Weak<NyanpasuClientInner>);

impl WeakNyanpasuClient {
    /// Upgrades to a strong handle if the application client is still alive.
    #[must_use]
    pub fn upgrade(&self) -> Option<NyanpasuClient> {
        self.0.upgrade().map(|inner| NyanpasuClient { inner })
    }
}

struct MutationCoordinators {
    application: MutationCoordinator,
    clash: MutationCoordinator,
    profiles: MutationCoordinator,
}

impl MutationCoordinators {
    fn pending() -> Self {
        Self {
            application: MutationCoordinator::pending(),
            clash: MutationCoordinator::pending(),
            profiles: MutationCoordinator::pending(),
        }
    }

    #[cfg(test)]
    fn isolated() -> Self {
        Self {
            application: MutationCoordinator::isolated(),
            clash: MutationCoordinator::isolated(),
            profiles: MutationCoordinator::isolated(),
        }
    }
}

async fn new_typed_config_clients(
    mutations: &MutationCoordinators,
    build_channel: ReleaseChannel,
    paths: PathResolver,
    shutdown: &tokio_util::sync::CancellationToken,
    tasks: &tokio_util::task::TaskTracker,
) -> std::result::Result<(ApplicationClient, SessionStateClient, ClashConfigClient), SetupError> {
    let application = ApplicationClient::new(
        mutations.application.clone(),
        build_channel,
        paths.application_config_path(),
        shutdown.child_token(),
        tasks,
    )
    .await
    .context(LoadApplicationSnafu)?;

    let session_state =
        SessionStateClient::new(paths.session_state_path(), shutdown.child_token(), tasks)
            .await
            .context(LoadSessionStateSnafu)?;

    let clash_config = ClashConfigClient::new(
        mutations.clash.clone(),
        paths.clash_config_path(),
        shutdown.child_token(),
        tasks,
    )
    .await
    .context(LoadClashConfigSnafu)?;

    Ok((application, session_state, clash_config))
}

/// Encodes a public DER X.509 certificate into standard 64-column PEM text.
fn encode_certificate_pem(certificate_der: &[u8]) -> String {
    use base64::Engine as _;

    let encoded = base64::engine::general_purpose::STANDARD.encode(certificate_der);
    let mut text = String::from("-----BEGIN CERTIFICATE-----\n");
    for line in encoded.as_bytes().chunks(64) {
        text.push_str(std::str::from_utf8(line).expect("base64 is ASCII"));
        text.push('\n');
    }
    text.push_str("-----END CERTIFICATE-----\n");
    text
}

/// Fallback name for an imported subscription with no caller-provided name:
/// the url's last non-empty path segment (sans `.yaml`/`.yml`), else the host,
/// else a constant. Kept separate so `import_profile` reads as orchestration.
fn url_derived_name(url: &url::Url) -> String {
    url.path_segments()
        .and_then(|mut segments| segments.rfind(|segment| !segment.is_empty()))
        .map(|segment| {
            segment
                .trim_end_matches(".yaml")
                .trim_end_matches(".yml")
                .to_string()
        })
        .filter(|name| !name.is_empty())
        .or_else(|| url.host_str().map(str::to_string))
        .unwrap_or_else(|| "Remote Profile".into())
}

struct NyanpasuClientInner {
    activity: activity::ActivityLogClient,
    remote_access: RemoteAccessClient,
    remote_auth: RemoteAccessAuthClient,
    bundle_metadata: BundleMetadata,
    core_logs: CoreLogsClient,
    process_logs: nyanpasu_logging::LogsClient,
    app_logs: nyanpasu_logging::LogsClient,
    jobs: nyanpasu_jobs::JobsClient,
    service_logs: Arc<dyn logs::ServiceLogsPort>,
    frontend_log: Arc<dyn frontend_events::FrontendLogSink>,
    application: ApplicationClient,
    session_state: SessionStateClient,
    clash_config: ClashConfigClient,
    profiles: profiles::ProfilesClient,
    fs: Arc<dyn ProfileFsPort>,
    rule_provider_files: Arc<dyn nyanpasu_contracts::rule_providers::RuleProviderFilePort>,
    rule_provider_cache: Arc<rule_provider_content::RuleProviderContentCache>,
    ports: Arc<SessionPortResolver>,
    profiles_dir: PathBuf,
    paths: PathResolver,
    storage: Arc<dyn StorageSnapshot>,
    script_storage: Option<Arc<crate::script_storage::ScriptStorage>>,
    runtime_build: Arc<dyn reconciler::ports::RuntimeBuildPort>,
    reconciler: reconciler::RuntimeReconcilerClient,
    /// Candidates kept for inspection after a failed change.
    candidates: Arc<candidate_inspection::CandidateStore>,
    /// Background changes whose failure kept a candidate, for the status.
    refused_changes: refused_changes::RefusedChanges,
    core_api: CoreClientV2,
    proxies: crate::proxies::ProxiesClient,
    node_probe: node_probe::NodeProbeClient,
    streams: crate::clash::ws::StreamsClient,
    traffic: Option<TrafficClient>,
    updater: nyanpasu_updater::UpdaterClient,
    variant_write: tokio::sync::Mutex<()>,
    core_versions: Arc<dyn nyanpasu_contracts::core_version::CoreVersionReader>,
    app_updater: app_update::AppUpdateClient,
    changelog_http: Arc<dyn ChangelogHttp>,
    system_dns: Arc<dyn SystemDnsCache>,
    direct_egress: Arc<dyn DirectEgressProbe>,
    icons: crate::service::icon::IconService,
    network_diagnostics: Arc<dyn NetworkDiagnostics>,
    outbound_policy: nyanpasu_contracts::net::OutboundPolicy,
    machine: Arc<nyanpasu_contracts::sync::MachineIdentity>,
    allow_external_profiles: bool,
    local_networks: Arc<dyn nyanpasu_contracts::local_networks::LocalNetworkSource>,
    local_source: Arc<traffic::LocalSourceCache>,
    /// Held for its actor, which stops with the last handle; the traffic pump only holds the
    /// index it publishes.
    geo_index: nyanpasu_observers::geo::GeoIndexClient,
    os_proxy: Option<Arc<dyn nyanpasu_contracts::system_proxy::OsProxyPort>>,
    effects: effects::actor::EffectsClient,
    /// `None` on a host that cannot observe its network.
    network_automation: Option<network_automation::NetworkAutomationClient>,
    window: Option<Arc<dyn hotkey::ports::WindowControl>>,
    /// The platform's accelerator rule, used to reject a hotkey list before it
    /// is committed rather than after the effect has torn the old grabs down.
    accelerators: Option<Arc<dyn hotkey::ports::AcceleratorValidator>>,
    sync: crate::sync::SyncClient,
    sync_status: Arc<crate::client::sync::SyncStatusHub>,
    /// The root shutdown token; `request_shutdown` cancels it.
    shutdown: tokio_util::sync::CancellationToken,
    /// Every owner the shutdown waits for.
    tasks: tokio_util::task::TaskTracker,
}

impl NyanpasuClient {
    pub async fn try_new(args: ClientSetupArgs) -> std::result::Result<Self, SetupError> {
        let ClientSetupArgs {
            activity,
            host_adapters,
            jobs,
            bundle_metadata,
            logging,
            paths,
            storage,
            script_storage,
            runtime_paths,
            remote_auth,
            ui_sink,
            updater_backend_factory,
            app_update_backend_factory,
            app_update_event_sink,
            core_v2,
            service,
            system_dns,
            direct_egress,
            node_entry_resolver,
            geo_index,
            os_proxy,
            binary_installer,
            core_versions,
            effects,
            window,
            accelerators,
            traffic_store,
            sync_adapters,
            shutdown,
            tasks,
        } = args;
        let profiles_dir = paths.app_profiles_dir().into_std_path_buf();
        let instance_config_dir = paths.app_config_dir().as_std_path().to_path_buf();
        let mutations = MutationCoordinators::pending();
        runtime_paths
            .cleanup_stale_candidates(std::time::Duration::from_secs(24 * 60 * 60))
            .await
            .context(CleanupCandidatesSnafu)?;
        let (application, session_state, clash_config) = new_typed_config_clients(
            &mutations,
            bundle_metadata.release_channel,
            paths.clone(),
            &shutdown,
            &tasks,
        )
        .await?;

        // No eager resolution: a pick nothing has applied is a
        // candidate, and a candidate must never be readable as the
        // active binding. The first reconcile resolves and confirms.
        let ports = Arc::new(SessionPortResolver::default());
        let file_ports = (host_adapters.profile_files)(ports.clone());
        let content_lock = crate::state::mutation::ProfileContentLock::default();
        let profiles = profiles::ProfilesClient::new_with_jobs_and_policy(
            mutations.profiles.clone(),
            content_lock,
            paths.profiles_path(),
            jobs.clone(),
            file_ports.fs.clone(),
            file_ports.fetcher,
            file_ports.materialization,
            host_adapters.machine.clone(),
            host_adapters.allow_external_profiles,
            shutdown.child_token(),
            &tasks,
            Some(Arc::new(activity.reporter(activity::Producer::Profiles))),
        )
        .await
        .context(LoadProfilesSnafu)?;
        Self::with_parts(
            activity,
            Some(mutations),
            bundle_metadata,
            logging,
            jobs,
            application,
            session_state,
            clash_config,
            profiles,
            file_ports.fs,
            ports,
            profiles_dir,
            instance_config_dir,
            paths,
            storage,
            script_storage,
            remote_auth,
            host_adapters,
            ui_sink,
            updater_backend_factory,
            app_update_backend_factory,
            app_update_event_sink,
            core_v2,
            service,
            system_dns,
            direct_egress,
            node_entry_resolver,
            geo_index,
            os_proxy,
            binary_installer,
            core_versions,
            effects,
            window,
            accelerators,
            traffic_store,
            sync_adapters,
            shutdown,
            tasks,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn with_parts(
        activity: activity::ActivityLogClient,
        mutations: Option<MutationCoordinators>,
        bundle_metadata: BundleMetadata,
        logging: logs::LoggingSetup,
        jobs: nyanpasu_jobs::JobsClient,
        application: ApplicationClient,
        session_state: SessionStateClient,
        clash_config: ClashConfigClient,
        profiles: profiles::ProfilesClient,
        fs: Arc<dyn ProfileFsPort>,
        ports: Arc<SessionPortResolver>,
        profiles_dir: PathBuf,
        instance_config_dir: PathBuf,
        paths: PathResolver,
        storage: Arc<dyn StorageSnapshot>,
        script_storage: Option<Arc<crate::script_storage::ScriptStorage>>,
        remote_auth: RemoteAccessAuthPorts,
        host_adapters: ClientHostAdapters,
        ui_sink: Arc<dyn UiEventSink>,
        updater_backend_factory: Arc<BackendFactory>,
        app_update_backend_factory: Option<Arc<app_update::BackendFactory>>,
        app_update_event_sink: Option<Arc<dyn app_update::AppUpdateEventSink>>,
        core_v2: CoreClientV2,
        service: ServiceClient,
        system_dns: Arc<dyn SystemDnsCache>,
        direct_egress: Arc<dyn DirectEgressProbe>,
        node_entry_resolver: Arc<dyn nyanpasu_contracts::node_probe::NodeEntryResolver>,
        geo_index: Arc<dyn nyanpasu_observers::geo::CountryIndexSource>,
        os_proxy: Option<Arc<dyn nyanpasu_contracts::system_proxy::OsProxyPort>>,
        binary_installer: Arc<dyn nyanpasu_contracts::core_install::BinaryInstaller>,
        core_versions: Arc<dyn nyanpasu_contracts::core_version::CoreVersionReader>,
        effects: Arc<dyn effects::ports::ApplicationEffectsPort>,
        window: Option<Arc<dyn hotkey::ports::WindowControl>>,
        accelerators: Option<Arc<dyn hotkey::ports::AcceleratorValidator>>,
        traffic_store: Option<Arc<dyn TrafficOwnerFactory>>,
        sync_adapters: Option<crate::client::sync::SyncAdapterFactory>,
        shutdown: tokio_util::sync::CancellationToken,
        tasks: tokio_util::task::TaskTracker,
    ) -> std::result::Result<Self, SetupError> {
        let icons =
            crate::service::icon::IconService::new(paths.clone(), host_adapters.icon_fetcher);
        let http_server = match host_adapters.http_server {
            Some(factory) => Some(factory().await.context(StartHttpServerSnafu)?),
            None => None,
        };
        let local_socket = match host_adapters.local_socket {
            Some(factory) => Some(factory().await.context(StartLocalSocketSnafu)?),
            None => None,
        };
        let config_policy = remote_auth.policy.config_policy;
        let remote_auth =
            RemoteAccessAuthClient::spawn(remote_auth, shutdown.child_token(), &tasks)
                .await
                .context(StartRemoteAuthSnafu)?;
        let remote_access = RemoteAccessClient::spawn(
            RemoteAccessArgs {
                application: application.clone(),
                http: http_server,
                local_socket,
                remote_auth: Some(remote_auth.clone()),
                config_policy,
                shutdown: shutdown.child_token(),
            },
            &tasks,
        )
        .await
        .context(StartRemoteAccessSnafu)?;
        let core_logs = CoreLogsClient::spawn(
            logging.core,
            application.snapshot().state.core_logs,
            shutdown.child_token(),
            &tasks,
        )
        .await
        .context(StartCoreLogsSnafu)?;
        // Before the effects owner, which hands it the capture level.
        let streams = crate::clash::ws::StreamsClient::spawn(
            core_v2.clone(),
            core_logs.clone(),
            clash_config.snapshot().state.overrides.log_level(),
            shutdown.child_token(),
            &tasks,
        )
        .await
        .context(StartStreamsSnafu)?;
        let process_logs = nyanpasu_logging::LogsClient::start(
            Arc::new(nyanpasu_logging::FsLogFiles::core_process(
                logs::process_log_dir(&paths),
            )),
            logging.clock.clone(),
        )
        .await
        .context(StartAppLogsSnafu)?;
        let app_logs = nyanpasu_logging::LogsClient::start(logging.files, logging.clock)
            .await
            .context(StartAppLogsSnafu)?;
        // The log client exposes no actor cell, so a tracked task stops it.
        tasks.spawn({
            let (logs, process, token) = (
                app_logs.clone(),
                process_logs.clone(),
                shutdown.child_token(),
            );
            async move {
                token.cancelled().await;
                if let Err(error) = process.shutdown().await {
                    tracing::warn!("process log shutdown failed: {error}");
                }
                if let Err(error) = logs.shutdown().await {
                    tracing::warn!("the application log did not shut down cleanly: {error}");
                }
            }
        });
        let service_logs = logging.service;
        let frontend_log = logging.frontend;
        let effects = effects::actor::EffectsClient::spawn(
            effects::actor::EffectsArgs {
                activity: Some(activity.reporter(activity::Producer::Effects)),
                port: Arc::new(effects::executor::CoreRuntimeEffects::new(
                    effects,
                    streams.clone(),
                    core_logs.clone(),
                    core_v2.clone(),
                )),
                initial: effects::plan::ApplicationEffectInputs::project(
                    &application.snapshot().state,
                    &clash_config.snapshot().state,
                    ports.confirmed(),
                ),
                shutdown: shutdown.child_token(),
            },
            &tasks,
        )
        .await
        .context(StartEffectsSnafu)?;
        // A local commit marks sync dirty; the sync owner debounces it. The
        // owners never call sync directly, and the hint carries no payload.
        let sync_dirty = crate::sync::SyncDirty::default();
        let notifications: Arc<dyn effects::ports::CommitNotifications> =
            Arc::new(crate::sync::DirtyCommitNotifications::new(
                Arc::new((effects.clone(), event_sink::UiCommitNotifications(ui_sink))),
                sync_dirty.clone(),
            ));
        let revisions = runtime::RuntimeRevisionAllocator::new();
        let builder = host_adapters.runtime_build;
        let validator: Arc<dyn reconciler::ports::RuntimeValidatorPort> =
            Arc::new(reconciler::adapters::CoreCheckValidator::new(&core_v2));
        let candidates = Arc::new(candidate_inspection::CandidateStore::new(Arc::new(
            candidate_inspection::TempCandidateFiles::new(&paths),
        )));
        let script_storage_revision =
            reconciler::ScriptStorageRevisionReader::from_storage(script_storage.as_ref());
        let reconciler =
            reconciler::RuntimeReconcilerClient::spawn(reconciler::RuntimeReconcilerArgs {
                revisions: revisions.clone(),
                notifications: notifications.clone(),
                application: application.snapshot_handle(),
                intent_store: Arc::new(core_run_intent::ApplicationCoreRunIntentStore::new(
                    application.clone(),
                )),
                clash: clash_config.snapshot_handle(),
                profile_content: profiles.content_reader(),
                script_storage_revision: script_storage_revision.clone(),
                core: core_v2.clone(),
                service,
                builder: builder.clone(),
                ports: ports.clone(),
                versions: core_versions.clone(),
                installer: binary_installer,
                ownership: core_lifecycle::Ownership::Unproven,
                instance_config_dir,
                shutdown: shutdown.child_token(),
                tasks: tasks.clone(),
                candidates: candidates.clone(),
            })
            .await
            .context(StartWorkflowSnafu)?;
        // Source owners report the background changes they refuse here.
        let refused_changes = refused_changes::RefusedChanges::new();
        if let Some(mutations) = mutations {
            let gate: Arc<dyn crate::state::mutation::ports::RuntimeGate> = Arc::new(
                reconciler::check::CandidateCheck::new(reconciler::check::Args {
                    reader: core_versions.clone(),
                    application: application.snapshot_handle(),
                    clash: clash_config.snapshot_handle(),
                    profile_content: profiles.content_reader(),
                    script_storage_revision,
                    builder: builder.clone(),
                    ports: ports.clone(),
                    revisions,
                    validator,
                    workflow: reconciler.clone(),
                    candidates: candidates.clone(),
                }),
            );
            let outcomes: Arc<dyn crate::state::mutation::ports::OutcomeRecord> =
                Arc::new(refused_changes.clone());
            mutations
                .application
                .connect(notifications.clone(), gate.clone(), outcomes.clone());
            mutations
                .clash
                .connect(notifications.clone(), gate.clone(), outcomes.clone());
            mutations.profiles.connect(notifications, gate, outcomes);
        }
        let app_config = application.snapshot().state;
        let update_channel = app_config.update_channel(bundle_metadata.release_channel);
        let app_update_settings = app_update::AppUpdateSettings {
            channel: update_channel,
            sources: app_config.update_sources.clone(),
            auto_check: app_config.enable_auto_check_update,
            auto_download: app_config.enable_auto_download_update,
        };
        let app_update_supported = app_update_backend_factory.is_some()
            && !bundle_metadata.is_portable
            && (cfg!(any(target_os = "windows", target_os = "macos"))
                || (cfg!(target_os = "linux") && bundle_metadata.is_appimage));
        let app_update_backend = app_update_backend_factory
            .map(|factory| factory(ports.clone() as Arc<dyn SelfProxyPortSource>))
            .unwrap_or_else(|| Arc::new(app_update::UnavailableAppUpdateBackend));
        let app_update_events =
            app_update_event_sink.unwrap_or_else(|| Arc::new(app_update::NoopAppUpdateEventSink));
        let app_updater = app_update::AppUpdateClient::spawn(
            app_update::AppUpdateArgs {
                gate: Arc::new(reconciler::CoreUpgradeGate {
                    runtime: reconciler.clone(),
                    reader: core_versions.clone(),
                }),
                clock: Arc::new(jiff::Timestamp::now),
                jitter: || uuid::Uuid::new_v4().as_fields().0,
                check_store: Arc::new(session_state.clone()),
                schedule_auto_checks: true,
                backend: app_update_backend,
                events: app_update_events,
                activity: Some(activity.reporter(activity::Producer::AppUpdate)),
                settings: app_update_settings,
                supported: app_update_supported,
                endpoints: app_update::endpoints::update_endpoints(
                    update_channel,
                    bundle_metadata.sourceforge_project,
                ),
                bundle_metadata,
                shutdown: shutdown.child_token(),
            },
            &tasks,
        )
        .await
        .context(StartAppUpdaterSnafu)?;
        let updater = nyanpasu_updater::UpdaterClient::spawn(
            Some(Arc::new(
                activity.reporter(activity::Producer::CoreDownload),
            )),
            updater_backend_factory(ports.clone()).map_err(|error| match error {
                BackendFactoryError::LocateExecutable { source } => {
                    SetupError::LocateExecutable { source }
                }
                BackendFactoryError::LocateExecutableParent => SetupError::LocateExecutableParent,
            })?,
            Arc::new(CoreInstaller {
                runtime: reconciler.clone(),
                updates: app_updater.clone(),
            }),
            shutdown.child_token(),
            &tasks,
        )
        .await
        .context(StartUpdaterSnafu)?;
        let changelog_http = (host_adapters.changelog_http)(ports.clone());
        let mut application_settings = application.subscribe_settings_changes();
        let mode = activity.reporter(activity::Producer::Mode);
        mode.service_mode(application_settings.borrow().enable_service_mode);
        let preference = activity.clone();
        preference.notifications(application_settings.borrow().enable_activity_notifications);
        let settings_updater = app_updater.clone();
        let settings_shutdown = shutdown.child_token();
        let installed_channel = bundle_metadata.release_channel;
        tasks.spawn(async move {
            loop {
                tokio::select! {
                    () = settings_shutdown.cancelled() => break,
                    changed = application_settings.changed() => {
                        if changed.is_err() {
                            break;
                        }
                        let config = application_settings.borrow_and_update().clone();
                        mode.service_mode(config.enable_service_mode);
                        preference.notifications(config.enable_activity_notifications);
                        settings_updater.configure(app_update::AppUpdateSettings {
                            channel: config.update_channel(installed_channel),
                            sources: config.update_sources,
                            auto_check: config.enable_auto_check_update,
                            auto_download: config.enable_auto_download_update,
                        });
                    }
                }
            }
        });
        let proxies =
            crate::proxies::ProxiesClient::spawn(core_v2.clone(), shutdown.child_token(), &tasks)
                .await
                .context(StartProxiesSnafu)?;
        let geo_index = nyanpasu_observers::geo::GeoIndexClient::spawn(
            nyanpasu_observers::geo::GeoIndexArgs {
                source: geo_index,
                mode_source: Arc::new(geo_mode::CoreModeSource::new(core_v2.clone())),
            },
            shutdown.child_token(),
            &tasks,
        )
        .await
        .context(StartGeoIndexSnafu)?;
        let node_probe = node_probe::NodeProbeClient::spawn(
            core_v2.clone(),
            node_entry_resolver,
            geo_index.subscribe(),
            shutdown.child_token(),
            &tasks,
        )
        .await
        .context(StartNodeProbeSnafu)?;
        let local_source = Arc::new(traffic::LocalSourceCache::new(
            application.snapshot_handle(),
            clash_config.snapshot_handle(),
        ));
        let traffic = match traffic_store {
            Some(store) => {
                match store
                    .spawn(
                        TrafficStartArgs {
                            profile: nyanpasu_tsdb::Profile::desktop(),
                            profiles: Arc::new(traffic::SelectedProfile::new(
                                profiles.snapshot_handle(),
                            )),
                            retention: Arc::new(traffic::SettingsRetention::new(
                                application.snapshot_handle(),
                            )),
                            clock: Arc::new(traffic::SystemClock),
                            frames: TrafficFeed::new(
                                streams.subscribe_connection_frames(),
                                Arc::new(traffic_frames::ClashFrameNormalizer),
                            ),
                            geo: geo_index.subscribe(),
                            local_source: local_source.clone(),
                        },
                        shutdown.child_token(),
                        &tasks,
                    )
                    .await
                {
                    Ok(client) => Some(client),
                    // Recording is a side feature: an unreadable store disables it, not the app.
                    Err(error) => {
                        tracing::warn!("traffic recording is disabled: {error:#}");
                        None
                    }
                }
            }
            None => None,
        };
        let sync_status = Arc::new(crate::client::sync::SyncStatusHub::observed(
            activity.reporter(activity::Producer::Sync),
        ));
        let sync = crate::client::sync::SyncSetup {
            machine: host_adapters.machine.clone(),
            storage: storage.clone(),
            bundle_metadata,
            paths: &paths,
            jobs: jobs.clone(),
            dirty: sync_dirty,
            application: application.clone(),
            clash: clash_config.clone(),
            profiles: profiles.clone(),
            adapters: sync_adapters.map(|build| build(ports.clone())),
            hub: sync_status.clone(),
            shutdown: shutdown.child_token(),
        }
        .spawn(&tasks)
        .await
        .context(StartSyncSnafu)?;
        let network_automation = match host_adapters.network_environment {
            Some(environment) => Some(
                Self::spawn_network_automation(
                    activity.reporter(activity::Producer::Network),
                    environment,
                    &application,
                    &clash_config,
                    &core_v2,
                    &shutdown,
                    &tasks,
                )
                .await?,
            ),
            None => None,
        };
        Ok(Self {
            inner: Arc::new(NyanpasuClientInner {
                activity,
                remote_access,
                remote_auth,
                bundle_metadata,
                core_logs,
                app_logs,
                process_logs,
                jobs,
                service_logs,
                frontend_log,
                application,
                session_state,
                clash_config,
                profiles,
                fs,
                rule_provider_files: host_adapters.rule_provider_files,
                rule_provider_cache: Arc::new(
                    rule_provider_content::RuleProviderContentCache::default(),
                ),
                ports,
                profiles_dir,
                paths,
                storage,
                script_storage,
                runtime_build: builder,
                reconciler,
                candidates,
                refused_changes,
                core_api: core_v2,
                proxies,
                node_probe,
                streams,
                traffic,
                updater,
                variant_write: Default::default(),
                core_versions,
                app_updater,
                changelog_http,
                system_dns,
                direct_egress,
                icons,
                network_diagnostics: host_adapters.network_diagnostics,
                outbound_policy: host_adapters.outbound_policy,
                machine: host_adapters.machine,
                allow_external_profiles: host_adapters.allow_external_profiles,
                local_networks: host_adapters.local_networks,
                local_source,
                geo_index,
                os_proxy,
                effects,
                network_automation,
                sync,
                sync_status,
                window,
                accelerators,
                shutdown,
                tasks,
            }),
        })
    }

    /// Weak handle to this client that avoids prolonging application lifetime.
    #[must_use]
    pub fn downgrade(&self) -> WeakNyanpasuClient {
        WeakNyanpasuClient(Arc::downgrade(&self.inner))
    }

    /// Starts the network automation owner and forwards each committed
    /// policy to it. The owner writes the capture switches through the same
    /// config owners a settings change uses.
    async fn spawn_network_automation(
        activity: activity::ActivityReporter,
        environment: Arc<dyn nyanpasu_contracts::network_environment::NetworkEnvironmentPort>,
        application: &ApplicationClient,
        clash_config: &ClashConfigClient,
        core: &CoreClientV2,
        shutdown: &tokio_util::sync::CancellationToken,
        tasks: &tokio_util::task::TaskTracker,
    ) -> std::result::Result<network_automation::NetworkAutomationClient, SetupError> {
        let mut settings = application.subscribe_settings_changes();
        // The borrow guard is not `Send`, so it must not live across the spawn's await.
        let policy = settings.borrow_and_update().network_automation.clone();
        let automation = network_automation::NetworkAutomationClient::spawn(
            network_automation::NetworkAutomationArgs {
                activity: Some(activity),
                environment,
                switches: Arc::new(network_automation::ConfigCaptureSwitches {
                    application: application.clone(),
                    clash_config: clash_config.clone(),
                    core: core.clone(),
                }),
                policy,
                schedule_polls: true,
                shutdown: shutdown.child_token(),
            },
            tasks,
        )
        .await
        .context(StartNetworkAutomationSnafu)?;

        let (policies, token) = (automation.clone(), shutdown.child_token());
        tasks.spawn(async move {
            loop {
                tokio::select! {
                    () = token.cancelled() => break,
                    changed = settings.changed() => {
                        if changed.is_err() {
                            break;
                        }
                        let policy = settings.borrow_and_update().network_automation.clone();
                        policies.set_policy(policy);
                    }
                }
            }
        });

        Ok(automation)
    }

    pub async fn http_server_status(
        &self,
    ) -> std::result::Result<HttpServerStatus, HttpServerControlError> {
        self.inner.remote_access.status().await
    }

    pub async fn local_socket_status(
        &self,
    ) -> std::result::Result<LocalSocketStatus, LocalSocketControlError> {
        self.inner.remote_access.local_socket_status().await
    }

    /// A URL that logs a browser into the running server, or `None` while it is off.
    ///
    /// The URL carries a single-use launch code that expires after 60 seconds, so it is a
    /// credential: only a desktop-only command may return it, and nothing may log it.
    pub async fn http_launch_url(&self) -> std::result::Result<Option<String>, LaunchUrlError> {
        let Some(origin) = self.http_server_status().await?.url else {
            return Ok(None);
        };
        Ok(Some(self.launch_url_for(&origin).await?))
    }

    /// Mints a single-use HTTP launch code bound to `grant` and the current listener generation,
    /// or returns `None` while the HTTP server is off.
    ///
    /// Rejects non-delegable grants (`owner`, `anonymous`, `meta`, `remote`) before checking
    /// listener state.
    pub async fn issue_http_launch_code(
        &self,
        grant: nyanpasu_contracts::auth::Grant,
    ) -> std::result::Result<Option<nyanpasu_contracts::auth::IssuedLaunchCode>, LaunchUrlError>
    {
        grant.validate().map_err(|error| {
            LaunchUrlError::from(RemoteAuthError::InvalidInput {
                reason: match error {
                    nyanpasu_contracts::auth::GrantError::UnassignableRole { .. } => {
                        "a launch code can only hold the viewer, operator or admin role"
                    }
                    nyanpasu_contracts::auth::GrantError::UngrantableResource { .. } => {
                        "a launch code cannot hold meta or remote permissions"
                    }
                },
            })
        })?;
        self.inner
            .remote_auth
            .grant_policy()
            .validate_grant(&grant)
            .map_err(|reason| LaunchUrlError::from(RemoteAuthError::InvalidInput { reason }))?;
        if !self.http_server_status().await?.enabled {
            return Ok(None);
        }
        Ok(Some(
            self.inner
                .remote_auth
                .issue_launch_code_with_grant(grant)
                .await?,
        ))
    }

    /// A launch URL for the server listening at `origin`, for hosts that bind it themselves.
    ///
    /// The session it opens holds the `admin` role: everything but remote administration, which
    /// no browser holds.
    pub async fn launch_url_for(
        &self,
        origin: &str,
    ) -> std::result::Result<String, RemoteAuthError> {
        let issued = self.inner.remote_auth.issue_launch_code().await?;
        Ok(format!(
            "{}/?code={}",
            origin.trim_end_matches('/'),
            issued.code.expose_secret()
        ))
    }

    /// Mints a named access token. The raw secret is in the result and is never stored.
    pub async fn create_remote_access_token(
        &self,
        request: nyanpasu_contracts::auth::CreateAccessTokenRequest,
    ) -> std::result::Result<nyanpasu_contracts::auth::IssuedAccessToken, RemoteAuthError> {
        self.inner.remote_auth.create_access_token(request).await
    }

    /// Every access token's non-secret metadata.
    pub async fn list_remote_access_tokens(
        &self,
    ) -> std::result::Result<Vec<nyanpasu_contracts::auth::AccessTokenSummary>, RemoteAuthError>
    {
        self.inner.remote_auth.list_access_tokens().await
    }

    /// Revokes a token, closes the browser sessions it backs and ends their streams.
    pub async fn revoke_remote_access_token(
        &self,
        id: nyanpasu_contracts::auth::TokenId,
    ) -> std::result::Result<(), RemoteAuthError> {
        self.inner.remote_auth.revoke_access_token(id).await
    }

    /// Verifies a bearer token.
    pub async fn authenticate_remote_token(
        &self,
        token: nyanpasu_contracts::auth::SecretString,
    ) -> std::result::Result<nyanpasu_contracts::auth::AuthenticatedCaller, RemoteAuthError> {
        self.inner.remote_auth.authenticate_token(token).await
    }

    /// Spends a single-use launch code for a browser session.
    pub async fn exchange_launch_code(
        &self,
        code: nyanpasu_contracts::auth::SecretString,
    ) -> std::result::Result<nyanpasu_contracts::auth::EstablishedBrowserSession, RemoteAuthError>
    {
        self.inner.remote_auth.exchange_launch_code(code).await
    }

    /// Opens a browser session holding a token's grant; it ends when the token does.
    pub async fn login_with_remote_token(
        &self,
        token: nyanpasu_contracts::auth::SecretString,
    ) -> std::result::Result<nyanpasu_contracts::auth::EstablishedBrowserSession, RemoteAuthError>
    {
        self.inner.remote_auth.login_with_token(token).await
    }

    /// Verifies a session cookie and extends its idle deadline.
    pub async fn resolve_browser_session(
        &self,
        cookie: nyanpasu_contracts::auth::SecretString,
    ) -> std::result::Result<nyanpasu_contracts::auth::AuthenticatedCaller, RemoteAuthError> {
        self.inner.remote_auth.resolve_browser_session(cookie).await
    }

    /// Every open browser session's non-secret metadata.
    pub async fn list_remote_browser_sessions(
        &self,
    ) -> std::result::Result<Vec<nyanpasu_contracts::auth::BrowserSessionSummary>, RemoteAuthError>
    {
        self.inner.remote_auth.list_browser_sessions().await
    }

    /// Closes a browser session by its public id and ends its streams.
    pub async fn revoke_remote_browser_session(
        &self,
        id: nyanpasu_contracts::auth::SessionId,
    ) -> std::result::Result<(), RemoteAuthError> {
        self.inner.remote_auth.revoke_browser_session(id).await
    }

    /// Closes the session a cookie names.
    pub async fn logout_browser_session(
        &self,
        cookie: nyanpasu_contracts::auth::SecretString,
    ) -> std::result::Result<(), RemoteAuthError> {
        self.inner.remote_auth.logout(cookie).await
    }

    /// Revocations and expiries of tokens and sessions, as they happen.
    ///
    /// A receiver that lags has lost events and must revalidate everything it serves.
    #[must_use]
    pub fn subscribe_auth_revocations(
        &self,
    ) -> tokio::sync::broadcast::Receiver<nyanpasu_contracts::auth::AuthRevocation> {
        self.inner.remote_auth.subscribe_revocations()
    }

    /// Whether a remote token or browser-session principal is still valid.
    ///
    /// HTTP transports use this to reconcile a lagged revocation feed without ending streams
    /// owned by unrelated principals.
    pub async fn is_remote_principal_active(
        &self,
        principal: &Principal,
    ) -> std::result::Result<bool, RemoteAuthError> {
        self.inner.remote_auth.is_principal_active(principal).await
    }

    /// The committed remote-access settings.
    pub fn remote_access_config(&self) -> RemoteAccessConfig {
        self.inner.remote_access.config()
    }

    /// Commits `config`, then makes the listener follow it. See [`RemoteAccessClient::set`].
    pub async fn set_remote_access(
        &self,
        config: RemoteAccessConfig,
    ) -> std::result::Result<
        nyanpasu_runtime_values::runtime::MutationOutcome<()>,
        SetRemoteAccessError,
    > {
        let https = config.http.tls == nyanpasu_config::application::HttpTls::SelfSigned;
        let outcome = self.inner.remote_access.set(config).await?;
        // Turning HTTPS on makes the root at once, so its fingerprint can be compared before
        // anything listens. The settings are committed either way; a listener that starts makes
        // the root as well, and reports when it cannot.
        if https && let Err(error) = self.inner.remote_auth.ensure_tls_authority().await {
            tracing::warn!(
                target: "nyanpasu::remote_access",
                %error,
                "the TLS certificate authority could not be made"
            );
        }
        Ok(outcome)
    }

    /// The listener's certificate, issued by the local root for the host's current addresses and
    /// renewed when they change or it nears its expiry.
    ///
    /// The private key is in the result: only the HTTP transport's adapter may call this.
    pub async fn remote_access_tls_identity(
        &self,
    ) -> std::result::Result<nyanpasu_contracts::auth::TlsIdentity, RemoteAuthError> {
        self.inner.remote_auth.tls_identity().await
    }

    /// The fields of the root and of the listener's current certificate, or `None` before HTTPS
    /// was first turned on. They are read without making either, so the settings page shows
    /// them while nothing listens.
    ///
    /// # Errors
    /// Fails when the owner stopped or a saved certificate cannot be read.
    pub async fn remote_access_certificates(
        &self,
    ) -> std::result::Result<
        Option<nyanpasu_contracts::auth::RemoteAccessCertificates>,
        RemoteAccessCertificateError,
    > {
        let ders = self.inner.remote_auth.tls_certificates().await?;
        let Some(authority) = ders.authority else {
            return Ok(None);
        };
        let parse = |der: &[u8]| {
            nyanpasu_contracts::auth::TlsCertificateDetails::parse(der)
                .map_err(|source| RemoteAccessCertificateError::Parse { source })
        };
        Ok(Some(nyanpasu_contracts::auth::RemoteAccessCertificates {
            authority: parse(&authority)?,
            leaf: ders.leaf.as_deref().map(parse).transpose()?,
        }))
    }

    /// The DER root clients trust, for a certificate viewer or an export, or `None` before HTTPS
    /// was first turned on.
    pub async fn remote_access_authority_der(
        &self,
    ) -> std::result::Result<Option<Vec<u8>>, RemoteAuthError> {
        Ok(self.inner.remote_auth.tls_certificates().await?.authority)
    }

    /// The public root CA certificate in PEM form (never any private key), or `None` before HTTPS
    /// was first turned on.
    pub async fn remote_access_authority_pem(
        &self,
    ) -> std::result::Result<Option<String>, RemoteAuthError> {
        Ok(self
            .remote_access_authority_der()
            .await?
            .as_deref()
            .map(encode_certificate_pem))
    }

    /// Replaces the root, then makes the listener present a certificate it issued.
    ///
    /// Clients that trusted or pinned the old root refuse the server until they trust the new one.
    pub async fn reset_remote_access_tls(
        &self,
    ) -> std::result::Result<
        nyanpasu_runtime_values::runtime::MutationOutcome<()>,
        SetRemoteAccessError,
    > {
        self.inner.remote_auth.reset_tls().await?;
        self.inner.remote_access.reconcile().await
    }

    /// The host's IPv4 networks, which the LAN listen scope may allow.
    pub async fn local_networks(&self) -> Vec<nyanpasu_config::application::LocalNetwork> {
        let source = self.inner.local_networks.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || source.networks()).await,
        )
    }

    /// Makes all configured listeners follow the committed settings, as at startup.
    pub async fn reconcile_remote_access(
        &self,
    ) -> std::result::Result<
        nyanpasu_runtime_values::runtime::MutationOutcome<()>,
        SetRemoteAccessError,
    > {
        self.inner.remote_access.reconcile().await
    }

    /// Makes the listener follow the committed settings, as at startup.
    pub async fn reconcile_http_server(
        &self,
    ) -> std::result::Result<
        nyanpasu_runtime_values::runtime::MutationOutcome<()>,
        SetRemoteAccessError,
    > {
        self.reconcile_remote_access().await
    }

    pub async fn release_channel(&self) -> Result<ReleaseChannel> {
        Ok(self
            .inner
            .application
            .snapshot()
            .state
            .update_channel(self.inner.bundle_metadata.release_channel))
    }

    pub fn installed_release_channel(&self) -> ReleaseChannel {
        self.inner.bundle_metadata.release_channel
    }

    pub async fn get_app_update_state(&self) -> Result<AppUpdateSnapshot> {
        Ok(self.inner.app_updater.state().await?)
    }

    pub async fn check_app_update(&self) -> Result<AppUpdateSnapshot> {
        Ok(self.inner.app_updater.check().await?)
    }

    pub async fn download_app_update(&self) -> Result<AppUpdateSnapshot> {
        Ok(self.inner.app_updater.download().await?)
    }

    pub async fn cancel_app_update_download(&self) -> Result<AppUpdateSnapshot> {
        Ok(self.inner.app_updater.cancel_download().await?)
    }

    pub async fn install_app_update(&self) -> Result<AppUpdateSnapshot> {
        Ok(self.inner.app_updater.install().await?)
    }

    pub async fn discard_app_update_package(&self) -> Result<AppUpdateSnapshot> {
        Ok(self.inner.app_updater.discard().await?)
    }

    /// Release notes of the versions in `(from, to]`, newest first; `from == to`
    /// gives that version's own notes.
    pub async fn get_app_update_changelog(
        &self,
        from: &str,
        to: &str,
    ) -> Result<app_update::changelog::AppUpdateChangelog> {
        let sources = self
            .inner
            .application
            .snapshot()
            .state
            .update_sources
            .clone();
        Ok(app_update::changelog::resolve_changelog(
            self.inner.changelog_http.as_ref(),
            &sources,
            from,
            to,
        )
        .await?)
    }

    pub async fn set_release_channel(
        &self,
        channel: ReleaseChannel,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        if self.installed_release_channel() == ReleaseChannel::Nightly {
            // A nightly build keeps its channel; another choice is the one it leaves for.
            patch.nightly_exit_channel =
                Some((channel != ReleaseChannel::Nightly).then_some(channel));
        } else {
            patch.release_channel = Some(Some(channel));
        }
        self.patch_app_config(patch).await
    }

    /// Creates a manual backup and keeps the newest `KEEP_MANUAL_BACKUPS` of them.
    /// A failed prune is logged and does not fail the backup it follows.
    pub async fn create_config_backup(&self) -> std::result::Result<BackupInfo, BackupError> {
        let (paths, storage) = (self.inner.paths.clone(), self.inner.storage.clone());
        let bundle_metadata = self.inner.bundle_metadata;
        let backups = self.backup_store();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                let info = backup::create_backup(&BackupRequest {
                    bundle_metadata,
                    paths: &paths,
                    storage: StorageSource::Live(storage.as_ref()),
                    kind: BackupKind::Manual,
                    now: jiff::Timestamp::now(),
                })?;
                if let Err(error) = backups.prune(MANUAL_PREFIX, KEEP_MANUAL_BACKUPS) {
                    tracing::warn!(%error, "failed to prune old manual backups");
                }
                Ok(info)
            })
            .await,
        )
    }

    /// `<data>/backups`, created when it does not exist yet.
    pub fn backups_dir(&self) -> std::io::Result<PathBuf> {
        let dir = self.inner.paths.backups_dir().into_std_path_buf();
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    /// The agent skills `core`'s release archive ships, which the core updater keeps
    /// in the core's data directory for agents to link.
    pub async fn core_agent_skills(
        &self,
        core: nyanpasu_config::application::ClashCore,
    ) -> Vec<agent_skills::CoreAgentSkill> {
        agent_skills::core_agent_skills(&self.inner.paths, core).await
    }

    /// Safe agent skill availability summary without exposing host directories.
    pub async fn core_agent_skills_summary(
        &self,
        core: nyanpasu_config::application::ClashCore,
    ) -> Vec<agent_skills::CoreAgentSkillSummary> {
        self.core_agent_skills(core)
            .await
            .iter()
            .map(agent_skills::CoreAgentSkillSummary::from)
            .collect()
    }

    pub async fn url_delay_test(&self, url: &str, expected_status: u16) -> Option<u64> {
        self.inner
            .network_diagnostics
            .url_delay_test(url, expected_status, self.clash_info().port)
            .await
    }

    pub async fn get_ipsb_asn(&self) -> anyhow::Result<serde_json::Value> {
        self.inner
            .network_diagnostics
            .get_ipsb_asn(self.clash_info().port)
            .await
    }

    pub async fn get_cached_icon(&self, url: &str) -> anyhow::Result<(String, bytes::Bytes)> {
        self.inner
            .icons
            .get_cached_icon(url, self.clash_info().port)
            .await
    }

    pub fn is_portable(&self) -> bool {
        self.inner.bundle_metadata.is_portable
    }

    pub async fn get_app_config(&self) -> Result<NyanpasuAppConfig> {
        Ok(self.inner.application.snapshot().state)
    }

    /// The committed application settings without PAC and latency URLs that may carry a
    /// credential.
    pub async fn get_app_settings(&self) -> Result<ApplicationSettings> {
        Ok((&self.inner.application.snapshot().state).into())
    }

    /// The committed application config, for boundary code that runs
    /// synchronously (window creation, window event handlers) and cannot await.
    pub fn app_config_snapshot(&self) -> NyanpasuAppConfig {
        self.inner.application.snapshot().state
    }

    pub async fn reconcile_core(&self) -> std::result::Result<ReconcileReport, RuntimeError> {
        self.inner.reconciler.reconcile().await
    }

    /// Explicitly stops the proxy core and persists the stopped intent in `application.yaml`.
    pub async fn stop_core(&self) -> std::result::Result<StopReport, RuntimeError> {
        self.inner.reconciler.stop_core().await
    }

    /// Select the core through the application source transaction.
    pub async fn update_core(
        &self,
        core: nyanpasu_config::application::ClashCore,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.core = Some(core);
        self.patch_app_config(patch).await
    }
    pub fn core_status(&self) -> CoreStatusProjection {
        self.inner.reconciler.core_status()
    }
    pub fn subscribe_core_events(&self) -> tokio::sync::broadcast::Receiver<CoreStatusProjection> {
        self.inner.reconciler.core_events()
    }
    pub fn service_status(&self) -> ServiceHostStatus {
        self.inner.reconciler.service_status()
    }
    pub fn subscribe_service_events(&self) -> tokio::sync::watch::Receiver<ServiceHostStatus> {
        self.inner.reconciler.service_events()
    }
    pub async fn install_service(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.install_service().await?;
        self.inner.app_updater.recheck_core();
        Ok(())
    }

    pub async fn start_service(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.start_service().await?;
        self.inner.app_updater.recheck_core();
        Ok(())
    }

    pub async fn stop_service(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.stop_service().await
    }

    pub async fn restart_service(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.restart_service().await?;
        self.inner.app_updater.recheck_core();
        Ok(())
    }

    pub async fn update_service(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.update_service().await?;
        self.inner.app_updater.recheck_core();
        Ok(())
    }

    pub async fn uninstall_service(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.uninstall_service().await
    }

    pub async fn download_core_update(
        &self,
        core: nyanpasu_config::application::ClashCore,
    ) -> Result<usize> {
        let target = self.inner.app_updater.target_policy().await?;
        let tags = self
            .inner
            .application
            .snapshot()
            .state
            .core_variants
            .get(&core)
            .cloned();
        Ok(self
            .inner
            .updater
            .update(
                core,
                nyanpasu_updater::CoreSelection {
                    tags,
                    target,
                    installed: self
                        .inner
                        .core_versions
                        .resolve(core)
                        .await
                        .ok()
                        .map(|program| program.identity),
                },
            )
            .await?)
    }

    pub async fn inspect_updater(&self, id: usize) -> Result<nyanpasu_updater::UpdaterSummary> {
        Ok(self.inner.updater.inspect(id).await?)
    }

    /// The proxy settings the OS holds right now, whoever wrote them.
    ///
    /// Read straight from the port rather than through the system proxy
    /// actor: its mailbox is held for the whole of a PAC download, which
    /// would stall a status poll behind it.
    pub async fn get_os_proxy(
        &self,
    ) -> std::result::Result<
        nyanpasu_contracts::system_proxy::OsProxyConfig,
        nyanpasu_contracts::system_proxy::OsProxyError,
    > {
        let Some(os_proxy) = self.inner.os_proxy.clone() else {
            return Err(nyanpasu_contracts::system_proxy::OsProxyError::Unsupported);
        };
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || os_proxy.get()).await,
        )
    }

    pub async fn flush_system_dns_cache(&self) -> std::result::Result<(), SystemDnsError> {
        let system_dns = self.inner.system_dns.clone();
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || system_dns.flush()).await,
        )
    }

    /// A caller-triggered probe. Traffic consumes the result without waiting for network IO.
    pub async fn probe_direct_egress(&self) -> Result<DirectEgress> {
        let cache = &self.inner.local_source;
        if let Some(blocked) = cache.blocked() {
            cache.set(&blocked);
            return Ok(blocked);
        }
        let sources =
            ProbeSources::from_config(&self.inner.application.snapshot().state, cache.clone());
        let probe = &self.inner.direct_egress;
        let (ipv4, ipv6) = tokio::join!(probe.ipv4(&sources), probe.ipv6(&sources));
        let index = self.inner.geo_index.subscribe().borrow().clone();
        let countries = index
            .as_deref()
            .map(|index| index as &dyn traffic_frames::geo::CountryLookup);
        // Permission or local capture may change while the requests are in flight.
        let result = cache.blocked().unwrap_or_else(|| DirectEgress::Probed {
            ipv4: ipv4.map(|answer| locate_egress(answer, countries)),
            ipv6: ipv6.map(|answer| locate_egress(answer, countries)),
        });
        cache.set(&result);
        Ok(result)
    }

    /// Every HTTP lookup provider the user may accept, in display order.
    pub fn ip_lookup_providers(&self) -> Vec<IpLookupProviderInfo> {
        IpLookupProvider::VARIANTS
            .iter()
            .copied()
            .map(Into::into)
            .collect()
    }

    /// Asks a STUN server the user is adding over each transport and family,
    /// so its entry records what it answers over. The user started the test,
    /// so it runs whatever the probe switch says; under TUN the requests are
    /// routed by rule like any other.
    pub async fn test_stun_server(&self, host: &str, port: u16) -> StunServerTest {
        self.inner.direct_egress.test_stun_server(host, port).await
    }

    /// Dedicated host setting. General and system patches both reject this field.
    pub async fn set_activity_notifications(
        &self,
        enabled: bool,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let outcome = self
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_activity_notifications: Some(enabled),
                ..Default::default()
            })
            .await?;
        self.inner.activity.notifications(
            self.inner
                .application
                .snapshot()
                .state
                .enable_activity_notifications,
        );
        Ok(outcome)
    }

    pub async fn patch_app_config(
        &self,
        patch: NyanpasuAppConfigPatch,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        self.patch_app_config_for(patch, Default::default()).await
    }

    /// [`Self::patch_app_config`] on behalf of `attribution`.
    pub(crate) async fn patch_app_config_for(
        &self,
        patch: NyanpasuAppConfigPatch,
        attribution: crate::state::mutation::ports::Attribution,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        if patch.first_run.is_some() {
            return Err(ClientError::FirstRunRequiresDedicatedCommand);
        }
        if let Some(hotkeys) = patch.hotkeys.as_deref() {
            hotkey::validate_bindings(hotkeys, self.inner.accelerators.as_deref())?;
        }
        if patch.remote_access.is_some() {
            return Err(ConfigError::InvalidRemoteAccess {
                reason: nyanpasu_config::application::RemoteAccessError::UseDedicatedCommand,
            }
            .into());
        }
        if self.inner.network_automation.is_none()
            && patch
                .network_automation
                .as_ref()
                .is_some_and(|policy| policy.enabled)
        {
            return Err(ConfigError::InvalidNetworkAutomation {
                reason: "this host cannot observe its network".into(),
            }
            .into());
        }
        let mut candidate = self.inner.application.snapshot().state;
        candidate.apply(patch.clone());
        let clash = self.inner.clash_config.snapshot().state;
        clash
            .validate_transparent_proxy(candidate.core, cfg!(target_os = "linux"))
            .map_err(|source| ConfigError::InvalidTransparentProxy { source })?;
        if !(clash.transparent_proxy.mode
            == nyanpasu_config::clash::config::TransparentProxyMode::Disabled
            || candidate.enable_service_mode)
        {
            return Err(ConfigError::TransparentProxyRequiresServiceMode.into());
        }
        if patch.core.is_some() || patch.enable_service_mode == Some(true) {
            use nyanpasu_contracts::core_compat::{BlockReason, CorePolicy, POLICY_BYTES};
            let core = candidate.core;
            let blocked = |reason| RuntimeError::ResolveCoreBinary {
                source: nyanpasu_runtime_values::core_spec::CoreSpecError::CoreBlock {
                    core,
                    reason,
                },
                candidate_snapshot_id: None,
            };
            let resolved = self
                .inner
                .core_versions
                .resolve(core)
                .await
                .map_err(blocked)?;
            let policy: CorePolicy = serde_json::from_slice(POLICY_BYTES)
                .map_err(|_| blocked(BlockReason::InvalidPolicy))?;
            policy.check(&resolved.identity).map_err(blocked)?;
            if candidate.enable_service_mode
                && let nyanpasu_contracts::core_version::CoreOrigin::Managed(source) =
                    resolved.origin
                && source.is_local_only()
            {
                return Err(blocked(BlockReason::ServiceNotReady).into());
            }
        }
        self.persist_app_config_patch_for(patch, attribution).await
    }

    async fn persist_app_config_patch_for(
        &self,
        patch: NyanpasuAppConfigPatch,
        attribution: crate::state::mutation::ports::Attribution,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let lease = if patch.core.is_some()
            || patch.enable_service_mode.is_some()
            || patch.core_variants.is_some()
            || patch.release_channel.is_some()
        {
            Some(
                self.inner
                    .reconciler
                    .reserve_change()
                    .map_err(anyhow::Error::from)?,
            )
        } else {
            None
        };
        let recheck = patch.core.is_some() || patch.enable_service_mode.is_some();
        let committed = self.inner.application.patch_for(patch, attribution).await?;
        let settled = if committed.reaches_runtime {
            Some(
                self.inner
                    .reconciler
                    .settled(
                        nyanpasu_runtime_values::mutation::ConfigDomain::Application,
                        committed.version,
                    )
                    .await,
            )
        } else {
            None
        };
        drop(lease);
        if recheck {
            self.inner.app_updater.recheck_core();
        }
        Ok(reconciler::status::outcome(
            nyanpasu_runtime_values::runtime::CommitReceipt {
                operation_id: committed.operation_id.map(|id| id.to_string()),
                domain: "application".into(),
                source_version: *committed.version.as_ref(),
                runtime: nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Unchanged,
            },
            settled,
        ))
    }

    /// Prepares the daemon before committing service preference; ownership changes after commit.
    pub async fn set_service_mode(
        &self,
        enabled: bool,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        if enabled {
            self.inner
                .reconciler
                .prepare_service()
                .await
                .map_err(|error| {
                    ConfigError::runtime_check_failure(
                        nyanpasu_runtime_values::mutation::ConfigDomain::Application,
                        Arc::new(error),
                    )
                })?;
        }
        self.patch_app_config(NyanpasuAppConfigPatch {
            enable_service_mode: Some(enabled),
            ..Default::default()
        })
        .await
    }

    pub async fn retry_runtime_now(&self) -> std::result::Result<(), RuntimeError> {
        self.inner.reconciler.retry_runtime().await
    }

    pub fn retry_effect_now(&self, kind: EffectKind) -> std::result::Result<(), EffectsError> {
        self.inner.effects.retry_now(kind)
    }

    /// Waits until `kind` has caught up with what is committed so far, and
    /// returns why it could not.
    pub async fn settled_effect_failure(
        &self,
        kind: EffectKind,
    ) -> std::result::Result<Option<String>, EffectsError> {
        use effects::status::EffectHealth;

        Ok(match self.inner.effects.settled(kind).await? {
            EffectHealth::Degraded { message, .. } => Some(message),
            EffectHealth::Unsupported { code } => Some(format!("{code:?}")),
            EffectHealth::Healthy | EffectHealth::Superseded | EffectHealth::Pending => None,
        })
    }

    pub fn request_tray_refresh(&self) -> std::result::Result<(), EffectsError> {
        self.inner.effects.request_tray_refresh()
    }

    /// Resolves the widget logo again after an icon file changed.
    pub fn request_widget_logo_refresh(&self) -> std::result::Result<(), EffectsError> {
        self.inner.effects.request_widget_logo_refresh()
    }

    pub async fn save_main_window_geometry(
        &self,
        geometry: nyanpasu_config::state::window::WindowState,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let snapshot = self
            .inner
            .session_state
            .save_window(self.inner.bundle_metadata.main_window_label, geometry)
            .await?;
        Ok(
            nyanpasu_runtime_values::runtime::MutationOutcome::from_parts((), Vec::new())
                .with_commit(nyanpasu_runtime_values::runtime::CommitReceipt {
                    operation_id: None,
                    domain: "session".into(),
                    source_version: snapshot.version,
                    runtime: nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Unchanged,
                }),
        )
    }

    /// Saves geometry for a window kind and waits for the commit.
    pub async fn save_window_geometry(
        &self,
        label: &str,
        geometry: nyanpasu_config::state::window::WindowState,
    ) -> Result<()> {
        self.inner
            .session_state
            .save_window(label, geometry)
            .await?;
        Ok(())
    }

    /// Queues a save of the main window's geometry; nothing waits for it.
    pub fn queue_main_window_geometry_save(
        &self,
        geometry: nyanpasu_config::state::window::WindowState,
    ) -> Result<()> {
        self.inner
            .session_state
            .queue_window_save(self.inner.bundle_metadata.main_window_label, geometry)?;
        Ok(())
    }

    /// The geometry the main window reopens with, as last saved.
    pub fn main_window_geometry(&self) -> Option<nyanpasu_config::state::window::WindowState> {
        self.inner
            .session_state
            .main_window_geometry(&self.inner.bundle_metadata)
    }

    /// Returns the last saved geometry for a window kind.
    pub fn window_geometry(
        &self,
        label: &str,
    ) -> Option<nyanpasu_config::state::window::WindowState> {
        self.inner.session_state.window_geometry(label)
    }

    /// Queues a geometry save for a window kind.
    pub fn queue_window_geometry_save(
        &self,
        label: &str,
        geometry: nyanpasu_config::state::window::WindowState,
    ) -> Result<()> {
        self.inner
            .session_state
            .queue_window_save(label, geometry)?;
        Ok(())
    }

    /// The pages last recorded as being in a window of their own.
    pub fn detached_sections(
        &self,
    ) -> std::collections::BTreeSet<nyanpasu_config::application::NavigationSection> {
        self.inner.session_state.detached_sections()
    }

    /// Queues a record of whether a page is in a window of its own; nothing
    /// waits for it.
    pub fn queue_section_detached(
        &self,
        section: nyanpasu_config::application::NavigationSection,
        detached: bool,
    ) -> Result<()> {
        self.inner
            .session_state
            .queue_section_detached(section, detached)?;
        Ok(())
    }

    pub async fn get_clash_config(&self) -> Result<ClashConfig> {
        Ok(self.inner.clash_config.snapshot().state)
    }

    /// The committed Clash settings without the controller secret and the web UI templates.
    pub async fn get_clash_settings(&self) -> Result<ClashSettings> {
        Ok((&self.inner.clash_config.snapshot().state).into())
    }

    /// The config keys and values the selected core reads, for the settings
    /// that only some cores support.
    pub fn config_features(&self) -> ConfigFeatures {
        self.inner
            .application
            .snapshot()
            .state
            .core
            .config_features()
    }

    pub fn clash_info(&self) -> ClashInfo {
        ClashInfo::derive(
            self.session_ports().as_ref(),
            &self.inner.clash_config.snapshot().state,
        )
    }

    pub async fn patch_runtime_overrides(
        &self,
        patch: nyanpasu_config::clash::config::overrides::ClashGuardOverridesPatch,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        self.patch_runtime_overrides_for(patch, Default::default())
            .await
    }

    /// [`Self::patch_runtime_overrides`] on behalf of `attribution`.
    pub(crate) async fn patch_runtime_overrides_for(
        &self,
        patch: nyanpasu_config::clash::config::overrides::ClashGuardOverridesPatch,
        attribution: crate::state::mutation::ports::Attribution,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let current = self.inner.clash_config.snapshot();
        let nyanpasu_config::clash::config::overrides::ClashGuardOverridesPatch {
            mode,
            log_level,
            allow_lan,
            secret,
            unified_delay,
            tcp_concurrent,
            ipv6,
        } = &patch;
        let outcome = if mode.is_some_and(|mode| mode == current.state.overrides.mode())
            && log_level.is_none()
            && allow_lan.is_none()
            && secret.is_none()
            && unified_delay.is_none()
            && tcp_concurrent.is_none()
            && ipv6.is_none()
        {
            let failure = self
                .inner
                .reconciler
                .interrupt_connections()
                .await
                .map_err(|error| {
                    ConfigError::runtime_check_failure(
                        nyanpasu_runtime_values::mutation::ConfigDomain::Clash,
                        Arc::new(error),
                    )
                })?;
            let degradations = failure.into_iter().map(|error| {
                nyanpasu_runtime_values::runtime::Degradation {
                    phase: nyanpasu_runtime_values::runtime::DegradationPhase::SystemEffect,
                    reason: nyanpasu_runtime_values::runtime::DegradationReason::ModeInterruptionFailed {
                        cause: (&error).into(),
                    },
                    message: error.to_string(),
                    retryable: false,
                }
            }).collect();
            nyanpasu_runtime_values::runtime::MutationOutcome::from_parts((), degradations)
        } else {
            let committed = self
                .inner
                .clash_config
                .patch_overrides_for(patch, attribution)
                .await?;
            self.clash_outcome(committed).await
        };
        self.request_proxy_refresh();
        Ok(outcome)
    }

    /// Switches the proxy mode and refreshes what shows it. Nothing else of the overrides is
    /// written, so a caller holding only the proxy permission cannot reach another override.
    pub async fn set_proxy_mode(
        &self,
        mode: nyanpasu_config::clash::config::overrides::Mode,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        self.patch_runtime_overrides(mode.into()).await
    }

    pub async fn patch_clash_config(
        &self,
        patch: ClashConfigPatch,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        self.patch_clash_config_for(patch, Default::default()).await
    }

    /// [`Self::patch_clash_config`] on behalf of `attribution`.
    pub(crate) async fn patch_clash_config_for(
        &self,
        patch: ClashConfigPatch,
        attribution: crate::state::mutation::ports::Attribution,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let application = self.inner.application.snapshot().state;
        let client = self.inner.clash_config.clone();
        let committed = client
            .patch_validated(&application, patch, attribution)
            .await?;
        Ok(self.clash_outcome(committed).await)
    }

    // ---- profiles domain (PR-3 T07) ----

    pub async fn get_profiles(&self) -> Result<Arc<Profiles>> {
        Ok(self.inner.profiles.snapshot())
    }

    /// The profile structure without subscription URLs, request headers, external paths or
    /// descriptions. The full document is [`Self::get_profiles`].
    pub fn get_profiles_listing(&self) -> nyanpasu_config::profile::ProfilesListing {
        (&*self.inner.profiles.snapshot()).into()
    }

    async fn collect_post_commit_degradations(
        &self,
        report: &CommitReport,
    ) -> Vec<nyanpasu_runtime_values::runtime::Degradation> {
        // Post-commit side-effect failures are degraded results, not transaction
        // failures (T04 contract): state is already persisted, so surface them.
        let mut degradations: Vec<nyanpasu_runtime_values::runtime::Degradation> = report
            .degradations
            .iter()
            .map(|degradation| {
                tracing::warn!(
                    phase = ?degradation.phase,
                    code = ?degradation.code,
                    retryable = degradation.code.retryable(),
                    message = %degradation.message,
                    "profile commit completed with a degraded side effect",
                );
                reconciler::profiles::map_profile_degradation(
                    degradation,
                    report.deferred_candidate.as_ref(),
                )
            })
            .collect();
        degradations.extend(report.runtime_degradations.clone());
        degradations
    }

    async fn after_commit(
        &self,
        report: &CommitReport,
    ) -> nyanpasu_runtime_values::runtime::MutationOutcome<()> {
        self.profile_outcome((), report).await
    }

    async fn profile_outcome<T>(
        &self,
        value: T,
        report: &CommitReport,
    ) -> nyanpasu_runtime_values::runtime::MutationOutcome<T> {
        let settled = if report.reaches_runtime {
            Some(
                self.inner
                    .reconciler
                    .settled(
                        nyanpasu_runtime_values::mutation::ConfigDomain::Profiles,
                        report.version,
                    )
                    .await,
            )
        } else {
            None
        };
        let runtime = reconciler::status::outcome(report.receipt.clone(), settled);
        nyanpasu_runtime_values::runtime::MutationOutcome::from_parts(
            value,
            self.collect_post_commit_degradations(report).await,
        )
        .append_commit_result(runtime)
    }

    /// Public wire for a post-commit auto-activation hard failure. Create/import
    /// already committed the profile, so this must never become `Err` that erases
    /// the `ProfileId`. VersionConflict is not special-cased as success.
    fn auto_activation_failure_degradation(
        profile: ProfileId,
        error: ProfilesError,
    ) -> nyanpasu_runtime_values::runtime::Degradation {
        tracing::warn!(
            %error,
            "profile auto-activation failed after commit; retaining committed profile id",
        );
        nyanpasu_runtime_values::runtime::Degradation {
            phase: nyanpasu_runtime_values::runtime::DegradationPhase::SystemEffect,
            message: error.to_string(),
            reason:
                nyanpasu_runtime_values::runtime::DegradationReason::ProfileAutoActivationFailed {
                    profile,
                    cause: Arc::new(error),
                },
            // Activation can be retried via activate_profile / set_current; even
            // VersionConflict is a transient CAS race, not a permanent rejection.
            retryable: true,
        }
    }

    /// Shared create/import post-commit auto-activation protocol:
    /// - `Ok(Some(report))` → merge report (and rebuild) degradations
    /// - `Ok(None)` → existing current won; no degradation
    /// - `Err(_)` → committed degradation, profile id retained by the caller
    async fn try_auto_activate_if_none(
        &self,
        uid: ProfileId,
    ) -> nyanpasu_runtime_values::runtime::MutationOutcome<()> {
        // The conditional stays atomic inside the profiles actor: a facade-level
        // read-then-write could lose a concurrent selection.
        let report = match self.inner.profiles.set_current_if_none(uid.clone()).await {
            Ok(None) => {
                return nyanpasu_runtime_values::runtime::MutationOutcome::from_parts(
                    (),
                    Vec::new(),
                );
            }
            Ok(Some(report)) => report,
            Err(error) => {
                return nyanpasu_runtime_values::runtime::MutationOutcome::from_parts(
                    (),
                    vec![Self::auto_activation_failure_degradation(uid, error)],
                );
            }
        };
        self.after_commit(&report).await
    }

    /// Public facade entry for durable profile adds. Rejects remote definitions
    /// here so callers cannot stage an empty remote shell and bypass the
    /// fetch-before-commit import path. `ProfilesClient::add` stays available for
    /// crate-internal actor tests and legacy internals.
    pub async fn add_profile(
        &self,
        request: NewProfileRequest,
        initial_file: Option<String>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<ProfileId>> {
        // Create/add do not download: a remote source would be committed
        // unmaterialized (and auto-activation would rebuild against a missing
        // file). Remote subscriptions must use import_profile.
        if matches!(request.definition.source(), Some(source) if source.is_remote()) {
            return Err(RemoteProfileNeedsImportSnafu.build().into());
        }
        let report = self.inner.profiles.add(request, initial_file).await?;
        let created = report
            .created
            .clone()
            .expect("an add commits the uid it generated");
        Ok(self.profile_outcome(created, &report).await)
    }

    /// Create a profile from a fully-specified request and apply the design §9
    /// auto-activation rule (activate a new Config profile when nothing is
    /// current). Keeps the auto-activation policy in the facade so the command
    /// stays a thin adapter. Remote rejection is owned by [`Self::add_profile`].
    pub async fn create_profile(
        &self,
        request: NewProfileRequest,
        initial_file: Option<String>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<ProfileId>> {
        // Kind is fixed by the request; avoid a post-commit get() that could turn
        // a successful add into a hard error and erase the committed ProfileId.
        let is_config = matches!(request.definition, ProfileDefinition::Config { .. });
        let mut outcome = self.add_profile(request, initial_file).await?;
        // design §9: auto-activate a Config definition (File/Composition) when
        // nothing is currently selected. set_current_if_none keeps the
        // check-and-set atomic so a concurrent selection is not overwritten.
        if is_config {
            let uid = outcome.value().clone();
            outcome = outcome.append_commit_result(self.try_auto_activate_if_none(uid).await);
        }
        Ok(outcome)
    }

    /// Downloads a profile URL with the import's options and suggests how to
    /// import it. The user confirms the kind and whether to keep the URL;
    /// nothing is written here.
    pub async fn probe_profile_url(
        &self,
        url: url::Url,
        options: Option<RemoteProfileOptionsPatch>,
    ) -> Result<profiles::ProfileUrlProbe> {
        let mut option = RemoteProfileOptions::default();
        if let Some(patch) = options {
            option.apply(patch);
        }
        Ok(self.inner.profiles.probe(url, option).await?)
    }

    /// Import a remote subscription via actor-owned fetch-before-commit. A
    /// `None` `transform` imports a Config File and auto-activates it when
    /// nothing is current; `Some` imports a Transform of that kind, which is
    /// never activatable.
    ///
    /// Naming: a non-empty caller-provided `name` (e.g. a deep-link `name=`
    /// parameter) is user intent, so it is pinned (`custom_name = true`) and
    /// never overwritten by later name-sync. Without one, the name is derived
    /// from the url and left unpinned so the first import can adopt the
    /// subscription's `profile-title` / `Content-Disposition` name.
    ///
    /// No durable placeholder/profile document/file is written until fetch and
    /// validation succeed. Caller cancellation before durable commit begins
    /// discards the download; a complete valid profile may remain only if
    /// cancellation races after commit has already started.
    pub async fn import_profile(
        &self,
        url: url::Url,
        name: Option<String>,
        options: Option<RemoteProfileOptionsPatch>,
        transform: Option<TransformKind>,
        folder: Option<FolderId>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<ProfileId>> {
        let update_interval_explicit = options
            .as_ref()
            .and_then(|patch| patch.update_interval_minutes)
            .is_some();
        let (name, custom_name) = match name {
            Some(name) if !name.trim().is_empty() => (name, true),
            _ => (url_derived_name(&url), false),
        };
        let mut option = RemoteProfileOptions::default();
        if let Some(patch) = options {
            option.apply(patch);
        }
        let report = self
            .inner
            .profiles
            .import(
                url,
                transform,
                ProfileMetadata {
                    name,
                    desc: None,
                    custom_name,
                },
                option,
                update_interval_explicit,
                folder,
            )
            .await?;
        let created = report
            .created
            .clone()
            .expect("an import commits the uid it generated");
        let outcome = self.profile_outcome(created.clone(), &report).await;
        if transform.is_some() {
            return Ok(outcome);
        }
        Ok(outcome.append_commit_result(self.try_auto_activate_if_none(created).await))
    }

    pub async fn delete_profile(
        &self,
        uid: ProfileId,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let deleted_is_transform = self
            .inner
            .profiles
            .snapshot()
            .items
            .get(&uid)
            .map(|item| matches!(item.definition, ProfileDefinition::Transform { .. }));
        let report = self.inner.profiles.delete(uid.clone()).await?;
        if let Some(script_storage) = &self.inner.script_storage {
            let cleanup_result = match deleted_is_transform {
                Some(true) => script_storage.clear_transform(&uid),
                Some(false) => script_storage.clear_target_profile(&uid),
                None => script_storage.clear_transform(&uid).and_then(|removed_tx| {
                    script_storage
                        .clear_target_profile(&uid)
                        .map(|removed_cfg| removed_tx + removed_cfg)
                }),
            };
            if let Err(error) = cleanup_result {
                tracing::warn!(
                    profile_id = %uid,
                    %error,
                    "failed to cascade-clean script storage after profile deletion"
                );
            }
        }
        Ok(self.after_commit(&report).await)
    }

    pub fn script_storage(&self) -> Option<&Arc<crate::script_storage::ScriptStorage>> {
        self.inner.script_storage.as_ref()
    }

    fn require_script_storage(&self) -> Result<&Arc<crate::script_storage::ScriptStorage>> {
        self.inner.script_storage.as_ref().ok_or_else(|| {
            nyanpasu_config::script_storage::ScriptStorageError::Backend {
                message: "script storage is not configured".to_owned(),
            }
            .into()
        })
    }

    fn ensure_transform_profile_exists(&self, transform_id: &ProfileId) -> Result<()> {
        let snapshot = self.inner.profiles.snapshot();
        let Some(item) = snapshot.items.get(transform_id) else {
            return Err(ProfileNotFoundSnafu {
                uid: transform_id.clone(),
            }
            .build()
            .into());
        };
        if !matches!(item.definition, ProfileDefinition::Transform { .. }) {
            return Err(
                nyanpasu_config::script_storage::ScriptStorageError::InvalidProfileId {
                    profile_id: transform_id.0.clone(),
                    reason: "profile is not a transform profile".to_owned(),
                }
                .into(),
            );
        }
        Ok(())
    }

    fn ensure_target_config_profile_exists(
        &self,
        scope: &nyanpasu_config::script_storage::ScriptStorageScope,
    ) -> Result<()> {
        if let nyanpasu_config::script_storage::ScriptStorageScope::Profile { target_profile_id } =
            scope
        {
            let snapshot = self.inner.profiles.snapshot();
            let Some(item) = snapshot.items.get(target_profile_id) else {
                return Err(ProfileNotFoundSnafu {
                    uid: target_profile_id.clone(),
                }
                .build()
                .into());
            };
            if !matches!(item.definition, ProfileDefinition::Config { .. }) {
                return Err(
                    nyanpasu_config::script_storage::ScriptStorageError::InvalidProfileId {
                        profile_id: target_profile_id.0.clone(),
                        reason: "target profile is not a config profile".to_owned(),
                    }
                    .into(),
                );
            }
        }
        Ok(())
    }

    pub fn list_script_storage_items(
        &self,
        transform_id: &ProfileId,
        scope: Option<&nyanpasu_config::script_storage::ScriptStorageScope>,
    ) -> Result<nyanpasu_config::script_storage::ScriptStorageList> {
        self.ensure_transform_profile_exists(transform_id)?;
        let store = self.require_script_storage()?;
        Ok(store.list_items(transform_id, scope)?)
    }

    async fn notify_script_storage_changed(&self, previous_revision: u64, current_revision: u64) {
        if current_revision > previous_revision {
            self.inner
                .reconciler
                .script_storage_committed(current_revision);
            let _ = self
                .inner
                .reconciler
                .script_storage_settled(current_revision)
                .await;
        }
    }

    pub async fn set_script_storage_item(
        &self,
        transform_id: &ProfileId,
        key: &str,
        value: &serde_json::Value,
        scope: Option<nyanpasu_config::script_storage::ScriptStorageScope>,
    ) -> Result<nyanpasu_config::script_storage::ScriptStorageUsage> {
        use nyanpasu_config::script_storage::{
            ScriptStoragePort as _, ScriptStorageScope, StorageAccessMode,
        };
        self.ensure_transform_profile_exists(transform_id)?;
        let resolved_scope = scope.unwrap_or(ScriptStorageScope::Script);
        self.ensure_target_config_profile_exists(&resolved_scope)?;
        let store = self.require_script_storage()?;
        let before = store.current_revision();
        store.set(
            transform_id,
            &resolved_scope,
            key,
            value,
            StorageAccessMode::ReadWrite,
        )?;
        let usage = store.usage(transform_id)?;
        let after = store.current_revision();
        self.notify_script_storage_changed(before, after).await;
        Ok(usage)
    }

    pub async fn delete_script_storage_item(
        &self,
        transform_id: &ProfileId,
        key: &str,
        scope: Option<nyanpasu_config::script_storage::ScriptStorageScope>,
    ) -> Result<nyanpasu_config::script_storage::ScriptStorageUsage> {
        use nyanpasu_config::script_storage::{
            ScriptStoragePort as _, ScriptStorageScope, StorageAccessMode,
        };
        self.ensure_transform_profile_exists(transform_id)?;
        let resolved_scope = scope.unwrap_or(ScriptStorageScope::Script);
        let store = self.require_script_storage()?;
        let before = store.current_revision();
        store.delete(
            transform_id,
            &resolved_scope,
            key,
            StorageAccessMode::ReadWrite,
        )?;
        let usage = store.usage(transform_id)?;
        let after = store.current_revision();
        self.notify_script_storage_changed(before, after).await;
        Ok(usage)
    }

    pub async fn clear_script_storage(
        &self,
        transform_id: &ProfileId,
        scope: Option<nyanpasu_config::script_storage::ScriptStorageScope>,
    ) -> Result<nyanpasu_config::script_storage::ScriptStorageUsage> {
        use nyanpasu_config::script_storage::{ScriptStoragePort as _, StorageAccessMode};
        self.ensure_transform_profile_exists(transform_id)?;
        let store = self.require_script_storage()?;
        let before = store.current_revision();
        match scope {
            Some(resolved_scope) => {
                store.clear(transform_id, &resolved_scope, StorageAccessMode::ReadWrite)?;
            }
            None => {
                store.clear_transform(transform_id)?;
            }
        }
        let usage = store.usage(transform_id)?;
        let after = store.current_revision();
        self.notify_script_storage_changed(before, after).await;
        Ok(usage)
    }

    async fn read_script_transform_entry(
        &self,
        transform_id: &ProfileId,
    ) -> Result<(
        nyanpasu_state_engine::Version,
        nyanpasu_config::profile::ScriptRuntime,
        std::collections::BTreeMap<String, serde_json::Value>,
        String,
    )> {
        use nyanpasu_config::profile::TransformDefinition;

        self.inner
            .profiles
            .content_reader()
            .committed(|versioned| async move {
                let snapshot = &versioned.state;
                let Some(item) = snapshot.items.get(transform_id) else {
                    return Err(ProfileNotFoundSnafu {
                        uid: transform_id.clone(),
                    }
                    .build()
                    .into());
                };
                let ProfileDefinition::Transform {
                    transform: TransformDefinition::Script(script),
                } = &item.definition
                else {
                    return Err(ScriptOptionsError::NotScriptTransform {
                        profile_id: transform_id.0.clone(),
                    }
                    .into());
                };
                if script.source.inactive()
                    || (!self.inner.allow_external_profiles && Profiles::is_external_item(item))
                {
                    return Err(ProfilesError::ProfileHasNoFile {
                        uid: transform_id.clone(),
                    }
                    .into());
                }
                let source_code = snafu::ResultExt::context(
                    self.inner.fs.read(&script.source.materialized().file),
                    ReadProfileFileSnafu {
                        uid: transform_id.clone(),
                    },
                )?;
                Ok((
                    versioned.version,
                    script.runtime,
                    script.options.clone(),
                    source_code,
                ))
            })
            .await
            .map_err(crate::state::profiles::actor::ProfilesActor::recovery_required)?
    }

    pub async fn get_script_transform_options(
        &self,
        transform_id: &ProfileId,
    ) -> Result<nyanpasu_config::script_transform::ScriptTransformOptionsSnapshot> {
        use nyanpasu_config::script_transform::{
            ScriptTransformOptionsSnapshot, resolve_script_options,
        };

        let (_, runtime, saved_values, source_code) =
            self.read_script_transform_entry(transform_id).await?;
        match self
            .inner
            .runtime_build
            .extract_script_manifest(runtime, source_code)
            .await
        {
            Ok(Some(manifest)) => {
                let effective_values = resolve_script_options(&manifest, &saved_values);
                Ok(ScriptTransformOptionsSnapshot {
                    manifest: Some(manifest),
                    saved_values,
                    effective_values,
                    schema_error: None,
                })
            }
            Ok(None) => Ok(ScriptTransformOptionsSnapshot {
                manifest: None,
                saved_values,
                effective_values: Default::default(),
                schema_error: None,
            }),
            Err(error) => {
                tracing::debug!(
                    transform_id = %transform_id,
                    %error,
                    "declarative script manifest extraction failed"
                );
                Ok(ScriptTransformOptionsSnapshot {
                    manifest: None,
                    saved_values,
                    effective_values: Default::default(),
                    schema_error: Some(error),
                })
            }
        }
    }

    pub async fn set_script_transform_options(
        &self,
        transform_id: &ProfileId,
        options: std::collections::BTreeMap<String, serde_json::Value>,
    ) -> Result<nyanpasu_config::script_transform::ScriptTransformOptionsSnapshot> {
        use nyanpasu_config::script_transform::{
            ScriptTransformOptionsSnapshot, redact_secret_options, resolve_script_options,
            validate_script_options,
        };

        let (expected, runtime, _, source_code) =
            self.read_script_transform_entry(transform_id).await?;
        let manifest = match self
            .inner
            .runtime_build
            .extract_script_manifest(runtime, source_code)
            .await
        {
            Ok(Some(manifest)) => manifest,
            Ok(None) => {
                return Err(ScriptOptionsError::NoDeclarativeManifest {
                    profile_id: transform_id.0.clone(),
                }
                .into());
            }
            Err(reason) => {
                return Err(ScriptOptionsError::ManifestInvalid {
                    profile_id: transform_id.0.clone(),
                    reason,
                }
                .into());
            }
        };

        validate_script_options(&manifest, &options).map_err(ScriptOptionsError::from)?;

        let Some(report) = self
            .inner
            .profiles
            .set_script_options(transform_id.clone(), expected, options.clone())
            .await?
        else {
            return Err(ScriptOptionsError::NotScriptTransform {
                profile_id: transform_id.0.clone(),
            }
            .into());
        };

        let redacted = redact_secret_options(&manifest, &options);
        tracing::debug!(
            transform_id = %transform_id,
            options = ?redacted,
            "persisted declarative script transform options"
        );

        let _ = self.after_commit(&report).await;
        let effective_values = resolve_script_options(&manifest, &options);
        Ok(ScriptTransformOptionsSnapshot {
            manifest: Some(manifest),
            saved_values: options,
            effective_values,
            schema_error: None,
        })
    }

    pub async fn reset_script_transform_options(
        &self,
        transform_id: &ProfileId,
    ) -> Result<nyanpasu_config::script_transform::ScriptTransformOptionsSnapshot> {
        let (expected, ..) = self.read_script_transform_entry(transform_id).await?;
        let Some(report) = self
            .inner
            .profiles
            .set_script_options(transform_id.clone(), expected, Default::default())
            .await?
        else {
            return Err(ScriptOptionsError::NotScriptTransform {
                profile_id: transform_id.0.clone(),
            }
            .into());
        };

        tracing::debug!(
            transform_id = %transform_id,
            "reset declarative script transform options to defaults"
        );

        let _ = self.after_commit(&report).await;
        self.get_script_transform_options(transform_id).await
    }

    pub async fn reorder_profile(
        &self,
        active: ProfileId,
        over: ProfileId,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self
            .inner
            .profiles
            .reorder(ReorderOp::Move { active, over })
            .await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn reorder_profiles_by_list(
        &self,
        list: Vec<ProfileId>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.reorder(ReorderOp::ByList(list)).await?;
        Ok(self.after_commit(&report).await)
    }

    /// Replace the profile folders and the display order in one commit.
    pub async fn set_profile_layout(
        &self,
        layout: ProfileLayout,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.set_layout(layout).await?;
        Ok(self.after_commit(&report).await)
    }

    /// Replace how `profile`'s proxy groups are arranged in the Proxies sidebar.
    /// An empty layout removes the arrangement.
    pub async fn set_proxy_group_layout(
        &self,
        profile: ProfileId,
        layout: ProxyGroupLayout,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self
            .inner
            .profiles
            .set_proxy_group_layout(profile, layout)
            .await?;
        self.inner.proxies.notify_rearranged();
        Ok(self.after_commit(&report).await)
    }

    /// How the proxy groups of the running profile are arranged, if the user
    /// arranged them.
    pub fn current_proxy_group_layout(&self) -> Option<ProxyGroupLayout> {
        let profiles = self.inner.profiles.snapshot();
        profiles
            .current
            .as_ref()
            .and_then(|current| profiles.proxy_group_layouts.get(current))
            .cloned()
    }

    /// Create a proxy group folder around `members`, which leave the places
    /// they were in.
    pub async fn create_proxy_group_folder(
        &self,
        profile: ProfileId,
        name: String,
        members: Vec<String>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<FolderId>> {
        let (report, folder) = self
            .inner
            .profiles
            .create_proxy_group_folder(profile, name, members)
            .await?;
        self.inner.proxies.notify_rearranged();
        Ok(self.profile_outcome(folder, &report).await)
    }

    /// Create a folder around `members`, which leave the folders they were in.
    pub async fn create_profile_folder(
        &self,
        name: String,
        members: Vec<ProfileId>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<FolderId>> {
        let (report, folder) = self.inner.profiles.create_folder(name, members).await?;
        Ok(self.profile_outcome(folder, &report).await)
    }

    pub async fn refresh_profile(
        &self,
        uid: ProfileId,
        patch: Option<RemoteProfileOptionsPatch>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.sync(uid, patch).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn patch_profile_metadata(
        &self,
        uid: ProfileId,
        patch: ProfileMetadataPatch,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.patch_metadata(uid, patch).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn patch_remote_profile_options(
        &self,
        uid: ProfileId,
        patch: RemoteProfileOptionsPatch,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.patch_remote_options(uid, patch).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn take_over_profile(
        &self,
        review: nyanpasu_config::profile::BindingReview,
        target: nyanpasu_config::profile::ExternalProfilePath,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self
            .inner
            .profiles
            .change_binding(review, Some(target))
            .await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn detach_profile(
        &self,
        review: nyanpasu_config::profile::BindingReview,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.change_binding(review, None).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn replace_profile_definition(
        &self,
        uid: ProfileId,
        definition: ProfileDefinition,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self
            .inner
            .profiles
            .replace_definition(uid, definition)
            .await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn activate_profile(
        &self,
        uid: Option<ProfileId>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.set_current(uid).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn set_global_transforms(
        &self,
        ids: Vec<ProfileId>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.set_global_transforms(ids).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn set_profile_valid_fields(
        &self,
        fields: Vec<String>,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.set_valid_fields(fields).await?;
        Ok(self.after_commit(&report).await)
    }

    pub async fn get_profile_materialized_path(&self, uid: ProfileId) -> Result<PathBuf> {
        self.inner
            .profiles
            .content_reader()
            .committed(|versioned| async move {
                let snapshot = &versioned.state;
                let item = snapshot
                    .items
                    .get(&uid)
                    .ok_or_else(|| ProfileNotFoundSnafu { uid: uid.clone() }.build())?;
                let source = item
                    .definition
                    .source()
                    .filter(|source| {
                        !source.inactive()
                            && (self.inner.allow_external_profiles
                                || !Profiles::is_external_item(item))
                    })
                    .ok_or_else(|| ProfileHasNoFileSnafu { uid }.build())?;
                Ok(self
                    .inner
                    .profiles_dir
                    .join(source.materialized().file.as_path()))
            })
            .await
            .map_err(crate::state::profiles::actor::ProfilesActor::recovery_required)?
    }

    pub async fn read_profile_file(&self, uid: ProfileId) -> Result<String> {
        self.inner.profiles.content_reader().committed(|versioned| async move {
        let snapshot = &versioned.state;
        let item = snapshot
            .items
            .get(&uid)
            .ok_or_else(|| ProfileNotFoundSnafu { uid: uid.clone() }.build())?;
        if item.definition.source().is_some_and(|source| source.inactive()) {
            return Err(ProfilesError::ValidationFailed {
                errors: vec![nyanpasu_config::profile::ProfileValidationError::ExternalProfileInactive { profile: uid }],
            }.into());
        }
        if !self.inner.allow_external_profiles && Profiles::is_external_item(item)
        {
            return Err(ProfilesError::ValidationFailed {
                errors: vec![
                    nyanpasu_config::profile::ProfileValidationError::ExternalProfileDisabled {
                        profile: uid,
                    },
                ],
            }
            .into());
        }
        let source = item
            .definition
            .source()
            .ok_or_else(|| ProfileHasNoFileSnafu { uid: uid.clone() }.build())?;
        Ok(snafu::ResultExt::context(
            self.inner.fs.read(&source.materialized().file),
            ReadProfileFileSnafu { uid },
        )?)
        }).await.map_err(crate::state::profiles::actor::ProfilesActor::recovery_required)?
    }

    pub async fn save_profile_file(
        &self,
        uid: ProfileId,
        data: String,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let report = self.inner.profiles.save_file(uid, data).await?;
        Ok(self.after_commit(&report).await)
    }

    /// The confirmed port binding, or `None` when no instance is known to be
    /// listening. A candidate resolution never shows up here.
    pub fn session_ports(&self) -> Option<ResolvedPortBindings> {
        self.inner.ports.confirmed()
    }

    pub async fn promoted_runtime(&self) -> Option<Arc<runtime::RuntimeSnapshot>> {
        self.inner.reconciler.runtime().promoted
    }
}

struct CoreInstaller {
    runtime: reconciler::RuntimeReconcilerClient,
    updates: app_update::AppUpdateClient,
}

#[async_trait::async_trait]
impl nyanpasu_updater::CoreUpdateInstaller for CoreInstaller {
    async fn install(&self, artifact: PreparedCoreBinary) -> anyhow::Result<()> {
        let result = self.runtime.replace_binary(artifact).await;
        // This also covers a committed local write with failed service confirmation.
        self.updates.recheck_core();
        Ok(result?)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::{
        test_support::{
            HostTransitionEndpoint, TestControlEndpoint, minimal_file_profile_request,
            seed_test_clash_config, set_service_mode, temp_config_path, test_backup_deps,
            test_client_args_with_endpoint, test_typed_config_clients,
        },
        *,
    };
    use crate::{
        actor_v2::test_support::{
            HostTransitionServiceAdapter, test_idle_endpoint, test_v2_clients,
        },
        client::test_support::{
            facade::{
                local_config_request, test_client, test_client_from_typed_clients,
                test_client_with_direct_egress, test_client_with_fetcher, test_client_with_ports,
                test_client_with_system_dns,
            },
            workflow::{Installer, NoopSystemDnsCache},
        },
        utils::test_support::test_paths,
    };
    use nyanpasu_config::{
        clash::config::ClashConfig,
        profile::{
            ConfigDefinition, FileConfig, ManagedProfilePath, MaterializedFile, ProfileDefinition,
            ProfileMetadata, ProfileSource, RemoteSyncInterval, SubscriptionInfo,
        },
        state::window::WindowState,
    };
    use nyanpasu_contracts::{
        net::MockDirectEgressProbe,
        profiles::{
            error::SubscriptionFetchError,
            ports::{FetchedSubscription, MockSubscriptionFetcher},
        },
        system_dns::MockSystemDnsCache,
        system_proxy::{MockOsProxyPort, OsProxyConfig, OsProxyError},
    };
    use nyanpasu_runtime_values::execution_host::ExecutionHost;
    use std::sync::Mutex as StdMutex;
    use struct_patch::Patch;
    use tempfile::{TempDir, tempdir};

    async fn setup_with_updater_factory(factory: Arc<BackendFactory>) -> SetupError {
        let dir = tempdir().unwrap();
        let mut args = test_client_args_with_endpoint(
            &dir,
            test_idle_endpoint(),
            crate::client::test_support::profile_test_adapters(&dir),
        )
        .await;
        args.updater_backend_factory = factory;
        let shutdown = args.shutdown.clone();
        let tasks = args.tasks.clone();
        let error = NyanpasuClient::try_new(args)
            .await
            .err()
            .expect("the injected backend factory fails setup");
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
        error
    }

    #[tokio::test]
    async fn updater_factory_preserves_executable_lookup_error() {
        use std::error::Error as _;

        let error = setup_with_updater_factory(Arc::new(|_| {
            Err(BackendFactoryError::LocateExecutable {
                source: std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "executable lookup denied",
                ),
            })
        }))
        .await;
        assert!(matches!(error, SetupError::LocateExecutable { .. }));
        assert_eq!(error.to_string(), "failed to locate executable");
        let source = error.source().expect("the original IO error is the source");
        let io = source.downcast_ref::<std::io::Error>().unwrap();
        assert_eq!(io.kind(), std::io::ErrorKind::PermissionDenied);
        assert_eq!(source.to_string(), "executable lookup denied");
        assert!(source.source().is_none());
    }

    #[tokio::test]
    async fn updater_factory_preserves_missing_executable_parent_error() {
        use std::error::Error as _;

        let error = setup_with_updater_factory(Arc::new(|_| {
            Err(BackendFactoryError::LocateExecutableParent)
        }))
        .await;
        assert!(matches!(error, SetupError::LocateExecutableParent));
        assert_eq!(error.to_string(), "executable has no parent directory");
        assert!(error.source().is_none());
    }

    /// The stamped file the application loads.
    fn write_application_config(path: &camino::Utf8Path, config: &NyanpasuAppConfig) {
        use nyanpasu_persistence::format::Format as _;

        let mut content = Vec::new();
        nyanpasu_migration::modules::application::ApplicationFormat::default()
            .serialize(&mut content, config, None)
            .unwrap();
        std::fs::write(path, content).unwrap();
    }

    /// The runtime reconciler applies committed state; it is not a second
    /// commit point for a configuration domain (design D1/§3.1). Holding a
    /// domain client, the facade that owns all three, or an actor's raw message
    /// enum is what would make it one, so the production sources under the
    /// workflow must not name any of them. Its `tests/` directories are skipped:
    /// a fixture legitimately builds the real clients to seed a graph.
    #[test]
    fn reconciler_sources_hold_no_source_config_client() {
        // A domain client is the direct way to write a source domain. The facade
        // reaches all three, and an actor's own message enum reaches one without
        // its typed client, so naming any of them is a way to commit.
        const FORBIDDEN: [&str; 10] = [
            "ApplicationClient",
            "ClashConfigClient",
            "ProfilesClient",
            "NyanpasuClient",
            "ApplicationActorMessage",
            "ClashConfigActorMessage",
            "ProfilesActorMessage",
            "SessionStateActorMessage",
            "CoreActorMessage",
            "ServiceActorMessage",
        ];

        fn collect(dir: &std::path::Path, files: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).expect("workflow sources should be readable") {
                let path = entry.expect("directory entry should be readable").path();
                if path.is_dir() {
                    if path.file_name() != Some(std::ffi::OsStr::new("tests")) {
                        collect(&path, files);
                    }
                } else if path.extension() == Some(std::ffi::OsStr::new("rs")) {
                    files.push(path);
                }
            }
        }

        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/client");
        let mut files = Vec::new();
        collect(&root.join("reconciler"), &mut files);
        collect(&root.join("core_lifecycle"), &mut files);
        assert!(!files.is_empty(), "the scan found no workflow sources");

        let mut offenders = Vec::new();
        for file in files {
            let source = std::fs::read_to_string(&file).expect("workflow source should be UTF-8");
            for (number, line) in source.lines().enumerate() {
                for name in FORBIDDEN {
                    if line.contains(name) {
                        offenders.push(format!(
                            "{}:{}: {}",
                            file.display(),
                            number + 1,
                            line.trim()
                        ));
                    }
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "the runtime reconciler must read source config through StateSnapshot handles, \
             reach the actors through their typed clients, and let the facade commit:\n{}",
            offenders.join("\n")
        );
    }

    /// Holds an independent check while committed reads bypass the source mailbox.
    struct ParkedGate {
        entered: Arc<tokio::sync::Notify>,
        release: Arc<tokio::sync::Notify>,
    }
    #[async_trait::async_trait]
    impl crate::state::mutation::ports::RuntimeGate for ParkedGate {
        async fn check(
            &self,
            _: crate::state::mutation::ports::RuntimeCandidate,
        ) -> std::result::Result<
            crate::state::mutation::ports::CheckPass,
            Arc<nyanpasu_runtime_values::runtime_error::RuntimeError>,
        > {
            self.entered.notify_one();
            self.release.notified().await;
            Ok(Default::default())
        }
        fn committed(
            &self,
            _: nyanpasu_runtime_values::mutation::ConfigDomain,
            _: nyanpasu_state_engine::Version,
        ) {
        }
    }

    #[tokio::test]
    async fn committed_config_reads_do_not_wait_for_a_parked_check() {
        use futures_util::FutureExt;

        let dir = tempdir().expect("tempdir should be created");
        let entered = Arc::new(tokio::sync::Notify::new());
        let release = Arc::new(tokio::sync::Notify::new());
        let manager = nyanpasu_state_engine::PersistentStateManagerSetup::<
            NyanpasuAppConfig,
            nyanpasu_migration::modules::application::ApplicationFormat,
        >::builder()
        .config_path(temp_config_path(&dir, "application.yaml"))
        .assemble()
        .from_state(NyanpasuAppConfig::default());
        let mutations = crate::state::mutation::MutationCoordinator::pending();
        mutations.connect(
            Arc::new(crate::client::effects::ports::NoopCommitNotifications),
            Arc::new(ParkedGate {
                entered: entered.clone(),
                release: release.clone(),
            }),
            Arc::new(crate::state::mutation::ports::NoOutcomes),
        );
        let application = ApplicationClient::from_manager(
            mutations,
            manager,
            ReleaseChannel::Stable,
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("application client should be created");
        let session_state = SessionStateClient::new(
            temp_config_path(&dir, "session-state.yaml"),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("session state client should be created");
        seed_test_clash_config(dir.path().join("clash-config.yaml"));
        let clash_config = ClashConfigClient::new(
            crate::state::mutation::MutationCoordinator::isolated(),
            temp_config_path(&dir, "clash-config.yaml"),
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .expect("clash config client should be created");
        let writer = application.clone();
        let client = test_client_from_typed_clients(
            &dir,
            application,
            session_state,
            clash_config,
            None,
            Arc::new(NoopSystemDnsCache),
            Arc::new(MockDirectEgressProbe::new()),
            Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
            Arc::new(MockOsProxyPort::new()),
        )
        .await;

        let previous = client
            .get_app_config()
            .await
            .unwrap()
            .enable_builtin_enhanced;

        let mut patch = NyanpasuAppConfig::new_empty_patch();
        patch.enable_builtin_enhanced = Some(!previous);
        let patching = { tokio::spawn(async move { writer.patch(patch).await }) };

        // The source owner is awaiting its independent check.
        entered.notified().await;
        let parked = client
            .get_app_config()
            .now_or_never()
            .expect("a committed read must not await the parked actor")
            .expect("committed read should succeed");
        assert!(
            parked.enable_builtin_enhanced == previous,
            "an unfinished transaction must not be visible as committed state"
        );

        release.notify_one();
        patching
            .await
            .expect("patch task should join")
            .expect("patch should commit");
        assert_eq!(
            client
                .get_app_config()
                .await
                .unwrap()
                .enable_builtin_enhanced,
            !previous
        );
    }

    #[tokio::test]
    async fn flush_system_dns_cache_forwards_to_injected_adapter() {
        let dir = tempdir().expect("tempdir should be created");
        let mut system_dns = MockSystemDnsCache::new();
        system_dns.expect_flush().times(1).returning(|| Ok(()));
        let client = test_client_with_system_dns(&dir, Arc::new(system_dns)).await;

        client
            .flush_system_dns_cache()
            .await
            .expect("DNS cache flush should succeed");
    }

    #[tokio::test]
    async fn get_os_proxy_reads_through_the_injected_port() {
        let dir = tempdir().expect("tempdir should be created");
        let mut os_proxy = MockOsProxyPort::new();
        os_proxy.expect_get().times(1).returning(|| {
            Ok(OsProxyConfig {
                enable: true,
                host: "127.0.0.1".into(),
                port: 7890,
                bypass: "localhost".into(),
            })
        });
        let client =
            test_client_with_ports(&dir, Arc::new(NoopSystemDnsCache), Arc::new(os_proxy)).await;

        let read = client.get_os_proxy().await.expect("the port answers");
        assert_eq!((read.enable, read.port), (true, 7890));
    }

    #[tokio::test]
    async fn get_os_proxy_reports_the_port_failure_as_its_own_error() {
        let dir = tempdir().expect("tempdir should be created");
        let mut os_proxy = MockOsProxyPort::new();
        os_proxy.expect_get().times(1).returning(|| {
            Err(OsProxyError::ReadOsProxy {
                source: "denied".into(),
            })
        });
        let client =
            test_client_with_ports(&dir, Arc::new(NoopSystemDnsCache), Arc::new(os_proxy)).await;

        let error = client.get_os_proxy().await.unwrap_err();
        assert!(matches!(error, OsProxyError::ReadOsProxy { .. }));
    }

    #[tokio::test]
    async fn get_os_proxy_returns_unsupported_when_port_is_absent() {
        let dir = tempdir().expect("tempdir should be created");
        let mut args = test_client_args_with_endpoint(
            &dir,
            TestControlEndpoint::succeeding(),
            crate::client::test_support::profile_test_adapters(&dir),
        )
        .await;
        args.os_proxy = None;
        let client = NyanpasuClient::try_new(args)
            .await
            .expect("client should start without an os_proxy port");

        let error = client.get_os_proxy().await.unwrap_err();
        assert!(matches!(error, OsProxyError::Unsupported));
    }

    #[tokio::test]
    async fn disabled_external_profiles_rejects_creation_activation_and_read() {
        use nyanpasu_config::profile::{
            ConfigDefinition, ExternalMode, ExternalProfilePath, FileConfig, LocalBinding,
            ManagedProfilePath, MaterializedFile, ProfileSource, ProfileValidationError,
        };

        let dir = tempdir().expect("tempdir should be created");
        let ext_file = dir.path().join("external.yaml");
        std::fs::write(&ext_file, "proxies: []\n").expect("write external file");

        let mut adapters = crate::client::test_support::profile_test_adapters(&dir);
        adapters.allow_external_profiles = false;
        let args =
            test_client_args_with_endpoint(&dir, TestControlEndpoint::succeeding(), adapters).await;
        let client = NyanpasuClient::try_new(args)
            .await
            .expect("client starts with external profiles disabled");

        let external_request = NewProfileRequest {
            metadata: ProfileMetadata {
                name: "ext".into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Config {
                config: ConfigDefinition::File(FileConfig {
                    source: ProfileSource::Local {
                        binding: LocalBinding::External {
                            bound: nyanpasu_config::profile::ExternalBinding::new(
                                ExternalProfilePath::new(ext_file.to_string_lossy().into_owned())
                                    .unwrap(),
                                ExternalMode::Mirror,
                            ),
                            materialized: MaterializedFile {
                                file: ManagedProfilePath::new("ext.yaml").unwrap(),
                                updated_at: None,
                            },
                        },
                    },
                    transforms: vec![],
                }),
            },
            folder: None,
        };
        let err = client
            .create_profile(external_request, None)
            .await
            .unwrap_err();
        assert!(
            matches!(
                err,
                ClientError::Profiles(ProfilesError::ValidationFailed { ref errors })
                    if errors
                        .iter()
                        .any(|e| matches!(e, ProfileValidationError::ExternalProfileDisabled { .. }))
            ),
            "expected ExternalProfileDisabled, got: {err:?}"
        );
    }

    #[tokio::test]
    async fn flush_system_dns_cache_propagates_adapter_failure() {
        let dir = tempdir().expect("tempdir should be created");
        let mut system_dns = MockSystemDnsCache::new();
        system_dns.expect_flush().times(1).returning(|| {
            Err(SystemDnsError::FlushRejected {
                command: "ipconfig.exe",
                code: Some(5),
            })
        });
        let client = test_client_with_system_dns(&dir, Arc::new(system_dns)).await;

        let error = client.flush_system_dns_cache().await.unwrap_err();
        assert!(matches!(
            error,
            SystemDnsError::FlushRejected {
                command: "ipconfig.exe",
                code: Some(5)
            }
        ));
    }

    #[tokio::test]
    async fn probe_direct_egress_reports_each_family_from_the_injected_probe() {
        let dir = tempdir().expect("tempdir should be created");
        let address = std::net::Ipv4Addr::new(203, 0, 113, 7);
        let mut probe = MockDirectEgressProbe::new();
        probe
            .expect_ipv4()
            .withf(|sources| {
                sources
                    .stun
                    .iter()
                    .all(|server| server.enabled && server.builtin)
                    && sources.lookups.is_empty()
            })
            .times(1)
            .returning(move |_| Some(lookup_answer(address)));
        probe.expect_ipv6().times(1).returning(|_| None);
        let client = test_client_with_direct_egress(&dir, Arc::new(probe)).await;
        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(true),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();

        assert_eq!(
            client.probe_direct_egress().await.unwrap(),
            DirectEgress::Probed {
                ipv4: Some(nyanpasu_contracts::net::EgressAddress {
                    address,
                    source: lookup_answer(address).source,
                    country: None,
                }),
                ipv6: None,
            }
        );
    }

    #[test]
    fn egress_answer_uses_the_available_country_index() {
        struct OneCountry;
        impl traffic_frames::geo::CountryLookup for OneCountry {
            fn country(&self, ip: std::net::IpAddr) -> Option<String> {
                (ip == std::net::Ipv4Addr::new(203, 0, 113, 7)).then(|| "JP".to_owned())
            }
        }
        let known = std::net::Ipv4Addr::new(203, 0, 113, 7);
        let unknown = std::net::Ipv4Addr::new(198, 51, 100, 1);
        assert_eq!(
            locate_egress(lookup_answer(known), Some(&OneCountry))
                .country
                .as_deref(),
            Some("JP")
        );
        assert_eq!(
            locate_egress(lookup_answer(unknown), Some(&OneCountry)).country,
            None
        );
        assert_eq!(locate_egress(lookup_answer(known), None).country, None);
    }

    fn lookup_answer<A>(address: A) -> nyanpasu_contracts::net::EgressAnswer<A> {
        nyanpasu_contracts::net::EgressAnswer {
            address,
            source: nyanpasu_contracts::net::EgressSource::Lookup {
                provider: nyanpasu_config::application::IpLookupProvider::Ipify,
            },
        }
    }

    #[tokio::test]
    async fn a_running_probe_sees_detection_servers_and_consent_change() {
        use nyanpasu_contracts::net::ProbePermission;
        let dir = tempdir().expect("tempdir should be created");
        let permission = Arc::new(std::sync::Mutex::new(None::<Arc<dyn ProbePermission>>));
        let slot = permission.clone();
        let mut probe = MockDirectEgressProbe::new();
        probe.expect_ipv4().times(1).returning(move |sources| {
            *slot.lock().unwrap() = Some(sources.permission.clone());
            None
        });
        probe.expect_ipv6().times(1).returning(|_| None);
        let client = test_client_with_direct_egress(&dir, Arc::new(probe)).await;
        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(true),
                ip_lookup_providers: Some(vec![IpLookupProvider::Dnspod]),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        client.probe_direct_egress().await.unwrap();
        let permission = permission.lock().unwrap().clone().unwrap();
        let mut servers = nyanpasu_config::application::default_stun_servers();
        let first = servers[0].clone();
        assert!(permission.allows_stun(&first));
        assert!(permission.allows_lookup(IpLookupProvider::Dnspod));

        servers[0].enabled = false;
        client
            .patch_app_config(NyanpasuAppConfigPatch {
                stun_servers: Some(servers),
                ip_lookup_providers: Some(Vec::new()),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        assert!(!permission.allows_stun(&first));
        assert!(!permission.allows_lookup(IpLookupProvider::Dnspod));

        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(false),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        let second = nyanpasu_config::application::default_stun_servers()[1].clone();
        assert!(!permission.allows_stun(&second));
    }

    #[tokio::test]
    async fn probe_direct_egress_does_not_probe_while_tun_mode_is_enabled() {
        let dir = tempdir().expect("tempdir should be created");
        let mut probe = MockDirectEgressProbe::new();
        probe.expect_ipv4().never();
        probe.expect_ipv6().never();
        let client = test_client_with_direct_egress(&dir, Arc::new(probe)).await;
        let mut patch = ClashConfig::new_empty_patch();
        patch.enable_tun_mode = Some(true);
        client
            .patch_clash_config(patch)
            .await
            .expect("clash patch should succeed");

        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(true),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();

        assert_eq!(
            client.probe_direct_egress().await.unwrap(),
            DirectEgress::TunEnabled
        );
    }

    #[tokio::test]
    async fn direct_egress_only_probes_on_request_and_failed_answers_clear_the_cache() {
        use nyanpasu_observers::traffic::LocalSourceLocation;
        let dir = tempdir().unwrap();
        let mut probe = MockDirectEgressProbe::new();
        let mut sequence = mockall::Sequence::new();
        probe
            .expect_ipv4()
            .times(1)
            .in_sequence(&mut sequence)
            .returning(|_| Some(lookup_answer("203.0.113.7".parse().unwrap())));
        probe
            .expect_ipv4()
            .times(1)
            .in_sequence(&mut sequence)
            .returning(|_| None);
        probe.expect_ipv6().times(2).returning(|_| None);
        let client = test_client_with_direct_egress(&dir, Arc::new(probe)).await;
        assert_eq!(
            client.probe_direct_egress().await.unwrap(),
            DirectEgress::Disabled
        );
        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(true),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        assert_eq!(client.inner.local_source.addresses().ipv4, None);
        client.probe_direct_egress().await.unwrap();
        assert_eq!(
            client.inner.local_source.addresses().ipv4,
            Some("203.0.113.7".parse().unwrap())
        );

        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(false),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        assert_eq!(client.inner.local_source.addresses().ipv4, None);
        assert_eq!(
            client.probe_direct_egress().await.unwrap(),
            DirectEgress::Disabled
        );
        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(true),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        client.probe_direct_egress().await.unwrap();
        assert_eq!(client.inner.local_source.addresses().ipv4, None);
    }

    #[tokio::test]
    async fn direct_egress_discards_an_answer_when_tun_is_enabled_during_the_request() {
        use nyanpasu_observers::traffic::LocalSourceLocation;
        struct WaitingProbe {
            started: tokio::sync::Notify,
            release: tokio::sync::Notify,
        }
        #[async_trait::async_trait]
        impl DirectEgressProbe for WaitingProbe {
            async fn ipv4(
                &self,
                _: &ProbeSources,
            ) -> Option<nyanpasu_contracts::net::EgressAnswer<std::net::Ipv4Addr>> {
                self.started.notify_one();
                self.release.notified().await;
                Some(lookup_answer("203.0.113.7".parse().unwrap()))
            }
            async fn ipv6(
                &self,
                _: &ProbeSources,
            ) -> Option<nyanpasu_contracts::net::EgressAnswer<std::net::Ipv6Addr>> {
                None
            }
            async fn test_stun_server(&self, _: &str, _: u16) -> StunServerTest {
                unreachable!("the probe test does not test servers")
            }
        }
        let dir = tempdir().unwrap();
        let probe = Arc::new(WaitingProbe {
            started: tokio::sync::Notify::new(),
            release: tokio::sync::Notify::new(),
        });
        let client = test_client_with_direct_egress(&dir, probe.clone()).await;
        client
            .patch_app_config(NyanpasuAppConfigPatch {
                enable_local_ip_probe: Some(true),
                ..NyanpasuAppConfig::new_empty_patch()
            })
            .await
            .unwrap();
        let request = tokio::spawn({
            let client = client.clone();
            async move { client.probe_direct_egress().await }
        });
        probe.started.notified().await;
        let mut patch = ClashConfig::new_empty_patch();
        patch.enable_tun_mode = Some(true);
        client.patch_clash_config(patch).await.unwrap();
        probe.release.notify_one();
        assert_eq!(request.await.unwrap().unwrap(), DirectEgress::TunEnabled);
        assert_eq!(client.inner.local_source.addresses().ipv4, None);
    }

    async fn host_transition_client(
        dir: &TempDir,
        calls: Arc<StdMutex<Vec<&'static str>>>,
    ) -> NyanpasuClient {
        host_transition_client_seeded(dir, calls, false).await
    }

    /// Records "persisted" before every readiness probe that finds service
    /// mode already saved, so a test can tell a probe taken before the commit
    /// from one taken after it.
    struct PersistedSwitchProbe {
        delegate: HostTransitionServiceAdapter,
        application_config: PathBuf,
    }

    #[async_trait::async_trait]
    impl nyanpasu_contracts::service::ServiceProcessControl for PersistedSwitchProbe {
        async fn probe(
            &self,
        ) -> std::result::Result<String, nyanpasu_contracts::service::ServiceCommandError> {
            let persisted = std::fs::read(&self.application_config)
                .ok()
                .and_then(|bytes| yaml_serde::from_slice::<yaml_serde::Value>(&bytes).ok())
                .and_then(|config| config.get("enable_service_mode")?.as_bool())
                .unwrap_or(false);
            if persisted {
                self.delegate.calls.lock().unwrap().push("persisted");
            }
            self.delegate.probe().await
        }

        async fn install(
            &self,
        ) -> std::result::Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.delegate.install().await
        }

        async fn uninstall(
            &self,
        ) -> std::result::Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.delegate.uninstall().await
        }

        async fn start_daemon(
            &self,
        ) -> std::result::Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.delegate.start_daemon().await
        }

        async fn stop_daemon(
            &self,
        ) -> std::result::Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.delegate.stop_daemon().await
        }

        async fn update(
            &self,
        ) -> std::result::Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.delegate.update().await
        }
    }

    impl crate::actor_v2::service_actor::ServiceEndpointFactory for PersistedSwitchProbe {
        fn endpoint(&self) -> crate::actor_v2::endpoint::EndpointHandle {
            self.delegate.endpoint()
        }
    }

    async fn host_transition_client_seeded(
        dir: &TempDir,
        calls: Arc<StdMutex<Vec<&'static str>>>,
        service_seed: bool,
    ) -> NyanpasuClient {
        let mut args = test_client_args_with_endpoint(
            dir,
            test_idle_endpoint(),
            crate::client::test_support::profile_test_adapters(dir),
        )
        .await;
        let local = HostTransitionEndpoint::stopped(ExecutionHost::Local, calls.clone());
        let service_endpoint =
            HostTransitionEndpoint::stopped(ExecutionHost::Service, calls.clone());
        let adapter = Arc::new(PersistedSwitchProbe {
            delegate: HostTransitionServiceAdapter {
                endpoint: service_endpoint,
                calls: calls.clone(),
                stopped: std::sync::atomic::AtomicBool::new(false),
                installed_for: args.paths.app_config_dir().as_std_path().to_path_buf(),
            },
            application_config: args.paths.application_config_path().into_std_path_buf(),
        });
        let core_v2 = CoreClientV2::spawn(local).await.unwrap();
        let service = ServiceClient::spawn(adapter.clone(), adapter, 0)
            .await
            .unwrap();
        args.core_v2 = core_v2;
        args.service = service;
        if service_seed {
            let seed = NyanpasuAppConfig {
                enable_service_mode: true,
                ..Default::default()
            };
            write_application_config(&args.paths.application_config_path(), &seed);
        }
        let client = NyanpasuClient::try_new(args).await.unwrap();
        if !service_seed {
            let report = client.startup_reconcile().await;
            assert_eq!(
                report.outcome,
                reconciler::startup::StartupOutcome::Ready,
                "{report:?}"
            );
        }
        calls.lock().unwrap().clear();
        client
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn enabling_service_mode_ensures_runtime_before_commit() {
        let dir = tempdir().unwrap();
        let calls = Arc::new(StdMutex::new(Vec::new()));
        let client = host_transition_client(&dir, calls.clone()).await;

        (async {
            let outcome = set_service_mode(&client, true).await.unwrap();
            assert!(matches!(
                outcome,
                nyanpasu_runtime_values::runtime::MutationOutcome::Committed { .. }
            ));
            assert!(client.get_app_config().await.unwrap().enable_service_mode);
        })
        .await;

        let calls = calls.lock().unwrap();
        let ensure = calls
            .iter()
            .position(|call| *call == "ensure_ready")
            .unwrap();
        assert!(
            calls
                .iter()
                .position(|call| *call == "persisted")
                .is_none_or(|persisted| ensure < persisted),
            "service mode was saved before the daemon was ready: {calls:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn disabling_service_mode_hands_off_before_stopping_the_daemon() {
        let dir = tempdir().unwrap();
        let calls = Arc::new(StdMutex::new(Vec::new()));
        let client = host_transition_client(&dir, calls.clone()).await;

        (async {
            set_service_mode(&client, true).await.unwrap();
            calls.lock().unwrap().clear();
            let outcome = set_service_mode(&client, false).await.unwrap();
            assert!(matches!(
                outcome,
                nyanpasu_runtime_values::runtime::MutationOutcome::Committed { .. }
            ));
            assert!(!client.get_app_config().await.unwrap().enable_service_mode);
        })
        .await;

        let calls = calls.lock().unwrap();
        let handoff = calls
            .iter()
            .position(|call| *call == "handoff_to_local")
            .unwrap();
        let stop = calls
            .iter()
            .position(|call| *call == "stop_daemon")
            .unwrap();
        assert!(handoff < stop, "calls: {calls:?}");
    }

    /// A handoff adopts its target with the runtime stopped, so the switch is
    /// only finished once the core is reconciled onto the new host. Without
    /// that step both directions report success and leave nothing running.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn enabling_service_mode_reconciles_onto_the_adopted_host() {
        let dir = tempdir().unwrap();
        let calls = Arc::new(StdMutex::new(Vec::new()));
        let client = host_transition_client(&dir, calls.clone()).await;

        (async {
            set_service_mode(&client, true).await.unwrap();
        })
        .await;

        let calls = calls.lock().unwrap();
        let ensure = calls
            .iter()
            .position(|call| *call == "ensure_ready")
            .unwrap();
        let reconcile = calls
            .iter()
            .position(|call| *call == "reconcile_service")
            .expect("the service host must be reconciled after adopting it");
        assert!(ensure < reconcile, "calls: {calls:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn disabling_service_mode_reconciles_local_before_stopping_the_daemon() {
        let dir = tempdir().unwrap();
        let calls = Arc::new(StdMutex::new(Vec::new()));
        let client = host_transition_client(&dir, calls.clone()).await;

        (async {
            set_service_mode(&client, true).await.unwrap();
            calls.lock().unwrap().clear();
            set_service_mode(&client, false).await.unwrap();
        })
        .await;

        let calls = calls.lock().unwrap();
        let handoff = calls
            .iter()
            .position(|call| *call == "handoff_to_local")
            .unwrap();
        let reconcile = calls
            .iter()
            .position(|call| *call == "reconcile_local")
            .expect("the local host must be reconciled after adopting it");
        let stop = calls
            .iter()
            .position(|call| *call == "stop_daemon")
            .unwrap();
        assert!(
            handoff < reconcile && reconcile < stop,
            "the core has to be running locally before the daemon goes away: {calls:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn client_constructs_with_mandatory_typed_config_clients() {
        let dir = tempdir().expect("tempdir should be created");

        (async {
            let client = test_client(&dir).await;
            let _ = client.clone();
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn typed_config_facade_delegates_to_typed_clients() {
        let dir = tempdir().expect("tempdir should be created");

        (async {
            let client = test_client(&dir).await;

            let mut app_patch = NyanpasuAppConfig::new_empty_patch();
            app_patch.enable_system_proxy = Some(true);
            client
                .patch_app_config(app_patch)
                .await
                .expect("app patch should succeed");
            assert!(client.get_app_config().await.unwrap().enable_system_proxy);

            let window_state = WindowState {
                width: 1024,
                height: 768,
                x: 10,
                y: 20,
                maximized: false,
                fullscreen: false,
            };
            client
                .save_main_window_geometry(window_state.clone())
                .await
                .expect("session save should succeed");
            assert_eq!(client.main_window_geometry(), Some(window_state));

            let mut clash_patch = ClashConfig::new_empty_patch();
            clash_patch.enable_tun_mode = Some(true);
            client
                .patch_clash_config(clash_patch)
                .await
                .expect("clash patch should succeed");
            assert!(client.get_clash_config().await.unwrap().enable_tun_mode);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn typed_setup_loads_persisted_state() {
        let dir = tempdir().expect("tempdir should be created");

        (async {
            let (application, session_state, clash_config) = test_typed_config_clients(
                &dir,
                crate::state::mutation::MutationCoordinator::isolated(),
            )
            .await;
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.theme_color = Some(yaml_serde::from_str("\"#123456\"").unwrap());
            patch.enable_activity_notifications = Some(false);
            application
                .patch(patch)
                .await
                .expect("typed application patch should persist");
            drop(application);
            drop(session_state);
            drop(clash_config);

            let paths = test_paths(dir.path(), dir.path().join("data"));
            let (loaded, _session_state, _clash_config) = new_typed_config_clients(
                &crate::client::MutationCoordinators::isolated(),
                ReleaseChannel::Stable,
                paths,
                &tokio_util::sync::CancellationToken::new(),
                &tokio_util::task::TaskTracker::new(),
            )
            .await
            .expect("typed clients should load persisted state");

            assert_eq!(
                loaded.snapshot().state.theme_color,
                Some(yaml_serde::from_str("\"#123456\"").unwrap())
            );
            assert!(!loaded.snapshot().state.enable_activity_notifications);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn try_new_with_args_constructs_typed_config_facade() {
        let dir = tempdir().expect("tempdir should be created");
        let (paths, storage) = test_backup_deps(&dir);
        let runtime_paths = RuntimePaths::from_resolver(&paths);
        let (shutdown, tasks) = (
            tokio_util::sync::CancellationToken::new(),
            tokio_util::task::TaskTracker::new(),
        );
        let (core_v2, service) = test_v2_clients().await;
        let client = NyanpasuClient::try_new(ClientSetupArgs {
            activity: crate::client::test_support::test_activity(&shutdown, &tasks).await,
            jobs: jobs::test_client_with_owner(shutdown.clone(), &tasks).await,
            bundle_metadata: BundleMetadata {
                is_portable: true,
                is_fixed_webview: false,
                release_channel: ReleaseChannel::Stable,
                sourceforge_project: None,
                ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
            },
            host_adapters: crate::client::test_support::profile_test_adapters(&dir),
            logging: logs::test_setup(paths.app_logs_dir().into_std_path_buf()),
            paths,
            storage: Arc::new(storage),
            script_storage: None,
            runtime_paths,
            remote_auth: crate::client::test_support::test_remote_auth_ports(),
            ui_sink: Arc::new(crate::client::event_sink::NoopUiEventSink),
            updater_backend_factory: Arc::new(|_| {
                Ok(Arc::new(nyanpasu_updater::test_support::ReadyBackend))
            }),
            app_update_backend_factory: None,
            app_update_event_sink: None,
            core_v2,
            service,
            system_dns: Arc::new(NoopSystemDnsCache),
            direct_egress: Arc::new(MockDirectEgressProbe::new()),
            node_entry_resolver: Arc::new(
                nyanpasu_contracts::node_probe::MockNodeEntryResolver::new(),
            ),
            geo_index: Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
            os_proxy: Some(Arc::new(MockOsProxyPort::new())),
            binary_installer: Arc::new(Installer::succeeding()),
            core_versions: crate::client::test_support::test_core_versions(),
            effects: Arc::new(effects::ports::NoopApplicationEffects),
            // A mock rather than a no-op: a test that dispatches a window
            // action without saying so should fail, not pass silently.
            window: Some(Arc::new(hotkey::ports::MockWindowControl::new())),
            // The real rule: a test that writes a hotkey the platform cannot
            // parse should fail here, exactly as the app would.
            accelerators: Some(Arc::new(crate::client::test_support::AnyAccelerator)),
            traffic_store: None,
            sync_adapters: None,
            shutdown,
            tasks,
        })
        .await
        .expect("client should construct with typed config actors");

        assert!(client.is_portable());

        (async {
            let mut patch = NyanpasuAppConfig::new_empty_patch();
            patch.enable_system_proxy = Some(true);
            client
                .patch_app_config(patch)
                .await
                .expect("typed app patch should succeed");
            assert!(client.get_app_config().await.unwrap().enable_system_proxy);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn runtime_lifecycle_is_empty_before_first_rebuild() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;
        let promoted = client.promoted_runtime().await;
        let lifecycle = client.inner.reconciler.runtime();

        assert!(promoted.is_none());
        assert!(lifecycle.promoted.is_none());
    }

    #[tokio::test]
    async fn runtime_inspection_tracks_promoted_builds() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;
        assert!(client.inspect_runtime().await.is_none());
        assert!(matches!(
            client.runtime_yaml().await,
            Err(RuntimeError::NoRuntimeConfig)
        ));
        assert!(client.runtime_config().await.unwrap().is_none());
        assert!(matches!(
            client.inspect_runtime_node("missing", 0).await,
            Err(RuntimeError::RuntimeSnapshotChanged)
        ));
        client.reconcile_core().await.unwrap();
        let first = client.inspect_runtime().await.unwrap();
        assert!(!first.nodes.is_empty());
        // The tail is recorded last, so the built document is the last node
        // before the core's own view.
        let final_node = first
            .nodes
            .iter()
            .rev()
            .find(|node| {
                !matches!(
                    node.tag,
                    nyanpasu_config::runtime::snapshot::OperatorTag::BuiltinStep {
                        step: nyanpasu_config::runtime::snapshot::BuiltinStepKind::CoreController,
                        ..
                    }
                )
            })
            .unwrap();
        assert_eq!(first.final_id, final_node.id);
        let content = client
            .inspect_runtime_node(&first.snapshot_id, final_node.id)
            .await
            .unwrap();
        let config: yaml_serde::Mapping = yaml_serde::from_str(&content.yaml).unwrap();
        let mut expected = client.promoted_runtime().await.unwrap().config();
        assert_ne!(
            expected.get("secret").and_then(yaml_serde::Value::as_str),
            Some("<redacted>")
        );
        expected.insert("secret".into(), "<redacted>".into());
        assert_eq!(config, expected);
        client.reconcile_core().await.unwrap();
        let second = client.inspect_runtime().await.unwrap();
        assert_ne!(first.snapshot_id, second.snapshot_id);
        assert!(matches!(
            client
                .inspect_runtime_node(&first.snapshot_id, first.root_id)
                .await,
            Err(RuntimeError::RuntimeSnapshotChanged)
        ));
        assert!(matches!(
            client
                .inspect_runtime_node(&second.snapshot_id, u32::MAX)
                .await,
            Err(RuntimeError::RuntimeNodeNotFound { node_id: u32::MAX })
        ));
        assert!(
            client
                .inspect_runtime_node(&second.snapshot_id, second.root_id)
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn repeated_reconcile_advances_the_runtime_revision() {
        let dir = tempdir().unwrap();
        let client = test_client(&dir).await;
        client.reconcile_core().await.unwrap();
        let first = client.promoted_runtime().await.unwrap();
        client.reconcile_core().await.unwrap();
        let second = client.promoted_runtime().await.unwrap();
        assert!(second.revision > first.revision);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn repeated_core_updates_advance_the_runtime_revision() {
        use nyanpasu_config::application::ClashCore;
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        (async {
            endpoint.prime(&client).await;
            client.update_core(ClashCore::ClashRs).await.unwrap();
            let first = client.promoted_runtime().await.unwrap();
            client.update_core(ClashCore::Mihomo).await.unwrap();
            let second = client.promoted_runtime().await.unwrap();
            assert_eq!(first.target_core, ClashCore::ClashRs);
            assert_eq!(second.target_core, ClashCore::Mihomo);
            assert!(second.revision > first.revision);
        })
        .await;
        assert_eq!(endpoint.submissions(), 2);
    }

    /// Each composition root builds its own graph: what one client commits
    /// and submits never reaches another.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn two_client_graphs_are_independent() {
        use nyanpasu_config::application::ClashCore;
        let (dir_a, dir_b) = (tempdir().unwrap(), tempdir().unwrap());
        let (endpoint_a, endpoint_b) = (
            TestControlEndpoint::succeeding(),
            TestControlEndpoint::succeeding(),
        );
        let client_a = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir_a,
                endpoint_a.clone(),
                crate::client::test_support::profile_test_adapters(&dir_a),
            )
            .await,
        )
        .await
        .unwrap();
        let client_b = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir_b,
                endpoint_b.clone(),
                crate::client::test_support::profile_test_adapters(&dir_b),
            )
            .await,
        )
        .await
        .unwrap();
        let default_core = NyanpasuAppConfig::default().core;
        (async {
            endpoint_a.prime(&client_a).await;
            endpoint_b.prime(&client_b).await;
            client_b.update_core(ClashCore::ClashRs).await.unwrap();
            assert_eq!(client_a.get_app_config().await.unwrap().core, default_core);
            assert_eq!(
                client_a.promoted_runtime().await.unwrap().target_core,
                default_core
            );
            assert_eq!(
                client_b.get_app_config().await.unwrap().core,
                ClashCore::ClashRs
            );
        })
        .await;
        assert_eq!(endpoint_a.submissions(), 0);
        assert_eq!(endpoint_b.submissions(), 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn activation_commits_selection_when_apply_is_deferred() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::failing();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        (async {
            endpoint.prime(&client).await;
            let uid = client
                .add_profile(
                    minimal_file_profile_request(),
                    Some("proxies: []\nmode: rule\n".into()),
                )
                .await
                .unwrap()
                .into_value();
            let version = client.get_profiles().await.unwrap().revision();
            let outcome = client.activate_profile(Some(uid.clone())).await.unwrap();
            assert!(matches!(outcome, nyanpasu_runtime_values::runtime::MutationOutcome::CommittedDegraded { ref commits, .. } if commits[0].runtime == nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Deferred));
            let after = client.get_profiles().await.unwrap();
            assert_eq!(after.current, Some(uid));
            assert_eq!(after.revision(), version + 1);
        })
        .await;
    }

    /// S5 (the adopting half; `startup.rs` covers a residual core): the core
    /// actor always spawns on Local, so startup hands the runtime to a
    /// persisted Service host, and applies the configuration there.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn startup_adopts_a_ready_service_host_and_starts_the_core_there() {
        let dir = tempdir().unwrap();
        let calls = Arc::new(StdMutex::new(Vec::new()));
        let client = host_transition_client_seeded(&dir, calls.clone(), true).await;

        (async {
            let report = client.startup_reconcile().await;

            assert_eq!(
                report.outcome,
                reconciler::startup::StartupOutcome::Ready,
                "{report:?}"
            );
            assert_eq!(client.core_status().host, ExecutionHost::Service);
        })
        .await;

        let calls = calls.lock().unwrap();
        assert!(
            !calls
                .iter()
                .any(|call| *call == "install" || *call == "start_daemon"),
            "adopting a ready daemon must not converge it: {calls:?}"
        );
        assert!(
            calls.contains(&"reconcile_service") && !calls.contains(&"reconcile_local"),
            "{calls:?}"
        );
    }

    /// S8 (#5443, supersedes leader ruling R8): ...and only by adopting a
    /// daemon that is already up. Converging one would install and start the
    /// service, raising a UAC prompt at every launch for a user who merely
    /// left the setting on. Service mode is a preference, so the core runs
    /// locally instead.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn startup_never_converges_an_absent_daemon_and_runs_the_core_locally() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        endpoint.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
            None,
        );
        let args = test_client_args_with_endpoint(
            &dir,
            endpoint.clone(),
            crate::client::test_support::profile_test_adapters(&dir),
        )
        .await;
        let seed = NyanpasuAppConfig {
            enable_service_mode: true,
            ..Default::default()
        };
        write_application_config(&args.paths.application_config_path(), &seed);
        let client = NyanpasuClient::try_new(args).await.unwrap();
        (async {
            let report = client.startup_reconcile().await;

            assert_eq!(
                report.outcome,
                reconciler::startup::StartupOutcome::Ready,
                "{report:?}"
            );
            assert_eq!(
                client.core_status().host,
                ExecutionHost::Local,
                "an absent daemon must not be installed and started by startup"
            );
            client.inner.reconciler.settle_core_changes().await;
            assert_eq!(endpoint.submissions(), 1, "the core starts locally instead");
            assert_eq!(
                client.configuration_status().runtime.health,
                nyanpasu_runtime_values::configuration::ConvergenceHealth::Healthy
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn inspection_recovers_a_successful_apply_without_reconciling_again() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        (async {
            endpoint.prime(&client).await;
            let uid = client
                .add_profile(
                    minimal_file_profile_request(),
                    Some("proxies: []\nmode: rule\n".into()),
                )
                .await
                .unwrap()
                .into_value();
            client.activate_profile(Some(uid)).await.unwrap();
            endpoint.set_effective_enabled(true);
            client.reconcile_core().await.unwrap();
            let state = client.inner.reconciler.runtime();
            assert!(state.pending.is_some());
            assert!(state.promoted.as_ref().unwrap().effective.is_none());
            let submitted = endpoint.submissions();
            let inspection = client.inspect_runtime().await.unwrap();
            assert!(inspection.applied);
            assert!(!inspection.effective_pending);
            assert!(inspection.nodes.iter().any(|node| matches!(
                node.tag,
                nyanpasu_config::runtime::snapshot::OperatorTag::BuiltinStep {
                    step: nyanpasu_config::runtime::snapshot::BuiltinStepKind::CoreController,
                    ..
                }
            )));
            assert_eq!(endpoint.submissions(), submitted);
            assert!(client.inner.reconciler.runtime().pending.is_none());
            assert!(client.inspect_applied_runtime().await.unwrap().applied);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn rebuild_checks_and_promotes_before_core_apply() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        (async {
            endpoint.prime(&client).await;
            let uid = client
                .add_profile(
                    minimal_file_profile_request(),
                    Some("proxies: []\nmode: rule\n".into()),
                )
                .await
                .expect("add")
                .into_value();
            client.activate_profile(Some(uid)).await.expect("activate");
            client.reconcile_core().await.expect("reconcile");
            assert!(endpoint.submissions() >= 1);
        })
        .await;
    }

    /// F2 regression: `reconcile_core`'s CAS token must come from an
    /// admission-time read of the endpoint, not the router's projection,
    /// which the pump refreshes only every 2s. Two reconciles run back to
    /// back with no sleep in between, so that pump cannot have ticked; the
    /// fake enforces CAS the way the real runtime does, so a reconcile that
    /// reads the stale cached revision submits a token one generation behind
    /// and gets rejected.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn two_reconciles_in_one_pump_interval_both_get_a_fresh_cas_token() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        (async {
            // Wait for the pump's very first read so the router's cached
            // projection is seeded with the endpoint's revision before
            // either reconcile below runs. Without this, both reconciles
            // would submit `expected_applied: None` (no cached revision
            // yet), which never conflicts, and the test could not tell a
            // stale cached read from a fresh one.
            //
            // The pump publishes the refreshed projection as an event
            // rather than on any fixed schedule this test can bound, so
            // wait on that notification instead of a fixed number of
            // yields: a bounded busy-wait can spuriously fail a correct
            // implementation if the pump simply has not run yet. Subscribe
            // before the first check -- a broadcast receiver only observes
            // events sent after it subscribes, so checking first would risk
            // missing the one update that seeds the projection.
            let mut status_events = client.subscribe_core_events();
            while client.core_status().snapshot.is_none() {
                match status_events.recv().await {
                    Ok(_) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
            assert!(
                client.core_status().snapshot.is_some(),
                "the pump never seeded the router's cached projection; without a baseline \
                 revision both reconciles below submit expected_applied: None, which never \
                 conflicts, and this test would pass without exercising the CAS check at all"
            );
            endpoint.prime(&client).await;

            client
                .reconcile_core()
                .await
                .expect("the first reconcile establishes a new revision");
            // No sleep here: this relies on the second reconcile starting
            // within one pump interval of the first, not on proof that the
            // pump cannot have run -- the two calls run back to back with
            // no await point that yields to the pump's 2s timer in between.
            client.reconcile_core().await.expect(
                "the second reconcile must re-read the endpoint's current revision rather than \
                 the router's pump-refreshed cache; using the cache submits the revision from \
                 before the first reconcile, and the fake endpoint rejects it exactly as the \
                 real runtime would",
            );
        })
        .await;
        assert_eq!(endpoint.submissions(), 2);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn core_status_is_projected_from_the_control_endpoint() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint,
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        (async {
            for _ in 0..100 {
                if client.core_status().snapshot.is_some() {
                    break;
                }
                tokio::task::yield_now().await;
            }
            assert_eq!(client.core_status().host, ExecutionHost::Local);
        })
        .await;
    }

    /// D5+P0-1 invariant: a failed reconcile must leave the promoted product
    /// visible while the control endpoint reports the failure.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn failed_reconcile_keeps_the_committed_product_visible() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::failing();
        let args = test_client_args_with_endpoint(
            &dir,
            endpoint.clone(),
            crate::client::test_support::profile_test_adapters(&dir),
        )
        .await;
        let client = NyanpasuClient::try_new(args).await.unwrap();
        (async {
            endpoint.prime(&client).await;
            let uid = client
                .add_profile(
                    minimal_file_profile_request(),
                    Some("proxies: []\nmode: rule\n".into()),
                )
                .await
                .expect("add")
                .into_value();
            let outcome = client.activate_profile(Some(uid)).await.unwrap();
            assert!(matches!(outcome, nyanpasu_runtime_values::runtime::MutationOutcome::CommittedDegraded { ref commits, .. } if commits[0].runtime == nyanpasu_runtime_values::runtime::RuntimeCommitStatus::Deferred));
            let lifecycle = client.inner.reconciler.runtime();
            assert!(client.promoted_runtime().await.is_some());
            assert_eq!(lifecycle.promoted.unwrap().revision.get(), 1);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn failed_reconcile_preserves_the_confirmed_product() {
        let dir = tempdir().unwrap();
        let endpoint = TestControlEndpoint::failing();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();

        (async {
            endpoint.prime(&client).await;
            let first = client.reconcile_core().await.expect_err("reconcile fails");
            assert!(first.to_string().contains("reconcile boom"));
            let before = client.promoted_runtime().await.unwrap();
            let _ = client.reconcile_core().await.expect_err("reconcile fails");
            let after = client.promoted_runtime().await.unwrap();
            assert_eq!(after.revision, before.revision);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_downloads_and_conditionally_activates() {
        let dir = tempdir().unwrap();
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher.expect_fetch().times(1).returning(|_, _| {
            Ok(FetchedSubscription {
                content: "proxies: []\n".into(),
                subscription: SubscriptionInfo::default(),
                // No server name: exercises the url last-segment fallback below.
                filename: None,
                suggested_update_interval_minutes: Some(360),
                content_type: None,
                file_name: None,
            })
        });
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;
            let url = url::Url::parse("https://example.com/subs/my-sub.yaml").unwrap();
            let mut patch = RemoteProfileOptions::new_empty_patch();
            patch.with_proxy = Some(false);
            let uid = client
                .import_profile(url, None, Some(patch), None, None)
                .await
                .expect("import")
                .into_value();
            let snapshot = client.get_profiles().await.unwrap();
            assert_eq!(
                snapshot.current.as_ref(),
                Some(&uid),
                "empty current must auto-activate"
            );
            let item = &snapshot.items[&uid];
            assert_eq!(item.metadata.name, "my-sub"); // url last-segment fallback naming
            let source = item.definition.source().unwrap();
            assert!(source.is_remote());
            let ProfileSource::Remote { option, .. } = source else {
                unreachable!()
            };
            assert_eq!(
                option.update_interval_minutes,
                RemoteSyncInterval::from_minutes(360)
            );
            assert!(!option.with_proxy);
        })
        .await;
    }

    /// R6/R7: a source receipt reaches the configuration status and its
    /// change stream, the status sequence only grows, and deleting the
    /// profile drops its row.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn configuration_status_projects_source_receipts_and_prunes_them() {
        let dir = tempdir().unwrap();
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = Arc::clone(&calls);
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher.expect_fetch().returning(move |_, _| {
            if counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 2 {
                Ok(FetchedSubscription {
                    content: "proxies: []\n".into(),
                    subscription: SubscriptionInfo::default(),
                    filename: None,
                    suggested_update_interval_minutes: None,
                    content_type: None,
                    file_name: None,
                })
            } else {
                Err(SubscriptionFetchError::mock())
            }
        });
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;
            let (_, _, sources, _, _) = client.subscribe_configuration_changes();
            // The first import becomes current; the second stays deletable.
            client
                .import_profile(
                    url::Url::parse("https://example.com/subs/current.yaml").unwrap(),
                    None,
                    None,
                    None,
                    None,
                )
                .await
                .unwrap();
            let uid = client
                .import_profile(
                    url::Url::parse("https://example.com/subs/other.yaml").unwrap(),
                    None,
                    None,
                    None,
                    None,
                )
                .await
                .unwrap()
                .into_value();
            let before = client.configuration_status();
            assert!(before.sources.is_empty());

            assert!(client.refresh_profile(uid.clone(), None).await.is_err());
            assert!(sources.has_changed().unwrap());
            let failed = client.configuration_status();
            assert!(failed.event_seq > before.event_seq);
            // No source moved, so only the receipt advanced the sequence.
            let (was, now) = (&before.source_versions, &failed.source_versions);
            assert_eq!(
                (was.application, was.clash, was.session, was.profiles),
                (now.application, now.clash, now.session, now.profiles)
            );
            assert_eq!(failed.sources.len(), 1);
            assert_eq!(failed.sources[0].profile, uid);
            assert_eq!(
                failed.sources[0].health,
                nyanpasu_runtime_values::configuration::ConvergenceHealth::Blocked
            );

            client.delete_profile(uid).await.unwrap();
            let pruned = client.configuration_status();
            assert!(pruned.sources.is_empty());
            assert!(pruned.event_seq > failed.event_seq);
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_keeps_explicit_interval_over_server_suggestion() {
        let dir = tempdir().unwrap();
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher.expect_fetch().times(1).returning(|_, _| {
            Ok(FetchedSubscription {
                content: "proxies: []\n".into(),
                subscription: SubscriptionInfo::default(),
                filename: None,
                suggested_update_interval_minutes: Some(360),
                content_type: None,
                file_name: None,
            })
        });
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;
            let mut patch = RemoteProfileOptions::new_empty_patch();
            patch.update_interval_minutes = Some(RemoteSyncInterval::from_minutes(45));
            let url = url::Url::parse("https://example.com/subs/explicit.yaml").unwrap();
            let uid = client
                .import_profile(url, None, Some(patch), None, None)
                .await
                .expect("import")
                .into_value();
            let snapshot = client.get_profiles().await.unwrap();
            let ProfileSource::Remote { option, .. } =
                snapshot.items[&uid].definition.source().unwrap()
            else {
                unreachable!()
            };
            assert_eq!(
                option.update_interval_minutes,
                RemoteSyncInterval::from_minutes(45)
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_keeps_explicit_zero_interval_as_auto_update_off() {
        let dir = tempdir().unwrap();
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher.expect_fetch().times(1).returning(|_, _| {
            Ok(FetchedSubscription {
                content: "proxies: []\n".into(),
                subscription: SubscriptionInfo::default(),
                filename: None,
                suggested_update_interval_minutes: Some(360),
                content_type: None,
                file_name: None,
            })
        });
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;
            let mut patch = RemoteProfileOptions::new_empty_patch();
            patch.update_interval_minutes = Some(RemoteSyncInterval::DISABLED);
            let url = url::Url::parse("https://example.com/subs/manual.yaml").unwrap();
            let uid = client
                .import_profile(url, None, Some(patch), None, None)
                .await
                .expect("import")
                .into_value();
            let snapshot = client.get_profiles().await.unwrap();
            let ProfileSource::Remote { option, .. } =
                snapshot.items[&uid].definition.source().unwrap()
            else {
                unreachable!()
            };
            assert_eq!(option.update_interval_minutes, RemoteSyncInterval::DISABLED);
        })
        .await;
    }

    fn remote_config_request() -> NewProfileRequest {
        NewProfileRequest {
            metadata: ProfileMetadata {
                name: "remote".into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Config {
                config: ConfigDefinition::File(FileConfig {
                    source: ProfileSource::Remote {
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new("pending.yaml").unwrap(),
                            updated_at: None,
                        },
                        url: url::Url::parse("https://example.com/sub").unwrap(),
                        option: RemoteProfileOptions::default(),
                        subscription: SubscriptionInfo::default(),
                    },
                    transforms: vec![],
                }),
            },
            folder: None,
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_failure_commits_nothing() {
        let dir = tempdir().unwrap();
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher
            .expect_fetch()
            .returning(|_, _| Err(SubscriptionFetchError::mock()));
        // A failed import never reaches core apply, so the bridge expects nothing.
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;
            let url = url::Url::parse("https://example.com/subs/x.yaml").unwrap();
            let result = client.import_profile(url, None, None, None, None).await;
            assert!(
                result.is_err(),
                "import must fail when the first download fails"
            );
            let snapshot = client.get_profiles().await.unwrap();
            assert!(
                snapshot.items.is_empty(),
                "fetch-before-commit must leave zero durable items on download failure"
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_add_profile_rejects_remote_before_persist() {
        let dir = tempdir().unwrap();
        // No fetcher/core activity: the remote shell must be rejected at the
        // public facade boundary before ProfilesClient::add is reached.
        let client = test_client(&dir).await;

        (async {
            let rejected = client.add_profile(remote_config_request(), None).await;
            assert!(
                matches!(
                    rejected,
                    Err(ClientError::Profiles(
                        ProfilesError::RemoteProfileNeedsImport
                    ))
                ),
                "remote profiles must be rejected before any write, got {rejected:?}"
            );
            let snapshot = client.get_profiles().await.unwrap();
            assert!(
                snapshot.items.is_empty(),
                "direct remote add must leave zero durable items"
            );
            assert!(snapshot.current.is_none());
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_create_auto_activates_config_and_rejects_remote() {
        let dir = tempdir().unwrap();
        let fetcher = MockSubscriptionFetcher::new();
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;

            // create_profile shares the public add_profile remote guard.
            let rejected = client.create_profile(remote_config_request(), None).await;
            assert!(
                matches!(
                    rejected,
                    Err(ClientError::Profiles(
                        ProfilesError::RemoteProfileNeedsImport
                    ))
                ),
                "create must reject remote sources via the add_profile guard"
            );
            assert!(
                client.get_profiles().await.unwrap().items.is_empty(),
                "rejected remote create must not persist"
            );

            // A local Config with no current selection auto-activates (design §9).
            let uid = client
                .create_profile(local_config_request("local"), Some("proxies: []\n".into()))
                .await
                .expect("create local config")
                .into_value();
            let snapshot = client.get_profiles().await.unwrap();
            assert_eq!(
                snapshot.current.as_ref(),
                Some(&uid),
                "an empty current must auto-activate the new Config profile"
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_does_not_steal_existing_current() {
        let dir = tempdir().unwrap();
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher.expect_fetch().times(1).returning(|_, _| {
            Ok(FetchedSubscription {
                content: "proxies: []\n".into(),
                subscription: SubscriptionInfo::default(),
                filename: None,
                suggested_update_interval_minutes: None,
                content_type: None,
                file_name: None,
            })
        });
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;

            // Establish a current selection via a local Config.
            let local_uid = client
                .create_profile(local_config_request("local"), Some("proxies: []\n".into()))
                .await
                .expect("create local config")
                .into_value();
            assert_eq!(
                client.get_profiles().await.unwrap().current.as_ref(),
                Some(&local_uid)
            );

            // Import a remote subscription; current is already set, so import
            // must NOT overwrite the selection made before it.
            // Ok(None) from set_current_if_none remains non-degraded applied.
            let url = url::Url::parse("https://example.com/subs/x.yaml").unwrap();
            let outcome = client
                .import_profile(url, None, None, None, None)
                .await
                .expect("import");
            assert!(
                matches!(
                    outcome,
                    nyanpasu_runtime_values::runtime::MutationOutcome::Committed { .. }
                ),
                "skipped auto-activation (existing current) must stay applied"
            );
            let imported = outcome.into_value();
            let snapshot = client.get_profiles().await.unwrap();
            assert_eq!(
                snapshot.current.as_ref(),
                Some(&local_uid),
                "import must not overwrite an existing current selection"
            );
            assert!(snapshot.items.contains_key(&imported));
            let ProfileSource::Remote { option, .. } =
                snapshot.items[&imported].definition.source().unwrap()
            else {
                unreachable!()
            };
            assert_eq!(
                option.update_interval_minutes,
                RemoteSyncInterval::from_minutes(120)
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_create_skips_activation_as_applied_when_current_exists() {
        let dir = tempdir().unwrap();
        let fetcher = MockSubscriptionFetcher::new();
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(fetcher)).await;
            let first = client
                .create_profile(local_config_request("first"), Some("proxies: []\n".into()))
                .await
                .expect("first create")
                .into_value();
            let second = client
                .create_profile(local_config_request("second"), Some("proxies: []\n".into()))
                .await
                .expect("second create");
            assert!(
                matches!(
                    second,
                    nyanpasu_runtime_values::runtime::MutationOutcome::Committed { .. }
                ),
                "Ok(None) auto-activation must not invent degradations"
            );
            let second_uid = second.into_value();
            let snapshot = client.get_profiles().await.unwrap();
            assert_eq!(snapshot.current.as_ref(), Some(&first));
            assert!(snapshot.items.contains_key(&second_uid));
        })
        .await;
    }

    /// create/import share try_auto_activate_if_none: an activation hard error
    /// becomes committed_degraded and must retain the already-committed ProfileId.
    /// VersionConflict is not special-cased as success.
    #[test]
    fn create_import_auto_activation_failure_retains_profile_id_as_committed_degraded() {
        let uid = ProfileId("committed-uid".into());
        for error in [
            ProfilesError::ProfilesReplyDropped,
            ProfilesError::VersionConflict {
                expected: 1,
                actual: 2,
                cleanup_failures: Vec::new(),
                candidate_snapshot_id: None,
            },
            ProfilesError::ProfilesActorStopped,
        ] {
            let degradation =
                NyanpasuClient::auto_activation_failure_degradation(uid.clone(), error);
            assert!(matches!(
                degradation.reason,
                nyanpasu_runtime_values::runtime::DegradationReason::ProfileAutoActivationFailed { .. }
            ));
            assert_eq!(
                degradation.phase,
                nyanpasu_runtime_values::runtime::DegradationPhase::SystemEffect
            );
            assert!(degradation.retryable);
            assert!(!degradation.message.is_empty());

            // Protocol both create and import use after a successful durable commit.
            let prior = vec![nyanpasu_runtime_values::runtime::Degradation {
                phase: nyanpasu_runtime_values::runtime::DegradationPhase::ProfileMaterialization,
                reason: nyanpasu_runtime_values::runtime::DegradationReason::CleanupDeferred,
                message: "materialization cleanup deferred".into(),
                retryable: true,
            }];
            let outcome =
                nyanpasu_runtime_values::runtime::MutationOutcome::from_parts(uid.clone(), prior)
                    .extend_degradations(vec![degradation]);
            assert!(
                matches!(
                    outcome,
                    nyanpasu_runtime_values::runtime::MutationOutcome::CommittedDegraded { .. }
                ),
                "activation hard error after commit must be CommittedDegraded"
            );
            assert_eq!(outcome.value(), &uid);
            assert!(
                matches!(
                    outcome.degradations(),
                    [
                        nyanpasu_runtime_values::runtime::Degradation {
                            reason: nyanpasu_runtime_values::runtime::DegradationReason::CleanupDeferred,
                            ..
                        },
                        nyanpasu_runtime_values::runtime::Degradation {
                            reason:
                                nyanpasu_runtime_values::runtime::DegradationReason::ProfileAutoActivationFailed { .. },
                            ..
                        },
                    ]
                ),
                "prior commit degradations must merge with activation failure"
            );
        }
    }

    fn ok_fetch_without_name() -> MockSubscriptionFetcher {
        let mut fetcher = MockSubscriptionFetcher::new();
        fetcher.expect_fetch().returning(|_, _| {
            Ok(FetchedSubscription {
                content: "proxies: []\n".into(),
                subscription: SubscriptionInfo::default(),
                filename: None,
                suggested_update_interval_minutes: None,
                content_type: None,
                file_name: None,
            })
        });
        fetcher
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_without_name_derives_url_name_and_leaves_it_unpinned() {
        let dir = tempdir().unwrap();
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(ok_fetch_without_name())).await;
            let url = url::Url::parse("https://example.com/subs/my-sub.yaml").unwrap();
            let uid = client
                .import_profile(url, None, None, None, None)
                .await
                .expect("import")
                .into_value();
            let item = client.get_profiles().await.unwrap().items[&uid].clone();
            assert_eq!(item.metadata.name, "my-sub");
            assert!(
                !item.metadata.custom_name,
                "no caller name -> unpinned so refresh name-sync can adopt a server name"
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_with_name_uses_it_and_pins_custom_name() {
        let dir = tempdir().unwrap();
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(ok_fetch_without_name())).await;
            let url = url::Url::parse("https://example.com/subs/my-sub.yaml").unwrap();
            let uid = client
                .import_profile(url, Some("My VPN".into()), None, None, None)
                .await
                .expect("import")
                .into_value();
            let item = client.get_profiles().await.unwrap().items[&uid].clone();
            assert_eq!(item.metadata.name, "My VPN");
            assert!(
                item.metadata.custom_name,
                "a caller-provided name is user intent and must be pinned"
            );
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn facade_import_transform_creates_remote_transform_without_activating_it() {
        let dir = tempdir().unwrap();
        (async {
            let client = test_client_with_fetcher(&dir, Arc::new(ok_fetch_without_name())).await;
            let url = url::Url::parse("https://example.com/overlay.yaml").unwrap();
            let uid = client
                .import_profile(url, None, None, Some(TransformKind::Overlay), None)
                .await
                .expect("import")
                .into_value();
            let profiles = client.get_profiles().await.unwrap();
            let item = &profiles.items[&uid];
            assert!(matches!(
                &item.definition,
                ProfileDefinition::Transform { transform }
                    if transform.kind() == TransformKind::Overlay
                        && matches!(transform.source(), nyanpasu_config::profile::ProfileSource::Remote { .. })
            ));
            assert_eq!(profiles.current, None, "a transform is never activatable");
        }).await;
    }

    /// Every committed configuration reaches the frontend as a state change,
    /// and a profiles commit names the files it may have changed.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn commits_tell_the_frontend_what_changed() {
        #[derive(Default)]
        struct Recorded(std::sync::Mutex<Vec<StateChanged>>);
        impl UiEventSink for Recorded {
            fn state_changed(&self, state: StateChanged) {
                self.0.lock().unwrap().push(state);
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let endpoint = TestControlEndpoint::succeeding();
        let ui = Arc::new(Recorded::default());
        let mut args = test_client_args_with_endpoint(
            &dir,
            endpoint.clone(),
            crate::client::test_support::profile_test_adapters(&dir),
        )
        .await;
        args.ui_sink = ui.clone();
        let client = NyanpasuClient::try_new(args).await.unwrap();
        let take = || std::mem::take(&mut *ui.0.lock().unwrap());
        let files = |events: Vec<StateChanged>| -> Vec<Vec<ProfileId>> {
            events
                .into_iter()
                .filter_map(|event| match event {
                    StateChanged::Profiles { files } => Some(files),
                    _ => None,
                })
                .collect()
        };
        (async {
            endpoint.prime(&client).await;
            take();

            let mut patch = nyanpasu_config::application::NyanpasuAppConfig::new_empty_patch();
            patch.language = Some(nyanpasu_config::application::I18nLanguage::Korean);
            client.patch_app_config(patch).await.unwrap();
            assert!(
                take()
                    .iter()
                    .any(|event| matches!(event, StateChanged::NyanpasuConfig))
            );

            let uid = client
                .add_profile(
                    minimal_file_profile_request(),
                    Some(
                        "proxies: []
"
                        .into(),
                    ),
                )
                .await
                .unwrap()
                .into_value();
            assert_eq!(files(take()), [vec![uid.clone()]], "an import");
            client
                .save_profile_file(
                    uid.clone(),
                    "proxies: []
mode: rule
"
                    .into(),
                )
                .await
                .unwrap();
            assert_eq!(files(take()), [vec![uid.clone()]], "a saved file");
            client
                .reorder_profiles_by_list(vec![uid.clone()])
                .await
                .unwrap();
            assert_eq!(files(take()), [Vec::<ProfileId>::new()], "the order alone");
            client.delete_profile(uid.clone()).await.unwrap();
            assert_eq!(files(take()), [vec![uid]], "a removed profile");

            client.request_shutdown();
            client.wait_shutdown().await;
        })
        .await;
    }
}

#[cfg(test)]
mod setup_error_tests {
    use super::*;

    #[tokio::test]
    async fn corrupt_application_yaml_keeps_the_typed_load_source() {
        let root = tempfile::tempdir().unwrap();
        let paths = crate::utils::test_support::test_paths(
            root.path().join("config"),
            root.path().join("data"),
        );
        paths.create_base_dirs().unwrap();
        std::fs::write(paths.application_config_path(), "language: [broken").unwrap();
        let shutdown = tokio_util::sync::CancellationToken::new();
        let tasks = tokio_util::task::TaskTracker::new();
        let result = new_typed_config_clients(
            &crate::client::MutationCoordinators::isolated(),
            nyanpasu_config::application::ReleaseChannel::Stable,
            paths,
            &shutdown,
            &tasks,
        )
        .await;
        assert!(matches!(
            result,
            Err(SetupError::LoadApplication {
                source: application::Error::LoadState {
                    source: nyanpasu_state_engine::error::LoadError::DeserializeConfig(_),
                    ..
                },
            })
        ));
        shutdown.cancel();
        tasks.close();
        tasks.wait().await;
    }

    #[test]
    fn certificate_pem_wraps_base64_in_64_column_lines() {
        let text = encode_certificate_pem(&[0u8; 100]);
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.first(), Some(&"-----BEGIN CERTIFICATE-----"));
        assert_eq!(lines.last(), Some(&"-----END CERTIFICATE-----"));
        assert!(!text.contains("PRIVATE KEY"));
        assert_eq!(lines[1].len(), 64);
        assert!(lines[2].len() <= 64);
        assert!(text.ends_with('\n'));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stop_core_intent_persists_across_restarts_and_resumes_only_on_explicit_start() {
        use crate::client::test_support::{TestControlEndpoint, test_client_args_with_endpoint};
        use nyanpasu_config::application::CoreRunIntent;

        let dir = tempfile::tempdir().unwrap();

        // Boot 1: default intent is Running -> startup starts the core, then explicit stop_core
        // stops it and persists `core_run_intent: stopped` to application.yaml.
        let endpoint1 = TestControlEndpoint::succeeding();
        endpoint1.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
            None,
        );
        let client1 = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint1.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        let report1 = client1.startup_reconcile().await;
        assert_eq!(report1.outcome, reconciler::startup::StartupOutcome::Ready);
        assert_eq!(endpoint1.reconciled_bytes().len(), 1);
        assert_eq!(
            client1.app_config_snapshot().core_run_intent,
            CoreRunIntent::Running
        );

        client1.stop_core().await.unwrap();
        assert_eq!(
            client1.app_config_snapshot().core_run_intent,
            CoreRunIntent::Stopped
        );
        client1.request_shutdown();
        client1.wait_shutdown().await;
        drop(client1);

        // Boot 2: fresh NyanpasuClient against the same application.yaml stays stopped on startup
        // and does not auto-start on core switch; explicit reconcile_core restarts and persists
        // Running.
        let endpoint2 = TestControlEndpoint::succeeding();
        endpoint2.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
            None,
        );
        let client2 = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint2.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        assert_eq!(
            client2.app_config_snapshot().core_run_intent,
            CoreRunIntent::Stopped
        );
        let report2 = client2.startup_reconcile().await;
        assert_eq!(report2.outcome, reconciler::startup::StartupOutcome::Ready);
        assert_eq!(
            endpoint2.reconciled_bytes().len(),
            0,
            "startup must keep the core stopped when durable intent is Stopped"
        );

        // Switching core while stopped commits the setting without starting the core.
        client2
            .update_core(nyanpasu_config::application::ClashCore::ClashRs)
            .await
            .unwrap();
        assert_eq!(
            endpoint2.reconciled_bytes().len(),
            0,
            "switching core while stopped must not auto-start the core"
        );

        // Explicit start/reconcile restores Running intent on disk.
        client2.reconcile_core().await.unwrap();
        assert_eq!(endpoint2.reconciled_bytes().len(), 1);
        assert_eq!(
            client2.app_config_snapshot().core_run_intent,
            CoreRunIntent::Running
        );
        client2.request_shutdown();
        client2.wait_shutdown().await;
        drop(client2);

        // Boot 3: fresh client now auto-starts on startup again.
        let endpoint3 = TestControlEndpoint::succeeding();
        endpoint3.set_status(
            Some(nyanpasu_ipc::api::status::CoreStateDetail::Stopped { reason: None }),
            None,
        );
        let client3 = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                endpoint3.clone(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        let report3 = client3.startup_reconcile().await;
        assert_eq!(report3.outcome, reconciler::startup::StartupOutcome::Ready);
        assert_eq!(
            endpoint3.reconciled_bytes().len(),
            1,
            "startup must auto-start once durable intent returned to Running"
        );
        client3.request_shutdown();
        client3.wait_shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn remote_access_authority_pem_exposes_only_public_certificate() {
        use crate::client::test_support::{TestControlEndpoint, test_client_args_with_endpoint};

        let dir = tempfile::tempdir().unwrap();
        let client = NyanpasuClient::try_new(
            test_client_args_with_endpoint(
                &dir,
                TestControlEndpoint::succeeding(),
                crate::client::test_support::profile_test_adapters(&dir),
            )
            .await,
        )
        .await
        .unwrap();
        assert_eq!(client.remote_access_authority_pem().await.unwrap(), None);

        // Mint TLS materials via remote_auth and confirm only public certificate PEM is returned.
        let _ = client.inner.remote_auth.tls_identity().await.unwrap();
        let pem = client
            .remote_access_authority_pem()
            .await
            .unwrap()
            .expect("CA PEM should exist after TLS identity creation");
        assert!(pem.starts_with("-----BEGIN CERTIFICATE-----\n"));
        assert!(pem.ends_with("-----END CERTIFICATE-----\n"));
        assert!(
            !pem.contains("PRIVATE KEY"),
            "authority PEM must never include any private key material"
        );

        client.request_shutdown();
        client.wait_shutdown().await;
    }
}

fn locate_egress<A: Copy + Into<std::net::IpAddr>>(
    answer: nyanpasu_contracts::net::EgressAnswer<A>,
    countries: Option<&dyn traffic_frames::geo::CountryLookup>,
) -> nyanpasu_contracts::net::EgressAddress<A> {
    nyanpasu_contracts::net::EgressAddress {
        country: countries.and_then(|countries| countries.country(answer.address.into())),
        address: answer.address,
        source: answer.source,
    }
}
