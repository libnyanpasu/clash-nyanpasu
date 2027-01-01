//! Installation-local authority shared by profile and snapshot owners.

use hmac::{Hmac, KeyInit as _, Mac as _};
use nyanpasu_config::machine::MachineId;
use sha2::Sha256;
use zeroize::Zeroizing;

/// Immutable startup result. Never serialize the signing key into a snapshot.
pub struct MachineIdentity {
    pub id: MachineId,
    pub cloned_from: Option<MachineId>,
    key: Zeroizing<[u8; 32]>,
}

impl MachineIdentity {
    /// Construct from persisted device state and a separate owner-only key.
    #[must_use]
    pub fn new(id: MachineId, cloned_from: Option<MachineId>, key: Zeroizing<[u8; 32]>) -> Self {
        Self {
            id,
            cloned_from,
            key,
        }
    }

    fn authenticator(&self, manifest: &[u8]) -> Hmac<Sha256> {
        let mut mac =
            Hmac::<Sha256>::new_from_slice(self.key.as_ref()).expect("HMAC accepts 32 byte keys");
        mac.update(b"nyanpasu:snapshot:v3:");
        mac.update(self.id.as_str().as_bytes());
        mac.update(b":");
        mac.update(manifest);
        mac
    }

    /// Authenticate the manifest, including its ordered list of content hashes.
    #[must_use]
    pub fn sign_snapshot(&self, manifest: &[u8]) -> [u8; 32] {
        self.authenticator(manifest).finalize().into_bytes().into()
    }

    /// Only authenticated local payloads may restore external access automatically.
    #[must_use]
    pub fn verifies_snapshot(&self, manifest: &[u8], proof: &[u8]) -> bool {
        self.authenticator(manifest).verify_slice(proof).is_ok()
    }
}
