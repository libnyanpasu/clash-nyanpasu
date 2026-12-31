//! Shared reqwest proxy and user-agent policy; the system proxy is read per operation.

use anyhow::Result;
use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata,
    net::{SelfProxyPortSource, SystemProxySource},
    sync::SyncNetwork,
};

/// The app's own mixed port as a proxy URL. Callers pass the port the facade
/// reports (`NyanpasuClient::clash_info`): the confirmed session binding, else
/// the configured start port.
pub fn get_self_proxy(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// Adds proxies in the legacy order without failing on invalid proxy URLs.
pub trait NyanpasuReqwestProxyExt {
    /// Adds HTTP, HTTPS and catch-all proxy entries for one URL.
    fn swift_set_proxy(self, url: &str) -> Self;

    /// Adds self-proxy entries before reading and adding the live system proxy.
    fn swift_set_nyanpasu_proxy(
        self,
        self_proxy_port: u16,
        system_proxy: &dyn SystemProxySource,
    ) -> Self;
}

impl NyanpasuReqwestProxyExt for reqwest::ClientBuilder {
    fn swift_set_proxy(self, url: &str) -> Self {
        let mut builder = self;
        if let Ok(proxy) = reqwest::Proxy::http(url) {
            builder = builder.proxy(proxy);
        }
        if let Ok(proxy) = reqwest::Proxy::https(url) {
            builder = builder.proxy(proxy);
        }
        if let Ok(proxy) = reqwest::Proxy::all(url) {
            builder = builder.proxy(proxy);
        }
        builder
    }

    fn swift_set_nyanpasu_proxy(
        self,
        self_proxy_port: u16,
        system_proxy: &dyn SystemProxySource,
    ) -> Self {
        let mut builder = self;
        if self_proxy_port != 0 {
            builder = builder.swift_set_proxy(&get_self_proxy(self_proxy_port));
        }
        if let Ok(Some(proxy)) = system_proxy.system_proxy() {
            builder = builder.swift_set_proxy(&proxy);
        }
        builder
    }
}

// TODO: 添加自定义 User-Agent 等配置，说白了就是重构一下 prfitem 的那坨代码
/// Builds an icon/diagnostics client using live proxies and the app-version user agent.
///
/// # Errors
/// Returns the reqwest client-construction error without discarding its source.
pub fn get_reqwest_client(
    self_proxy_port: u16,
    metadata: &BundleMetadata,
    system_proxy: &dyn SystemProxySource,
) -> Result<reqwest::Client> {
    let builder = reqwest::ClientBuilder::new();
    let app_version = metadata.app_version;
    let client = builder
        .swift_set_nyanpasu_proxy(self_proxy_port, system_proxy)
        .user_agent(format!("clash-nyanpasu/{app_version}"))
        .build()?;
    Ok(client)
}

/// Builds the transport for a single sync operation. An unavailable core must
/// never cause credentials to leave through a different route.
///
/// # Errors
/// Returns an error if the requested proxy or client cannot be constructed.
pub fn sync_client(
    network: SyncNetwork,
    metadata: &BundleMetadata,
    ports: &dyn SelfProxyPortSource,
    system: &dyn SystemProxySource,
) -> Result<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .user_agent(format!("clash-nyanpasu/{}", metadata.app_version));
    let proxy = match network {
        SyncNetwork::Direct => None,
        SyncNetwork::System => system.system_proxy()?,
        SyncNetwork::ThroughCore => {
            let port = ports
                .mixed_port()
                .filter(|&port| port != 0)
                .ok_or_else(|| anyhow::anyhow!("no active core mixed port"))?;
            Some(get_self_proxy(port))
        }
    };
    if let Some(proxy) = proxy {
        builder = builder.proxy(reqwest::Proxy::all(proxy)?);
    }
    Ok(builder.build()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_contracts::{
        bundle_metadata::TEST_BUNDLE_METADATA,
        net::{MockSelfProxyPortSource, MockSystemProxySource},
    };
    use tokio::net::TcpListener;

    async fn endpoint() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let router = axum::Router::new().fallback(move || async move { port.to_string() });
            axum::serve(listener, router).await.unwrap();
        });
        port
    }

    async fn destination(client: reqwest::Client, port: u16) -> u16 {
        client
            .get(format!("http://127.0.0.1:{port}/"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap()
            .parse()
            .unwrap()
    }

    #[tokio::test]
    async fn a_zero_port_does_not_intercept_a_direct_request() {
        let port = endpoint().await;
        let mut system = MockSystemProxySource::new();
        system.expect_system_proxy().returning(|| Ok(None));
        let client = reqwest::Client::builder()
            .no_proxy()
            .swift_set_nyanpasu_proxy(0, &system)
            .build()
            .unwrap();
        assert_eq!(destination(client, port).await, port);
    }

    #[tokio::test]
    async fn sync_uses_only_the_selected_route_and_reads_each_new_binding() {
        let direct = endpoint().await;
        let os = endpoint().await;
        let first = endpoint().await;
        let next = endpoint().await;
        let mut system = MockSystemProxySource::new();
        system
            .expect_system_proxy()
            .once()
            .returning(move || Ok(Some(get_self_proxy(os))));
        let mut ports = MockSelfProxyPortSource::new();
        for port in [Some(first), Some(next), Some(0), None] {
            ports.expect_mixed_port().once().return_const(port);
        }
        let build = |mode| sync_client(mode, &TEST_BUNDLE_METADATA, &ports, &system);
        assert_eq!(
            destination(build(SyncNetwork::Direct).unwrap(), direct).await,
            direct
        );
        assert_eq!(
            destination(build(SyncNetwork::System).unwrap(), direct).await,
            os
        );
        for expected in [first, next] {
            assert_eq!(
                destination(build(SyncNetwork::ThroughCore).unwrap(), direct).await,
                expected
            );
        }
        assert!(build(SyncNetwork::ThroughCore).is_err());
        assert!(build(SyncNetwork::ThroughCore).is_err());
    }
}
