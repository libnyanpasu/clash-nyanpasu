//! Missing geo databases for unbundled hosts, verified against the same catalog as the core.

use std::{fs, path::Path};

use crate::{
    catalog::{CoreCatalog, Geodata},
    space,
};

/// A missing database should not prevent installing the core itself.
pub(super) async fn fetch_missing(
    client: &reqwest::Client,
    catalog: &CoreCatalog,
    directory: &Path,
    core_size: u64,
) {
    for (name, data) in [
        ("Country.mmdb", Geodata::CountryMmdb),
        ("geosite.dat", Geodata::Geosite),
    ] {
        if directory.join(name).exists() {
            continue;
        }
        if let Err(error) = fetch(client, catalog, directory, name, data, core_size).await {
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
    catalog: &CoreCatalog,
    directory: &Path,
    name: &'static str,
    data: Geodata,
    core_size: u64,
) -> anyhow::Result<()> {
    let plan = catalog.plan_geodata(client, data, None).await?;
    let staging = tempfile::tempdir()?;
    // These are raw databases. Never publish a compressed archive as a database.
    anyhow::ensure!(
        plan.artifact().eq_ignore_ascii_case(name),
        "unexpected geodata artifact"
    );
    plan.download(client, &staging.path().join(name), |_, _| {})
        .await?;
    let directory = directory.to_owned();
    tokio::task::spawn_blocking(move || {
        publish(&staging.path().join(name), &directory, name, core_size)
    })
    .await
    .map_err(nyanpasu_owner_support::blocking::resume_panic)?
}

fn publish(source: &Path, directory: &Path, name: &str, core_size: u64) -> anyhow::Result<()> {
    fs::create_dir_all(directory)?;
    let size = fs::metadata(source)?.len();
    space::require(directory, size + core_size + space::MARGIN)?;
    let mut staged = tempfile::NamedTempFile::new_in(directory)?;
    std::io::copy(&mut fs::File::open(source)?, &mut staged)?;
    staged.as_file().sync_all()?;
    staged.persist_noclobber(directory.join(name))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_database_keeps_space_for_the_core_and_never_replaces_existing_data() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("verified");
        let data = dir.path().join("data");
        let country = data.join("Country.mmdb");
        fs::write(&source, "countries").unwrap();
        assert!(publish(&source, &data, "Country.mmdb", 1 << 60).is_err());
        assert_eq!(fs::read_dir(&data).unwrap().count(), 0);
        publish(&source, &data, "Country.mmdb", 0).unwrap();
        fs::write(&source, "other").unwrap();
        assert!(publish(&source, &data, "Country.mmdb", 0).is_err());
        assert_eq!(fs::read_dir(&data).unwrap().count(), 1);
        assert_eq!(fs::read_to_string(country).unwrap(), "countries");
    }
}
