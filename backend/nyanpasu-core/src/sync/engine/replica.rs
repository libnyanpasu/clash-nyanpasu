//! Replicate verified immutable content, without projecting or applying local state.

use nyanpasu_config::sync::ObjectId;
use nyanpasu_contracts::sync::{PutCondition, RemoteError, RemoteStore};
use snafu::ResultExt as _;

use super::{CycleError, RemoteSnafu};
use crate::sync::{
    commit::{CommitId, CommitManifest, VaultId},
    state::SyncMeta,
};

/// Only follow links from the selected head. A manifest merely appearing in the
/// listing may belong to a competing branch at the same generation.
fn includes(history: &[CommitManifest], ancestor: &CommitId) -> bool {
    let Some(head) = history.first() else {
        return false;
    };
    let mut reachable = std::collections::BTreeSet::from([&head.id]);
    for commit in history {
        if reachable.remove(&commit.id) {
            if commit.is_ancestor_of(ancestor) {
                return true;
            }
            reachable.extend(&commit.ancestors);
        }
    }
    false
}

async fn verify_object(store: &dyn RemoteStore, hash: &ObjectId) -> Result<(), CycleError> {
    match store.get(&super::object_key(hash.as_str())).await {
        Ok(bytes) if &ObjectId::of(&bytes) == hash => Ok(()),
        Ok(_) | Err(RemoteError::NotFound { .. }) => Err(CycleError::ReplicaIncomplete),
        Err(source) => Err(CycleError::Remote { source }),
    }
}

/// A cold endpoint goes through the usual rejoin review on its first cycle.
/// A lagging copy of *this* vault would bypass that review, so reject it.
pub(in crate::sync) async fn check_promotion(
    target: &dyn RemoteStore,
    meta: &SyncMeta,
) -> Result<Option<CommitManifest>, CycleError> {
    target.check().await.context(RemoteSnafu)?;
    let (id, history) = super::fetch_history(target, &SyncMeta::default()).await?;
    if id == meta.vault_id
        && let Some(base) = &meta.baseline_commit
        && !includes(&history.commits, base)
    {
        return Err(CycleError::ReplicaIncomplete);
    }
    let head = history.commits.into_iter().next();
    if let Some(head) = &head {
        for hash in head.object_ids() {
            verify_object(target, &hash).await?;
        }
    }
    Ok(head)
}

pub(in crate::sync) async fn copy_head(
    source: &dyn RemoteStore,
    target: &dyn RemoteStore,
    vault: &VaultId,
    commit: &CommitId,
) -> Result<CommitManifest, CycleError> {
    let meta = SyncMeta {
        vault_id: Some(vault.clone()),
        ..Default::default()
    };
    let (_, source_history) = super::fetch_history(source, &meta).await?;
    let head = source_history
        .commits
        .first()
        .filter(|head| &head.id == commit)
        .ok_or(CycleError::PlanChanged)?;
    // A missing marker does not imply an empty directory. Never adopt orphaned history.
    let (id, history) = super::fetch_history(target, &SyncMeta::default()).await?;
    if id.is_none()
        && !target
            .list(super::COMMITS_PREFIX)
            .await
            .context(RemoteSnafu)?
            .is_empty()
    {
        return Err(CycleError::ReplicaDiverged);
    }
    let format = super::ensure_vault(target, Some(vault)).await?;
    super::check_vault(&meta, &format)?;
    let previous = history.commits.first();
    if previous.is_some_and(|old| !includes(&source_history.commits, &old.id)) {
        return Err(CycleError::ReplicaDiverged);
    }

    for hash in head.object_ids() {
        let key = super::object_key(hash.as_str());
        match target.get(&key).await {
            Ok(bytes) if ObjectId::of(&bytes) == hash => continue,
            Ok(_) | Err(RemoteError::NotFound { .. }) => {}
            Err(source) => return Err(CycleError::Remote { source }),
        }
        let bytes = source.get(&key).await.context(RemoteSnafu)?;
        if ObjectId::of(&bytes) != hash {
            return Err(CycleError::PlanChanged);
        }
        target
            .put(&key, bytes, PutCondition::Any)
            .await
            .context(RemoteSnafu)?;
        verify_object(target, &hash).await?;
    }
    // Publish last, using this store's conditional-create capability.
    let current = super::fetch_head(target, &meta).await?;
    if current.as_ref().map(|manifest| &manifest.id) != Some(commit) {
        if current.as_ref().map(|manifest| &manifest.id) != previous.map(|manifest| &manifest.id) {
            return Err(CycleError::PlanChanged);
        }
        super::publish_manifest(target, head, format.commit_naming).await?;
    }
    super::fetch_head(target, &meta)
        .await?
        .filter(|manifest| &manifest.id == commit)
        .ok_or(CycleError::PlanChanged)
}
