//! HTTP icon and diagnostic adapters using injected metadata and live proxy settings.

use std::{sync::Arc, time::Duration};

use anyhow::{Context as _, Result};
use bytes::Bytes;
use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata,
    net::{
        IconFetcher, NetworkDiagnostics, OutboundPolicy, SystemProxySource, validate_outbound_url,
    },
};
use url::Url;

use crate::{
    outbound::{DEFAULT_MAX_ICON_BYTES, apply_outbound_policy, read_bounded_bytes},
    policy::{self, NyanpasuReqwestProxyExt as _},
};

/// Builds a fresh policy-configured client for each operation, using its caller-supplied port.
pub struct ReqwestNetworkAdapter {
    metadata: BundleMetadata,
    system_proxy: Arc<dyn SystemProxySource>,
    outbound_policy: OutboundPolicy,
    max_icon_bytes: usize,
}

impl ReqwestNetworkAdapter {
    /// Keeps stable metadata and a live proxy reader; no session port is captured.
    pub fn new(metadata: BundleMetadata, system_proxy: Arc<dyn SystemProxySource>) -> Self {
        Self {
            metadata,
            system_proxy,
            outbound_policy: OutboundPolicy::Unrestricted,
            max_icon_bytes: DEFAULT_MAX_ICON_BYTES,
        }
    }

    #[must_use]
    pub fn with_outbound_policy(mut self, policy: OutboundPolicy) -> Self {
        self.outbound_policy = policy;
        self
    }

    #[must_use]
    pub fn with_max_icon_bytes(mut self, max_icon_bytes: usize) -> Self {
        self.max_icon_bytes = max_icon_bytes;
        self
    }

    fn build_client(&self, self_proxy_port: u16) -> Result<reqwest::Client> {
        let mut builder = apply_outbound_policy(
            reqwest::ClientBuilder::new()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(30)),
            self.outbound_policy,
        );
        if self_proxy_port != 0 {
            builder = builder.swift_set_nyanpasu_proxy(self_proxy_port, self.system_proxy.as_ref());
        } else {
            builder = builder.no_proxy();
        }
        let app_version = self.metadata.app_version;
        let client = builder
            .user_agent(format!("clash-nyanpasu/{app_version}"))
            .build()?;
        Ok(client)
    }
}

#[async_trait::async_trait]
impl IconFetcher for ReqwestNetworkAdapter {
    async fn fetch(&self, url: &Url, self_proxy_port: u16) -> Result<(String, Bytes)> {
        let client = self.build_client(self_proxy_port)?;
        if self.outbound_policy == OutboundPolicy::PublicOnly {
            validate_outbound_url(url, self.outbound_policy)?;
        }
        let response = client.get(url.clone()).send().await?.error_for_status()?;
        let mime = response
            .headers()
            .get("content-type")
            .context("icon response has no content-type")?
            .to_str()?
            .to_owned();
        let bytes = read_bounded_bytes(response, self.max_icon_bytes).await?;
        Ok((mime, bytes))
    }
}

#[async_trait::async_trait]
impl NetworkDiagnostics for ReqwestNetworkAdapter {
    #[tracing_attributes::instrument(skip(self), fields(metadata = ?self.metadata))]
    async fn url_delay_test(
        &self,
        url: &str,
        expected_status: u16,
        self_proxy_port: u16,
    ) -> Option<u64> {
        let parsed = Url::parse(url).ok()?;
        validate_outbound_url(&parsed, self.outbound_policy).ok()?;
        // heat up
        let client = self.build_client(self_proxy_port).ok()?;
        let _ = tokio::time::timeout(Duration::from_secs(10), client.get(url).send())
            .await
            .ok()?
            .ok()?;
        let tick = tokio::time::Instant::now();
        let response = tokio::time::timeout(Duration::from_secs(10), client.get(url).send())
            .await
            .ok()?
            .ok()?;
        if response.status().as_u16() != expected_status {
            return None;
        }
        Some(tick.elapsed().as_millis() as u64)
    }

    #[tracing_attributes::instrument(skip(self), fields(metadata = ?self.metadata))]
    async fn get_ipsb_asn(&self, self_proxy_port: u16) -> Result<serde_json::Value> {
        let client = policy::get_reqwest_client(
            self_proxy_port,
            &self.metadata,
            self.system_proxy.as_ref(),
        )?;
        let response = client
            .get("https://api.ip.sb/geoip")
            .send()
            .await?
            .error_for_status()?;
        let data: serde_json::Value = response.json().await?;
        Ok(data)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use nyanpasu_contracts::{
        bundle_metadata::TEST_BUNDLE_METADATA,
        net::{IconFetcher as _, MockSystemProxySource},
    };
    use url::Url;

    use super::ReqwestNetworkAdapter;

    #[tokio::test]
    async fn system_proxy_is_read_for_each_operation() {
        let mut source = MockSystemProxySource::new();
        source.expect_system_proxy().times(2).returning(|| Ok(None));
        let adapter = ReqwestNetworkAdapter::new(TEST_BUNDLE_METADATA, Arc::new(source));
        // An unsupported scheme exercises client construction without making an outbound request.
        let url = Url::parse("file:///icon.png").unwrap();

        for port in [7891, 7892] {
            let error = adapter.fetch(&url, port).await.unwrap_err();
            assert!(error.is::<reqwest::Error>());
        }
    }

    #[tokio::test]
    async fn public_only_blocks_private_icon_and_delay_targets_and_enforces_streaming_size_cap() {
        use axum::{Router, response::Redirect, routing::get};
        use nyanpasu_contracts::net::{NetworkDiagnostics as _, OutboundPolicy};
        use tokio::net::TcpListener;

        let app = Router::new()
            .route(
                "/big.png",
                get(|| async { ([("content-type", "image/png")], vec![b'a'; 4096]) }),
            )
            .route("/redir", get(|| async { Redirect::temporary("/big.png") }));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let mut source = MockSystemProxySource::new();
        source.expect_system_proxy().returning(|| Ok(None));
        let public_adapter = ReqwestNetworkAdapter::new(TEST_BUNDLE_METADATA, Arc::new(source))
            .with_outbound_policy(OutboundPolicy::PublicOnly);

        let local_icon = Url::parse(&format!("http://{addr}/big.png")).unwrap();
        assert!(public_adapter.fetch(&local_icon, 0).await.is_err());
        assert!(
            public_adapter
                .url_delay_test(&format!("http://{addr}/big.png"), 200, 0)
                .await
                .is_none()
        );

        // Even under unrestricted desktop mode, streaming byte cap aborts oversized icons.
        let mut source2 = MockSystemProxySource::new();
        source2.expect_system_proxy().returning(|| Ok(None));
        let capped_adapter = ReqwestNetworkAdapter::new(TEST_BUNDLE_METADATA, Arc::new(source2))
            .with_max_icon_bytes(1024);
        let err = capped_adapter.fetch(&local_icon, 0).await.unwrap_err();
        assert!(
            err.to_string().contains("exceeded maximum allowed size"),
            "unexpected error: {err:#}"
        );
    }
}
