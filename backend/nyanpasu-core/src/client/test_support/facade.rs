//! Facade assembly from explicitly supplied profile capabilities.

use super::{
    temp_config_path, test_backup_deps, test_materialization_port, test_typed_config_clients,
    unused_test_adapters,
};
use crate::{
    actor_v2::test_support::test_v2_clients,
    client::{
        NyanpasuClient, RuntimePaths, SessionPortResolver,
        application::ApplicationClient,
        clash_config::ClashConfigClient,
        effects,
        host_adapters::ClientHostAdapters,
        hotkey, logs, profiles,
        session_state::SessionStateClient,
        test_support::workflow::{Installer, NoopSystemDnsCache},
    },
    utils::test_support::test_paths,
};
use nyanpasu_config::{
    application::ReleaseChannel,
    profile::{
        ConfigDefinition, FileConfig, LocalBinding, ManagedProfilePath, MaterializedFile,
        NewProfileRequest, ProfileDefinition, ProfileMetadata, ProfileSource,
    },
};
#[cfg(unix)]
use nyanpasu_contracts::profiles::ports::ProfileMaterializationPort;
#[cfg(test)]
use nyanpasu_contracts::profiles::ports::SubscriptionFetcher;
use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata,
    net::{DirectEgressProbe, MockDirectEgressProbe},
    profiles::ports::{MockProfileFsPort, MockSubscriptionFetcher},
    system_dns::SystemDnsCache,
    system_proxy::{MockOsProxyPort, OsProxyPort},
};
use std::{path::PathBuf, sync::Arc};
use tempfile::TempDir;
pub async fn test_client(dir: &TempDir) -> NyanpasuClient {
    test_client_with_system_dns(dir, Arc::new(NoopSystemDnsCache)).await
}

pub(crate) async fn test_client_with_system_dns(
    dir: &TempDir,
    system_dns: Arc<dyn SystemDnsCache>,
) -> NyanpasuClient {
    test_client_with_ports(dir, system_dns, Arc::new(MockOsProxyPort::new())).await
}

pub(crate) async fn test_client_with_ports(
    dir: &TempDir,
    system_dns: Arc<dyn SystemDnsCache>,
    os_proxy: Arc<dyn OsProxyPort>,
) -> NyanpasuClient {
    let clash_mutations = crate::state::mutation::MutationCoordinator::pending();
    let (application, session_state, clash_config) =
        test_typed_config_clients(dir, clash_mutations.clone()).await;
    test_client_from_typed_clients(
        dir,
        application,
        session_state,
        clash_config,
        Some(clash_mutations),
        system_dns,
        Arc::new(MockDirectEgressProbe::new()),
        Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
        os_proxy,
    )
    .await
}

pub(crate) async fn test_client_from_typed_clients(
    dir: &TempDir,
    application: ApplicationClient,
    session_state: SessionStateClient,
    clash_config: ClashConfigClient,
    clash_mutations: Option<crate::state::mutation::MutationCoordinator>,
    system_dns: Arc<dyn SystemDnsCache>,
    direct_egress: Arc<dyn DirectEgressProbe>,
    geo_index: Arc<dyn nyanpasu_observers::geo::CountryIndexSource>,
    os_proxy: Arc<dyn OsProxyPort>,
) -> NyanpasuClient {
    let profiles_mutations = crate::state::mutation::MutationCoordinator::pending();
    let profiles = profiles::ProfilesClient::new(
        profiles_mutations.clone(),
        temp_config_path(dir, "profiles.yaml"),
        Arc::new(MockProfileFsPort::new()),
        Arc::new(MockSubscriptionFetcher::new()),
        test_materialization_port(),
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .expect("profiles client should be created");
    let ports = Arc::new(SessionPortResolver::default());
    let (core_v2, service) = test_v2_clients().await;
    let (backup_paths, storage) = test_backup_deps(&dir);
    let script_storage = crate::script_storage::ScriptStorage::try_new(
        backup_paths.script_storage_path().as_std_path(),
    )
    .expect("test script storage");
    let shutdown = tokio_util::sync::CancellationToken::new();
    let tasks = tokio_util::task::TaskTracker::new();
    let client = NyanpasuClient::with_parts(
        super::test_activity(&shutdown, &tasks).await,
        None,
        BundleMetadata {
            is_portable: false,
            is_fixed_webview: false,
            release_channel: ReleaseChannel::Stable,
            sourceforge_project: None,
            ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
        },
        logs::test_setup(
            test_paths(dir.path(), dir.path().join("data"))
                .app_logs_dir()
                .into_std_path_buf(),
        ),
        profiles.jobs(),
        application,
        session_state,
        clash_config,
        profiles,
        Arc::new(MockProfileFsPort::new()),
        ports,
        dir.path().join("profiles"),
        PathBuf::new(),
        backup_paths,
        Arc::new(storage),
        Some(Arc::new(script_storage)),
        super::test_remote_auth_ports(),
        ClientHostAdapters {
            runtime_build: Arc::new(
                crate::client::test_support::runtime_build::TestRuntimeBuildPort::from_directory(
                    dir.path().join("profiles"),
                    RuntimePaths::from_resolver(&test_paths(dir.path(), dir.path().join("data"))),
                ),
            ),
            ..unused_test_adapters(&test_paths(dir.path(), dir.path().join("data")))
        },
        Arc::new(crate::client::event_sink::NoopUiEventSink),
        Arc::new(|_| Ok(Arc::new(nyanpasu_updater::test_support::ReadyBackend))),
        None,
        None,
        core_v2,
        service,
        system_dns,
        direct_egress,
        Arc::new(nyanpasu_contracts::node_probe::MockNodeEntryResolver::new()),
        geo_index,
        Some(os_proxy),
        Arc::new(Installer::succeeding()),
        Arc::new(nyanpasu_contracts::core_version::MockCoreVersionReader::new()),
        Arc::new(effects::ports::NoopApplicationEffects),
        Some(Arc::new(hotkey::ports::MockWindowControl::new())),
        Some(Arc::new(crate::client::test_support::AnyAccelerator)),
        None,
        None,
        shutdown,
        tasks,
    )
    .await
    .unwrap();
    connect_source(&client, profiles_mutations);
    if let Some(mutations) = clash_mutations {
        connect_source(&client, mutations);
    }
    client
}

#[cfg(test)]
pub(crate) async fn test_client_with_direct_egress(
    dir: &TempDir,
    direct_egress: Arc<dyn DirectEgressProbe>,
) -> NyanpasuClient {
    let clash_mutations = crate::state::mutation::MutationCoordinator::pending();
    let (application, session_state, clash_config) =
        test_typed_config_clients(dir, clash_mutations.clone()).await;
    test_client_from_typed_clients(
        dir,
        application,
        session_state,
        clash_config,
        Some(clash_mutations),
        Arc::new(NoopSystemDnsCache),
        direct_egress,
        Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
        Arc::new(MockOsProxyPort::new()),
    )
    .await
}

/// Assembles a facade with caller-provided profile ports and runtime build capability.
pub async fn test_client_with_profile_ports(
    dir: &TempDir,
    host_adapters: ClientHostAdapters,
) -> NyanpasuClient {
    let clash_mutations = crate::state::mutation::MutationCoordinator::pending();
    let (application, session_state, clash_config) =
        test_typed_config_clients(dir, clash_mutations.clone()).await;
    let paths = test_paths(dir.path(), dir.path().join("data"));
    let ports = Arc::new(SessionPortResolver::default());
    let file_ports = (host_adapters.profile_files)(ports.clone());
    let profiles_mutations = crate::state::mutation::MutationCoordinator::pending();
    let profiles = profiles::ProfilesClient::new(
        profiles_mutations.clone(),
        temp_config_path(dir, "profiles.yaml"),
        file_ports.fs.clone(),
        file_ports.fetcher,
        file_ports.materialization,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .expect("profiles client should be created");
    let (core_v2, service) = test_v2_clients().await;
    let (backup_paths, storage) = test_backup_deps(&dir);
    let script_storage = crate::script_storage::ScriptStorage::try_new(
        backup_paths.script_storage_path().as_std_path(),
    )
    .expect("test script storage");
    let shutdown = tokio_util::sync::CancellationToken::new();
    let tasks = tokio_util::task::TaskTracker::new();
    let client = NyanpasuClient::with_parts(
        super::test_activity(&shutdown, &tasks).await,
        None,
        BundleMetadata {
            is_portable: false,
            is_fixed_webview: false,
            release_channel: ReleaseChannel::Stable,
            sourceforge_project: None,
            ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
        },
        logs::test_setup(
            test_paths(dir.path(), dir.path().join("data"))
                .app_logs_dir()
                .into_std_path_buf(),
        ),
        profiles.jobs(),
        application,
        session_state,
        clash_config,
        profiles,
        file_ports.fs.clone(),
        ports,
        paths.app_profiles_dir().into_std_path_buf(),
        PathBuf::new(),
        backup_paths,
        Arc::new(storage),
        Some(Arc::new(script_storage)),
        super::test_remote_auth_ports(),
        host_adapters,
        Arc::new(crate::client::event_sink::NoopUiEventSink),
        Arc::new(|_| Ok(Arc::new(nyanpasu_updater::test_support::ReadyBackend))),
        None,
        None,
        core_v2,
        service,
        Arc::new(NoopSystemDnsCache),
        Arc::new(MockDirectEgressProbe::new()),
        Arc::new(nyanpasu_contracts::node_probe::MockNodeEntryResolver::new()),
        Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
        Some(Arc::new(MockOsProxyPort::new())),
        Arc::new(Installer::succeeding()),
        Arc::new(nyanpasu_contracts::core_version::MockCoreVersionReader::new()),
        Arc::new(effects::ports::NoopApplicationEffects),
        Some(Arc::new(hotkey::ports::MockWindowControl::new())),
        Some(Arc::new(crate::client::test_support::AnyAccelerator)),
        None,
        None,
        shutdown,
        tasks,
    )
    .await
    .unwrap();
    connect_source(&client, profiles_mutations);
    connect_source(&client, clash_mutations);
    client
}

pub fn local_config_request(name: &str) -> NewProfileRequest {
    NewProfileRequest {
        metadata: ProfileMetadata {
            name: name.into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::File(FileConfig {
                source: ProfileSource::Local {
                    binding: LocalBinding::Managed {
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new("pending.yaml").unwrap(),
                            updated_at: None,
                        },
                    },
                },
                transforms: vec![],
            }),
        },
        folder: None,
    }
}

#[cfg(test)]
pub(crate) async fn test_client_with_fetcher(
    dir: &TempDir,
    fetcher: Arc<dyn SubscriptionFetcher>,
) -> NyanpasuClient {
    let paths = test_paths(dir.path(), dir.path().join("data"));
    let file_ports = super::profile_files::scripted_profile_file_ports(fetcher);
    let runtime_build = super::runtime_build::TestRuntimeBuildPort::from_profile_port(
        file_ports.fs.clone(),
        RuntimePaths::from_resolver(&paths),
    );
    let adapters = super::test_adapters(
        super::profile_files::fixed_profile_file_factory(file_ports),
        Arc::new(runtime_build),
    );
    test_client_with_profile_ports(dir, adapters).await
}

#[cfg(unix)]
pub async fn test_client_with_materialization(
    dir: &TempDir,
    materialization: Arc<dyn ProfileMaterializationPort>,
) -> NyanpasuClient {
    let clash_mutations = crate::state::mutation::MutationCoordinator::pending();
    let (application, session_state, clash_config) =
        test_typed_config_clients(dir, clash_mutations.clone()).await;
    let profiles_mutations = crate::state::mutation::MutationCoordinator::pending();
    let profiles = profiles::ProfilesClient::new(
        profiles_mutations.clone(),
        temp_config_path(dir, "profiles.yaml"),
        Arc::new(MockProfileFsPort::new()),
        Arc::new(MockSubscriptionFetcher::new()),
        materialization,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .expect("profiles client");
    let ports = Arc::new(SessionPortResolver::default());
    let (core_v2, service) = test_v2_clients().await;
    let (backup_paths, storage) = test_backup_deps(dir);
    let script_storage = crate::script_storage::ScriptStorage::try_new(
        backup_paths.script_storage_path().as_std_path(),
    )
    .expect("test script storage");
    let shutdown = tokio_util::sync::CancellationToken::new();
    let tasks = tokio_util::task::TaskTracker::new();
    let client = NyanpasuClient::with_parts(
        super::test_activity(&shutdown, &tasks).await,
        None,
        BundleMetadata {
            is_portable: false,
            is_fixed_webview: false,
            release_channel: ReleaseChannel::Stable,
            sourceforge_project: None,
            ..nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA
        },
        logs::test_setup(
            test_paths(dir.path(), dir.path().join("data"))
                .app_logs_dir()
                .into_std_path_buf(),
        ),
        profiles.jobs(),
        application,
        session_state,
        clash_config,
        profiles,
        Arc::new(MockProfileFsPort::new()),
        ports,
        dir.path().join("profiles"),
        PathBuf::new(),
        backup_paths,
        Arc::new(storage),
        Some(Arc::new(script_storage)),
        super::test_remote_auth_ports(),
        ClientHostAdapters {
            runtime_build: Arc::new(
                crate::client::test_support::runtime_build::TestRuntimeBuildPort::from_directory(
                    dir.path().join("profiles"),
                    RuntimePaths::from_resolver(&test_paths(dir.path(), dir.path().join("data"))),
                ),
            ),
            ..unused_test_adapters(&test_paths(dir.path(), dir.path().join("data")))
        },
        Arc::new(crate::client::event_sink::NoopUiEventSink),
        Arc::new(|_| Ok(Arc::new(nyanpasu_updater::test_support::ReadyBackend))),
        None,
        None,
        core_v2,
        service,
        Arc::new(NoopSystemDnsCache),
        Arc::new(MockDirectEgressProbe::new()),
        Arc::new(nyanpasu_contracts::node_probe::MockNodeEntryResolver::new()),
        Arc::new(nyanpasu_observers::geo::NoopCountryIndexSource),
        Some(Arc::new(MockOsProxyPort::new())),
        Arc::new(Installer::succeeding()),
        Arc::new(nyanpasu_contracts::core_version::MockCoreVersionReader::new()),
        Arc::new(effects::ports::NoopApplicationEffects),
        Some(Arc::new(hotkey::ports::MockWindowControl::new())),
        Some(Arc::new(crate::client::test_support::AnyAccelerator)),
        None,
        None,
        shutdown,
        tasks,
    )
    .await
    .unwrap();
    connect_source(&client, profiles_mutations);
    connect_source(&client, clash_mutations);
    client
}

// These facade fixtures keep the core inactive and bypass candidate validation;
// committed versions still have to reach the real status watch before responding.
struct SavedRuntimeGate(crate::client::reconciler::RuntimeReconcilerClient);

#[async_trait::async_trait]
impl crate::state::mutation::ports::RuntimeGate for SavedRuntimeGate {
    async fn check(
        &self,
        _: crate::state::mutation::ports::RuntimeCandidate,
    ) -> Result<
        crate::state::mutation::ports::CheckPass,
        Arc<nyanpasu_runtime_values::runtime_error::RuntimeError>,
    > {
        Ok(Default::default())
    }

    fn committed(
        &self,
        domain: nyanpasu_runtime_values::mutation::ConfigDomain,
        version: nyanpasu_state_engine::Version,
    ) {
        self.0.source_committed(domain, version);
    }
}

fn connect_source(client: &NyanpasuClient, mutations: crate::state::mutation::MutationCoordinator) {
    mutations.connect(
        Arc::new(effects::ports::NoopCommitNotifications),
        Arc::new(SavedRuntimeGate(client.inner.reconciler.clone())),
        Arc::new(client.inner.refused_changes.clone()),
    );
}
