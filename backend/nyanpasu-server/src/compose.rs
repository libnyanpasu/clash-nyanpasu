//! Owns one application graph, assembled from explicit host inputs without presentation.

use std::{path::PathBuf, sync::Arc};

use anyhow::Context as _;
use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata,
    elevation::ElevationConsent,
    net::{OutboundPolicy, SystemProxySource},
    service::ServiceHostManagement,
};
#[cfg(not(target_os = "android"))]
use nyanpasu_core::client::system_proxy::SystemProxyArgs;
use nyanpasu_core::{
    actor_v2::{CoreClient, endpoint::LocalEndpoint, service_actor::ServiceClient},
    client::{
        ClientSetupArgs, NyanpasuClient, RuntimePaths,
        effects::{executor::ApplicationEffectExecutor, ports::LoggerRefresher},
        host_adapters::{ClientHostAdapters, ProfileFilePorts},
        http_server::HttpServerControl,
        system_proxy::SystemProxyClient,
    },
    storage::{RedbHotkeyStoreOpener, Storage},
    traffic::{TrafficFileStorage, TrafficMemoryStorage},
};
use nyanpasu_net::{
    device_headers::{self, DeviceHeaders},
    net_adapters::ReqwestNetworkAdapter,
    subscription_http::SubscriptionHttpFetcher,
};
#[cfg(not(target_os = "android"))]
use nyanpasu_os::{
    autostart::{AutoLaunchBackend, AutoLaunchConfig},
    pac::HttpPacBackend,
    system_proxy::SysproxyOsProxy,
};
use nyanpasu_os::{
    core_install::FsBinaryInstaller, elevation::RefuseElevation, service::OsServiceProcessControl,
    system_dns::OsSystemDnsCache,
};
use nyanpasu_paths::PathResolver;
use nyanpasu_profile_io::{content_source::FsProfileContentSource, fs_service::ProfileFileService};
use nyanpasu_rpc::{
    audit::RpcAudit,
    events::EventBus,
    registry::{RpcDependencies, UnifiedRpc},
};
use tokio_util::{sync::CancellationToken, task::TaskTracker};

#[cfg(test)]
mod tests;

struct ElevationAdapters {
    service: Arc<OsServiceProcessControl>,
    dns: Arc<OsSystemDnsCache>,
    installer: Arc<FsBinaryInstaller>,
}

fn elevation_adapters(
    paths: &PathResolver,
    service_binary: PathBuf,
    #[cfg(test)] runner: Option<Arc<dyn nyanpasu_os::elevation::runner::CommandRunner>>,
) -> ElevationAdapters {
    let consent: Arc<dyn ElevationConsent> = Arc::new(RefuseElevation);
    #[cfg(test)]
    if let Some(runner) = runner {
        return ElevationAdapters {
            service: Arc::new(OsServiceProcessControl::new_with_runner(
                service_binary,
                paths.clone(),
                consent.clone(),
                runner.clone(),
            )),
            dns: Arc::new(OsSystemDnsCache::new_with_runner(
                consent.clone(),
                runner.clone(),
            )),
            installer: Arc::new(FsBinaryInstaller::new_with_runner(consent, runner)),
        };
    }
    ElevationAdapters {
        service: Arc::new(OsServiceProcessControl::new(
            service_binary,
            paths.clone(),
            consent.clone(),
        )),
        dns: Arc::new(OsSystemDnsCache::new(consent.clone())),
        installer: Arc::new(FsBinaryInstaller::new(consent)),
    }
}

impl From<HostProfile> for nyanpasu_rpc_protocol::ServerHost {
    fn from(profile: HostProfile) -> Self {
        match profile {
            HostProfile::Standard | HostProfile::Android => Self::Generic,
            HostProfile::OpenWrt => Self::OpenWrt,
        }
    }
}

/// Host deployment profile that selects default platform adapters and hardening policies.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum HostProfile {
    /// Standard desktop/server headless host.
    #[default]
    Standard,
    /// OpenWrt / ImmortalWrt router host (typed cold-boot seeder, UCI SANs, strict policy).
    OpenWrt,
    /// Android app: no OS proxy or companion service, and a persisted device id.
    Android,
}

/// Traffic TSDB storage policy selected by the host shell.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum TrafficDbMode {
    /// Disable traffic persistence and recording.
    Off,
    /// Keep traffic series in volatile memory only (no flash writes).
    Memory,
    /// Store traffic history under the resolved `paths.traffic_dir()`.
    #[default]
    File,
    /// Store traffic history under an explicit directory.
    Path(PathBuf),
}

impl TrafficDbMode {
    /// Parses `--traffic-db <off|memory|PATH>`.
    pub fn parse_cli(value: &str) -> Self {
        match value {
            "off" => Self::Off,
            "memory" => Self::Memory,
            path => Self::Path(PathBuf::from(path)),
        }
    }
}

/// Host facts supplied by the executable; metadata and executable paths are not guessed.
pub struct ServerSetupArgs {
    /// Explicit application roots and the host's install-directory resolution.
    pub paths: PathResolver,
    /// Real package/build identity collected by the shell.
    pub bundle_metadata: BundleMetadata,
    /// The server executable, used by updater, autostart and sidecar version probes.
    pub executable: PathBuf,
    /// The running logger's reload port, retained by shared configuration effects.
    pub logger: Arc<dyn LoggerRefresher>,
    /// Capture supplied by the shell's logging setup.
    pub jobs_capture: nyanpasu_jobs::LogCapture,
    /// The bus the shell's transports observe; a shell with a webview gives it native delivery.
    pub events: EventBus,
    /// How the registry describes this host to its callers.
    pub server_info: nyanpasu_rpc_protocol::ServerInfo,
    /// Capabilities the shell's own transport adds; composition adds the ones it wires.
    pub shell_capabilities: Vec<nyanpasu_rpc_protocol::ShellCapability>,
    /// Whether the managed HTTP server is composed.
    pub enable_http_server: bool,
    /// Optional frontend assets served by the managed HTTP server actor.
    pub frontend: Option<nyanpasu_rpc::http::Frontend>,
    /// Traffic TSDB persistence mode.
    pub traffic_db: TrafficDbMode,
    /// Optional minimum wall-clock timestamp before self-signed TLS issuance is allowed.
    pub min_tls_clock_unix_ms: Option<i64>,
    /// Static host-level HTTP transport policy enforced across all HTTP credentials.
    pub transport_policy: nyanpasu_rpc_protocol::permission::HostTransportPolicy,
    /// Whether `External` (local file path) profiles are permitted on this host.
    pub allow_external_profiles: bool,
    /// Outbound HTTP/SSRF destination policy for host-initiated fetches and delay probes.
    pub outbound_policy: OutboundPolicy,
    /// How the host manages the optional companion service binary.
    pub service_management: ServiceHostManagement,
    /// Whether desktop OS proxy / autostart / PAC integration is active on this host.
    pub enable_os_proxy: bool,
    /// Deployment profile (`Standard`, `OpenWrt` or `Android`).
    pub host_profile: HostProfile,
    /// Optional extra hostname (for example router FQDN) included in dynamic TLS SANs.
    pub announced_host: Option<String>,
    /// Optional explicit LAN HTTPS port used when cold-boot seeding OpenWrt `application.yaml`.
    pub http_port: Option<u16>,
    /// Whether JS/Lua profile transform script execution is enabled.
    pub scripts_enabled: bool,
}

/// A composed application; listener activation belongs to the executable.
pub struct Server {
    client: NyanpasuClient,
    rpc: UnifiedRpc,
    storage: Storage,
    events: EventBus,
}

#[derive(Default)]
struct Owners {
    shutdown: CancellationToken,
    tasks: TaskTracker,
    core: Option<CoreClient>,
}

impl Owners {
    async fn shutdown(&self) {
        self.shutdown.cancel();
        self.tasks.close();
        self.tasks.wait().await;
        if let Some(core) = &self.core {
            core.finish_shutdown().await;
        }
    }
}

impl Server {
    #[cfg(test)]
    pub(crate) async fn from_test_args(mut args: ClientSetupArgs, storage: Storage) -> Self {
        let events = EventBus::new();
        args.ui_sink = Arc::new(nyanpasu_rpc::events::BusUiEventSink::new(events.clone()));
        let paths = args.paths.clone();
        let client = NyanpasuClient::try_new(args).await.unwrap();
        let rpc = UnifiedRpc::new(
            RpcDependencies {
                icon_files: None,
                core_directory: None,
                service_prompt: None,
                accent_color: None,
                host_environment: nyanpasu_rpc::ports::HostEnvironment { is_appimage: false },
                client: client.clone(),
                storage: storage.clone(),
                paths,
                events: events.clone(),
                audit: RpcAudit::new(Arc::new(nyanpasu_rpc::audit::TracingRpcAuditSink)),
            },
            nyanpasu_rpc_protocol::ServerInfo::headless(env!("CARGO_PKG_VERSION")),
            &[],
        )
        .unwrap();
        Self {
            client,
            rpc,
            storage,
            events,
        }
    }

    /// Constructs the owners and registry once, without activating transports or reconciliation.
    ///
    /// # Errors
    /// Returns a construction failure after joining owners already started.
    pub async fn try_new(args: ServerSetupArgs) -> anyhow::Result<Self> {
        let mut owners = Owners::default();
        match assemble(args, &mut owners).await {
            Ok(server) => Ok(server),
            Err(error) => {
                owners.shutdown().await;
                Err(error)
            }
        }
    }

    /// The single application facade shared by the shell's transports.
    pub fn client(&self) -> &NyanpasuClient {
        &self.client
    }

    /// The registry retains known unavailable commands as unsupported.
    pub fn rpc(&self) -> &UnifiedRpc {
        &self.rpc
    }

    /// Storage observations consumed by the shell's forwarding tasks.
    pub fn storage(&self) -> &Storage {
        &self.storage
    }

    /// Shared publication and transport subscriptions.
    pub fn events(&self) -> &EventBus {
        &self.events
    }

    /// Stops admission to application owners and waits for their admitted work and cleanup.
    pub async fn shutdown(self) {
        self.client.request_shutdown();
        self.client.wait_shutdown().await;
    }
}

async fn assemble(args: ServerSetupArgs, owners: &mut Owners) -> anyhow::Result<Server> {
    let ServerSetupArgs {
        paths,
        bundle_metadata,
        executable,
        logger,
        jobs_capture,
        events,
        server_info,
        shell_capabilities,
        enable_http_server,
        frontend,
        traffic_db,
        min_tls_clock_unix_ms,
        transport_policy,
        allow_external_profiles,
        outbound_policy,
        service_management,
        enable_os_proxy,
        host_profile,
        announced_host,
        http_port,
        scripts_enabled,
    } = args;
    let migration_paths = paths.clone();
    tokio::task::spawn_blocking(move || -> anyhow::Result<()> {
        migration_paths
            .create_base_dirs()
            .context("create application directories")?;
        let fresh_openwrt_install = host_profile == HostProfile::OpenWrt
            && nyanpasu_openwrt::bootstrap::is_fresh_install(&migration_paths);
        let mut migrations = nyanpasu_migration::Runner::with_paths(
            migration_paths.clone(),
            bundle_metadata,
            false,
            Arc::new(RedbHotkeyStoreOpener),
        )
        .context("prepare migrations")?;
        migrations.run_pending().context("run migrations")?;
        if fresh_openwrt_install {
            use nyanpasu_contracts::local_networks::LocalNetworkSource as _;
            let lan_networks = nyanpasu_os::local_networks::IfAddrsLocalNetworks
                .networks()
                .into_iter()
                .map(|net| net.network)
                .collect();
            let outcome = nyanpasu_openwrt::bootstrap::write_cold_boot_application_config(
                &migration_paths,
                &nyanpasu_openwrt::bootstrap::ColdBootSeedOptions {
                    http_port: http_port
                        .unwrap_or(nyanpasu_openwrt::bootstrap::DEFAULT_OPENWRT_HTTP_PORT),
                    lan_networks,
                    scripts_enabled,
                },
            )
            .context("seed OpenWrt application config")?;
            tracing::info!(?outcome, "OpenWrt cold-boot application config seeded");
        }
        Ok(())
    })
    .await
    .map_err(|error| match error.try_into_panic() {
        Ok(payload) => std::panic::resume_unwind(payload),
        Err(error) => anyhow::Error::from(error),
    })??;
    let install_dir = executable.parent().context("locate executable parent")?;
    let service_binary = nyanpasu_os::service::service_binary(install_dir);
    let adapters = elevation_adapters(
        &paths,
        service_binary.clone(),
        #[cfg(test)]
        None,
    );
    let service_ipc = nyanpasu_ipc::client::Client::new(nyanpasu_ipc::SERVICE_PLACEHOLDER)
        .context("build service IPC client")?;
    let control = nyanpasu_core::actor_v2::local_host::build(
        &paths,
        &service_binary,
        Arc::new(nyanpasu_utils::process::AtomicStopStrategy::new(
            Default::default(),
        )),
        nyanpasu_core::actor_v2::local_host::CoreLifetime::BoundToHost,
    )
    .await
    .context("build core host")?;
    let activity = nyanpasu_core::client::activity::ActivityLogClient::spawn(
        nyanpasu_core::client::activity::ActivityArgs {
            shutdown: owners.shutdown.child_token(),
            events: Some(Arc::new(nyanpasu_rpc::events::BusActivityEventSink::new(
                events.clone(),
            ))),
            notifications: None,
            notifications_enabled: true,
        },
        &owners.tasks,
    )
    .await
    .context("spawn activity log")?;
    let core = CoreClient::spawn_observed(
        Arc::new(LocalEndpoint::new(control)),
        Arc::new(activity.reporter(nyanpasu_core::client::activity::Producer::Core)),
    )
    .await
    .context("spawn core actor")?;
    owners.core = Some(core.clone());
    let service = ServiceClient::spawn_observed(
        adapters.service,
        Arc::new(
            nyanpasu_core::actor_v2::service_endpoint_factory::IpcServiceEndpointFactory::new(
                service_ipc.clone(),
            ),
        ),
        3,
        service_management,
        paths.app_config_dir().as_std_path().to_owned(),
        Arc::new(activity.reporter(nyanpasu_core::client::activity::Producer::Service)),
    )
    .await
    .context("spawn service actor")?;
    service.drain_on_shutdown(&owners.tasks, owners.shutdown.child_token());
    let jobs = nyanpasu_core::client::jobs::start(
        paths.jobs_path().into_std_path_buf(),
        jobs_capture,
        owners.shutdown.child_token(),
        &owners.tasks,
    )
    .await
    .context("start jobs")?;
    // An Android build has no OS proxy to own, whatever the profile asks for.
    let enable_os_proxy = enable_os_proxy && cfg!(not(target_os = "android"));
    #[cfg(target_os = "android")]
    let (os_proxy, system_proxy): (
        Option<Arc<dyn nyanpasu_contracts::system_proxy::OsProxyPort>>,
        Option<SystemProxyClient>,
    ) = (None, None);
    #[cfg(not(target_os = "android"))]
    let (os_proxy, system_proxy): (
        Option<Arc<dyn nyanpasu_contracts::system_proxy::OsProxyPort>>,
        Option<SystemProxyClient>,
    ) = if enable_os_proxy {
        let os_proxy: Arc<dyn nyanpasu_contracts::system_proxy::OsProxyPort> =
            Arc::new(SysproxyOsProxy);
        let auto_launch = AutoLaunchBackend::new(AutoLaunchConfig::resolve(&executable, None)?)?;
        let pac = HttpPacBackend::new(paths.cache_dir().join("pac.js"))?;
        let system_proxy = SystemProxyClient::spawn(
            SystemProxyArgs {
                os: os_proxy.clone(),
                auto_launch: Arc::new(auto_launch),
                pac: Arc::new(pac),
                schedule_guard_ticks: true,
                activity: Some(activity.reporter(nyanpasu_core::client::activity::Producer::Guard)),
                shutdown: owners.shutdown.child_token(),
            },
            &owners.tasks,
        )
        .await
        .context("spawn system proxy owner")?;
        (Some(os_proxy), Some(system_proxy))
    } else {
        (None, None)
    };
    let effects = Arc::new(ApplicationEffectExecutor::new(system_proxy, logger, None));
    let http_routes = Arc::new(nyanpasu_rpc::http::routes::RpcHttpRoutes::default());
    let http_authenticator = Arc::new(nyanpasu_rpc::http::auth::RpcHttpAuthenticator::default());
    let http_tls = Arc::new(nyanpasu_rpc::http::tls::RpcHttpTls::default());
    let runtime_paths = RuntimePaths::from_resolver(&paths);
    let storage_paths = paths.clone();
    let host_runtime_paths = runtime_paths.clone();
    let executable_for_scripts = executable.clone();
    let host_http_routes = http_routes.clone();
    let host_http_authenticator = http_authenticator.clone();
    let host_http_tls = http_tls.clone();
    let (storage, script_storage, host_adapters, logging, traffic_store) =
        tokio::task::spawn_blocking(move || {
            let storage = Storage::try_new(storage_paths.storage_path().as_std_path())
                .context("open storage")?;
            let script_storage = Arc::new(
                nyanpasu_core::script_storage::ScriptStorage::try_new(
                    storage_paths.script_storage_path().as_std_path(),
                )
                .context("open script storage")?,
            );
            let host = host_adapters(
                &storage_paths,
                &host_runtime_paths,
                bundle_metadata,
                Some(script_storage.clone()),
                executable_for_scripts,
                frontend,
                host_http_routes,
                host_http_authenticator,
                host_http_tls,
                allow_external_profiles,
                outbound_policy,
                host_profile,
                scripts_enabled,
                enable_http_server,
            );
            let logging = logging(&storage_paths, service_ipc);
            let traffic = open_traffic_store(&storage_paths, &traffic_db);
            Ok::<_, anyhow::Error>((storage, script_storage, host, logging, traffic))
        })
        .await
        .map_err(|error| match error.try_into_panic() {
            Ok(payload) => std::panic::resume_unwind(payload),
            Err(error) => anyhow::Error::from(error),
        })??;
    // A router's packages own `/usr/bin`, and its unprivileged service cannot write there.
    let unbundled = host_profile == HostProfile::OpenWrt;
    let destination = if unbundled {
        paths.app_data_dir().as_std_path().to_owned()
    } else {
        install_dir.to_owned()
    };
    let updater_paths = paths.clone();
    let secret_store = nyanpasu_os::remote_auth::FsSecretStore::new(
        paths.remote_access_secrets_path().into_std_path_buf(),
        nyanpasu_core::client::MAX_SECRET_RECORD_BYTES,
    );
    let mut remote_auth = if host_profile == HostProfile::OpenWrt {
        let announced = announced_host.clone();
        nyanpasu_core::client::RemoteAccessAuthPorts::new(
            nyanpasu_os::remote_auth::OsAuthClock::new(),
            nyanpasu_os::remote_auth::OsEntropySource,
            secret_store,
            nyanpasu_os::remote_auth::DynamicDnsCertificateGenerator::new(Arc::new(move || {
                nyanpasu_openwrt::san::collect_openwrt_dns_names(announced.as_deref())
            })),
        )
    } else {
        nyanpasu_core::client::RemoteAccessAuthPorts::new(
            nyanpasu_os::remote_auth::OsAuthClock::new(),
            nyanpasu_os::remote_auth::OsEntropySource,
            secret_store,
            nyanpasu_os::remote_auth::RcgenCertificateGenerator,
        )
    };
    if host_profile == HostProfile::OpenWrt {
        remote_auth.policy =
            nyanpasu_openwrt::runtime_policy::openwrt_remote_auth_policy(min_tls_clock_unix_ms);
    } else {
        remote_auth.policy.min_tls_clock_unix_ms = min_tls_clock_unix_ms;
    }
    let client =
        NyanpasuClient::try_new(ClientSetupArgs {
            activity,
            bundle_metadata,
            host_adapters,
            updater_backend_factory: Arc::new(move |ports| {
                let backend = nyanpasu_updater::HttpUpdaterBackend::new(
                    destination.clone(),
                    updater_paths.clone(),
                    ports,
                    bundle_metadata,
                );
                Ok(Arc::new(if unbundled {
                    backend.unbundled()
                } else {
                    backend
                }))
            }),
            jobs,
            logging,
            paths: paths.clone(),
            storage: Arc::new(storage.clone()),
            script_storage: Some(script_storage),
            runtime_paths,
            remote_auth,
            ui_sink: Arc::new(nyanpasu_rpc::events::BusUiEventSink::new(events.clone())),
            app_update_backend_factory: None,
            app_update_event_sink: None,
            core_v2: core,
            service,
            system_dns: adapters.dns,
            direct_egress: Arc::new(
                nyanpasu_net::direct_egress::NetworkDirectEgressProbe::default(),
            ),
            node_entry_resolver: Arc::new(
                nyanpasu_net::node_probe::NetworkNodeEntryResolver::default(),
            ),
            geo_index: Arc::new(nyanpasu_core::geo::FsCountryIndexSource::new(
                paths.geodata_dir().into_std_path_buf(),
                paths.cache_dir().join("geodata").into_std_path_buf(),
            )),
            os_proxy,
            binary_installer: adapters.installer,
            core_versions: Arc::new(nyanpasu_os::core_version::ProcessCoreVersionReader::new(
                Arc::new(InstalledCores(paths.clone())),
            )),
            effects,
            window: None,
            accelerators: None,
            traffic_store,
            sync_adapters: None,
            shutdown: owners.shutdown.clone(),
            tasks: owners.tasks.clone(),
        })
        .await
        .context("build application client")?;
    let mut capabilities = shell_capabilities;
    if enable_http_server {
        capabilities.push(nyanpasu_rpc_protocol::ShellCapability::HttpServer);
    }
    if enable_os_proxy {
        capabilities.push(nyanpasu_rpc_protocol::ShellCapability::OsIntegration);
    }
    let rpc = UnifiedRpc::new(
        RpcDependencies {
            icon_files: None,
            core_directory: None,
            service_prompt: None,
            accent_color: None,
            host_environment: nyanpasu_rpc::ports::HostEnvironment {
                is_appimage: bundle_metadata.is_appimage,
            },
            client: client.clone(),
            storage: storage.clone(),
            paths,
            events: events.clone(),
            audit: RpcAudit::new(Arc::new(nyanpasu_rpc::audit::TracingRpcAuditSink)),
        },
        server_info,
        &capabilities,
    )
    .context("build RPC registry")?
    .with_transport_policy(transport_policy);
    http_authenticator
        .install(Arc::new(
            nyanpasu_rpc::http::auth::NyanpasuClientHttpAuthenticator::new(&client),
        ))
        .context("install HTTP authenticator")?;
    http_tls
        .install(Arc::new(
            nyanpasu_rpc::http::tls::NyanpasuClientHttpTls::new(&client),
        ))
        .context("install HTTP TLS identity source")?;
    http_routes
        .install(&rpc)
        .context("install HTTP RPC routes")?;
    Ok(Server {
        client,
        rpc,
        storage,
        events,
    })
}

#[cfg(not(target_os = "android"))]
fn system_proxy_source() -> Arc<dyn SystemProxySource> {
    Arc::new(nyanpasu_os::system_proxy_source::OsSystemProxySource)
}

#[cfg(target_os = "android")]
fn system_proxy_source() -> Arc<dyn SystemProxySource> {
    /// Android has no OS proxy setting for the core process to follow.
    struct NoSystemProxy;

    impl SystemProxySource for NoSystemProxy {
        fn system_proxy(&self) -> anyhow::Result<Option<String>> {
            Ok(None)
        }
    }

    Arc::new(NoSystemProxy)
}

/// The cores the runtime starts, found the same way.
struct InstalledCores(PathResolver);

impl nyanpasu_contracts::core_version::CoreBinarySource for InstalledCores {
    fn core_binary(
        &self,
        core: nyanpasu_config::application::ClashCore,
    ) -> Result<PathBuf, nyanpasu_contracts::core_version::CoreVersionError> {
        let core_type: nyanpasu_utils::core::CoreType = (&core).into();
        let path = self
            .0
            .find_binary_path(core_type.get_executable_name())
            .map_err(anyhow::Error::from);
        snafu::ResultExt::context(
            path,
            nyanpasu_contracts::core_version::RunCoreVersionSnafu { core },
        )
        .map(Into::into)
    }
}

/// Script runner used when script execution is disabled by host policy (for example OpenWrt
/// default without `--scripts-enabled`). Profiles without script steps still build normally.
struct DisabledScriptRunner;

impl nyanpasu_config::runtime::executor::ScriptRunner for DisabledScriptRunner {
    fn run(
        &self,
        runtime: nyanpasu_config::profile::ScriptRuntime,
        _source: &str,
        _config: &nyanpasu_config::runtime::value::ConfigValue,
        _context: &nyanpasu_config::runtime::executor::ScriptExecutionContext,
        _logs: &mut Vec<nyanpasu_config::runtime::executor::StepLogEntry>,
    ) -> Result<
        nyanpasu_config::runtime::value::ConfigValue,
        nyanpasu_config::runtime::executor::PortError,
    > {
        Err(Box::new(
            nyanpasu_config::runtime::executor::ScriptExecutionError::StartEngine {
                runtime,
                operation: nyanpasu_config::runtime::executor::ScriptOperation::Transform,
            },
        ))
    }

    fn eval_item_predicate(
        &self,
        _expr: &str,
        _item: &nyanpasu_config::runtime::value::ConfigValue,
    ) -> Result<bool, nyanpasu_config::runtime::executor::PortError> {
        Err(Box::new(
            nyanpasu_config::runtime::executor::ScriptExecutionError::StartEngine {
                runtime: nyanpasu_config::profile::ScriptRuntime::Lua,
                operation: nyanpasu_config::runtime::executor::ScriptOperation::ItemPredicate,
            },
        ))
    }

    fn eval_item_expr(
        &self,
        _expr: &str,
        _item: &nyanpasu_config::runtime::value::ConfigValue,
    ) -> Result<
        nyanpasu_config::runtime::value::ConfigValue,
        nyanpasu_config::runtime::executor::PortError,
    > {
        Err(Box::new(
            nyanpasu_config::runtime::executor::ScriptExecutionError::StartEngine {
                runtime: nyanpasu_config::profile::ScriptRuntime::Lua,
                operation: nyanpasu_config::runtime::executor::ScriptOperation::ItemExpression,
            },
        ))
    }
}

#[allow(clippy::too_many_arguments)]
fn host_adapters(
    paths: &PathResolver,
    runtime_paths: &RuntimePaths,
    metadata: BundleMetadata,
    script_storage: Option<Arc<dyn nyanpasu_config::script_storage::ScriptStoragePort>>,
    executable: PathBuf,
    frontend: Option<nyanpasu_rpc::http::Frontend>,
    http_routes: Arc<nyanpasu_rpc::http::routes::RpcHttpRoutes>,
    http_authenticator: Arc<nyanpasu_rpc::http::auth::RpcHttpAuthenticator>,
    http_tls: Arc<nyanpasu_rpc::http::tls::RpcHttpTls>,
    allow_external_profiles: bool,
    outbound_policy: OutboundPolicy,
    host_profile: HostProfile,
    scripts_enabled: bool,
    enable_http_server: bool,
) -> ClientHostAdapters {
    let network = Arc::new(
        ReqwestNetworkAdapter::new(metadata, system_proxy_source())
            .with_outbound_policy(outbound_policy),
    );
    let dirs = nyanpasu_scripts::ScriptDirs::new(
        paths.scripts_dir().into_std_path_buf(),
        paths.cache_dir().into_std_path_buf(),
    );
    let runtime = tokio::runtime::Handle::current();
    let profile_paths = paths.clone();
    let spec_paths = paths.clone();
    let headers = if host_profile == HostProfile::OpenWrt {
        let device = nyanpasu_openwrt::device_identity::resolve_device_identity(
            paths.app_config_dir().as_std_path(),
        );
        DeviceHeaders {
            hwid: device.hwid,
            device_os: device_headers::sanitize_for_header(&device.device_os),
            os_version: device_headers::sanitize_for_header(&device.os_version),
            device_model: device_headers::sanitize_for_header(&device.device_model),
        }
    } else {
        let device = if host_profile == HostProfile::Android {
            nyanpasu_os::device_identity::persisted_device_info(
                paths.app_config_dir().as_std_path(),
            )
            .unwrap_or_else(|error| {
                tracing::warn!(%error, "device id unavailable; using the shared fallback");
                nyanpasu_os::device_identity::get_device_info()
            })
        } else {
            nyanpasu_os::device_identity::get_device_info()
        };
        DeviceHeaders {
            hwid: device.hwid,
            device_os: device_headers::sanitize_for_header(&device.device_os),
            os_version: device_headers::sanitize_for_header(&device.os_version),
            device_model: device_headers::sanitize_for_header(&device.device_model),
        }
    };
    let final_artifact_policy = if host_profile == HostProfile::OpenWrt {
        nyanpasu_openwrt::runtime_policy::openwrt_final_artifact_policy()
    } else {
        nyanpasu_config::runtime::policy::FinalArtifactPolicy::default()
    };
    let script_runner_factory: Arc<nyanpasu_core::client::reconciler::ports::ScriptRunnerFactory> =
        if scripts_enabled {
            Arc::new(move || {
                let source =
                    crate::script_extensions::HttpSource::new(dirs.cache.clone(), runtime.clone())?;
                let mut extensions = crate::script_extensions::ServerScriptExtensions::new(
                    Arc::new(source),
                    script_storage.clone(),
                );
                if executable.file_name().and_then(|n| n.to_str()) == Some("nyanpasu-server") {
                    extensions = extensions.with_js_subprocess_helper(
                        nyanpasu_scripts::extensions::JsSubprocessHelper {
                            executable: executable.clone(),
                            args: vec!["--internal-js-sandbox".into()],
                        },
                    );
                }
                Ok(Box::new(nyanpasu_scripts::EnhanceScriptRunner::new(
                    dirs.clone(),
                    Arc::new(extensions),
                )?))
            })
        } else {
            Arc::new(|| Ok(Box::new(DisabledScriptRunner)))
        };
    ClientHostAdapters {
        icon_fetcher: network.clone(),
        network_diagnostics: network,
        http_server: if enable_http_server {
            Some(Arc::new(move || {
                let (frontend, routes, authenticator, tls) = (
                    frontend.clone(),
                    http_routes.clone(),
                    http_authenticator.clone(),
                    http_tls.clone(),
                );
                Box::pin(async move {
                    let server = nyanpasu_rpc::http::HttpServerClient::spawn_with_tls(
                        frontend,
                        routes,
                        authenticator,
                        Some(tls),
                    )
                    .await?;
                    Ok(Arc::new(server) as Arc<dyn HttpServerControl>)
                })
            }))
        } else {
            None
        },
        local_socket: None,
        network_environment: None,
        local_networks: Arc::new(nyanpasu_os::local_networks::IfAddrsLocalNetworks),
        outbound_policy,
        allow_external_profiles,
        changelog_http: Arc::new(move |ports| {
            Arc::new(nyanpasu_net::changelog_http::ReqwestChangelogHttp::new(
                ports,
                metadata,
                system_proxy_source(),
            ))
        }),
        runtime_build: Arc::new(
            nyanpasu_core::client::runtime_build::RuntimeBuildService::new(
                Arc::new(FsProfileContentSource::new(
                    paths.app_profiles_dir().into_std_path_buf(),
                )),
                Arc::new(move |core| {
                    nyanpasu_core::actor_v2::local_host::core_spec(core, &spec_paths)
                }),
                runtime_paths.clone(),
                script_runner_factory,
            )
            .with_final_artifact_policy(final_artifact_policy),
        ),
        rule_provider_files: Arc::new(
            nyanpasu_profile_io::rule_provider_fs::FsRuleProviderFileReader::new(paths.clone()),
        ),
        profile_files: Arc::new(move |ports| {
            let files = Arc::new(ProfileFileService::new(profile_paths.clone()));
            ProfileFilePorts {
                fs: files.clone(),
                materialization: files,
                fetcher: Arc::new(
                    SubscriptionHttpFetcher::new(
                        ports,
                        metadata,
                        system_proxy_source(),
                        headers.clone(),
                    )
                    .with_outbound_policy(outbound_policy),
                ),
            }
        }),
    }
}

fn logging(
    paths: &PathResolver,
    service: nyanpasu_ipc::client::Client,
) -> nyanpasu_core::client::logs::LoggingSetup {
    nyanpasu_core::client::logs::LoggingSetup {
        core: match nyanpasu_core::logs::RedbCoreLogStore::open(
            paths.app_logs_dir().join("core").into_std_path_buf(),
        ) {
            Ok(store) => Box::new(store),
            Err(error) => {
                tracing::warn!(%error, "core log storage unavailable");
                Box::new(nyanpasu_observers::logs::UnavailableCoreLogStore(format!(
                    "{error:#}"
                )))
            }
        },
        files: Arc::new(nyanpasu_logging::FsLogFiles::new(
            paths.app_logs_dir().into_std_path_buf(),
            "nyanpasu-server".into(),
        )),
        clock: Arc::new(nyanpasu_logging::MonotonicClock::default()),
        service: Arc::new(nyanpasu_core::client::logs::IpcServiceLogs::new(service)),
        frontend: Arc::new(nyanpasu_core::client::frontend_events::TracingFrontendLogSink),
    }
}

fn open_traffic_store(
    paths: &PathResolver,
    mode: &TrafficDbMode,
) -> Option<Arc<dyn nyanpasu_observers::traffic::TrafficOwnerFactory>> {
    let dir = match mode {
        TrafficDbMode::Off => return None,
        TrafficDbMode::Memory => {
            return Some(Arc::new(TrafficMemoryStorage::new()));
        }
        TrafficDbMode::File => paths.traffic_dir().into_std_path_buf(),
        TrafficDbMode::Path(dir) => dir.clone(),
    };
    let open = || -> anyhow::Result<TrafficFileStorage> {
        std::fs::create_dir_all(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
        }
        #[cfg(windows)]
        nyanpasu_utils::io::atomic_fs::harden_windows_directory_acl(&dir)?;
        Ok(TrafficFileStorage::new(
            dir.join("traffic.tsdb"),
            nyanpasu_tsdb::Profile::desktop().backend_cache,
        ))
    };
    match open() {
        Ok(store) => Some(Arc::new(store)),
        Err(error) => {
            tracing::error!(%error, "traffic recording disabled");
            None
        }
    }
}
