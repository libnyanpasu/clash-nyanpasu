//! Authenticated application update policy shared with the installation gate.

use anyhow::{Result, ensure};
use nyanpasu_contracts::core_compat::{BinarySha256, CorePolicy};

/// Contents authenticated by the release adapter. Keep the complete policy local.
#[derive(Debug, Clone)]
pub struct UpdateDeclaration {
    pub policy: CorePolicy,
    pub package_sha256: BinarySha256,
    pub declaration_sha256: BinarySha256,
}

impl UpdateDeclaration {
    /// Check the archive after the installer plugin has verified its normal signature.
    pub fn verify_package(&self, bytes: &[u8]) -> Result<()> {
        ensure!(
            BinarySha256::read(bytes)? == self.package_sha256,
            "installer digest differs from the signed core compatibility declaration"
        );
        Ok(())
    }
}
