//! Transitional publication for 2.0.x. No independent upstream version discovery.

use std::{fs, io::Write as _, path::PathBuf, time::Duration};

use anyhow::{Context as _, ensure};
use clap::Parser;
use futures::{TryStreamExt as _, stream};
use nyanpasu_updater::catalog::{CoreCatalog, LegacyManifest};

#[derive(Parser)]
struct Args {
    #[arg(long)]
    cache: PathBuf,
    #[arg(long)]
    output: PathBuf,
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let client = reqwest::Client::builder()
        .user_agent("nyanpasu-manifest-project")
        .timeout(Duration::from_secs(30))
        .build()?;
    let catalog =
        CoreCatalog::refresh(&client, &args.cache, CoreCatalog::native_platform()?).await?;
    let old: LegacyManifest = serde_json::from_slice(&fs::read(&args.output)?)?;
    let (next, urls) = old.project(catalog, &client).await?;
    publish(&args.output, &old, &next, urls, &client).await
}

async fn publish(
    path: &std::path::Path,
    old: &LegacyManifest,
    next: &LegacyManifest,
    urls: Vec<String>,
    client: &reqwest::Client,
) -> anyhow::Result<()> {
    stream::iter(urls.into_iter().map(Ok))
        .try_for_each_concurrent(4, |url| async move {
            let response = client.head(&url).send().await?;
            ensure!(
                response.status().is_success(),
                "legacy asset unavailable ({}) at {url}",
                response.status()
            );
            Ok::<_, anyhow::Error>(())
        })
        .await?;
    if next == old {
        return Ok(());
    }
    let mut pending =
        tempfile::NamedTempFile::new_in(path.parent().context("missing output directory")?)?;
    serde_json::to_writer_pretty(&mut pending, next)?;
    pending.write_all(b"\n")?;
    pending.as_file().sync_all()?;
    pending.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_missing_legacy_url_leaves_the_previous_manifest_untouched() {
        let app = axum::Router::new().route(
            "/missing",
            axum::routing::head(|| async { axum::http::StatusCode::NOT_FOUND }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/missing", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("version.json");
        let bytes = include_bytes!("../../../../manifest/version.json");
        fs::write(&path, bytes).unwrap();
        let old = serde_json::from_slice(bytes).unwrap();
        let mut data: serde_json::Value = serde_json::from_slice(bytes).unwrap();
        data["latest"]["mihomo"] = "v9.9.9".into();
        let next = serde_json::from_value(data).unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        assert!(
            publish(&path, &old, &next, vec![url], &client)
                .await
                .is_err()
        );
        assert_eq!(fs::read(path).unwrap(), bytes);
        server.abort();
    }
}
