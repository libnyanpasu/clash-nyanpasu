//! Authentication boundary for official manifests. No network or filesystem access.

use manifest_core::{ValidatedManifest, ValidationErrors};
use manifest_signature::{PublicKey, Signature, SignatureAlgorithm, SignatureError};
use snafu::{ResultExt as _, Snafu};

// Online 2A125BC4593A4C69, then offline 60C7AAE46E0BE0F2. Rotate on both hosts.
const TRUSTED_KEYS: [&str; 2] = [
    "RWRpTDpZxFsSKrJTgCF8gZvNYBlZ0OzfJUF56iKpmyc/p3Mhu2UHqytn",
    "RWTy4Atu5KrHYFgD2rmmk+8CCUAsFdy9ffYnflSEit9jxn9BaED8IYzC",
];

/// Failure at one stage of opening a signed catalog. Keep the underlying
/// diagnostics (code, path and fields) for local callers across Snafu versions.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub(super)))]
pub enum CatalogError {
    /// No usable manifest origin.
    NoSource,
    /// The blocking validation worker was interrupted.
    Worker { source: tokio::task::JoinError },
    /// Missing, future or regressing publication timestamp.
    Stale,
    /// Could not obtain a complete signature pair.
    #[snafu(display("Manifest transfer failed: {source}"))]
    Fetch { source: super::TransferError },
    /// Failed to read or commit the local catalog.
    #[snafu(display("Manifest cache unavailable: {source}"))]
    Cache { source: std::io::Error },
    /// Refuse oversized inputs before decoding a signature or allocating JSON.
    #[snafu(display("Resource manifest or signature exceeds the input limit"))]
    TooLarge,
    /// Neither trusted key authorized the exact bytes.
    #[snafu(display("Manifest signature rejected: {source}"))]
    Signature { source: SignatureError },
    /// Authenticated bytes could not be decoded as a manifest.
    #[snafu(display("Cannot decode resource manifest: {source}"))]
    Decode { source: serde_json::Error },
    /// Retains all upstream validation issues, including field paths.
    #[snafu(display("Invalid resource manifest: {source}"))]
    Validate { source: ValidationErrors },
}

pub(super) const MANIFEST_LIMIT: usize = 2 * 1024 * 1024;
pub(super) const SIGNATURE_LIMIT: usize = 64 * 1024;

/// Authenticate the original bytes before any JSON processing.
///
/// # Errors
/// Rejects oversized, unsigned, untrusted or invalid manifests. Callers
/// additionally enforce freshness and slot policy before publishing a catalog.
pub fn verify_manifest(raw: &[u8], signature: &str) -> Result<ValidatedManifest, CatalogError> {
    if raw.len() > MANIFEST_LIMIT || signature.len() > SIGNATURE_LIMIT {
        return TooLargeSnafu.fail();
    }
    authenticate(raw, signature, &TRUSTED_KEYS).context(SignatureSnafu)?;
    let decoded = serde_json::from_slice(raw).context(DecodeSnafu)?;
    manifest_core::validate_manifest(decoded).context(ValidateSnafu)
}

fn authenticate(raw: &[u8], signature: &str, keys: &[&str]) -> Result<(), SignatureError> {
    let algorithm = SignatureAlgorithm::Minisign;
    let signature = Signature::parse(algorithm, signature)?;
    let trusted = keys
        .iter()
        .map(|key| PublicKey::parse(algorithm, key))
        .collect::<Result<Vec<_>, _>>()?;
    manifest_signature::verify_sign(&trusted, raw, &signature)
}

#[cfg(test)]
mod tests {
    use sha2::{Digest as _, Sha256};

    use super::*;

    // resources-manifest@f0ddf75, archived without checkout or text conversion.
    const RAW: &[u8] = include_bytes!("../../tests/fixtures/manifest/resources.json");
    const SIGNATURE: &str = include_str!("../../tests/fixtures/manifest/resources.json.minisig");

    #[test]
    fn desktop_and_service_use_the_same_key_set_and_signed_fixture() {
        for (bytes, expected) in [
            (
                format!("{}\n", TRUSTED_KEYS.join("\n")).into_bytes(),
                "2e9ae76c2d68aac2a34d1129f9a4c87df3d88afad142a0d39e678e861ab2e1f5",
            ),
            (
                RAW.to_vec(),
                "74ee7c83b3c8b01f9ec1973ab005b64291e21f6982c8a1c9af2cf2f2d18903f6",
            ),
            (
                SIGNATURE.as_bytes().to_vec(),
                "8bb2c8bb2792a88dc7052679be0e11ae3a3293fdd157ed2464cd21371603dfc0",
            ),
        ] {
            assert_eq!(hex::encode(Sha256::digest(bytes)), expected);
        }
        let verified = verify_manifest(RAW, SIGNATURE).unwrap();
        assert_eq!(verified.manifest().resources.len(), 6);
    }

    #[test]
    fn signature_precedes_json_and_requires_a_trusted_key() {
        for (keys, code) in [
            (&TRUSTED_KEYS[..0], "signature.no_trusted_keys"),
            (&TRUSTED_KEYS[1..], "signature.untrusted_key"),
        ] {
            assert_eq!(authenticate(RAW, SIGNATURE, keys).unwrap_err().code(), code);
        }
        for invalid in [&RAW[1..], &[RAW, b"\n"].concat()] {
            let Err(CatalogError::Signature { source }) = verify_manifest(invalid, SIGNATURE)
            else {
                panic!("changed bytes must fail before decoding");
            };
            assert_eq!(source.code(), "signature.verification_failed");
            assert_eq!(source.path(), "arg.signature");
            assert_eq!(source.fields()["key_id"], "2A125BC4593A4C69");
        }
    }

    #[test]
    fn limits_precede_signature_processing() {
        assert!(matches!(
            verify_manifest(&vec![0; MANIFEST_LIMIT + 1], ""),
            Err(CatalogError::TooLarge)
        ));
        assert!(matches!(
            verify_manifest(RAW, &" ".repeat(SIGNATURE_LIMIT + 1)),
            Err(CatalogError::TooLarge)
        ));
    }
}
