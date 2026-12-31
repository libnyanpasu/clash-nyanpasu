//! Resolve the installation identity under a cross-process lock before loading profiles.

use std::{fs, sync::Arc};

use anyhow::{Result, ensure};
use nyanpasu_config::machine::MachineId;
use nyanpasu_contracts::sync::MachineIdentity;
use nyanpasu_paths::PathResolver;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use zeroize::Zeroizing;

use crate::{device_identity, remote_auth::FsSecretStore};

#[derive(Serialize, Deserialize)]
struct Record {
    version: u32,
    machine_id: MachineId,
    host_fingerprint: Option<String>,
    cloned_from: Option<MachineId>,
    created_at: jiff::Timestamp,
}

fn fingerprint(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw == "uninitialized" || raw.chars().all(|ch| matches!(ch, '0' | '-')) {
        return None;
    }
    let digest = Sha256::digest(format!("clash-nyanpasu:host-fp:v1:{raw}"));
    Some(hex::encode(&digest[..16]))
}

/// Blocking startup adapter. A missing OS identifier is not evidence of a clone.
///
/// # Errors
/// Fails closed on malformed state, missing entropy or a persistence failure.
pub fn resolve(paths: &PathResolver) -> Result<Arc<MachineIdentity>> {
    let host = device_identity::get_platform_machine_id()
        .ok()
        .as_deref()
        .and_then(fingerprint);
    resolve_with(paths, host)
}

fn resolve_with(paths: &PathResolver, host: Option<String>) -> Result<Arc<MachineIdentity>> {
    let path = paths.resolve(
        paths
            .entry("machine_identity")
            .expect("registered device path"),
    );
    let dir = path.parent().expect("identity has a parent");
    fs::create_dir_all(dir)?;
    let lock = fs::File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("machine.lock"))?;
    lock.lock()?;
    let identity = FsSecretStore::new(path.into_std_path_buf(), 4096);
    let (record, forked) = load_or_fork(&identity, host)?;
    let key_path = paths.resolve(paths.entry("snapshot_key").expect("registered secret path"));
    let store = FsSecretStore::new(key_path.into_std_path_buf(), 32);
    let mut key = Zeroizing::new([0u8; 32]);
    if !forked && let Some(bytes) = store.load_blocking()? {
        ensure!(bytes.len() == key.len(), "invalid snapshot key length");
        key.copy_from_slice(&bytes);
    } else {
        getrandom::fill(key.as_mut())?;
        store.save_blocking(key.as_ref())?;
    }
    // Publish a new identity only after its key is durable. An interrupted
    // fork must retry key rotation instead of accepting the copied key.
    identity.save_blocking(yaml_serde::to_string(&record)?.as_bytes())?;
    Ok(Arc::new(MachineIdentity::new(
        record.machine_id,
        record.cloned_from,
        key,
    )))
}

fn load_or_fork(store: &FsSecretStore, host: Option<String>) -> Result<(Record, bool)> {
    let mut previous = None;
    if let Some(bytes) = store.load_blocking()? {
        let mut saved: Record = yaml_serde::from_slice(&bytes)?;
        ensure!(saved.version == 1, "unsupported machine identity version");
        match (&saved.host_fingerprint, &host) {
            (Some(old), Some(new)) if old != new => previous = Some(saved.machine_id),
            (None, Some(_)) => {
                saved.host_fingerprint = host;
                return Ok((saved, false));
            }
            _ => return Ok((saved, false)),
        }
    }
    let record = Record {
        version: 1,
        machine_id: MachineId::try_from(format!("m_{}", nanoid::nanoid!()))
            .expect("default nanoid is URL safe"),
        host_fingerprint: host,
        cloned_from: previous,
        created_at: jiff::Timestamp::now(),
    };
    let forked = record.cloned_from.is_some();
    Ok((record, forked))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_startup_and_clone_preserve_the_correct_authority() {
        let root = tempfile::tempdir().unwrap();
        let dir = camino::Utf8Path::from_path(root.path()).unwrap();
        let paths = PathResolver::with_base_dirs(dir.join("cfg"), dir.join("data"));
        std::thread::scope(|scope| {
            let first = scope.spawn(|| resolve_with(&paths, fingerprint("first")).unwrap());
            let second = resolve_with(&paths, fingerprint("first")).unwrap();
            let first = first.join().unwrap();
            assert_eq!(first.id, second.id);
            let proof = first.sign_snapshot(b"manifest");
            assert!(second.verifies_snapshot(b"manifest", &proof));
            assert!(!second.verifies_snapshot(b"changed", &proof));
            assert_eq!(resolve_with(&paths, None).unwrap().id, first.id);
            let key_path = paths.resolve(paths.entry("snapshot_key").unwrap());
            let before = Zeroizing::new(fs::read(&key_path).unwrap());
            let clone = resolve_with(&paths, fingerprint("second")).unwrap();
            assert!(before.as_slice() != Zeroizing::new(fs::read(key_path).unwrap()).as_slice());
            assert_ne!(clone.id, first.id);
            assert_eq!(clone.cloned_from.as_ref(), Some(&first.id));
            assert!(!clone.verifies_snapshot(b"manifest", &proof));
            assert_eq!(
                resolve_with(&paths, fingerprint("second")).unwrap().id,
                clone.id
            );
        });
    }
}
