use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

use nyanpasu_config::sync::{
    ObjectId, PortableDocument, canonical_text, portable_profile_files, project_application,
    project_clash, project_profiles,
};
use nyanpasu_contracts::sync::MAX_OBJECT_BYTES;
use nyanpasu_paths::{ItemCodec, LogicalPath, SyncEnumeration, SyncItem};
use nyanpasu_runtime_values::sync::{BlockedItem, SyncBlockedReason};
use nyanpasu_state_engine::Version;
use snafu::ResultExt as _;

use super::error::{ApplySnafu, CycleError, DocumentSnafu};
use crate::sync::{
    plan::{PortableState, SideItem},
    ports::{
        APPLICATION_ITEM, ApplyError, ApplyOutcome, CLASH_ITEM, FileChange, PROFILES_ITEM,
        ProfileCapture, ProfileFiles, ScannedFile, SyncFilePort, SyncPorts, apply_file,
    },
};

pub(super) struct Scan {
    pub(super) local: PortableState,
    pub(super) application_version: Version,
    pub(super) clash_version: Version,
    pub(super) profiles_version: Version,
    pub(super) active_profile: Option<String>,
    profile_files: BTreeSet<String>,
    /// The full on-disk catalog bytes captured under the same guard as the
    /// profile files, so a pre-image is a pair that existed.
    pub(super) profile_document: Vec<u8>,
    /// Every document this device holds, keyed by logical path.
    pub(super) documents: BTreeMap<LogicalPath, PortableDocument>,
    /// The canonical bytes of every local item, keyed by logical path.
    pub(super) objects: BTreeMap<LogicalPath, Vec<u8>>,
    /// The codec of every enumerated file, for commit and baseline rows.
    pub(super) codecs: BTreeMap<LogicalPath, ItemCodec>,
    pub(super) blocked: Vec<BlockedItem>,
}

impl Scan {
    pub(super) fn file(&self, logical: &LogicalPath) -> ScannedFile<'_> {
        scanned_file(&self.objects, &self.profile_files, logical)
    }

    pub(super) fn exclude_unreadable(
        &self,
        baseline: &mut PortableState,
        remote: &mut PortableState,
    ) {
        for item in &self.blocked {
            let Ok(key) = LogicalPath::parse(&item.item) else {
                continue;
            };
            if item.reason == SyncBlockedReason::CaseCollision {
                for state in [&mut *baseline, &mut *remote] {
                    state.retain(|path, _| !blocks(item, path));
                }
            } else {
                baseline.remove(&key);
                remote.remove(&key);
            }
        }
    }

    pub(super) fn blocks(&self, path: &LogicalPath) -> bool {
        self.blocked.iter().any(|item| blocks(item, path))
    }
}

fn blocks(item: &BlockedItem, logical: &LogicalPath) -> bool {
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

pub(super) async fn scan(ports: &SyncPorts) -> Result<Scan, CycleError> {
    let application = ports.portable.application().await.context(ApplySnafu)?;
    let clash = ports.portable.clash().await.context(ApplySnafu)?;
    // One guarded read yields the committed catalog, its version and the bytes
    // of the files it names, so a promoted file can never be paired with the
    // catalog that preceded it.
    let profiles = ports
        .portable
        .profiles(ProfileCapture::Sync)
        .await
        .context(ApplySnafu)?;
    let (enumeration, enumerated_items) = read_disk_items(ports, None).await?;

    let mut local = PortableState::new();
    let mut documents = BTreeMap::new();
    let mut objects = BTreeMap::new();
    let mut codecs = BTreeMap::new();
    let projections = [
        (
            APPLICATION_ITEM,
            project_application(&application.state).context(DocumentSnafu)?,
        ),
        (
            CLASH_ITEM,
            project_clash(&clash.state).context(DocumentSnafu)?,
        ),
        (
            PROFILES_ITEM,
            project_profiles(&profiles.state).context(DocumentSnafu)?,
        ),
    ];
    for (key, document) in projections {
        let logical = fixed_key(key);
        let bytes = document.to_canonical_bytes();
        objects.insert(logical.clone(), bytes);
        codecs.insert(logical.clone(), scan_codec(&logical));
        local.insert(logical.clone(), SideItem::document(document.clone()));
        documents.insert(logical, document);
    }
    let mut blocked = blocked_from(&enumeration);
    let profile_objects = FileObjects::from_capture(profiles.files);
    blocked.extend(profile_objects.blocked);
    for (logical, bytes) in profile_objects.objects {
        local.insert(
            logical.clone(),
            SideItem::present(ObjectId::of(&bytes).as_str()),
        );
        codecs.insert(logical.clone(), ItemCodec::Text);
        objects.insert(logical, bytes);
    }
    for (item, read) in enumerated_items {
        match read {
            Ok(Some(bytes)) => {
                local.insert(
                    item.logical.clone(),
                    SideItem::present(ObjectId::of(&bytes).as_str()),
                );
                codecs.insert(item.logical.clone(), item.codec);
                objects.insert(item.logical, bytes);
            }
            Ok(None) => {}
            Err(reason) => blocked.push(BlockedItem {
                item: item.logical.to_string(),
                reason,
            }),
        }
    }
    let active = profiles.state.current.as_ref();
    Ok(Scan {
        local,
        application_version: application.version,
        clash_version: clash.version,
        profiles_version: profiles.version,
        active_profile: active.map(|id| id.0.clone()),
        profile_files: portable_profile_files(&profiles.state),
        documents,
        objects,
        codecs,
        blocked,
        profile_document: profiles.document,
    })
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
        let (enumeration, items) = read_disk_items(ports, Some(selected)).await?;
        let mut capture = Self {
            blocked: blocked_from(&enumeration),
            ..Self::default()
        };
        for (item, read) in items {
            match read {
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

type EnumeratedItem = (SyncItem, Result<Option<Vec<u8>>, SyncBlockedReason>);

async fn read_disk_items(
    ports: &SyncPorts,
    selected_icons: Option<BTreeSet<LogicalPath>>,
) -> Result<(SyncEnumeration, Vec<EnumeratedItem>), CycleError> {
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
            let items: Vec<EnumeratedItem> = enumeration
                .items
                .iter()
                .filter(|item| {
                    selected_icons
                        .as_ref()
                        .is_none_or(|keys| keys.contains(&item.logical))
                })
                .map(|item| (item.clone(), read_item(files.as_ref(), item)))
                .collect();
            Ok::<_, CycleError>((enumeration, items))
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

pub(super) fn profile_files(
    scan: &Scan,
    downloaded: &BTreeMap<LogicalPath, Vec<u8>>,
) -> ProfileFiles {
    let scanned = scan
        .local
        .iter()
        .filter_map(|(logical, item)| {
            let name = logical.as_str().strip_prefix("profiles/")?;
            Some((
                name.to_owned(),
                ObjectId::parse(item.sha256.as_deref()?).ok()?,
            ))
        })
        .collect();
    stage_profile_files(scanned, downloaded)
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

pub(super) fn scan_codec(logical: &LogicalPath) -> ItemCodec {
    match logical.as_str() {
        APPLICATION_ITEM => ItemCodec::Document(nyanpasu_paths::SyncDocumentKind::Application),
        CLASH_ITEM => ItemCodec::Document(nyanpasu_paths::SyncDocumentKind::Clash),
        PROFILES_ITEM => ItemCodec::Document(nyanpasu_paths::SyncDocumentKind::Profiles),
        key if key.starts_with("icons/") => ItemCodec::Binary,
        _ => ItemCodec::Text,
    }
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
