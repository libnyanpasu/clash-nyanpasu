//! The debounced "something portable changed" signal.
//!
//! Local commits reach sync only as a dirty hint: the domain owners never call
//! sync, and a burst of edits (dragging a slider, importing a profile) must
//! produce one cycle, not one per commit. The signal holds at most one pending
//! hint, so a watcher that is busy coalesces instead of queueing.

use std::{sync::Arc, time::Duration};

use nyanpasu_contracts::sync::SyncSettings;
use tokio_util::sync::CancellationToken;

use super::client::SyncClient;
use crate::client::effects::ports::CommitNotifications;

/// Tells the sync owner that a portable document or file may have changed.
#[derive(Clone, Default)]
pub struct SyncDirty {
    pending: Arc<tokio::sync::Notify>,
}

impl SyncDirty {
    pub fn mark(&self) {
        self.pending.notify_one();
    }

    pub async fn changed(&self) {
        self.pending.notified().await;
    }
}

pub(crate) async fn sync_on_change(
    dirty: SyncDirty,
    mut settings: tokio::sync::watch::Receiver<SyncSettings>,
    client: SyncClient,
    shutdown: CancellationToken,
    quiet: Duration,
) {
    loop {
        tokio::select! {
            () = shutdown.cancelled() => return,
            () = dirty.changed() => {}
        }
        loop {
            tokio::select! {
                () = shutdown.cancelled() => return,
                () = tokio::time::sleep(quiet) => break,
                () = dirty.changed() => {}
            }
        }
        let current = settings.borrow_and_update().clone();
        if current.enabled
            && current.sync_on_change
            && let Err(failure) = client.sync_scheduled().await
        {
            tracing::debug!("a change-triggered sync did not run: {failure}");
        }
    }
}

/// Forwards every commit to the existing tree and marks the portable ones.
pub struct DirtyCommitNotifications {
    inner: Arc<dyn CommitNotifications>,
    dirty: SyncDirty,
}

impl DirtyCommitNotifications {
    #[must_use]
    pub fn new(inner: Arc<dyn CommitNotifications>, dirty: SyncDirty) -> Self {
        Self { inner, dirty }
    }

    fn mark_dirty(&self) -> &dyn CommitNotifications {
        self.dirty.mark();
        self.inner.as_ref()
    }
}

impl CommitNotifications for DirtyCommitNotifications {
    fn application_committed(
        &self,
        fields: crate::client::effects::plan::ApplicationEffectFields,
        requested: Vec<nyanpasu_runtime_values::configuration::EffectKind>,
    ) {
        self.mark_dirty().application_committed(fields, requested);
    }

    fn clash_committed(&self, fields: crate::client::effects::plan::ClashEffectFields) {
        self.mark_dirty().clash_committed(fields);
    }

    fn profiles_committed(&self, files: Vec<nyanpasu_config::profile::ProfileId>) {
        self.mark_dirty().profiles_committed(files);
    }

    fn runtime_bound(
        &self,
        ports: Option<nyanpasu_config::runtime::executor::ResolvedPortBindings>,
        refresh: bool,
    ) {
        self.inner.runtime_bound(ports, refresh);
    }

    fn publish_full(
        &self,
        ports: Option<nyanpasu_config::runtime::executor::ResolvedPortBindings>,
    ) {
        self.inner.publish_full(ports);
    }
}
