//! Setup logic for the app
use nyanpasu_observers::{logs::UnavailableCoreLogStore, traffic::TrafficOwnerFactory};
use nyanpasu_owner_support::shutdown::track_until_shutdown;
use nyanpasu_rpc_protocol::ShellCapability;
use nyanpasu_runtime_values::hotkey::HotkeyAction;

use nyanpasu_contracts::bundle_metadata::BundleMetadata;
use nyanpasu_net::{
    device_headers::{self, DeviceHeaders},
    direct_egress::NetworkDirectEgressProbe,
    node_probe::NetworkNodeEntryResolver,
    subscription_http::SubscriptionHttpFetcher,
};
use nyanpasu_os::{
    autostart::{AutoLaunchBackend, AutoLaunchConfig},
    pac::HttpPacBackend,
    system_proxy::SysproxyOsProxy,
};
use nyanpasu_paths::PathResolver;
use nyanpasu_profile_io::{content_source::FsProfileContentSource, fs_service::ProfileFileService};
use std::sync::Arc;
#[cfg(feature = "script-javascript")]
use std::time::{Duration, SystemTime};

#[cfg(feature = "script-javascript")]
use crate::adapters::script_extensions::http::CachedHttpModuleSource;
use crate::{
    adapters::{
        hotkey::{
            ChannelActionSink, PlatformAcceleratorValidator, TauriShortcutRegistrar,
            TauriWindowControl,
        },
        hotkey_toast::HotkeyToasts,
        main_thread::TauriMainThread,
        rpc_host::DesktopAccentColor,
        script_extensions::DesktopScriptExtensions,
        shell_ui::{ClientTrayMenuCommands, ClientTrayMenuSource, ProcessShellUiHost},
        ui_effects::adapters::{
            RustI18nLocaleSink, TauriTrayRefresher, TauriWidgetController, TracingLoggerRefresher,
        },
        widget_commands::ClientWidgetCommands,
    },
    desktop::{
        effects::{ports::LocaleSink, presentation::PresentationEffectExecutor},
        hotkey::{HotkeyArgs, HotkeyClient},
        main_thread::MainThreadExecutor,
        shell_ui::{ShellUiArgs, ShellUiClient},
    },
    utils::init::logging::ReloadSignal,
};
use nyanpasu_contracts::system_proxy::OsProxyPort;
use nyanpasu_core::{
    client::{
        ClientSetupArgs, NyanpasuClient, RuntimePaths, UiEventSink,
        effects::executor::ApplicationEffectExecutor,
        host_adapters::{ClientHostAdapters, ProfileFilePorts},
        http_server::HttpServerControl,
        local_socket::LocalSocketControl,
        system_proxy::{SystemProxyArgs, SystemProxyClient},
    },
    storage::RedbHotkeyStoreOpener,
    traffic::TrafficFileStorage,
};
use nyanpasu_tsdb::Profile;
use snafu::ResultExt as _;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

const RESTART_BUDGET: u8 = 3;

mod local_rpc;

#[cfg(test)]
#[path = "setup_tests.rs"]
mod tests;

/// The composition root retains these owners even when construction stops early.
#[derive(Clone, Default)]
pub(crate) struct StartupOwners {
    shutdown: CancellationToken,
    tasks: TaskTracker,
    core: Option<nyanpasu_core::actor_v2::CoreClient>,
}

impl StartupOwners {
    pub(crate) fn request_shutdown(&self) {
        self.shutdown.cancel();
        self.tasks.close();
    }

    pub(crate) async fn wait_shutdown(&self) {
        self.tasks.wait().await;
        if let Some(core) = &self.core {
            core.finish_shutdown().await;
        }
    }
}

/// Keeps the error out of Tauri's panic-producing setup boundary. The failure
/// handler shows the dialog and hands ownership to the event-loop exit path.
pub(crate) fn run_setup(
    mut owners: StartupOwners,
    setup: impl FnOnce(&mut StartupOwners) -> Result<(), crate::startup_failure::StartupFailure>,
    host: &impl StartupFailureHost,
) -> Result<(), Box<dyn std::error::Error>> {
    if let Err(failure) = setup(&mut owners) {
        tracing::error!(error = %failure.detail, path = ?failure.path, kind = ?failure.kind, "application startup failed");
        host.show(failure);
        host.retain(owners);
        host.exit(1);
    }
    Ok(())
}

/// Presentation and event-loop ownership transfer at the setup boundary.
pub(crate) trait StartupFailureHost {
    fn show(&self, failure: crate::startup_failure::StartupFailure);
    fn retain(&self, owners: StartupOwners);
    fn exit(&self, code: i32);
}

pub(crate) struct TauriStartupFailureHost {
    pub handle: tauri::AppHandle,
    pub paths: PathResolver,
}

impl StartupFailureHost for TauriStartupFailureHost {
    fn show(&self, failure: crate::startup_failure::StartupFailure) {
        use tauri::Manager as _;
        if let Some(logging) = self
            .handle
            .try_state::<crate::utils::init::logging::LoggingShutdown>()
        {
            logging.record_startup_failure(failure.detail.clone());
        }
        crate::startup_failure::show(&crate::startup_failure::Report::new(failure, &self.paths));
    }

    fn retain(&self, owners: StartupOwners) {
        use tauri::Manager as _;
        self.handle.manage(owners);
    }

    fn exit(&self, code: i32) {
        self.handle.exit(code);
    }
}

#[derive(Debug, snafu::Snafu)]
pub(crate) enum Error {
    #[snafu(display("failed to prepare migrations"))]
    PrepareMigrations {
        source: nyanpasu_migration::runner::Error,
    },
    #[snafu(display("failed to run migrations"))]
    RunMigrations {
        source: nyanpasu_migration::runner::Error,
    },
    #[snafu(display("failed to build service ipc"))]
    BuildServiceIpc {
        source: nyanpasu_ipc::client::ClientError,
    },
    #[snafu(display("failed to locate install directory"))]
    LocateInstallDirectory {
        source: nyanpasu_paths::InstallDirError,
    },
    #[snafu(display("failed to build core host"))]
    BuildCoreHost {
        source: nyanpasu_core::actor_v2::local_host::Error,
    },
    #[snafu(display("failed to spawn activity log"))]
    SpawnActivity { source: ractor::SpawnErr },
    #[snafu(display("failed to spawn core actor"))]
    SpawnCoreActor { source: ractor::SpawnErr },
    #[snafu(display("failed to spawn service actor"))]
    SpawnServiceActor { source: ractor::SpawnErr },
    #[snafu(display("failed to start jobs"))]
    StartJobs {
        source: nyanpasu_core::client::jobs::Error,
    },
    #[snafu(display("failed to build auto launch"))]
    BuildAutoLaunch {
        source: nyanpasu_contracts::system_proxy::AutoLaunchError,
    },
    #[snafu(display("failed to build pac"))]
    BuildPac {
        source: nyanpasu_contracts::system_proxy::PacError,
    },
    #[snafu(display("failed to spawn system proxy"))]
    SpawnSystemProxy {
        source: nyanpasu_core::client::system_proxy::Error,
    },
    #[snafu(display("failed to spawn hotkeys"))]
    SpawnHotkeys {
        source: crate::desktop::hotkey::Error,
    },
    #[snafu(display("failed to open storage"))]
    OpenStorage {
        source: nyanpasu_core::storage::StorageOperationError,
    },
    #[snafu(display("failed to open script storage"))]
    OpenScriptStorage {
        source: nyanpasu_core::script_storage::ScriptStorageOpenError,
    },
    #[snafu(display("failed to build client"))]
    BuildClient {
        source: nyanpasu_core::client::SetupError,
    },
    #[snafu(display("failed to spawn shell UI"))]
    SpawnShellUi {
        source: crate::desktop::shell_ui::Error,
    },
    #[snafu(display("failed to register the unified RPC"))]
    RegisterRpc { source: UnifiedRpcError },
    #[snafu(display("failed to install widget"))]
    InstallWidget {
        source: crate::adapters::ui_effects::adapters::InstallError,
    },
}

/// Bound to `tauri::Wry` rather than generic over the runtime: the window
/// helpers the hotkey adapter drives are themselves written against the
/// concrete handle, and this is the only runtime the app is ever built with.
#[tracing::instrument(skip_all)]
pub fn setup<M: tauri::Manager<tauri::Wry>>(
    app: &M,
    bundle_metadata: BundleMetadata,
    logger_reload: std::sync::mpsc::Sender<ReloadSignal>,
    jobs_capture: nyanpasu_jobs::LogCapture,
    paths: PathResolver,
    owners: &mut StartupOwners,
) -> Result<(), Error> {
    let app_handle = app.app_handle().clone();
    let rpc_events = nyanpasu_rpc::events::EventBus::new_with_native(Arc::new(
        crate::adapters::event_delivery::TauriEventDelivery::new(app_handle.clone()),
    ));
    app.manage(rpc_events.clone());
    // Shared with the panic hook, which takes the main thread's work over
    // once the event loop is gone.
    let main_thread_handoff = Arc::new(crate::desktop::main_thread::MainThreadHandoff::default());
    app.manage(main_thread_handoff.clone());
    let main_thread: Arc<dyn MainThreadExecutor> = Arc::new(TauriMainThread::new(
        app_handle.clone(),
        main_thread_handoff,
    ));
    // The root of the shutdown. Created here rather than in the client: the
    // system proxy, hotkey and widget owners are built outside it.
    let shutdown = owners.shutdown.clone();
    let tasks = owners.tasks.clone();
    let notifications = Arc::new(
        tauri::async_runtime::block_on(
            nyanpasu_core::client::activity::policy::NotificationClient::spawn(
                Arc::new(crate::adapters::os_notification::TauriOsNotification {
                    app: app_handle.clone(),
                    executor: main_thread.clone(),
                    portable: bundle_metadata.is_portable,
                    shutdown: shutdown.clone(),
                }),
                shutdown.child_token(),
                &tasks,
            ),
        )
        .context(SpawnActivitySnafu)?,
    );
    let activity =
        tauri::async_runtime::block_on(nyanpasu_core::client::activity::ActivityLogClient::spawn(
            nyanpasu_core::client::activity::ActivityArgs {
                shutdown: shutdown.child_token(),
                events: Some(Arc::new(nyanpasu_rpc::events::BusActivityEventSink::new(
                    rpc_events.clone(),
                ))),
                notifications: Some(notifications.clone()),
                notifications_enabled: true,
            },
            &tasks,
        ))
        .context(SpawnActivitySnafu)?;
    let stop_strategy = Arc::new(nyanpasu_utils::process::AtomicStopStrategy::new(
        nyanpasu_utils::process::StopStrategy::default(),
    ));
    #[cfg(target_os = "windows")]
    {
        let shutdown_handle = app_handle.clone();
        let stop_strategy = Arc::clone(&stop_strategy);
        if let Err(error) = super::shutdown_hook::setup_shutdown_hook(move |trigger| {
            use tauri::Manager as _;

            trigger.request_exit(
                &stop_strategy,
                || {
                    shutdown_handle
                        .state::<crate::utils::exit::ExitBoundary>()
                        .mark_session_end()
                },
                || shutdown_handle.exit(0),
            );
        }) {
            tracing::warn!(error = %snafu::Report::from_error(&error), "shutdown hook unavailable; continuing without it");
        }
    }

    // Only Tauri knows where the bundle is. Resources are copied best-effort,
    // so a bundle that cannot be located does not stop the app.
    let resources_dir = crate::utils::init::bundled_resources_dir(app)
        .inspect_err(|error| tracing::error!(%error, "failed to locate the bundled resources"))
        .ok();
    let mut migrations = nyanpasu_migration::Runner::with_paths(
        paths.clone(),
        bundle_metadata,
        false,
        Arc::new(RedbHotkeyStoreOpener),
    )
    .context(PrepareMigrationsSnafu)?;
    migrations.run_pending().context(RunMigrationsSnafu)?;
    crate::log_err!(crate::utils::init::init_resources(
        paths.app_data_dir().as_std_path(),
        resources_dir.as_deref()
    ));
    // For the desktop commands that need a path.
    app.manage(paths.clone());
    let runtime_paths = RuntimePaths::from_resolver(&paths);
    // TODO(ipc-timeout): nyanpasu_ipc::Client sets no request timeout. Remove the
    // outer call deadlines in core/actor_v2 once the upstream client sets one.
    let service_ipc = nyanpasu_ipc::client::Client::new(nyanpasu_ipc::SERVICE_PLACEHOLDER)
        .context(BuildServiceIpcSnafu)?;
    let elevation_consent: Arc<dyn nyanpasu_contracts::elevation::ElevationConsent> =
        Arc::new(crate::adapters::elevation::InteractiveElevationConsent);
    let service_binary = nyanpasu_os::service::service_binary(
        paths
            .app_install_dir()
            .context(LocateInstallDirectorySnafu)?
            .as_std_path(),
    );
    let span = tracing::info_span!("spawn_core_actors").entered();
    let (core_v2, service, jobs) = tauri::async_runtime::block_on(async {
        let control = nyanpasu_core::actor_v2::local_host::build(
            &paths,
            &service_binary,
            stop_strategy,
            nyanpasu_core::actor_v2::local_host::CoreLifetime::Independent,
        )
        .await
        .context(BuildCoreHostSnafu)?;
        let local: nyanpasu_core::actor_v2::endpoint::EndpointHandle = Arc::new(
            nyanpasu_core::actor_v2::endpoint::LocalEndpoint::new(control),
        );
        let adapter = Arc::new(nyanpasu_os::service::OsServiceProcessControl::new(
            service_binary,
            paths.clone(),
            elevation_consent.clone(),
        ));
        start_runtime_owners(
            &activity,
            owners,
            local,
            adapter,
            Arc::new(
                nyanpasu_core::actor_v2::service_endpoint_factory::IpcServiceEndpointFactory::new(
                    service_ipc.clone(),
                ),
            ),
            &paths,
            jobs_capture,
        )
        .await
    })?;
    drop(span);
    // The sink end of the hotkey channel goes into the actor; the receiving end
    // is pumped into the facade once the client exists. See `hotkey_action_pump`.
    let (hotkey_tx, hotkey_rx) = tokio::sync::mpsc::unbounded_channel();
    // One instance behind both the system proxy actor and the client's own
    // read of the OS settings.
    let os_proxy: Arc<dyn OsProxyPort> = Arc::new(SysproxyOsProxy);
    let span = tracing::info_span!("spawn_effect_owners").entered();
    // One reader, so a new window can be handed what the last read found.
    let accent_color = Arc::new(DesktopAccentColor::default());
    let (effects, widget_controller) = build_application_effects(
        activity.reporter(nyanpasu_core::client::activity::Producer::Guard),
        &app_handle,
        main_thread.clone(),
        os_proxy.clone(),
        &paths,
        accent_color.clone(),
        hotkey_tx,
        logger_reload,
        &shutdown,
        &tasks,
    )?;
    drop(span);
    let traffic_store = open_traffic_store(&paths);
    let http_routes = Arc::new(nyanpasu_rpc::http::routes::RpcHttpRoutes::default());
    app.manage(http_routes.clone());
    let local_routes = Arc::new(nyanpasu_rpc::local::control::RpcLocalRoutes::default());
    app.manage(local_routes.clone());
    let http_authenticator = Arc::new(nyanpasu_rpc::http::auth::RpcHttpAuthenticator::default());
    app.manage(http_authenticator.clone());
    let http_tls = Arc::new(nyanpasu_rpc::http::tls::RpcHttpTls::default());
    app.manage(http_tls.clone());
    // Opened after the in-process migrations above, which open the same file.
    let storage = nyanpasu_core::storage::Storage::try_new(paths.storage_path().as_std_path())
        .context(OpenStorageSnafu)?;
    app.manage(storage.clone());
    let script_storage = Arc::new(
        nyanpasu_core::script_storage::ScriptStorage::try_new(
            paths.script_storage_path().as_std_path(),
        )
        .context(OpenScriptStorageSnafu)?,
    );
    // The core runs with the app data dir as its home, where its geo databases live.
    let geo_index = Arc::new(nyanpasu_core::geo::FsCountryIndexSource::new(
        paths.geodata_dir().into_std_path_buf(),
        paths.cache_dir().join("geodata").into_std_path_buf(),
    ));
    let network = Arc::new(nyanpasu_net::net_adapters::ReqwestNetworkAdapter::new(
        bundle_metadata,
        Arc::new(nyanpasu_os::system_proxy_source::OsSystemProxySource),
    ));
    let span = tracing::info_span!("build_client").entered();
    let ui_sink: Arc<dyn UiEventSink> = Arc::new(nyanpasu_rpc::events::BusUiEventSink::new(
        rpc_events.clone(),
    ));
    let client = tauri::async_runtime::block_on(NyanpasuClient::try_new(ClientSetupArgs {
        activity,
        bundle_metadata,
        updater_backend_factory: {
            let paths = paths.clone();
            Arc::new(move |ports| {
                let executable = std::env::current_exe().map_err(|source| {
                    nyanpasu_updater::BackendFactoryError::LocateExecutable { source }
                })?;
                let destination = executable
                    .parent()
                    .ok_or(nyanpasu_updater::BackendFactoryError::LocateExecutableParent)?;
                Ok(Arc::new(nyanpasu_updater::HttpUpdaterBackend::new(
                    destination.to_path_buf(),
                    paths.clone(),
                    ports,
                    bundle_metadata,
                )))
            })
        },
        host_adapters: ClientHostAdapters {
            icon_fetcher: network.clone(),
            network_diagnostics: network,
            network_environment: Some(Arc::new(
                nyanpasu_os::network_environment::NetdevNetworkEnvironment::new(),
            )),
            local_networks: Arc::new(nyanpasu_os::local_networks::IfAddrsLocalNetworks),
            outbound_policy: nyanpasu_contracts::net::OutboundPolicy::Unrestricted,
            allow_external_profiles: true,
            http_server: Some({
                let frontend = Some(http_server_frontend(&app_handle));
                Arc::new(move || {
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
                })
            }),
            local_socket: Some({
                let data_directory = paths.app_data_dir().as_std_path().to_owned();
                let endpoint_override = local_rpc::endpoint_override_from_environment();
                Arc::new(move || {
                    let (data_directory, endpoint_override, routes) = (
                        data_directory.clone(),
                        endpoint_override.clone(),
                        local_routes.clone(),
                    );
                    Box::pin(async move {
                        let server = nyanpasu_rpc::local::control::LocalSocketClient::spawn(
                            data_directory,
                            endpoint_override,
                            routes,
                        )
                        .await?;
                        Ok(Arc::new(server) as Arc<dyn LocalSocketControl>)
                    })
                })
            }),
            changelog_http: Arc::new(move |ports| {
                Arc::new(nyanpasu_net::changelog_http::ReqwestChangelogHttp::new(
                    ports,
                    bundle_metadata,
                    Arc::new(nyanpasu_os::system_proxy_source::OsSystemProxySource),
                ))
            }),
            runtime_build: Arc::new(
                nyanpasu_core::client::runtime_build::RuntimeBuildService::new(
                    Arc::new(FsProfileContentSource::new(
                        paths.app_profiles_dir().into_std_path_buf(),
                    )),
                    {
                        let paths = paths.clone();
                        Arc::new(move |core| {
                            nyanpasu_core::actor_v2::local_host::core_spec(core, &paths)
                        })
                    },
                    runtime_paths.clone(),
                    {
                        #[cfg(feature = "script-javascript")]
                        let runtime = tauri::async_runtime::handle().inner().clone();
                        let dirs = nyanpasu_scripts::ScriptDirs::new(
                            paths.scripts_dir().into_std_path_buf(),
                            paths.cache_dir().into_std_path_buf(),
                        );
                        let script_storage_port: Option<
                            Arc<dyn nyanpasu_config::script_storage::ScriptStoragePort>,
                        > = Some(script_storage.clone());
                        Arc::new(move || {
                            #[cfg(feature = "script-javascript")]
                            let source = CachedHttpModuleSource::new(
                                reqwest::Client::builder()
                                    .redirect(reqwest::redirect::Policy::limited(5))
                                    .build()?,
                                dirs.cache.clone(),
                                Duration::from_secs(60 * 60 * 24 * 30),
                                Arc::new(SystemTime::now),
                                runtime.clone(),
                            );
                            #[cfg(feature = "script-javascript")]
                            let extensions = DesktopScriptExtensions::new(
                                Arc::new(source),
                                script_storage_port.clone(),
                            );
                            #[cfg(not(feature = "script-javascript"))]
                            let extensions =
                                DesktopScriptExtensions::new(script_storage_port.clone());
                            Ok(Box::new(nyanpasu_scripts::EnhanceScriptRunner::new(
                                dirs.clone(),
                                Arc::new(extensions),
                            )?))
                        })
                    },
                ),
            ),
            rule_provider_files: Arc::new(
                nyanpasu_profile_io::rule_provider_fs::FsRuleProviderFileReader::new(paths.clone()),
            ),
            profile_files: Arc::new({
                let paths = paths.clone();
                let device_info = nyanpasu_os::device_identity::get_device_info();
                let device_headers = DeviceHeaders {
                    hwid: device_info.hwid,
                    device_os: device_headers::sanitize_for_header(&device_info.device_os),
                    os_version: device_headers::sanitize_for_header(&device_info.os_version),
                    device_model: device_headers::sanitize_for_header(&device_info.device_model),
                };
                move |ports| {
                    let service = Arc::new(ProfileFileService::new(paths.clone()));
                    ProfileFilePorts {
                        fs: service.clone(),
                        fetcher: Arc::new(SubscriptionHttpFetcher::new(
                            ports,
                            bundle_metadata,
                            Arc::new(nyanpasu_os::system_proxy_source::OsSystemProxySource),
                            device_headers.clone(),
                        )),
                        materialization: service,
                    }
                }
            }),
        },
        jobs,
        logging: nyanpasu_core::client::logs::LoggingSetup {
            core: match nyanpasu_core::logs::RedbCoreLogStore::open(
                paths.app_logs_dir().join("core").into_std_path_buf(),
            ) {
                Ok(store) => Box::new(store),
                Err(error) => {
                    tracing::warn!(%error, "Core log storage unavailable");
                    Box::new(UnavailableCoreLogStore(format!("{error:#}")))
                }
            },
            files: Arc::new(nyanpasu_logging::FsLogFiles::new(
                paths.app_logs_dir().into_std_path_buf(),
                "clash-nyanpasu".into(),
            )),
            clock: Arc::new(nyanpasu_logging::MonotonicClock::default()),
            service: Arc::new(nyanpasu_core::client::logs::IpcServiceLogs::new(
                service_ipc,
            )),
            frontend: Arc::new(nyanpasu_core::client::frontend_events::TracingFrontendLogSink),
        },
        paths: paths.clone(),
        storage: Arc::new(storage.clone()),
        script_storage: Some(script_storage),
        runtime_paths: runtime_paths.clone(),
        remote_auth: nyanpasu_core::client::RemoteAccessAuthPorts::new(
            nyanpasu_os::remote_auth::OsAuthClock::new(),
            nyanpasu_os::remote_auth::OsEntropySource,
            nyanpasu_os::remote_auth::FsSecretStore::new(
                paths.remote_access_secrets_path().into_std_path_buf(),
                nyanpasu_core::client::MAX_SECRET_RECORD_BYTES,
            ),
            nyanpasu_os::remote_auth::RcgenCertificateGenerator,
        ),
        ui_sink: ui_sink.clone(),
        app_update_backend_factory: Some(Arc::new({
            let app_handle = app_handle.clone();
            move |proxy_port| {
                Arc::new(crate::adapters::app_update::TauriAppUpdateBackend::new(
                    app_handle.clone(),
                    proxy_port,
                    bundle_metadata,
                    Arc::new(nyanpasu_os::system_proxy_source::OsSystemProxySource),
                ))
            }
        })),
        app_update_event_sink: Some(Arc::new(nyanpasu_rpc::events::BusAppUpdateEventSink::new(
            rpc_events.clone(),
        ))),
        core_v2,
        service,
        system_dns: Arc::new(nyanpasu_os::system_dns::OsSystemDnsCache::new(
            elevation_consent.clone(),
        )),
        direct_egress: Arc::new(NetworkDirectEgressProbe::default()),
        node_entry_resolver: Arc::new(NetworkNodeEntryResolver::default()),
        geo_index,
        os_proxy: Some(os_proxy.clone()),
        binary_installer: Arc::new(nyanpasu_os::core_install::FsBinaryInstaller::new(
            elevation_consent,
        )),
        core_versions: Arc::new(nyanpasu_os::core_version::ProcessCoreVersionReader::new(
            Arc::new(crate::adapters::core_version::TauriCoreBinarySource),
        )),
        effects,
        window: Some(Arc::new(TauriWindowControl::new(app_handle.clone()))),
        accelerators: Some(Arc::new(PlatformAcceleratorValidator)),
        traffic_store,
        sync_adapters: Some({
            let paths = paths.clone();
            Box::new(move |ports| build_sync_adapters(&paths, bundle_metadata, ports))
        }),
        shutdown: shutdown.clone(),
        tasks: tasks.clone(),
    }))
    .context(BuildClientSnafu)?;
    drop(span);
    // The tray menu and the first window render with the process locale, so
    // the configured language replaces the system default before either exists.
    RustI18nLocaleSink.set_locale(client.app_config_snapshot().language);
    // Seeded before anything can build the tray, so the first menu is rendered
    // from the committed configuration rather than from defaults.
    app.manage(crate::core::tray::TrayState::<tauri::Wry>::new(
        client.tray_view(),
    ));
    // The normal cat follows the bar behind the tray until the shutdown.
    match crate::core::tray::watch_bar_appearance(app_handle.clone()) {
        // Held by a task that the shutdown drops, which ends the watch.
        Ok(watch) => {
            tauri::async_runtime::spawn(track_until_shutdown(&tasks, &shutdown, async move {
                let _watch = watch;
                std::future::pending::<()>().await;
            }));
        }
        Err(error) => tracing::warn!(%error, "cannot watch the tray bar appearance"),
    }
    // Before any window opens, so each one opens in the day's logo look.
    app.manage(crate::desktop::logo_easter_egg::LogoEasterEggs::default());
    // Windows take their icon when they open; the Dock icon belongs to the app.
    #[cfg(target_os = "macos")]
    crate::desktop::logo_easter_egg::apply_dock_icon(&app_handle);
    tauri::async_runtime::spawn(track_until_shutdown(
        &tasks,
        &shutdown,
        crate::desktop::logo_easter_egg::follow_days(app_handle.clone()),
    ));
    app.manage(accent_color.clone());
    // Read once before the first window asks for it.
    #[cfg(target_os = "linux")]
    {
        let accent_color = accent_color.clone();
        tauri::async_runtime::spawn(track_until_shutdown(&tasks, &shutdown, async move {
            nyanpasu_rpc::ports::AccentColorQuery::accent_color(&*accent_color).await;
        }));
    }
    // Before the window manager, so no window exists that cannot call it.
    let desktop_rpc = register_unified_rpc(app, &client, owners).context(RegisterRpcSnafu)?;
    app.manage(crate::window::WindowManager::new(
        app_handle.clone(),
        client.clone(),
        desktop_rpc,
        accent_color.clone(),
    ));
    app.manage(crate::desktop::section_windows::SectionWindows::default());
    notifications.activate();
    app.manage(crate::window::kinds::TrayMenuWindowController::default());
    // Construction takes all seven subscriptions before reconciliation, stream
    // activation or listener admission. The root owns every forwarding task.
    for forwarder in nyanpasu_rpc::forward::forwarders(&client, &storage, &rpc_events, ui_sink) {
        tauri::async_runtime::spawn(track_until_shutdown(&tasks, &shutdown, forwarder));
    }
    app.manage(crate::adapters::connection_details::ConnectionDetailSubscriptions::new());
    // The widget needs the client's connection stream and the client needs the
    // widget controller, so the controller is built empty and filled here, in
    // the one place that has both. Its desired configuration arrives with the
    // startup effect reconcile like every other effect.
    let span = tracing::info_span!("setup_widget").entered();
    let widget_manager = tauri::async_runtime::block_on(crate::widget::setup(
        Arc::new(ClientWidgetCommands::new(
            client.clone(),
            app_handle.clone(),
        )),
        client.subscribe_clash_connections(),
        shutdown.child_token(),
        &tasks,
    ));
    widget_controller
        .install(Arc::new(widget_manager))
        .context(InstallWidgetSnafu)?;
    tauri::async_runtime::spawn(track_until_shutdown(&tasks, &shutdown, async move {
        widget_controller.follow_accent().await;
    }));
    drop(span);
    // The tray opens it, and nothing builds the tray before this function ends.
    let span = tracing::info_span!("spawn_shell_ui").entered();
    let shell_ui = tauri::async_runtime::block_on(ShellUiClient::spawn(ShellUiArgs {
        host: Arc::new(ProcessShellUiHost),
        source: Arc::new(ClientTrayMenuSource::new(client.clone(), accent_color)),
        commands: Arc::new(ClientTrayMenuCommands::new(
            client.clone(),
            app_handle.clone(),
        )),
        shutdown: shutdown.child_token(),
        tasks: tasks.clone(),
    }))
    .context(SpawnShellUiSnafu)?;
    let toasts = Arc::new(HotkeyToasts::new(
        client.clone(),
        app_handle.clone(),
        shell_ui.clone(),
    ));
    app.manage(shell_ui);
    drop(span);
    tauri::async_runtime::spawn(track_until_shutdown(
        &tasks,
        &shutdown,
        hotkey_action_pump(
            hotkey_rx,
            client.clone(),
            toasts,
            tasks.clone(),
            shutdown.clone(),
        ),
    ));
    app.manage(client);

    Ok(())
}

async fn start_runtime_owners(
    activity: &nyanpasu_core::client::activity::ActivityLogClient,
    owners: &mut StartupOwners,
    local: nyanpasu_core::actor_v2::endpoint::EndpointHandle,
    process_control: Arc<dyn nyanpasu_contracts::service::ServiceProcessControl>,
    endpoint_factory: Arc<dyn nyanpasu_core::actor_v2::service_actor::ServiceEndpointFactory>,
    paths: &PathResolver,
    jobs_capture: nyanpasu_jobs::LogCapture,
) -> Result<
    (
        nyanpasu_core::actor_v2::CoreClient,
        nyanpasu_core::actor_v2::service_actor::ServiceClient,
        nyanpasu_jobs::JobsClient,
    ),
    Error,
> {
    use nyanpasu_core::client::activity::Producer;
    let core = nyanpasu_core::actor_v2::CoreClient::spawn_observed(
        local,
        Arc::new(activity.reporter(Producer::Core)),
    )
    .await
    .context(SpawnCoreActorSnafu)?;
    owners.core = Some(core.clone());
    let service = nyanpasu_core::actor_v2::service_actor::ServiceClient::spawn_observed(
        process_control,
        endpoint_factory,
        RESTART_BUDGET,
        nyanpasu_contracts::service::ServiceHostManagement::Installable,
        paths.app_config_dir().as_std_path().to_owned(),
        Arc::new(activity.reporter(Producer::Service)),
    )
    .await
    .context(SpawnServiceActorSnafu)?;
    service.drain_on_shutdown(&owners.tasks, owners.shutdown.child_token());
    let jobs = nyanpasu_core::client::jobs::start(
        paths.jobs_path().into_std_path_buf(),
        jobs_capture,
        owners.shutdown.child_token(),
        &owners.tasks,
    )
    .await
    .context(StartJobsSnafu)?;
    Ok((core, service, jobs))
}

#[derive(Debug, snafu::Snafu)]
pub(crate) enum UnifiedRpcError {
    #[snafu(display("failed to build unified RPC"))]
    BuildRpc {
        source: nyanpasu_rpc::registry::SetupError,
    },
    #[snafu(display("failed to install HTTP routes"))]
    InstallHttpRoutes {
        source: nyanpasu_rpc::registry::SetupError,
    },
    #[snafu(display("failed to install local RPC routes"))]
    InstallLocalRoutes {
        source: nyanpasu_rpc::registry::SetupError,
    },
    #[snafu(display("failed to install HTTP authenticator"))]
    InstallHttpAuthenticator {
        source: nyanpasu_rpc::registry::SetupError,
    },
    #[snafu(display("failed to install the HTTP TLS identity source"))]
    InstallHttpTls {
        source: nyanpasu_rpc::registry::SetupError,
    },
    #[snafu(display("unified RPC state was already registered"))]
    RegisterState,
}

/// Registers the unified RPC command table and the routes the remote-access
/// listeners serve. Listens on nothing: see [`start_remote_access`].
fn register_unified_rpc<M: tauri::Manager<tauri::Wry>>(
    app: &M,
    client: &NyanpasuClient,
    owners: &StartupOwners,
) -> Result<crate::unified_rpc::native::DesktopRpc, UnifiedRpcError> {
    let dependencies = nyanpasu_rpc::registry::RpcDependencies {
        icon_files: Some(Arc::new(crate::adapters::rpc_host::DesktopIconFiles)),
        core_directory: Some(Arc::new(crate::adapters::rpc_host::DesktopCoreDirectory)),
        service_prompt: Some(Arc::new(crate::adapters::rpc_host::OsServiceInstallPrompt)),
        accent_color: Some(app.state::<Arc<DesktopAccentColor>>().inner().clone()),
        host_environment: nyanpasu_rpc::ports::HostEnvironment {
            is_appimage: *crate::consts::IS_APPIMAGE,
        },
        audit: nyanpasu_rpc::audit::RpcAudit::new(Arc::new(
            nyanpasu_rpc::audit::TracingRpcAuditSink,
        )),
        client: client.clone(),
        storage: (*app.state::<nyanpasu_core::storage::Storage>()).clone(),
        paths: (*app.state::<PathResolver>()).clone(),
        events: (*app.state::<nyanpasu_rpc::events::EventBus>()).clone(),
    };
    let mut rpc = nyanpasu_rpc::registry::UnifiedRpc::new(
        dependencies,
        nyanpasu_rpc_protocol::ServerInfo::desktop(env!("CARGO_PKG_VERSION")),
        DESKTOP_RPC_CAPABILITIES,
    )
    .context(BuildRpcSnafu)?;
    rpc.mark_native_linked(crate::unified_rpc::native::linked_command_names());
    app.state::<Arc<nyanpasu_rpc::http::auth::RpcHttpAuthenticator>>()
        .install(Arc::new(
            nyanpasu_rpc::http::auth::NyanpasuClientHttpAuthenticator::new(
                &rpc.dependencies().client,
            ),
        ))
        .context(InstallHttpAuthenticatorSnafu)?;
    app.state::<Arc<nyanpasu_rpc::http::tls::RpcHttpTls>>()
        .install(Arc::new(
            nyanpasu_rpc::http::tls::NyanpasuClientHttpTls::new(&rpc.dependencies().client),
        ))
        .context(InstallHttpTlsSnafu)?;
    app.state::<Arc<nyanpasu_rpc::http::routes::RpcHttpRoutes>>()
        .install(&rpc)
        .context(InstallHttpRoutesSnafu)?;
    app.state::<Arc<nyanpasu_rpc::local::control::RpcLocalRoutes>>()
        .install(&rpc)
        .context(InstallLocalRoutesSnafu)?;
    let desktop = crate::unified_rpc::native::DesktopRpc::new(
        rpc,
        owners.tasks.clone(),
        owners.shutdown.clone(),
    )
    .context(BuildRpcSnafu)?;
    snafu::ensure!(app.manage(desktop.clone()), RegisterStateSnafu);
    Ok(desktop)
}

/// Lets both listeners follow the persisted remote-access settings. It reads
/// certificates and binds ports, so the first window does not wait for it. A
/// listener that cannot start degrades the feature, never the application's
/// startup.
pub(crate) fn start_remote_access(client: &NyanpasuClient) {
    match tauri::async_runtime::block_on(client.reconcile_remote_access()) {
        Ok(outcome) => {
            for degradation in outcome.degradations() {
                tracing::warn!(message = %degradation.message, "remote-access listener startup degraded");
            }
        }
        Err(error) => tracing::warn!(%error, "remote-access listener startup failed"),
    }
}

/// Facilities supplied by the desktop composition, not per-call authorization.
pub(crate) const DESKTOP_RPC_CAPABILITIES: &[ShellCapability] = &[
    ShellCapability::Clipboard,
    ShellCapability::Notification,
    ShellCapability::Dialog,
    ShellCapability::CallerWebview,
    ShellCapability::Window,
    ShellCapability::Lifecycle,
    ShellCapability::Opener,
    ShellCapability::Presentation,
    ShellCapability::DeepLink,
    ShellCapability::AppUpdate,
    ShellCapability::Hotkey,
    ShellCapability::OsIntegration,
    ShellCapability::Elevation,
    ShellCapability::AccentColor,
    ShellCapability::HttpServer,
];

#[derive(Debug, snafu::Snafu)]
enum TrafficStoreError {
    #[snafu(display("failed to create traffic directory {}", path.display()))]
    CreateTrafficDirectory {
        path: std::path::PathBuf,
        source: std::io::Error,
    },
    #[cfg(unix)]
    #[snafu(display("failed to secure traffic directory {}", path.display()))]
    SecureTrafficDirectory {
        path: std::path::PathBuf,
        source: std::io::Error,
    },
    #[cfg(windows)]
    #[snafu(display("failed to harden traffic directory {}", path.display()))]
    HardenTrafficDirectory {
        path: std::path::PathBuf,
        source: nyanpasu_utils::io::atomic_fs::AtomicFsError,
    },
}

/// Builds the OpenDAL storage factory and the owner-only credential file.
fn build_sync_adapters(
    paths: &PathResolver,
    bundle_metadata: BundleMetadata,
    ports: Arc<dyn nyanpasu_contracts::net::SelfProxyPortSource>,
) -> nyanpasu_core::client::sync::SyncAdapters {
    let http = move |network| {
        nyanpasu_net::policy::sync_client(
            network,
            &bundle_metadata,
            ports.as_ref(),
            &nyanpasu_os::system_proxy_source::OsSystemProxySource,
        )
        .map_err(|error| nyanpasu_contracts::sync::RemoteError::Unavailable {
            source: error.into(),
        })
    };
    nyanpasu_core::client::sync::SyncAdapters {
        remote: Arc::new(nyanpasu_sync_opendal::OpendalStoreFactory::new(http)),
        secrets: Arc::new(nyanpasu_sync_opendal::FileSecretStore::new(
            paths
                .app_data_dir()
                .join("sync/credentials.json")
                .into_std_path_buf(),
        )),
    }
}

/// Recording is optional, so a store that cannot be opened disables it rather
/// than failing the launch. The history holds browsing targets, hence the
/// owner-only directory.
fn open_traffic_store(paths: &PathResolver) -> Option<Arc<dyn TrafficOwnerFactory>> {
    let dir = paths.traffic_dir().into_std_path_buf();
    let open = || -> Result<TrafficFileStorage, TrafficStoreError> {
        std::fs::create_dir_all(&dir).context(CreateTrafficDirectorySnafu { path: &dir })?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
                .context(SecureTrafficDirectorySnafu { path: &dir })?;
        }
        #[cfg(windows)]
        nyanpasu_utils::io::atomic_fs::harden_windows_directory_acl(&dir)
            .context(HardenTrafficDirectorySnafu { path: &dir })?;
        let profile = Profile::desktop();
        Ok(TrafficFileStorage::new(
            dir.join("traffic.tsdb"),
            profile.backend_cache,
        ))
    };
    match open() {
        Ok(store) => Some(Arc::new(store)),
        Err(error) => {
            tracing::error!(%error, "failed to open the traffic store; recording is disabled");
            None
        }
    }
}

/// Carries pressed shortcuts from the OS callback into the facade.
///
/// Serial on purpose: holding a shortcut down must not put several conflicting
/// config mutations in flight at once.
async fn hotkey_action_pump(
    mut actions: tokio::sync::mpsc::UnboundedReceiver<HotkeyAction>,
    client: NyanpasuClient,
    toasts: Arc<HotkeyToasts>,
    tasks: TaskTracker,
    shutdown: CancellationToken,
) {
    while let Some(action) = actions.recv().await {
        let committed = client
            .dispatch_hotkey_action(action)
            .await
            .inspect_err(|error| tracing::warn!(%error, %action, "hotkey action failed"))
            .ok();
        // Its outcome can take a while, which the next shortcut does not wait
        // for.
        let toasts = toasts.clone();
        tauri::async_runtime::spawn(track_until_shutdown(&tasks, &shutdown, async move {
            toasts.report(action, committed).await;
        }));
    }
}

/// Builds the effect executor and the actors behind it.
///
/// Assembled here rather than inside the client so that `ClientSetupArgs` keeps
/// exposing one effect dependency: the composition root owns the concrete
/// adapters, and a test still injects a single port.
#[allow(clippy::too_many_arguments)]
fn build_application_effects(
    activity: nyanpasu_core::client::activity::ActivityReporter,
    app_handle: &tauri::AppHandle,
    main_thread: Arc<dyn MainThreadExecutor>,
    os_proxy: Arc<dyn OsProxyPort>,
    paths: &PathResolver,
    accent_color: Arc<DesktopAccentColor>,
    hotkey_tx: tokio::sync::mpsc::UnboundedSender<HotkeyAction>,
    logger_reload: std::sync::mpsc::Sender<ReloadSignal>,
    shutdown: &CancellationToken,
    tasks: &TaskTracker,
) -> Result<(Arc<ApplicationEffectExecutor>, Arc<TauriWidgetController>), Error> {
    // The AppImage path is read here, at the only place that legitimately has
    // the Tauri environment, and handed to the adapter as a plain value.
    #[cfg(target_os = "linux")]
    let appimage = {
        use tauri::Manager as _;
        app_handle
            .env()
            .appimage
            .and_then(|path| path.into_string().ok())
    };
    #[cfg(not(target_os = "linux"))]
    let appimage = {
        let _ = app_handle;
        None
    };

    let auto_launch = tauri::utils::platform::current_exe()
        .context(nyanpasu_contracts::system_proxy::LocateExecutableSnafu)
        .and_then(|executable| AutoLaunchConfig::resolve(&executable, appimage))
        .and_then(AutoLaunchBackend::new)
        .context(BuildAutoLaunchSnafu)?;
    let pac = HttpPacBackend::new(paths.cache_dir().join("pac.js")).context(BuildPacSnafu)?;

    let system_proxy = tauri::async_runtime::block_on(SystemProxyClient::spawn(
        SystemProxyArgs {
            os: os_proxy,
            auto_launch: Arc::new(auto_launch),
            pac: Arc::new(pac),
            schedule_guard_ticks: true,
            activity: Some(activity),
            shutdown: shutdown.child_token(),
        },
        tasks,
    ))
    .context(SpawnSystemProxySnafu)?;
    let hotkeys = tauri::async_runtime::block_on(HotkeyClient::spawn(
        HotkeyArgs {
            registrar: Arc::new(TauriShortcutRegistrar::new(app_handle.clone(), main_thread)),
            sink: Arc::new(ChannelActionSink::new(hotkey_tx)),
            shutdown: shutdown.child_token(),
        },
        tasks,
    ))
    .context(SpawnHotkeysSnafu)?;

    let widget = Arc::new(TauriWidgetController::new(paths.clone(), accent_color));
    let presentation = Arc::new(PresentationEffectExecutor::new(
        hotkeys,
        Arc::new(PlatformAcceleratorValidator),
        Arc::new(RustI18nLocaleSink),
        widget.clone(),
        Arc::new(TauriTrayRefresher::<tauri::Wry>::new(app_handle.clone())),
    ));
    let executor = Arc::new(ApplicationEffectExecutor::new(
        Some(system_proxy),
        Arc::new(TracingLoggerRefresher::new(logger_reload)),
        Some(presentation),
    ));
    Ok((executor, widget))
}

fn http_server_frontend(app: &tauri::AppHandle) -> nyanpasu_rpc::http::Frontend {
    use nyanpasu_rpc::http::{Frontend, FrontendAssets};
    if !cfg!(feature = "custom-protocol") {
        if let Some(url) = &app.config().build.dev_url {
            return Frontend::Dev(url.clone());
        }
    }
    struct TauriFrontendAssets(tauri::AssetResolver<tauri::Wry>);
    impl FrontendAssets for TauriFrontendAssets {
        fn get(&self, path: &str) -> Option<(String, Vec<u8>)> {
            if !self
                .0
                .iter()
                .any(|(key, _)| key.as_ref().trim_start_matches('/') == path)
            {
                return None;
            }
            self.0
                .get(path.to_owned())
                .map(|asset| (asset.mime_type, asset.bytes))
        }
    }
    Frontend::Embedded(Arc::new(TauriFrontendAssets(app.asset_resolver())))
}
