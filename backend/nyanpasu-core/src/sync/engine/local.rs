use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

use nyanpasu_config::sync::{ObjectId, canonical_text};
use nyanpasu_contracts::sync::MAX_OBJECT_BYTES;
use nyanpasu_paths::{ItemCodec, LogicalPath, SyncEnumeration, SyncItem};
use nyanpasu_runtime_values::sync::{BlockedItem, SyncBlockedReason};

use super::error::CycleError;
use crate::sync::ports::{
    ApplyError, ApplyOutcome, FileChange, PROFILES_ITEM, ProfileFiles, ScannedFile, SyncFilePort,
    SyncPorts, apply_file,
};

pub(super) fn blocks(item: &BlockedItem, logical: &LogicalPath) -> bool {
    let path = logical.as_str();
    item.item == path
        || (item.reason == SyncBlockedReason::CaseCollision && item.item.eq_ignore_ascii_case(path))
}

pub(super) fn scanned_file<'a>(
    objects: &'a BTreeMap<LogicalPath, Vec<u8>>,
    managed: &BTreeSet<String>,
    logical: &LogicalPath,
) -> ScannedFile<'a> {
    if let Some(bytes) = objects.get(logical) {
        return ScannedFile::Content(bytes);
    }
    match logical.as_str().strip_prefix("profiles/") {
        Some(name) if !managed.contains(name) => ScannedFile::Unmanaged,
        _ => ScannedFile::Absent,
    }
}

#[derive(Default)]
pub(super) struct FileObjects {
    pub(super) objects: BTreeMap<LogicalPath, Vec<u8>>,
    pub(super) blocked: Vec<BlockedItem>,
}

impl FileObjects {
    pub(super) async fn selected_icons(
        ports: &SyncPorts,
        selected: BTreeSet<LogicalPath>,
    ) -> Result<Self, CycleError> {
        if selected.is_empty() {
            return Ok(Self::default());
        }
        let (mut skipped, mut capture) = read_disk_items(ports, Some(selected)).await?;
        skipped.append(&mut capture.blocked);
        capture.blocked = skipped;
        Ok(capture)
    }

    pub(super) fn blocked_reason(&self, logical: &LogicalPath) -> Option<String> {
        self.blocked.iter().find_map(|item| {
            blocks(item, logical).then(|| match &item.reason {
                SyncBlockedReason::RuntimeUnavailable { reason } => reason.clone(),
                reason => format!("the current file is blocked ({reason:?})"),
            })
        })
    }

    pub(super) fn from_capture(files: BTreeMap<String, Result<Vec<u8>, ApplyError>>) -> Self {
        let mut capture = Self::default();
        for (name, bytes) in files {
            let path = format!("profiles/{name}");
            let Ok(logical) = LogicalPath::parse("profiles").and_then(|base| base.join(&name))
            else {
                capture.blocked.push(BlockedItem {
                    item: path,
                    reason: SyncBlockedReason::UnportableName,
                });
                continue;
            };
            match bytes
                .map_err(read_failure)
                .and_then(|bytes| canonical_file(&bytes))
            {
                Ok(bytes) => {
                    capture.objects.insert(logical, bytes);
                }
                Err(reason) => capture.blocked.push(BlockedItem { item: path, reason }),
            }
        }
        capture
    }
}

fn read_failure(error: ApplyError) -> SyncBlockedReason {
    SyncBlockedReason::RuntimeUnavailable {
        reason: error.to_string(),
    }
}

fn canonical_file(bytes: &[u8]) -> Result<Vec<u8>, SyncBlockedReason> {
    canonical_text(bytes)
        .map_err(|_| SyncBlockedReason::NotUtf8)
        .and_then(within_limit)
}

pub(super) async fn read_disk_items(
    ports: &SyncPorts,
    selected_icons: Option<BTreeSet<LogicalPath>>,
) -> Result<(Vec<BlockedItem>, FileObjects), CycleError> {
    let paths = ports.paths.clone();
    let files = Arc::clone(&ports.files);
    nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || {
            let enumeration = match &selected_icons {
                Some(_) => paths.enumerate_sync_icons(),
                // An empty profile selection leaves profile files to the guarded capture.
                None => paths.enumerate_sync_items(&BTreeSet::new()),
            }
            .map_err(|error| CycleError::Apply {
                source: ApplyError::File {
                    path: String::new(),
                    reason: error.to_string(),
                },
            })?;
            let skipped = blocked_from(&enumeration);
            let mut capture = FileObjects::default();
            for item in enumeration.items {
                if selected_icons
                    .as_ref()
                    .is_some_and(|keys| !keys.contains(&item.logical))
                {
                    continue;
                }
                match read_item(files.as_ref(), &item) {
                    Ok(Some(bytes)) => {
                        capture.objects.insert(item.logical, bytes);
                    }
                    Ok(None) => {}
                    Err(reason) => capture.blocked.push(BlockedItem {
                        item: item.logical.to_string(),
                        reason,
                    }),
                }
            }
            Ok((skipped, capture))
        })
        .await,
    )
}

fn within_limit(bytes: Vec<u8>) -> Result<Vec<u8>, SyncBlockedReason> {
    if bytes.len() > MAX_OBJECT_BYTES {
        return Err(SyncBlockedReason::TooLarge);
    }
    Ok(bytes)
}

/// The canonical bytes of one local file, or `None` when it is absent.
fn read_item(
    files: &dyn SyncFilePort,
    item: &SyncItem,
) -> Result<Option<Vec<u8>>, SyncBlockedReason> {
    match item.codec {
        ItemCodec::Text => files
            .read_text(&item.logical)
            .map_err(read_failure)?
            .map(|bytes| canonical_file(&bytes))
            .transpose(),
        ItemCodec::Binary => files
            .read_binary(&item.logical)
            .map_err(read_failure)?
            .map(within_limit)
            .transpose(),
        ItemCodec::Document(_) => Ok(None),
    }
}

pub(super) fn held_by(document: &LogicalPath, path: &str) -> bool {
    document.as_str() == path
        || (document.as_str() == PROFILES_ITEM && path.starts_with("profiles/"))
}

pub(super) fn stage_profile_files(
    scanned: BTreeMap<String, ObjectId>,
    replacements: &BTreeMap<LogicalPath, Vec<u8>>,
) -> ProfileFiles {
    let arriving = replacements
        .iter()
        .filter_map(|(logical, bytes)| {
            let name = logical.as_str().strip_prefix("profiles/")?;
            Some((name.to_owned(), String::from_utf8(bytes.clone()).ok()?))
        })
        .collect();
    ProfileFiles { scanned, arriving }
}

pub(super) async fn apply_file_blocking(
    files: &Arc<dyn SyncFilePort>,
    change: FileChange<'_>,
) -> Result<ApplyOutcome, ApplyError> {
    enum OwnedScanned {
        Absent,
        Content(Vec<u8>),
        Unmanaged,
    }
    let files = Arc::clone(files);
    let logical = change.logical.clone();
    let scanned = match change.scanned {
        ScannedFile::Absent => OwnedScanned::Absent,
        ScannedFile::Content(bytes) => OwnedScanned::Content(bytes.to_vec()),
        ScannedFile::Unmanaged => OwnedScanned::Unmanaged,
    };
    let replacement = change.replacement.map(|bytes| bytes.to_vec());
    nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || {
            let scanned = match &scanned {
                OwnedScanned::Absent => ScannedFile::Absent,
                OwnedScanned::Content(bytes) => ScannedFile::Content(bytes),
                OwnedScanned::Unmanaged => ScannedFile::Unmanaged,
            };
            apply_file(
                files.as_ref(),
                FileChange {
                    logical: &logical,
                    scanned,
                    replacement: replacement.as_deref(),
                },
            )
        })
        .await,
    )
}

pub(super) fn fixed_key(key: &str) -> LogicalPath {
    LogicalPath::parse(key).expect("a fixed key is valid")
}

fn blocked_from(enumeration: &SyncEnumeration) -> Vec<BlockedItem> {
    enumeration
        .skipped
        .iter()
        .filter_map(|skipped| match skipped {
            nyanpasu_paths::Skipped::UnportableName { physical } => Some(BlockedItem {
                item: physical.to_string(),
                reason: SyncBlockedReason::UnportableName,
            }),
            nyanpasu_paths::Skipped::CaseCollision { logical, .. } => Some(BlockedItem {
                item: logical.to_string(),
                reason: SyncBlockedReason::CaseCollision,
            }),
            nyanpasu_paths::Skipped::Link { .. } | nyanpasu_paths::Skipped::NotSelected { .. } => {
                None
            }
        })
        .collect()
}
