use std::time::Duration;

use anyhow::Result;
use clash_api::{
    Delay, DelayQuery, DnsQuery, DnsRecordType, DnsResponse, ExpectedStatus, IndexMap,
    ProviderName, ProxyName,
};
use futures::StreamExt as _;
use nyanpasu_config::application::NyanpasuAppConfig;
use nyanpasu_contracts::net::{OutboundPolicy, is_forbidden_public_ip, validate_outbound_url};
use nyanpasu_core_manager::CoreKind;

use crate::{
    actor_v2::api::ApiError,
    clash::{
        api::{
            ClashApiSettings, ClashConfig, ClashRule, ClashVersion, ProvidersRulesRes,
            RuleProviderItem, RulesRes,
        },
        logbook::{MeowLogbookPage, MeowLogbookQuery},
        meow_traffic::{MeowStatistics, MeowTrafficLedger, MeowTrafficLedgerQuery},
        proxies::{Proxies, ProxyProviderSummary},
    },
};

use super::{ClashReadError, NyanpasuClient};

/// How many members of a pinned group are tested at once.
const PINNED_GROUP_TESTS: usize = 8;

/// Used only when the app config's default test URL is empty too.
const FALLBACK_LATENCY_TEST_URL: &str = "http://www.gstatic.com/generate_204";

fn app_latency_test_url(app: &NyanpasuAppConfig) -> &str {
    match app.default_latency_test.as_str() {
        "" => FALLBACK_LATENCY_TEST_URL,
        url => url,
    }
}

/// A test's URL is the caller's, else the group's own, else the app's default; its timeout is
/// always the app's. `group_url` is configuration that never leaves the backend.
fn delay_query(
    url: Option<String>,
    group_url: Option<String>,
    expected: Option<String>,
    app: &NyanpasuAppConfig,
) -> Result<DelayQuery> {
    let url = [url, group_url, Some(app.default_latency_test.clone())]
        .into_iter()
        .flatten()
        .find(|url| !url.is_empty())
        .unwrap_or_else(|| FALLBACK_LATENCY_TEST_URL.into());
    let query = DelayQuery::new(
        url.parse()?,
        Duration::from_millis(app.default_latency_timeout_ms),
    )?;
    Ok(match expected.filter(|expected| !expected.is_empty()) {
        Some(expected) => query.with_expected(ExpectedStatus::new(expected)?),
        None => query,
    })
}

/// Validates a delay-test target URL before dispatching it to Mihomo.
///
/// Under `OutboundPolicy::PublicOnly`, rejects non-public literal IPs/hostnames AND
/// verifies every DNS-resolved address is public so Mihomo cannot be used as a LAN SSRF oracle.
pub(crate) async fn validate_delay_url(url: &url::Url, policy: OutboundPolicy) -> Result<()> {
    validate_outbound_url(url, policy)?;
    if policy == OutboundPolicy::PublicOnly {
        let host = url
            .host_str()
            .ok_or_else(|| anyhow::anyhow!("delay test URL missing host"))?;
        let port = url.port_or_known_default().unwrap_or(80);
        let addrs: Vec<_> = tokio::net::lookup_host((host, port)).await?.collect();
        if addrs.is_empty() {
            anyhow::bail!("delay test host `{host}` resolved to no addresses");
        }
        for addr in addrs {
            if is_forbidden_public_ip(addr.ip()) {
                anyhow::bail!(
                    "delay test host `{host}` resolved to forbidden IP {}",
                    addr.ip()
                );
            }
        }
    }
    Ok(())
}

// Never format the source chain here: it can include the controller URL, a
// response body, or a field value rejected by the decoder.
fn read_failure(
    endpoint: &'static str,
    public: ClashReadError,
    error: anyhow::Error,
) -> ClashReadError {
    let (operation, status, reason) = match error.downcast_ref::<ApiError>() {
        Some(ApiError::Protocol(clash_api::Error::HttpStatus {
            operation, status, ..
        })) => (Some(*operation), Some(status.as_u16()), "HTTP error"),
        Some(ApiError::Protocol(clash_api::Error::Decode { operation, .. })) => {
            (Some(*operation), None, "response decode failed")
        }
        Some(ApiError::Protocol(clash_api::Error::Request { operation, .. })) => {
            (Some(*operation), None, "request failed")
        }
        Some(ApiError::Timeout) => (None, None, "request timed out"),
        Some(ApiError::Stale) => (None, None, "retired instance"),
        Some(ApiError::Unavailable(_)) => (None, None, "controller unavailable"),
        Some(ApiError::Protocol(_)) => (None, None, "protocol error"),
        None => (None, None, "snapshot unavailable"),
    };
    tracing::warn!(endpoint, operation, status, reason, "Clash API read failed");
    public
}

impl NyanpasuClient {
    /// The proxies a `read` caller may see; see [`Proxies::trim_for_frontend`]. A failure carries a
    /// fixed message and none of the core's response.
    pub async fn get_proxies(&self) -> Result<Proxies, ClashReadError> {
        self.read_proxies(false).await
    }
    pub async fn refresh_proxies(&self) -> Result<Proxies, ClashReadError> {
        self.read_proxies(true).await
    }
    async fn read_proxies(&self, force: bool) -> Result<Proxies, ClashReadError> {
        let unavailable =
            |error| read_failure("/proxies", ClashReadError::ProxiesUnavailable, error);
        let proxies = self.inner.proxies.get(force).await.map_err(unavailable)?;
        let default_url = self.default_latency_test_url().await.map_err(unavailable)?;
        Ok(proxies.trim_for_frontend(&default_url))
    }
    /// Each group's icon, by group name. The icons are profile-provided URLs that may hold a
    /// credential, so this is a sensitive query.
    pub async fn proxy_group_icons(&self) -> Result<IndexMap<ProxyName, String>> {
        Ok(self.inner.proxies.get(false).await?.group_icons())
    }
    /// The test URL of `group`, when it has one of its own. No group names none; a group the
    /// snapshot does not know is refused, so a stale name never tests another endpoint.
    async fn group_test_url(&self, group: Option<&str>) -> Result<Option<String>, ClashReadError> {
        let Some(group) = group else { return Ok(None) };
        let proxies = self
            .inner
            .proxies
            .get(false)
            .await
            .map_err(|_| ClashReadError::ProxiesUnavailable)?;
        proxies
            .group_own_test_url(group)
            .map(|url| url.map(str::to_owned))
            .ok_or(ClashReadError::UnknownGroup)
    }
    /// The URL a test without an explicit one uses, as in `delay_query`.
    async fn default_latency_test_url(&self) -> Result<String> {
        Ok(app_latency_test_url(&self.get_app_config().await?).to_owned())
    }
    pub async fn proxy_providers(
        &self,
    ) -> Result<IndexMap<ProviderName, ProxyProviderSummary>, ClashReadError> {
        self.inner.proxies.providers().await.map_err(|error| {
            read_failure(
                "/providers/proxies",
                ClashReadError::ProxyProvidersUnavailable,
                error,
            )
        })
    }
    pub async fn select_proxy(
        &self,
        group: String,
        name: String,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let strategy = self
            .get_clash_config()
            .await?
            .break_connection
            .on_proxy_change;
        self.inner.proxies.select(group, name, strategy).await
    }
    pub async fn clear_proxy_fixed(
        &self,
        group: String,
    ) -> Result<nyanpasu_runtime_values::runtime::MutationOutcome<()>> {
        let strategy = self
            .get_clash_config()
            .await?
            .break_connection
            .on_proxy_change;
        self.inner.proxies.clear_fixed(group, strategy).await
    }
    pub async fn update_proxy_provider(&self, name: String) -> Result<()> {
        self.inner.proxies.update_provider(name).await
    }

    pub async fn healthcheck_proxy_provider(&self, name: String) -> Result<()> {
        self.inner.proxies.healthcheck_provider(name).await
    }
    pub fn request_proxy_refresh(&self) {
        self.inner.proxies.request_refresh();
    }
    pub fn proxies_snapshot(&self) -> crate::clash::proxies::Proxies {
        self.inner.proxies.snapshot()
    }
    /// The [`Self::proxies_snapshot`] in the form [`Self::get_proxies`]
    /// returns: its delays are under the groups' delay keys.
    pub fn keyed_proxies_snapshot(&self) -> crate::clash::proxies::Proxies {
        self.proxies_snapshot()
            .trim_for_frontend(app_latency_test_url(&self.app_config_snapshot()))
    }
    pub fn subscribe_proxy_changes(&self) -> tokio::sync::watch::Receiver<()> {
        self.inner.proxies.subscribe()
    }

    pub async fn clash_configs(&self) -> Result<ClashConfig> {
        config_item(self.inner.core_api.api_client().await?.configs().await?)
    }

    pub async fn meow_logbook(&self, query: MeowLogbookQuery) -> Result<Option<MeowLogbookPage>> {
        match self.meow_api().await? {
            Some(api) => Ok(api.meow_logbook(query).await?),
            None => Ok(None),
        }
    }

    pub async fn meow_statistics(&self) -> Result<Option<MeowStatistics>> {
        match self.meow_api().await? {
            Some(api) => Ok(api.meow_statistics().await?),
            None => Ok(None),
        }
    }

    pub async fn meow_traffic_ledger(
        &self,
        query: MeowTrafficLedgerQuery,
    ) -> Result<Option<MeowTrafficLedger>> {
        match self.meow_api().await? {
            Some(api) => Ok(api.meow_traffic_ledger(query).await?),
            None => Ok(None),
        }
    }

    async fn meow_api(&self) -> Result<Option<crate::actor_v2::api::ApiClient>> {
        if meow_reads_served(self.inner.reconciler.applied_core_kind()) {
            Ok(Some(self.inner.core_api.api_client().await?))
        } else {
            Ok(None)
        }
    }

    /// The live core configuration without the controller secret.
    ///
    /// A failure carries a fixed message and none of the transport error: the core's response and
    /// the request it failed on are not for a caller that only holds `read`.
    pub async fn clash_api_settings(&self) -> Result<ClashApiSettings, ClashReadError> {
        public_settings(self.clash_configs().await)
    }

    pub async fn clash_rule_providers(&self) -> Result<ProvidersRulesRes, ClashReadError> {
        let unavailable = |error| {
            read_failure(
                "/providers/rules",
                ClashReadError::RuleProvidersUnavailable,
                error,
            )
        };
        self.inner
            .core_api
            .api_client()
            .await
            .map_err(|error| unavailable(error.into()))?
            .rule_providers()
            .await
            .map_err(|error| unavailable(error.into()))
            .and_then(|providers| {
                providers
                    .into_iter()
                    .map(|(name, provider)| {
                        rule_provider_item(provider)
                            .map(|item| (name.as_str().to_owned(), item))
                            .map_err(unavailable)
                    })
                    .collect()
            })
            .map(|providers| ProvidersRulesRes { providers })
    }

    pub async fn clash_rules(&self) -> Result<RulesRes, ClashReadError> {
        let unavailable = |error: ApiError| {
            read_failure("/rules", ClashReadError::RulesUnavailable, error.into())
        };
        let rules = self
            .inner
            .core_api
            .api_client()
            .await
            .map_err(unavailable)?
            .rules()
            .await
            .map_err(unavailable)?;
        Ok(RulesRes {
            rules: rules
                .into_iter()
                .map(|rule| ClashRule {
                    r#type: rule.rule_type,
                    payload: rule.payload,
                    proxy: rule.proxy,
                })
                .collect(),
        })
    }

    pub async fn update_clash_rule_provider(&self, name: String) -> Result<()> {
        self.inner
            .core_api
            .api_client()
            .await?
            .update_rule_provider(&clash_api::RuleProviderName::new(name))
            .await?;
        Ok(())
    }

    pub async fn clash_version(&self) -> Result<ClashVersion, ClashReadError> {
        let version = self
            .inner
            .core_api
            .api_client()
            .await
            .map_err(|_| ClashReadError::VersionUnavailable)?
            .version()
            .await
            .map_err(|_| ClashReadError::VersionUnavailable)?;
        Ok(ClashVersion {
            version: version.version,
            meta: Some(version.meta),
        })
    }

    /// Tests one node. The URL is the caller's, else `group`'s own, else the app's default; none of
    /// them is reported, and a failure carries a fixed message and none of the core's response.
    pub async fn proxy_delay(
        &self,
        name: String,
        provider: Option<String>,
        group: Option<String>,
        url: Option<String>,
        expected: Option<String>,
    ) -> Result<Delay, ClashReadError> {
        let group_url = self.group_test_url(group.as_deref()).await?;
        self.probe_proxy(name, provider, group_url, url, expected)
            .await
            .map_err(|_| ClashReadError::DelayTestFailed)
    }

    async fn probe_proxy(
        &self,
        name: String,
        provider: Option<String>,
        group_url: Option<String>,
        url: Option<String>,
        expected: Option<String>,
    ) -> Result<Delay> {
        let query = delay_query(url, group_url, expected, &self.get_app_config().await?)?;
        validate_delay_url(&query.url, self.inner.outbound_policy).await?;
        let provider = provider.map(ProviderName::new);
        let delay = self
            .inner
            .core_api
            .api_client()
            .await?
            .proxy_delay(&ProxyName::new(name), provider.as_ref(), &query)
            .await;
        // The core records the result, a timeout too, in the node's history,
        // which the tray and the proxies snapshot show.
        self.request_proxy_refresh();
        Ok(delay?)
    }

    /// Tests every member of `group` with its own settings and leaves its
    /// selection alone. The results are in the next proxies snapshot.
    pub async fn test_group(&self, group: &str) -> Result<(), ClashReadError> {
        // The cached snapshot can predate a pin made in another client.
        let proxies = self.refresh_proxies().await?;
        let target = proxies
            .global
            .iter()
            .chain(&proxies.groups)
            .find(|candidate| candidate.name.as_str() == group)
            .ok_or(ClashReadError::UnknownGroup)?;
        let expected = target
            .expected_status
            .clone()
            .filter(|status| status != "*");
        // Mihomo and Meow clear a pin before they test a group, so a pinned
        // group tests its members one by one instead.
        if target.fixed.is_none() {
            self.group_delay(group.to_owned(), None, expected).await?;
            return Ok(());
        }
        let answered = futures::stream::iter(target.all.clone())
            .map(|name| {
                let provider = proxies
                    .nodes
                    .get(&name)
                    .and_then(|node| node.provider.clone());
                let expected = expected.clone();
                async move {
                    // The core records a failed test in the node's history,
                    // which is where every result is read from.
                    self.proxy_delay(
                        name.as_str().to_owned(),
                        provider,
                        Some(group.to_owned()),
                        None,
                        expected,
                    )
                    .await
                    .is_ok()
                }
            })
            .buffer_unordered(PINNED_GROUP_TESTS)
            .fold(false, |any, answered| std::future::ready(any || answered))
            .await;
        // No answer at all is a failure, as it is for the group request.
        if answered {
            Ok(())
        } else {
            Err(ClashReadError::DelayTestFailed)
        }
    }

    /// Tests every member of `group`; see [`Self::proxy_delay`].
    pub async fn group_delay(
        &self,
        group: String,
        url: Option<String>,
        expected: Option<String>,
    ) -> Result<IndexMap<ProxyName, u16>, ClashReadError> {
        let group_url = self.group_test_url(Some(&group)).await?;
        self.probe_group(group, group_url, url, expected)
            .await
            .map_err(|_| ClashReadError::DelayTestFailed)
    }

    async fn probe_group(
        &self,
        group: String,
        group_url: Option<String>,
        url: Option<String>,
        expected: Option<String>,
    ) -> Result<IndexMap<ProxyName, u16>> {
        let query = delay_query(url, group_url, expected, &self.get_app_config().await?)?;
        validate_delay_url(&query.url, self.inner.outbound_policy).await?;
        let delays = self
            .inner
            .core_api
            .api_client()
            .await?
            .group_delay(&ProxyName::new(group), &query)
            .await;
        self.request_proxy_refresh();
        Ok(delays?)
    }

    /// Resolves `name` through the running core's own resolver, as its `dns`
    /// configures it. `record_type` is a miekg/dns type name such as `AAAA`.
    pub async fn query_core_dns(&self, name: String, record_type: String) -> Result<DnsResponse> {
        let query = DnsQuery::new(name, DnsRecordType::new(record_type)?)?;
        Ok(self
            .inner
            .core_api
            .api_client()
            .await?
            .dns_query(&query)
            .await?)
    }

    /// Clears the running core's fake-IP mappings.
    pub async fn flush_core_fake_ip_cache(&self) -> Result<()> {
        self.inner
            .core_api
            .api_client()
            .await?
            .flush_fake_ip_cache()
            .await?;
        Ok(())
    }

    /// Clears the running core's DNS answer cache.
    pub async fn flush_core_dns_cache(&self) -> Result<()> {
        self.inner
            .core_api
            .api_client()
            .await?
            .flush_dns_cache()
            .await?;
        Ok(())
    }

    pub async fn close_clash_connections(&self, id: Option<String>) -> Result<()> {
        let id = id.map(|id| id.parse::<uuid::Uuid>()).transpose()?;
        let api = self.inner.core_api.api_client().await?;
        match id {
            Some(id) => api.close_connection(id).await?,
            None => api.close_all_connections().await?,
        }
        Ok(())
    }
}

fn rule_provider_item(provider: clash_api::RuleProvider) -> Result<RuleProviderItem> {
    Ok(RuleProviderItem {
        name: provider.name.as_str().to_owned(),
        behavior: provider.behavior.map(|value| value.as_str().to_owned()),
        format: provider.format.map(|value| value.as_str().to_owned()),
        rule_count: provider.rule_count.map(u32::try_from).transpose()?,
        r#type: provider
            .provider_type
            .map(|value| value.as_str().to_owned()),
        vehicle_type: provider.vehicle_type.map(|value| value.as_str().to_owned()),
        updated_at: provider.updated_at.map(|value| value.to_rfc3339()),
    })
}

fn public_settings(configs: Result<ClashConfig>) -> Result<ClashApiSettings, ClashReadError> {
    configs
        .map(Into::into)
        .map_err(|_| ClashReadError::SettingsUnavailable)
}

fn config_item(config: clash_api::RuntimeConfig) -> Result<ClashConfig> {
    Ok(ClashConfig {
        port: config.port.map(u16::try_from).transpose()?,
        socket_port: config.socket_port.map(u16::try_from).transpose()?,
        socks_port: config.socks_port.map(u16::try_from).transpose()?,
        mixed_port: config.mixed_port.map(u16::try_from).transpose()?,
        redir_port: config.redir_port.map(u16::try_from).transpose()?,
        tproxy_port: config.tproxy_port.map(u16::try_from).transpose()?,
        mode: config.mode.map(|value| value.as_str().to_owned()),
        log_level: config.log_level.map(|value| value.as_str().to_owned()),
        allow_lan: config.allow_lan,
        ipv6: config.ipv6,
        external_controller: config.external_controller,
        secret: config.secret,
        tun_enabled: config.tun.map(|tun| tun.enable),
    })
}

/// Meow-only reads must not reach another core. Only a provable applied kind
/// decides: the status's kind, or a confirmed apply that still runs. With
/// nothing provable (a service-mode core with no confirmed apply, or a core
/// still starting) the reads stay off rather than hit whatever is running.
fn meow_reads_served(applied_kind: Option<CoreKind>) -> bool {
    applied_kind == Some(CoreKind::Meow)
}

#[cfg(test)]
mod tests {
    use super::{ApiError, ClashReadError, rule_provider_item};

    #[test]
    fn read_warnings_record_http_status_and_decode_failure_without_private_values() {
        use std::io::{Read as _, Seek as _};

        let mut log = tempfile::tempfile().unwrap();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .with_writer(std::sync::Mutex::new(log.try_clone().unwrap()))
            .finish();
        let errors = [
            clash_api::Error::HttpStatus {
                operation: "rules",
                status: axum::http::StatusCode::NOT_FOUND,
                body: None,
            },
            clash_api::Error::Decode {
                operation: "rules",
                source: serde_json::from_str::<u32>(r#""private-value""#).unwrap_err(),
            },
        ];
        tracing::subscriber::with_default(subscriber, || {
            for error in errors {
                let failure =
                    anyhow::Error::new(ApiError::Protocol(error)).context("private-context");
                let mapped =
                    super::read_failure("/rules", ClashReadError::RulesUnavailable, failure);
                assert_eq!(mapped, ClashReadError::RulesUnavailable);
            }
        });

        log.rewind().unwrap();
        let mut output = String::new();
        log.read_to_string(&mut output).unwrap();
        assert!(!output.contains("private-"));
        let events: Vec<serde_json::Value> = output
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(events.len(), 2);
        for event in &events {
            assert_eq!(event["level"], "WARN");
            assert_eq!(event["fields"]["endpoint"], "/rules");
        }
        assert_eq!(events[0]["fields"]["status"], 404);
        assert_eq!(events[1]["fields"]["reason"], "response decode failed");
    }

    #[test]
    fn a_failed_live_settings_read_carries_neither_the_source_nor_its_context() {
        let failure = anyhow::anyhow!("GET https://user:error-sentinel@127.0.0.1:9090/configs")
            .context("body: {\"secret\":\"error-sentinel\"}");

        let error = super::public_settings(Err(failure)).unwrap_err();

        assert_eq!(error, ClashReadError::SettingsUnavailable);
        for rendered in [error.to_string(), format!("{error:?}")] {
            assert!(!rendered.contains("sentinel"), "{rendered}");
        }
        assert!(std::error::Error::source(&error).is_none());
    }

    /// Only a confirmed Meow kind serves the Meow-only reads; meow-alpha runs
    /// the same kind, while an unknown kind (service mode, still starting) or
    /// another core must not receive them.
    #[test]
    fn meow_reads_follow_the_applied_kind() {
        use nyanpasu_core_manager::CoreKind;

        assert!(super::meow_reads_served(Some(CoreKind::Meow)));
        for kind in [CoreKind::Mihomo, CoreKind::ClashRust] {
            assert!(!super::meow_reads_served(Some(kind)), "{kind:?}");
        }
        // A service-mode core with no confirmed apply, or a still starting
        // core, proves nothing.
        assert!(!super::meow_reads_served(None));
    }

    #[test]
    fn a_delay_query_falls_back_to_the_app_default_then_gstatic() {
        use nyanpasu_config::application::NyanpasuAppConfig;
        let mut app = NyanpasuAppConfig {
            default_latency_test: "https://cp.cloudflare.com/generate_204".into(),
            default_latency_timeout_ms: 3000,
            ..Default::default()
        };

        let query =
            super::delay_query(Some("https://example.com/".into()), None, None, &app).unwrap();
        assert_eq!(query.url.as_str(), "https://example.com/");
        assert_eq!(query.timeout, std::time::Duration::from_millis(3000));
        assert!(query.expected.is_none());

        let query = super::delay_query(Some(String::new()), None, None, &app).unwrap();
        assert_eq!(query.url.as_str(), "https://cp.cloudflare.com/generate_204");

        app.default_latency_test.clear();
        let query = super::delay_query(None, None, None, &app).unwrap();
        assert_eq!(query.url.as_str(), "http://www.gstatic.com/generate_204");
    }

    /// A group's own URL beats the app default, and the caller's URL beats the group's.
    #[test]
    fn a_delay_query_prefers_the_caller_then_the_group_then_the_app() {
        let app = nyanpasu_config::application::NyanpasuAppConfig {
            default_latency_test: "https://app.example/".into(),
            ..Default::default()
        };
        let group = || Some("https://group.example/".to_owned());

        let query = super::delay_query(None, group(), None, &app).unwrap();
        assert_eq!(query.url.as_str(), "https://group.example/");
        let query = super::delay_query(Some(String::new()), group(), None, &app).unwrap();
        assert_eq!(query.url.as_str(), "https://group.example/");
        let query = super::delay_query(Some("https://caller.example/".into()), group(), None, &app)
            .unwrap();
        assert_eq!(query.url.as_str(), "https://caller.example/");
        let query = super::delay_query(None, Some(String::new()), None, &app).unwrap();
        assert_eq!(query.url.as_str(), "https://app.example/");
    }

    #[test]
    fn a_delay_query_validates_the_expected_status() {
        let app = nyanpasu_config::application::NyanpasuAppConfig::default();
        let query = super::delay_query(None, None, Some("200-299".into()), &app).unwrap();
        assert_eq!(query.expected.unwrap().as_str(), "200-299");
        let query = super::delay_query(None, None, Some("*".into()), &app).unwrap();
        assert_eq!(query.expected.unwrap().as_str(), "*");
        assert!(
            super::delay_query(None, None, None, &app)
                .unwrap()
                .expected
                .is_none()
        );
        assert!(
            super::delay_query(None, None, Some(String::new()), &app)
                .unwrap()
                .expected
                .is_none()
        );
        assert!(super::delay_query(None, None, Some("not a status".into()), &app).is_err());
    }

    #[tokio::test]
    async fn public_only_delay_url_validation_blocks_private_caller_group_and_app_urls() {
        use nyanpasu_config::application::NyanpasuAppConfig;
        use nyanpasu_contracts::net::OutboundPolicy;

        let app = NyanpasuAppConfig {
            default_latency_test: "http://192.168.1.1/".into(),
            ..Default::default()
        };

        // Caller URL pointing to loopback is rejected.
        let q_caller = super::delay_query(
            Some("http://127.0.0.1:9090/version".into()),
            None,
            None,
            &app,
        )
        .unwrap();
        assert!(
            super::validate_delay_url(&q_caller.url, OutboundPolicy::PublicOnly)
                .await
                .is_err()
        );

        // Group URL pointing to LAN metadata IP is rejected.
        let q_group = super::delay_query(
            None,
            Some("http://169.254.169.254/latest/meta-data".into()),
            None,
            &app,
        )
        .unwrap();
        assert!(
            super::validate_delay_url(&q_group.url, OutboundPolicy::PublicOnly)
                .await
                .is_err()
        );

        // App default URL pointing to RFC1918 router IP is rejected.
        let q_app = super::delay_query(None, None, None, &app).unwrap();
        assert!(
            super::validate_delay_url(&q_app.url, OutboundPolicy::PublicOnly)
                .await
                .is_err()
        );

        // Unrestricted desktop mode permits loopback URLs.
        assert!(
            super::validate_delay_url(&q_caller.url, OutboundPolicy::Unrestricted)
                .await
                .is_ok()
        );
    }

    #[test]
    fn config_dto_preserves_absence_unknown_modes_and_valid_port_bounds() {
        let config = serde_json::from_value(serde_json::json!({
            "mode":"future-mode", "log-level":"trace", "mixed-port":0,
            "port":65535, "ipv6":false, "external-controller":"127.0.0.1:9090",
            "secret":"fixture-secret", "socket-port":100
        }))
        .unwrap();
        let dto = super::config_item(config).unwrap();
        assert_eq!(dto.mode.as_deref(), Some("future-mode"));
        assert_eq!(dto.log_level.as_deref(), Some("trace"));
        assert_eq!(dto.mixed_port, Some(0));
        assert_eq!(dto.port, Some(65535));
        assert_eq!(dto.ipv6, Some(false));
        assert_eq!(dto.socket_port, Some(100));
        assert_eq!(dto.secret.as_deref(), Some("fixture-secret"));
        assert!(dto.socks_port.is_none());
        assert!(dto.allow_lan.is_none());
        for field in [
            "port",
            "socket-port",
            "socks-port",
            "mixed-port",
            "redir-port",
            "tproxy-port",
        ] {
            for port in [-1, 65536] {
                let mut value = serde_json::json!({});
                value[field] = port.into();
                assert!(super::config_item(serde_json::from_value(value).unwrap()).is_err());
            }
        }
    }

    #[test]
    fn provider_dto_preserves_unknown_values_and_absence() {
        let provider = serde_json::from_value(serde_json::json!({
            "name":"provider", "behavior":"future", "format":"format-v2",
            "type":"remote-v2", "vehicleType":"transport-v2",
            "updatedAt":"2026-09-07T10:00:00+08:00"
        }))
        .unwrap();
        let item = serde_json::to_value(rule_provider_item(provider).unwrap()).unwrap();
        assert_eq!(
            item,
            serde_json::json!({
                "name":"provider", "behavior":"future", "format":"format-v2",
                "type":"remote-v2", "vehicleType":"transport-v2", "ruleCount":null,
                "updatedAt":"2026-09-07T10:00:00+08:00"
            })
        );
    }

    #[test]
    fn provider_dto_writes_a_utc_update_time_with_a_numeric_offset() {
        let provider = serde_json::from_value(serde_json::json!({
            "name":"provider", "updatedAt":"2026-09-07T02:00:00.5Z"
        }))
        .unwrap();

        let item = rule_provider_item(provider).unwrap();

        assert_eq!(
            item.updated_at.as_deref(),
            Some("2026-09-07T02:00:00.500+00:00")
        );
    }

    #[test]
    fn provider_dto_rejects_counts_outside_the_ui_contract() {
        for count in [-1, i64::from(u32::MAX) + 1] {
            let provider =
                serde_json::from_value(serde_json::json!({"name":"p","ruleCount":count})).unwrap();
            assert!(rule_provider_item(provider).is_err());
        }
    }

    /// The tests a core is asked for by a group test, in the order of their
    /// paths. `fixed` is the member the user pinned, if any.
    async fn group_test_requests(fixed: &str) -> Vec<String> {
        use std::sync::{Arc, Mutex};

        use axum::{
            Json, Router,
            extract::{Path, RawQuery},
            http::StatusCode,
            routing::get,
        };
        use serde_json::json;

        use crate::{
            actor_v2::test_support::{endpoint, server},
            client::{NyanpasuClient, test_support},
        };

        let requests = Arc::new(Mutex::new(Vec::new()));
        // One member that fails does not end the test of the others.
        let record = |kind: &'static str| {
            let requests = requests.clone();
            get(
                move |Path(name): Path<String>, RawQuery(query): RawQuery| async move {
                    assert!(query.unwrap_or_default().contains("expected=204"));
                    requests.lock().unwrap().push(format!("{kind}/{name}"));
                    let status = match name.as_str() {
                        "REJECT" => StatusCode::GATEWAY_TIMEOUT,
                        _ => StatusCode::OK,
                    };
                    (status, Json(json!({"delay": 1})))
                },
            )
        };
        let node = |name: &str| json!({"name": name, "type": "Direct", "udp": true, "history": []});
        let mut group = node("Auto");
        group["type"] = json!("URLTest");
        group["all"] = json!(["DIRECT", "REJECT"]);
        group["now"] = json!("DIRECT");
        group["fixed"] = json!(fixed);
        group["expectedStatus"] = json!("204");
        let proxies =
            json!({"proxies": {"Auto": group, "DIRECT": node("DIRECT"), "REJECT": node("REJECT")}});
        let router = Router::new()
            .route("/proxies", get(move || async { Json(proxies) }))
            .route(
                "/providers/proxies",
                get(|| async { Json(json!({"providers": {}})) }),
            )
            .route("/group/{name}/delay", record("group"))
            .route("/proxies/{name}/delay", record("node"));
        let (url, server) = server(router).await;
        let dir = tempfile::tempdir().unwrap();
        let args = test_support::test_client_args_with_endpoint(
            &dir,
            endpoint(url),
            test_support::profile_test_adapters(&dir),
        )
        .await;
        let client = NyanpasuClient::try_new(args).await.unwrap();

        client.test_group("Auto").await.unwrap();
        assert_eq!(
            client.test_group("Missing").await.unwrap_err(),
            ClashReadError::UnknownGroup
        );
        server.abort();
        let mut requests = requests.lock().unwrap().clone();
        requests.sort();
        requests
    }

    #[tokio::test]
    async fn a_pinned_group_is_tested_without_the_request_that_clears_its_pin() {
        assert_eq!(group_test_requests("").await, ["group/Auto"]);
        assert_eq!(
            group_test_requests("DIRECT").await,
            ["node/DIRECT", "node/REJECT"]
        );
    }
}
