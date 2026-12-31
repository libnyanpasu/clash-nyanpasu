//! The credentials of one sync provider, held apart from its settings.
//!
//! Settings are ordinary configuration and may be copied or inspected; these
//! values are write-only over RPC and never serialized with the settings, so a
//! synced vault never contains the means to reach itself.

use snafu::Snafu;

use super::provider::ProviderSecrets;

#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum SecretStoreError {
    #[snafu(display("the sync credential record is not a regular file"))]
    NotRegularFile,
    #[snafu(display("failed to read or write the sync credential record: {reason}"))]
    Io { reason: String },
}

/// Durable, owner-only storage of the provider credentials.
///
/// The default implementation writes one owner-only file; an OS keychain
/// adapter can replace it behind this same port. A missing record is `None`,
/// not an error.
pub trait SecretStore: Send + Sync + 'static {
    /// Returns an isolated credential slot. Single-record adapters must fail closed.
    fn for_target(&self, _id: &str) -> Result<std::sync::Arc<dyn SecretStore>, SecretStoreError> {
        Err(SecretStoreError::Io {
            reason: "target credentials unavailable".to_owned(),
        })
    }

    /// Retry interrupted removals after loading the authoritative settings.
    /// Single-slot stores have no secondary records to sweep.
    fn retain_targets(&self, _active: &[String]) -> Result<(), SecretStoreError> {
        Ok(())
    }

    /// The stored credentials, or `None` when none were written yet.
    ///
    /// # Errors
    ///
    /// [`SecretStoreError::Io`] when the record exists but cannot be read.
    fn load(&self) -> Result<Option<ProviderSecrets>, SecretStoreError>;

    /// Atomically replaces the stored credentials.
    ///
    /// # Errors
    ///
    /// [`SecretStoreError::Io`] when the record cannot be written.
    fn save(&self, secrets: &ProviderSecrets) -> Result<(), SecretStoreError>;

    /// Removes the stored credentials. Clearing an absent record succeeds.
    ///
    /// # Errors
    ///
    /// [`SecretStoreError::Io`] when the record exists but cannot be removed.
    fn clear(&self) -> Result<(), SecretStoreError>;
}
