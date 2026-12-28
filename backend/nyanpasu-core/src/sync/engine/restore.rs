//! Puts a snapshot's pre-images back through the owners.
//!
//! An owner keeps its document in memory. Bytes written behind it are not
//! pushed by the next cycle, and the owner's next commit overwrites them.

use nyanpasu_config::sync::{DocumentError, PortableDocument};
use nyanpasu_migration::modules::{
    application::ApplicationFormat, clash_config::ClashConfigFormat, profiles::ProfilesFormat,
};
use nyanpasu_persistence::format::Format;
use snafu::{ResultExt as _, Snafu};

use super::{
    APPLICATION_ITEM, ApplyError, ApplyOutcome, BTreeMap, BTreeSet, CLASH_ITEM, CycleError,
    FileChange, LogicalPath, PROFILES_ITEM, Scan, SyncPorts, apply_file_blocking, fixed_key,
    held_by, profile_files, project_application, project_clash, project_profiles, scan,
};

#[derive(Debug, Snafu)]
pub(in crate::sync) enum RestoreError {
    #[snafu(display("failed to read the snapshot"))]
    Load { source: ApplyError },
    #[snafu(display("failed to read the current configuration"))]
    Current { source: CycleError },
    #[snafu(display("these items were not restored: {}", failed.join("; ")))]
    Items { failed: Vec<String> },
}

pub(in crate::sync) async fn restore_snapshot(
    ports: &SyncPorts,
    snapshot_id: &str,
) -> Result<(), RestoreError> {
    let snapshots = std::sync::Arc::clone(&ports.snapshots);
    let id = snapshot_id.to_owned();
    let snapshot = nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || snapshots.load_for_restore(&id)).await,
    )
    .context(LoadSnafu)?;
    let scan = scan(ports).await.context(CurrentSnafu)?;
    let mut pre_images = snapshot.pre_images;
    let mut failed: Vec<String> = snapshot.failures.iter().map(ToString::to_string).collect();
    let catalog = fixed_key(PROFILES_ITEM);
    let has_catalog = pre_images.contains_key(&catalog);
    let mut profiles_blocked = snapshot.failures.iter().any(|failure| {
        matches!(failure, ApplyError::File { path, .. }
            if path == PROFILES_ITEM || (has_catalog && path.starts_with("profiles/")))
    });
    pre_images.retain(|logical, bytes| {
        if logical.as_str().starts_with("profiles/") && std::str::from_utf8(bytes).is_err() {
            failed.push(format!("{logical}: snapshot text is not valid UTF-8"));
            profiles_blocked |= has_catalog;
            return false;
        }
        true
    });
    let mut promoted = BTreeSet::new();
    for (logical, bytes) in &pre_images {
        if logical
            .as_str()
            .strip_prefix("profiles/")
            .is_some_and(|name| promoted.contains(name))
        {
            continue;
        }
        if profiles_blocked && held_by(&catalog, logical.as_str()) {
            failed.push(format!(
                "{logical}: the profile catalog and its files must be restored together"
            ));
            continue;
        }
        let reason = match restore_item(ports, &scan, &pre_images, logical, bytes).await {
            Ok(ApplyOutcome::ProfilesCommitted { files, .. }) => {
                promoted = files;
                continue;
            }
            Ok(ApplyOutcome::Committed { .. }) => continue,
            Ok(ApplyOutcome::Refused { reason } | ApplyOutcome::Unavailable { reason }) => reason,
            Ok(ApplyOutcome::VersionConflict) => {
                "it changed during the restore, or its profile no longer exists".to_owned()
            }
            Err(ApplyError::File { path, reason }) if path == logical.as_str() => reason,
            Err(error) => error.to_string(),
        };
        if logical == &catalog {
            profiles_blocked = true;
        }
        failed.push(format!("{logical}: {reason}"));
    }
    snafu::ensure!(failed.is_empty(), ItemsSnafu { failed });
    Ok(())
}

async fn restore_item(
    ports: &SyncPorts,
    scan: &Scan,
    pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
    logical: &LogicalPath,
    bytes: &[u8],
) -> Result<ApplyOutcome, ApplyError> {
    let portable = ports.portable.as_ref();
    match logical.as_str() {
        APPLICATION_ITEM => {
            let document = decode::<ApplicationFormat, _>(logical, bytes, project_application)?;
            portable
                .apply_application(scan.application_version, &document)
                .await
        }
        CLASH_ITEM => {
            let document = decode::<ClashConfigFormat, _>(logical, bytes, project_clash)?;
            portable.apply_clash(scan.clash_version, &document).await
        }
        PROFILES_ITEM => {
            let document = decode::<ProfilesFormat, _>(logical, bytes, project_profiles)?;
            let files = profile_files(scan, pre_images);
            portable
                .apply_profiles(scan.profiles_version, &document, files)
                .await
        }
        key => {
            let change = FileChange {
                logical,
                scanned: scan.file(logical),
                replacement: Some(bytes),
            };
            if key.starts_with("profiles/") {
                let active = scan.active_profile.as_deref();
                portable
                    .apply_profile_file(ports.files.as_ref(), change, active)
                    .await
            } else {
                apply_file_blocking(&ports.files, change).await
            }
        }
    }
}

fn decode<F, T>(
    logical: &LogicalPath,
    bytes: &[u8],
    project: impl FnOnce(&T) -> Result<PortableDocument, DocumentError>,
) -> Result<PortableDocument, ApplyError>
where
    F: Format + Default,
    T: serde::de::DeserializeOwned + Default,
{
    let invalid = |reason: String| ApplyError::File {
        path: logical.to_string(),
        reason,
    };
    let state: T = if bytes.is_empty() {
        T::default()
    } else {
        F::default()
            .deserialize(bytes)
            .map_err(|error| invalid(format!("failed to decode snapshot YAML: {error:#}")))?
    };
    project(&state).map_err(|error| invalid(format!("failed to project snapshot fields: {error}")))
}
