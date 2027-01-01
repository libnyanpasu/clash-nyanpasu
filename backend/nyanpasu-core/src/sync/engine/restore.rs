//! Puts a snapshot's pre-images back through the owners.
//!
//! An owner keeps its document in memory. Bytes written behind it are not
//! pushed by the next cycle, and the owner's next commit overwrites them.

use std::collections::{BTreeMap, BTreeSet};

use nyanpasu_config::{
    profile::Profiles,
    sync::{
        self, ObjectId, PortableDocument,
        restore::{self, Origin},
    },
};
use nyanpasu_paths::LogicalPath;
use snafu::{ResultExt as _, Snafu};

use super::{
    PreImage,
    error::CycleError,
    local::{self, FileObjects},
    store_snapshot,
};
use crate::sync::ports::{
    APPLICATION_ITEM, ApplyError, ApplyOutcome, CLASH_ITEM, FileChange, PROFILES_ITEM,
    ProfileCapture, SnapshotContents, SnapshotOrigin, SyncPorts,
};

#[derive(Debug, Snafu)]
pub(in crate::sync) enum RestoreError {
    #[snafu(display("failed to read the snapshot: {source}"))]
    Load { source: ApplyError },
    #[snafu(display("nothing was restored: the current values could not be snapshotted"))]
    Backup { source: CycleError },
    #[snafu(display("these items were not restored: {}", failed.join("; ")))]
    Items { failed: Vec<String> },
}

/// Number of items restored through their owners.
#[derive(Debug, serde::Serialize, specta::Type)]
pub struct RestoreReport {
    pub restored: usize,
}

async fn load(ports: &SyncPorts, snapshot_id: &str) -> Result<SnapshotContents, RestoreError> {
    let snapshots = std::sync::Arc::clone(&ports.snapshots);
    let id = snapshot_id.to_owned();
    let snapshot = nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || snapshots.load_for_restore(&id)).await,
    )
    .context(LoadSnafu)?;
    Ok(snapshot)
}

pub(in crate::sync) async fn restore_snapshot(
    ports: &SyncPorts,
    snapshot_id: &str,
) -> Result<RestoreReport, RestoreError> {
    let SnapshotContents {
        origin,
        mut pre_images,
        failures,
    } = load(ports, snapshot_id).await?;
    let catalog = local::fixed_key(PROFILES_ITEM);
    let mut failed: Vec<String> = failures.iter().map(ToString::to_string).collect();
    let has_catalog = pre_images.contains_key(&catalog);
    let mut profiles_blocked = failures.iter().any(|failure| {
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
    let current = RestoreCapture::read(ports, &pre_images, has_catalog, profiles_blocked).await;
    // What the restore replaces is snapshotted first, so that it can be undone.
    store_snapshot(
        ports,
        current.replaced_by(&pre_images),
        Some(snapshot_id.to_owned()),
        None,
    )
    .await
    .context(BackupSnafu)?;
    let mut promoted = BTreeSet::new();
    let mut restored = 0;
    for (logical, bytes) in &pre_images {
        if logical
            .as_str()
            .strip_prefix("profiles/")
            .is_some_and(|name| promoted.contains(name))
        {
            continue;
        }
        if profiles_blocked && local::held_by(&catalog, logical.as_str()) {
            failed.push(format!(
                "{logical}: the profile catalog and its files must be restored together"
            ));
            continue;
        }
        let reason = match restore_item(ports, &current, &pre_images, logical, bytes, &origin).await
        {
            Ok(ApplyOutcome::ProfilesCommitted { files, deferred }) => {
                if deferred {
                    failed.push(format!(
                        "{logical}: restored with deferred local work; review profile status"
                    ));
                }
                restored += 1 + files.len();
                promoted = files;
                continue;
            }
            Ok(ApplyOutcome::Committed { .. }) => {
                restored += 1;
                continue;
            }
            Ok(ApplyOutcome::Validated) => "restore did not commit".to_owned(),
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
    Ok(RestoreReport { restored })
}

struct ProfileRestore {
    state: Profiles,
    version: nyanpasu_state_engine::Version,
    active: Option<String>,
    /// The catalog on disk, read only for a restore of the catalog.
    document: Vec<u8>,
    managed: BTreeSet<String>,
    files: FileObjects,
}

impl ProfileRestore {
    fn stage(
        &self,
        pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
    ) -> Result<crate::sync::ports::ProfileFiles, ApplyError> {
        let scanned = self
            .files
            .objects
            .iter()
            .filter_map(|(key, bytes)| {
                let name = key.as_str().strip_prefix("profiles/")?;
                Some((name.to_owned(), ObjectId::of(bytes)))
            })
            .collect();
        for key in pre_images
            .keys()
            .filter(|key| key.as_str().starts_with("profiles/"))
        {
            if let Some(reason) = self.files.blocked_reason(key) {
                return Err(file_error(key, reason));
            }
        }
        Ok(local::stage_profile_files(scanned, pre_images))
    }
}

struct RestoreCapture {
    profiles: Option<Result<ProfileRestore, ApplyError>>,
    disk: Result<FileObjects, CycleError>,
}

impl RestoreCapture {
    async fn read(
        ports: &SyncPorts,
        pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
        has_catalog: bool,
        profiles_blocked: bool,
    ) -> Self {
        let names: BTreeSet<String> = pre_images
            .keys()
            .filter_map(|key| key.as_str().strip_prefix("profiles/").map(str::to_owned))
            .collect();
        let profiles = if profiles_blocked || (!has_catalog && names.is_empty()) {
            None
        } else {
            let capture = if has_catalog {
                ProfileCapture::RestoreCatalog
            } else {
                ProfileCapture::RestoreFiles(names)
            };
            Some(
                ports
                    .portable
                    .profiles(capture)
                    .await
                    .map(|current| ProfileRestore {
                        version: current.version,
                        active: current.state.current.as_ref().map(|id| id.0.clone()),
                        document: current.document,
                        managed: sync::portable_profile_files(&current.state),
                        state: current.state,
                        files: FileObjects::from_capture(current.files),
                    }),
            )
        };
        let disk = pre_images
            .keys()
            .filter(|key| key.as_str().starts_with("icons/"))
            .cloned()
            .collect();
        Self {
            profiles,
            disk: FileObjects::selected_icons(ports, disk).await,
        }
    }

    /// The current value of each item `pre_images` can replace. One that
    /// cannot be read is left out: its restore fails for the same reason.
    fn replaced_by(
        &self,
        pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
    ) -> Vec<(LogicalPath, PreImage)> {
        let profiles = self
            .profiles
            .as_ref()
            .and_then(|current| current.as_ref().ok());
        let disk = self.disk.as_ref().ok();
        let mut targets = Vec::new();
        for logical in pre_images.keys() {
            let current = match logical.as_str() {
                APPLICATION_ITEM | CLASH_ITEM => PreImage::Document,
                PROFILES_ITEM => {
                    PreImage::Captured(profiles.map(|current| current.document.clone()))
                }
                _ => PreImage::Captured(
                    profiles
                        .and_then(|current| current.files.objects.get(logical))
                        .or_else(|| disk?.objects.get(logical))
                        .cloned(),
                ),
            };
            targets.push((logical.clone(), current));
        }
        // Restoring the catalog can drop profiles the snapshot does not name.
        if let Some(current) =
            profiles.filter(|_| pre_images.contains_key(&local::fixed_key(PROFILES_ITEM)))
        {
            targets.extend(
                current
                    .files
                    .objects
                    .iter()
                    .filter(|(logical, _)| !pre_images.contains_key(*logical))
                    .map(|(logical, bytes)| {
                        (logical.clone(), PreImage::Captured(Some(bytes.clone())))
                    }),
            );
        }
        targets
    }

    fn profiles(&self, logical: &LogicalPath) -> Result<&ProfileRestore, ApplyError> {
        self.profiles
            .as_ref()
            .expect("restore captured the requested profile items")
            .as_ref()
            .map_err(|error| file_error(logical, error.to_string()))
    }
}

async fn restore_item(
    ports: &SyncPorts,
    current: &RestoreCapture,
    pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
    logical: &LogicalPath,
    bytes: &[u8],
    origin: &SnapshotOrigin,
) -> Result<ApplyOutcome, ApplyError> {
    let portable = ports.portable.as_ref();
    let document = || {
        PortableDocument::from_bytes(bytes).map_err(|error| file_error(logical, error.to_string()))
    };
    match logical.as_str() {
        APPLICATION_ITEM => {
            let document = document()?;
            let version = portable.application().await?.version;
            portable.apply_application(version, &document).await
        }
        CLASH_ITEM => {
            let document = document()?;
            let version = portable.clash().await?.version;
            portable.apply_clash(version, &document).await
        }
        PROFILES_ITEM => {
            let document = document()?;
            let profiles = current.profiles(logical)?;
            let origin = match origin {
                SnapshotOrigin::Foreign => Origin::Foreign,
                SnapshotOrigin::Verified(local) => Origin::Verified(local),
            };
            let next = restore::plan_profiles_restore(
                &profiles.state,
                &document,
                &ports.machine.id,
                origin,
            )
            .map_err(|error| file_error(logical, error.to_string()))?;
            let files = profiles.stage(pre_images)?;
            portable
                .restore_profiles(profiles.version, next, files)
                .await
        }
        key if key.starts_with("profiles/") => {
            let profiles = current.profiles(logical)?;
            let change = restore_change(&profiles.files, &profiles.managed, logical, bytes)?;
            portable
                .apply_profile_file(ports.files.as_ref(), change, profiles.active.as_deref())
                .await
        }
        key if key.starts_with("icons/") => {
            let disk = current
                .disk
                .as_ref()
                .map_err(|error| file_error(logical, error.to_string()))?;
            let change = restore_change(disk, &BTreeSet::new(), logical, bytes)?;
            local::apply_file_blocking(&ports.files, change).await
        }
        _ => Err(file_error(logical, "not a sync file".to_owned())),
    }
}

fn restore_change<'a>(
    files: &'a FileObjects,
    managed: &BTreeSet<String>,
    logical: &'a LogicalPath,
    bytes: &'a [u8],
) -> Result<FileChange<'a>, ApplyError> {
    if let Some(reason) = files.blocked_reason(logical) {
        return Err(file_error(logical, reason));
    }
    Ok(FileChange {
        logical,
        scanned: local::scanned_file(&files.objects, managed, logical),
        replacement: Some(bytes),
    })
}

fn file_error(logical: &LogicalPath, reason: String) -> ApplyError {
    ApplyError::File {
        path: logical.to_string(),
        reason,
    }
}
