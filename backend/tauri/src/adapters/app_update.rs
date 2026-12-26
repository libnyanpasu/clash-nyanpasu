//! Tauri updater, proxy, event, installer, and release-notes HTTP boundaries for
//! application updates.

mod declaration;

use std::{future::Future, sync::Arc, time::Duration};

use anyhow::{Context as _, Result, anyhow};
use async_trait::async_trait;
use nyanpasu_runtime_values::app_update::AppUpdateRelease;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio_util::sync::CancellationToken;

use nyanpasu_config::application::UpdateSource;
use nyanpasu_contracts::{
    bundle_metadata::BundleMetadata,
    core_compat::BlockReason,
    net::{SelfProxyPortSource, SystemProxySource},
};
use nyanpasu_core::client::app_update::{
    AppUpdateBackend, AppUpdateDownloadProgress, AppUpdateSettings, PreparedAppUpdate,
    VerifiedAppUpdate, policy,
};

struct DownloadCandidates(Vec<(UpdateSource, Update)>);

pub(crate) struct TauriAppUpdateBackend {
    app: tauri::AppHandle,
    proxy_port: Arc<dyn SelfProxyPortSource>,
    bundle_metadata: BundleMetadata,
    system_proxy: Arc<dyn SystemProxySource>,
}

impl TauriAppUpdateBackend {
    pub fn new(
        app: tauri::AppHandle,
        proxy_port: Arc<dyn SelfProxyPortSource>,
        bundle_metadata: BundleMetadata,
        system_proxy: Arc<dyn SystemProxySource>,
    ) -> Self {
        Self {
            app,
            proxy_port,
            bundle_metadata,
            system_proxy,
        }
    }
}

#[async_trait]
impl AppUpdateBackend for TauriAppUpdateBackend {
    async fn check(
        &self,
        settings: &AppUpdateSettings,
        cancellation: CancellationToken,
    ) -> Result<Option<PreparedAppUpdate>> {
        let check = async {
            let channel = settings.channel;
            let local = semver::Version::parse(self.bundle_metadata.app_version)?;
            let build_time = self.bundle_metadata.build_date.parse::<jiff::Timestamp>()?;
            let installed = self.bundle_metadata.release_channel;
            let mut offered = None;
            for feed in policy::update_feeds(installed, channel) {
                let local = local.clone();
                let mut builder = self
                    .app
                    .updater_builder()
                    .endpoints(
                        crate::bundle::update_endpoints(feed)
                            .into_iter()
                            .map(|endpoint| endpoint.parse())
                            .collect::<std::result::Result<Vec<_>, _>>()?,
                    )?
                    .timeout(Duration::from_secs(30))
                    .configure_client(|client| {
                        client
                            .connect_timeout(Duration::from_secs(15))
                            .read_timeout(Duration::from_secs(60))
                    })
                    .version_comparator(move |_, remote| {
                        crate::bundle::is_newer_in_feed(feed, channel, &local, &remote, build_time)
                    })
                    .on_before_exit({
                        let app = self.app.clone();
                        move || {
                            crate::utils::exit::shutdown_before_exit_blocking(&app);
                            app.cleanup_before_exit();
                        }
                    });
                if let Some(port) = self.proxy_port.mixed_port() {
                    builder = builder.proxy(nyanpasu_net::policy::get_self_proxy(port).parse()?);
                }
                if let Ok(Some(proxy)) = self.system_proxy.system_proxy() {
                    builder = builder.proxy(proxy.parse().context("invalid system proxy")?);
                }
                offered = builder.build()?.check().await?;
                if offered.is_some() {
                    break;
                }
            }
            let Some(mut update) = offered else {
                return Ok(None);
            };
            // The check has a total deadline; package downloads only have connection
            // and stalled-read deadlines, so a large, steadily downloading package
            // is not interrupted by the check's short timeout.
            update.timeout = None;
            let config = self.app.config();
            let key = config
                .plugins
                .0
                .get("updater")
                .and_then(|value| value["pubkey"].as_str())
                .context(BlockReason::InvalidPolicy)?;
            let declaration = declaration::verify(
                &update.raw_json["platforms"][&update.target]["core_compat"],
                key,
                &update.version,
                channel,
                &update.target,
            )
            .context(BlockReason::InvalidPolicy)?;
            let identity = format!(
                "{:?}|{}|{}|{}|{:?}|{}",
                channel,
                update.target,
                update.version,
                update.signature,
                update.date,
                String::from(declaration.declaration_sha256),
            );
            let candidates = crate::bundle::update_download_urls(
                &update.download_url,
                &settings.sources,
                &update.raw_json,
                &update.target,
            )?
            .into_iter()
            .map(|(source, url)| {
                let mut candidate = update.clone();
                candidate.download_url = url;
                (source, candidate)
            })
            .collect::<Vec<_>>();
            Ok(Some(PreparedAppUpdate {
                identity,
                declaration,
                release: AppUpdateRelease {
                    version: update.version,
                    date: update.date.map(|date| {
                        date.format(&time::format_description::well_known::Rfc3339)
                            .expect("release dates have an RFC3339 representation")
                    }),
                    body: update.body,
                },
                context: Arc::new(DownloadCandidates(candidates)),
            }))
        };
        tokio::select! {
            biased;
            () = cancellation.cancelled() => anyhow::bail!("application update check cancelled"),
            result = check => result,
        }
    }

    async fn download(
        &self,
        update: PreparedAppUpdate,
        cancellation: CancellationToken,
        progress: Arc<dyn Fn(AppUpdateDownloadProgress) + Send + Sync>,
    ) -> Result<VerifiedAppUpdate> {
        let candidates = update
            .context
            .downcast_ref::<DownloadCandidates>()
            .context("application update has no platform download context")?;
        let declaration = &update.declaration;
        let (source, bytes) = download_first(&candidates.0, &cancellation, |source, candidate| {
            let progress = progress.clone();
            async move {
                progress(AppUpdateDownloadProgress::Attempt { source });
                let mut downloaded = 0;
                let bytes = candidate
                    .download(
                        |chunk, total| {
                            downloaded += chunk as u64;
                            progress(AppUpdateDownloadProgress::Chunk { downloaded, total });
                        },
                        || progress(AppUpdateDownloadProgress::Verifying),
                    )
                    .await?;
                declaration.verify_package(&bytes)?;
                Ok::<_, anyhow::Error>(bytes)
            }
        })
        .await?;
        Ok(VerifiedAppUpdate {
            bytes: Arc::new(bytes),
            source,
        })
    }

    async fn install(&self, update: PreparedAppUpdate, package: VerifiedAppUpdate) -> Result<()> {
        let candidates = update
            .context
            .downcast_ref::<DownloadCandidates>()
            .context("application update has no platform installer context")?;
        update.declaration.verify_package(&package.bytes)?;
        let installer = candidates
            .0
            .iter()
            .find(|(source, _)| *source == package.source)
            .map(|(_, update)| update.clone())
            .context("verified package source has no installer context")?;
        let installed =
            match tokio::task::spawn_blocking(move || installer.install(package.bytes.as_slice()))
                .await
            {
                Ok(result) => result,
                Err(error) => match error.try_into_panic() {
                    Ok(panic) => std::panic::resume_unwind(panic),
                    Err(error) => return Err(error.into()),
                },
            };
        if let Err(error) = installed {
            // An installer may fail after its exit hook shut down the owners.
            // Relaunch the installed version instead of leaving a stopped app.
            if crate::utils::exit::has_shut_down(&self.app) {
                crate::utils::help::restart_application(&self.app);
            }
            return Err(error.into());
        }
        crate::utils::help::restart_application(&self.app);
        Ok(())
    }
}

async fn download_first<T: Clone, F, Fut, E>(
    candidates: &[(UpdateSource, T)],
    cancellation: &CancellationToken,
    mut download: F,
) -> Result<(UpdateSource, Vec<u8>)>
where
    F: FnMut(UpdateSource, T) -> Fut,
    Fut: Future<Output = std::result::Result<Vec<u8>, E>>,
    E: std::fmt::Display,
{
    let mut errors = Vec::new();
    for (source, candidate) in candidates {
        // Only explicit owner cancellation drops the HTTP future. A caller
        // leaving the page or dropping an RPC waiter does not reach this token.
        let result = tokio::select! {
            biased;
            () = cancellation.cancelled() => anyhow::bail!("application update download cancelled"),
            result = download(*source, candidate.clone()) => result,
        };
        match result {
            Ok(bytes) => return Ok((*source, bytes)),
            Err(error) => errors.push(format!("{source:?}: {error}")),
        }
    }
    Err(anyhow!(
        "All update package sources failed:\n{}",
        errors.join("\n")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn signature_or_download_failure_tries_the_next_source_in_order() {
        let candidates = [
            (UpdateSource::Nyanpasu, Err("signature failure")),
            (UpdateSource::Sourceforge, Err("404 not found")),
            (UpdateSource::Ghfast, Ok(vec![1, 2, 3])),
            (UpdateSource::Github, Ok(vec![4])),
        ];
        let mut attempts = Vec::new();
        let (source, bytes) = download_first(
            &candidates,
            &CancellationToken::new(),
            |source, response| {
                attempts.push(source);
                std::future::ready(response)
            },
        )
        .await
        .unwrap();
        assert_eq!(
            attempts,
            [
                UpdateSource::Nyanpasu,
                UpdateSource::Sourceforge,
                UpdateSource::Ghfast
            ]
        );
        assert_eq!(source, UpdateSource::Ghfast);
        assert_eq!(bytes, [1, 2, 3]);
    }

    #[tokio::test]
    async fn all_source_failures_keep_their_causes() {
        let candidates: [(UpdateSource, Result<Vec<u8>, &str>); 2] = [
            (UpdateSource::Nyanpasu, Err("download failure")),
            (UpdateSource::Github, Err("signature failure")),
        ];
        let error = download_first(&candidates, &CancellationToken::new(), |_, result| {
            std::future::ready(result)
        })
        .await
        .unwrap_err();
        assert!(error.to_string().contains("Nyanpasu: download failure"));
        assert!(error.to_string().contains("Github: signature failure"));
    }

    #[tokio::test]
    async fn cancellation_ends_a_stalled_attempt_without_trying_another_source() {
        let candidates = [(UpdateSource::Nyanpasu, ()), (UpdateSource::Github, ())];
        let cancellation = CancellationToken::new();
        let signal = cancellation.clone();
        let mut attempts = Vec::new();
        let error = download_first(&candidates, &cancellation, |source, ()| {
            attempts.push(source);
            signal.cancel();
            std::future::pending::<Result<Vec<u8>, &str>>()
        })
        .await
        .unwrap_err();
        assert_eq!(attempts, [UpdateSource::Nyanpasu]);
        assert!(error.to_string().contains("cancelled"));
    }
}
