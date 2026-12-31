//! Profile file access, subscription fetching and durable materialization contracts.

use nyanpasu_config::profile::{
    ExternalProfilePath, ManagedProfilePath, Profiles, RemoteProfileOptions, SubscriptionInfo,
};
use url::Url;

use super::error::{ProfileFileError, SubscriptionFetchError};

/// Filesystem access for materialized profile files. Paths are relative to the
/// app profiles dir; resolution is the implementation's concern.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
pub trait ProfileFsPort: Send + Sync + 'static {
    fn read(&self, path: &ManagedProfilePath) -> Result<String, ProfileFileError>;
    fn write_atomic(
        &self,
        path: &ManagedProfilePath,
        content: &str,
    ) -> Result<(), ProfileFileError>;
    /// Idempotent: removing a missing file succeeds.
    #[allow(dead_code)]
    fn remove(&self, path: &ManagedProfilePath) -> Result<(), ProfileFileError>;
    /// Read an External binding target for Mirror synchronization.
    fn read_external(&self, target: &ExternalProfilePath) -> Result<String, ProfileFileError>;
    /// Remote-updater write guard: the target must not be an unexpected
    /// symlink (clean-design §9 last paragraph).
    fn ensure_not_symlink(&self, path: &ManagedProfilePath) -> Result<(), ProfileFileError>;
    /// Create or repair `path -> target` (External Symlink binding, clean-design §10.1).
    /// Returns true only when the link was created or replaced.
    fn ensure_symlink(
        &self,
        path: &ManagedProfilePath,
        target: &ExternalProfilePath,
    ) -> Result<bool, ProfileFileError>;
}

/// Downloaded profile text and the subscription metadata advertised by its server.
#[derive(Debug, Clone)]
pub struct FetchedSubscription {
    pub content: String,
    /// Server-provided display name (`profile-title` / `Content-Disposition`).
    pub filename: Option<String>,
    pub subscription: SubscriptionInfo,
    /// Server-advertised `profile-update-interval`, normalized from hours to minutes.
    pub suggested_update_interval_minutes: Option<u64>,
    /// The media type of `Content-Type`, lowercased and without parameters.
    pub content_type: Option<String>,
    /// The file name in `Content-Disposition`.
    pub file_name: Option<String>,
}

/// Subscription download. Network timeouts are managed inside the
/// implementation (D9); content validation is the caller's concern (per
/// target profile kind, design fig. 13.3).
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
#[async_trait::async_trait]
pub trait SubscriptionFetcher: Send + Sync + 'static {
    async fn fetch(
        &self,
        url: &Url,
        options: &RemoteProfileOptions,
    ) -> Result<FetchedSubscription, SubscriptionFetchError>;
}

/// Content or an external symlink target to stage for a profile transaction.
#[derive(Debug, Clone)]
pub enum MaterializationResource {
    File { content: String },
    Symlink { target: ExternalProfilePath },
}

/// Opaque durable transaction handle. Phase and storage paths stay adapter-owned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedMaterialization {
    operation_id: String,
}

impl PreparedMaterialization {
    /// Wraps the adapter's durable operation identifier without exposing storage paths.
    pub fn new(operation_id: String) -> Self {
        Self { operation_id }
    }

    /// Identifies the adapter-owned journal for this transaction.
    pub fn operation_id(&self) -> &str {
        &self.operation_id
    }
}

/// Opaque durable cleanup handle. Phase and storage paths stay adapter-owned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedCleanup {
    operation_id: String,
}

impl PreparedCleanup {
    /// Wraps the adapter's durable cleanup identifier without exposing storage paths.
    pub fn new(operation_id: String) -> Self {
        Self { operation_id }
    }

    /// Identifies the adapter-owned journal for this cleanup.
    pub fn operation_id(&self) -> &str {
        &self.operation_id
    }
}

/// Whether cleanup removed the resource or was fenced to protect current content.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CleanupOutcome {
    Removed,
    AlreadyAbsent,
    FencedActivePath,
    FencedHashMismatch,
}

/// Internal degradation details. S08 owns any public IPC representation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProfileDegradation {
    pub phase: ProfileDegradationPhase,
    pub code: ProfileDegradationCode,
    pub message: String,
}

/// The maintenance phase that reported a degradation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProfileDegradationPhase {
    Cleanup,
    Reconcile,
}

/// A maintenance failure classification that determines whether it can be retried.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProfileDegradationCode {
    JournalInvalid,
    MaterializationDeferred,
    CleanupDeferred,
    CleanupCancellationDeferred,
}

impl ProfileDegradationCode {
    /// Retryability is derived from the code, not stored per instance.
    pub const fn retryable(self) -> bool {
        match self {
            Self::JournalInvalid => false,
            Self::MaterializationDeferred
            | Self::CleanupDeferred
            | Self::CleanupCancellationDeferred => true,
        }
    }
}

/// Recovery counts and deferred maintenance reported when reconciling durable journals.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct MaterializationReconcileReport {
    pub discarded: usize,
    pub promoted: usize,
    pub completed: usize,
    pub compensated: usize,
    pub cleanups_completed: usize,
    pub cleanups_fenced: usize,
    pub degradations: Vec<ProfileDegradation>,
}

impl MaterializationReconcileReport {
    /// Whether replay left a file adjustment or cancellation for a live path unresolved.
    pub fn content_recovery_pending(&self) -> bool {
        self.degradations.iter().any(|failure| {
            failure.phase == ProfileDegradationPhase::Reconcile
                || failure.code == ProfileDegradationCode::CleanupCancellationDeferred
        })
    }
}

/// Transactional materialization and durable cleanup. Blocking
/// callers must invoke this port through `spawn_blocking` from the actor layer.
///
/// Preparation receives the durable `Profiles::revision` that will be committed
/// with the operation, never PersistentStateManager's reset-on-restart MVCC
/// version. Task #26 must bump `Profiles::revision` on every successful forward
/// or compensating state commit before preparing the operation.
///
/// Protocols are:
/// - state-first: prepare(next) -> state CAS -> promote -> complete/compensate;
/// - file-first: prepare(next) -> promote -> state CAS -> complete/compensate;
/// - cleanup: prepare(next) -> state CAS -> activate -> retry;
/// - recovery: reconcile(loaded profiles) before watchers or mutations.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
pub trait ProfileMaterializationPort: Send + Sync + 'static {
    fn prepare_state_first(
        &self,
        path: &ManagedProfilePath,
        resource: MaterializationResource,
        expected_revision: u64,
    ) -> Result<PreparedMaterialization, ProfileFileError>;

    fn prepare_file_first(
        &self,
        path: &ManagedProfilePath,
        resource: MaterializationResource,
        expected_revision: u64,
    ) -> Result<PreparedMaterialization, ProfileFileError>;

    fn promote(&self, prepared: &PreparedMaterialization) -> Result<(), ProfileFileError>;

    fn complete(&self, prepared: &PreparedMaterialization) -> Result<(), ProfileFileError>;

    fn compensate(&self, prepared: &PreparedMaterialization) -> Result<(), ProfileFileError>;

    fn prepare_cleanup(
        &self,
        path: &ManagedProfilePath,
        expected_revision: u64,
    ) -> Result<PreparedCleanup, ProfileFileError>;

    fn activate_cleanup(&self, cleanup: &PreparedCleanup) -> Result<(), ProfileFileError>;

    fn cancel_cleanup(&self, cleanup: &PreparedCleanup) -> Result<(), ProfileFileError>;

    fn retry_cleanup(
        &self,
        cleanup: &PreparedCleanup,
        profiles: &Profiles,
    ) -> Result<CleanupOutcome, ProfileFileError>;

    fn reconcile(
        &self,
        profiles: &Profiles,
    ) -> Result<MaterializationReconcileReport, ProfileFileError>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepared_handles_expose_only_crate_internal_operation_ids() {
        let materialization = PreparedMaterialization::new("materialize".into());
        let cleanup = PreparedCleanup::new("cleanup".into());

        assert_eq!(materialization.operation_id(), "materialize");
        assert_eq!(cleanup.operation_id(), "cleanup");
    }

    #[test]
    fn degradation_retryability_is_derived_from_code() {
        assert!(!ProfileDegradationCode::JournalInvalid.retryable());
        assert!(ProfileDegradationCode::MaterializationDeferred.retryable());
        assert!(ProfileDegradationCode::CleanupDeferred.retryable());
    }
}
