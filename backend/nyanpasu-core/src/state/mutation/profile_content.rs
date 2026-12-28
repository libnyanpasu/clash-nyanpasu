//! Keeps build inputs consistent across managed profile file and document writes.

use std::sync::Arc;

use nyanpasu_config::profile::Profiles;
use nyanpasu_state_engine::{StateSnapshot, VersionedState};

/// Why managed profile content cannot be paired with the cached catalog.
#[derive(Clone, Copy, Debug, PartialEq, Eq, snafu::Snafu)]
pub(crate) enum ProfileRecoveryRequired {
    #[snafu(display("profile materialization journal recovery is pending"))]
    Journal,
    #[snafu(display("restart the application to reload the profile catalog"))]
    Catalog,
}

/// Held by the Profiles owner through catalog publication or compensation.
/// The owner records unresolved recovery before releasing the exclusive guard,
/// so readers cannot pair promoted files with a stale catalog. Readers and
/// writers fail promptly while fenced so the owner can process journal replay.
#[derive(Clone, Default)]
pub struct ProfileContentLock(Arc<tokio::sync::RwLock<Option<ProfileRecoveryRequired>>>);

impl ProfileContentLock {
    pub(crate) async fn write(
        &self,
    ) -> tokio::sync::RwLockWriteGuard<'_, Option<ProfileRecoveryRequired>> {
        self.0.write().await
    }

    pub(crate) async fn ensure_available(&self) -> Result<(), ProfileRecoveryRequired> {
        self.0.read().await.map_or(Ok(()), Err)
    }
}

/// The only way to read managed profile files together with the document they
/// belong to. A reader that loads the document and the files separately can
/// pair a promoted file with the document that preceded it, or read content a
/// failed write is about to compensate.
#[derive(Clone)]
pub struct ProfileContentReader {
    committed: StateSnapshot<Profiles>,
    lock: ProfileContentLock,
}

impl ProfileContentReader {
    pub(crate) fn new(committed: StateSnapshot<Profiles>, lock: ProfileContentLock) -> Self {
        Self { committed, lock }
    }

    /// Runs `read` on the committed document. No profile write replaces a file
    /// or publishes a document until the returned future completes, so `read`
    /// must stay local: it holds every profile write back.
    pub(crate) async fn committed<T, Fut>(
        &self,
        read: impl FnOnce(Arc<VersionedState<Profiles>>) -> Fut,
    ) -> Result<T, ProfileRecoveryRequired>
    where
        Fut: Future<Output = T>,
    {
        self.candidate(async { read(self.committed.load()).await })
            .await
    }

    /// Reads the files a candidate document refers to, under the same guarantee.
    /// The caller brings the candidate; the committed document is not involved.
    pub(crate) async fn candidate<T>(
        &self,
        read: impl Future<Output = T>,
    ) -> Result<T, ProfileRecoveryRequired> {
        let guard = self.lock.0.read().await;
        if let Some(error) = *guard {
            return Err(error);
        }
        Ok(read.await)
    }

    pub(crate) fn committed_version(&self) -> nyanpasu_state_engine::Version {
        self.committed.load().version
    }
}
