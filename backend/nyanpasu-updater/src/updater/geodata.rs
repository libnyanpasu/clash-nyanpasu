//! Geo databases for a host whose package does not bring them.
//!
//! Without them a core downloads its own from GitHub, again for every configuration check,
//! because each check runs in a new directory.

use std::{path::Path, time::Duration};

use anyhow::Context as _;
use nyanpasu_config::application::ClashCore;
use tokio::io::AsyncWriteExt as _;

use super::mirrors;
use crate::space;

/// The installed name, and the asset of the release the desktop packages bundle.
const DATABASES: [(&str, &str); 2] = [
    ("Country.mmdb", "country.mmdb"),
    ("geosite.dat", "geosite.dat"),
];
const RELEASE: &str = "https://github.com/MetaCubeX/meta-rules-dat/releases/download/latest";
/// The databases are tens of megabytes, which a slow line does not move within the client's
/// own limit.
const TIMEOUT: Duration = Duration::from_secs(600);

/// Downloads the databases `directory` lacks. A core is installed without them too, so a
/// failure is only logged; the next core download tries again.
pub(super) async fn fetch_missing(
    client: &reqwest::Client,
    mirror: &str,
    directory: &Path,
    core: ClashCore,
    core_size: u64,
) {
    for (name, asset) in DATABASES {
        if directory.join(name).exists() {
            continue;
        }
        if let Err(error) = fetch(client, mirror, directory, name, asset, core, core_size).await {
            tracing::warn!(
                error = format!("{error:#}"),
                name,
                "could not download a geo database"
            );
        }
    }
}

async fn fetch(
    client: &reqwest::Client,
    mirror: &str,
    directory: &Path,
    name: &str,
    asset: &str,
    core: ClashCore,
    core_size: u64,
) -> anyhow::Result<()> {
    let mut response = client
        .get(mirrors::parse_gh_url(
            mirror,
            &format!("{RELEASE}/{asset}"),
        )?)
        .timeout(TIMEOUT)
        .send()
        .await?
        .error_for_status()?;
    let size = response
        .content_length()
        .context("the server did not state the size")?;
    // The core comes first: it still has to fit after the database.
    space::require(directory, size + core_size + space::MARGIN)?;
    // Fixed, so that it replaces what an interrupted download left, and apart from the one of
    // another core updating at the same time.
    let incomplete = directory.join(format!(".{name}.{core}.new"));
    let written = async {
        let mut file = tokio::fs::File::create(&incomplete).await?;
        while let Some(chunk) = response.chunk().await? {
            file.write_all(&chunk).await?;
        }
        file.sync_all().await?;
        tokio::fs::rename(&incomplete, directory.join(name)).await?;
        anyhow::Ok(())
    }
    .await;
    if written.is_err() {
        let _ = tokio::fs::remove_file(&incomplete).await;
    }
    written
}

#[cfg(test)]
mod tests {
    use axum::{Router, http::StatusCode, routing::get};

    use super::*;

    async fn mirror() -> String {
        let path = format!("/{RELEASE}");
        let app = Router::new()
            .route(
                &format!("{path}/country.mmdb"),
                get(|| async { "countries" }),
            )
            .route(
                &format!("{path}/geosite.dat"),
                get(|| async { StatusCode::BAD_GATEWAY }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mirror = format!("http://{}/", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        mirror
    }

    #[tokio::test]
    async fn a_missing_database_is_written_whole_and_a_failed_one_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        fetch_missing(
            &reqwest::Client::new(),
            &mirror().await,
            dir.path(),
            ClashCore::Mihomo,
            0,
        )
        .await;
        let names: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["Country.mmdb"]);
        assert_eq!(
            std::fs::read_to_string(dir.path().join("Country.mmdb")).unwrap(),
            "countries"
        );
    }

    #[tokio::test]
    async fn an_installed_database_stays_and_the_core_keeps_its_space() {
        let dir = tempfile::tempdir().unwrap();
        let (client, mirror) = (reqwest::Client::new(), mirror().await);
        let country = dir.path().join("Country.mmdb");
        fetch_missing(&client, &mirror, dir.path(), ClashCore::Mihomo, 1 << 60).await;
        assert!(!country.exists());

        std::fs::write(&country, "installed").unwrap();
        fetch_missing(&client, &mirror, dir.path(), ClashCore::Mihomo, 0).await;
        assert_eq!(std::fs::read_to_string(&country).unwrap(), "installed");
    }
}
