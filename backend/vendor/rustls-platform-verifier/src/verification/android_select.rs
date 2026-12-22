use std::sync::Arc;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::{pki_types, DigitallySignedStruct, Error as TlsError, SignatureScheme};

use super::{android, others};

/// The Android platform verifier when a JVM was registered, otherwise WebPKI.
///
/// A native process has no JVM to ask, so it verifies against the certificates that
/// `rustls-native-certs` loads from `SSL_CERT_DIR` or `SSL_CERT_FILE`.
#[derive(Debug)]
pub struct Verifier(Arc<dyn ServerCertVerifier>);

impl Verifier {
    /// Selects the verifier for this process. Register a JVM before calling this.
    pub fn new(crypto_provider: Arc<CryptoProvider>) -> Result<Self, TlsError> {
        Ok(Self(if crate::android::is_initialized() {
            Arc::new(android::Verifier::new(crypto_provider)?)
        } else {
            Arc::new(others::Verifier::new(crypto_provider)?)
        }))
    }

    #[cfg(any(test, feature = "ffi-testing"))]
    pub(crate) fn new_with_fake_root(
        root: pki_types::CertificateDer<'static>,
        crypto_provider: Arc<CryptoProvider>,
    ) -> Self {
        Self(Arc::new(android::Verifier::new_with_fake_root(
            root,
            crypto_provider,
        )))
    }
}

impl ServerCertVerifier for Verifier {
    fn verify_server_cert(
        &self,
        end_entity: &pki_types::CertificateDer<'_>,
        intermediates: &[pki_types::CertificateDer<'_>],
        server_name: &pki_types::ServerName,
        ocsp_response: &[u8],
        now: pki_types::UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        self.0
            .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &pki_types::CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        self.0.verify_tls12_signature(message, cert, dss)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &pki_types::CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        self.0.verify_tls13_signature(message, cert, dss)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.supported_verify_schemes()
    }
}
