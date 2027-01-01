//! Host-provided adapters consumed while assembling the application facade.

use std::sync::Arc;

use futures::future::BoxFuture;

use super::{
    http_server::HttpServerControl, local_socket::LocalSocketControl,
    reconciler::ports::RuntimeBuildPort,
};
use nyanpasu_contracts::{
    local_networks::LocalNetworkSource,
    net::{ChangelogHttp, IconFetcher, NetworkDiagnostics, SelfProxyPortSource},
    network_environment::NetworkEnvironmentPort,
    profiles::ports::{ProfileFsPort, ProfileMaterializationPort, SubscriptionFetcher},
    rule_providers::RuleProviderFilePort,
};

/// Matching profile-store capabilities returned by the host's profile factory.
pub struct ProfileFilePorts {
    /// Filesystem access shared by the profiles owner and facade.
    pub fs: Arc<dyn ProfileFsPort>,
    /// Subscription downloading supplied to the profiles owner.
    pub fetcher: Arc<dyn SubscriptionFetcher>,
    /// Transactional file materialization supplied to the profiles owner.
    pub materialization: Arc<dyn ProfileMaterializationPort>,
}

/// Builds matching host profile-store ports after session setup and before profiles startup.
pub type ProfileFileFactory =
    dyn Fn(Arc<dyn SelfProxyPortSource>) -> ProfileFilePorts + Send + Sync;

/// Builds host changelog HTTP access from the session proxy source after app-updater startup.
pub type ChangelogHttpFactory =
    dyn Fn(Arc<dyn SelfProxyPortSource>) -> Arc<dyn ChangelogHttp> + Send + Sync;

/// Starts the host HTTP owner after profiles and before logs, returning its lifecycle control.
pub type HttpServerFactory = dyn Fn() -> BoxFuture<'static, Result<Arc<dyn HttpServerControl>, super::http_server::Error>>
    + Send
    + Sync;

/// Starts the host local-socket owner after profiles and before logs, returning its lifecycle control.
pub type LocalSocketFactory = dyn Fn() -> BoxFuture<'static, Result<Arc<dyn LocalSocketControl>, super::local_socket::Error>>
    + Send
    + Sync;

/// Host-built capabilities and factories consumed during facade assembly.
pub struct ClientHostAdapters {
    /// Resolved before any profile is materialized or watched.
    pub machine: Arc<nyanpasu_contracts::sync::MachineIdentity>,
    /// Downloads icon bytes using the current port passed by the facade.
    pub icon_fetcher: Arc<dyn IconFetcher>,
    /// Performs diagnostics using the current port passed by the facade.
    pub network_diagnostics: Arc<dyn NetworkDiagnostics>,
    /// Captures content on demand; script construction and execution must use blocking threads.
    pub runtime_build: Arc<dyn RuntimeBuildPort>,
    /// Supplies matching filesystem, download and materialization ports for the profile store.
    pub profile_files: Arc<ProfileFileFactory>,
    /// Contained filesystem reader for rule-provider payload files.
    pub rule_provider_files: Arc<dyn RuleProviderFilePort>,
    /// Supplies release-note HTTP access bound to the session proxy source.
    pub changelog_http: Arc<ChangelogHttpFactory>,
    /// Supplies HTTP lifecycle control whose shutdown must drain the owner before returning.
    pub http_server: Option<Arc<HttpServerFactory>>,
    /// Supplies local-socket lifecycle control whose shutdown must drain the owner before returning.
    pub local_socket: Option<Arc<LocalSocketFactory>>,
    /// Reads the host's network for network automation; `None` leaves the feature unsupported.
    pub network_environment: Option<Arc<dyn NetworkEnvironmentPort>>,
    /// Lists the host's networks that remote access may allow.
    pub local_networks: Arc<dyn LocalNetworkSource>,
    /// Host outbound URL/IP restriction applied to Mihomo delay tests and user-supplied targets.
    pub outbound_policy: nyanpasu_contracts::net::OutboundPolicy,
    /// Whether `LocalBinding::External` filesystem-path profiles are permitted on this host.
    /// Hardened remote hosts (such as OpenWrt) set this to `false` across all transports.
    pub allow_external_profiles: bool,
}
