//! V3 filesystem codec. Only signed, installation-local observations can grant access.

use std::{collections::BTreeMap, fs, path::Path};

use nyanpasu_config::{
    machine::MachineId,
    profile::Profiles,
    sync::{self, ObjectId, restore::LocalProfiles},
};
use nyanpasu_contracts::sync::MachineIdentity;
use nyanpasu_migration::modules::{
    application::ApplicationFormat, clash_config::ClashConfigFormat, profiles::ProfilesFormat,
};
use nyanpasu_paths::LogicalPath;
use nyanpasu_persistence::format::Format;
use serde::{Deserialize, Serialize};

use super::{FileResult as _, MANIFEST_FILE, SnapshotManifest, SnapshotVersion, snapshot_file};
use crate::sync::ports::{
    APPLICATION_ITEM, ApplyError, CLASH_ITEM, PROFILES_ITEM, SnapshotOrigin, SnapshotSummary,
};

const LOCAL: &str = "profiles-local.json";
const PROOF: &str = "origin-proof";

#[derive(Serialize, Deserialize)]
pub(super) struct Integrity {
    machine_id: MachineId,
    vault_id: Option<String>,
    pub(super) hashes: Vec<ObjectId>,
    local_hash: Option<ObjectId>,
}

fn decode<F: Format + Default, T: serde::de::DeserializeOwned + Default>(
    bytes: &[u8],
) -> std::io::Result<T> {
    if bytes.is_empty() {
        return Ok(T::default());
    }
    F::default()
        .deserialize(bytes)
        .map_err(std::io::Error::other)
}

pub(super) fn capture(
    directory: &Path,
    id: String,
    images: &BTreeMap<LogicalPath, Vec<u8>>,
    machine: &MachineIdentity,
    vault: Option<&str>,
) -> Result<SnapshotManifest, ApplyError> {
    let mut hashes = Vec::new();
    let mut local_hash = None;
    for (index, (key, bytes)) in images.iter().enumerate() {
        let path = directory.join(snapshot_file(index));
        let document = match key.as_str() {
            APPLICATION_ITEM => Some(sync::project_application(
                &decode::<ApplicationFormat, _>(bytes).at_path(&path)?,
            )),
            CLASH_ITEM => Some(sync::project_clash(
                &decode::<ClashConfigFormat, _>(bytes).at_path(&path)?,
            )),
            PROFILES_ITEM => {
                let catalog: Profiles = decode::<ProfilesFormat, _>(bytes).at_path(&path)?;
                let local = directory.join(LOCAL);
                let data = serde_json::to_vec(&LocalProfiles::capture(&catalog)).at_path(&local)?;
                local_hash = Some(ObjectId::of(&data));
                fs::write(&local, data).at_path(&local)?;
                Some(sync::project_profiles(&catalog))
            }
            _ => None,
        };
        let projected = document
            .transpose()
            .at_path(&path)?
            .map(|value| value.to_canonical_bytes());
        let data = projected.as_deref().unwrap_or(bytes);
        hashes.push(ObjectId::of(data));
        fs::write(&path, data).at_path(&path)?;
    }
    let manifest = SnapshotManifest {
        version: SnapshotVersion::V3,
        integrity: Integrity {
            machine_id: machine.id.clone(),
            vault_id: vault.map(str::to_owned),
            hashes,
            local_hash,
        },
        summary: SnapshotSummary {
            id,
            created_at: crate::sync::clock::now_iso8601(),
            items: images.keys().cloned().collect(),
        },
    };
    let path = directory.join(MANIFEST_FILE);
    let data = serde_json::to_vec_pretty(&manifest).at_path(&path)?;
    fs::write(directory.join(PROOF), machine.sign_snapshot(&data)).at_path(directory)?;
    fs::write(&path, data).at_path(&path)?;
    Ok(manifest)
}

pub(super) fn verify(
    directory: &Path,
    manifest: &SnapshotManifest,
    data: &[u8],
    machine: &MachineIdentity,
) -> Result<SnapshotOrigin, ApplyError> {
    let invalid = || ApplyError::File {
        path: manifest.summary.id.clone(),
        reason: "invalid V3 integrity record".to_owned(),
    };
    let record = &manifest.integrity;
    if record.hashes.len() != manifest.summary.items.len() {
        return Err(invalid());
    }
    if record.machine_id != machine.id {
        return Ok(SnapshotOrigin::Foreign);
    }
    let proof = fs::read(directory.join(PROOF)).at_path(directory)?;
    if !machine.verifies_snapshot(data, &proof) {
        return Err(invalid());
    }
    let local = if let Some(hash) = &record.local_hash {
        let path = directory.join(LOCAL);
        let bytes = fs::read(&path).at_path(&path)?;
        if &ObjectId::of(&bytes) != hash {
            return Err(invalid());
        }
        serde_json::from_slice(&bytes).at_path(&path)?
    } else {
        LocalProfiles::default()
    };
    Ok(SnapshotOrigin::Verified(local))
}
