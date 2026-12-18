//! HTTPS for the listener: the consumer-owned certificate port, the replaceable certificate and
//! the TLS accept loop.
//!
//! The certificate comes from the remote-access owner in core through [`HttpTlsIdentitySource`];
//! this module never generates or stores one. The listener presents it with its issuing root, and
//! a renewal replaces it for the next handshake without restarting the listener. A listener that is
//! configured for HTTPS and cannot get a certificate does not start, so credentials never cross the
//! network in the clear.

use std::{
    io,
    sync::{Arc, OnceLock},
    time::Duration,
};

use axum::Router;
use nyanpasu_contracts::auth::{TlsFingerprint, TlsIdentity};
use nyanpasu_core::client::{NyanpasuClient, WeakNyanpasuClient};
use rustls::{
    ServerConfig,
    crypto::aws_lc_rs,
    pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer},
    server::{ClientHello, ResolvesServerCert},
    sign::CertifiedKey,
};
use snafu::Snafu;
use tokio::{net::TcpListener, task::JoinSet};
use tokio_rustls::TlsAcceptor;
use tokio_util::sync::CancellationToken;

use super::{PeerPolicy, listener};
use crate::registry::SetupError;

/// A client that does not finish the TLS handshake in this time is dropped, so idle sockets
/// cannot hold the listener's connection slots.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

/// Maximum concurrent in-flight TLS handshakes so slow/flooding clients cannot exhaust router RAM.
const MAX_CONCURRENT_TLS_HANDSHAKES: usize = 32;

/// Maximum concurrent active HTTPS connections accepted by one listener.
const MAX_CONCURRENT_TLS_CONNECTIONS: usize = 128;

/// The certificate is not available. The cause is logged where it happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Snafu)]
#[snafu(display("the TLS certificate is unavailable"))]
pub struct HttpTlsUnavailable;

/// Consumer-owned port: the certificate the HTTPS listener presents.
#[async_trait::async_trait]
pub trait HttpTlsIdentitySource: Send + Sync + 'static {
    /// The current identity. A valid saved certificate is returned as it is; the first call, or
    /// the first after expiry or an explicit reset, generates one.
    async fn identity(&self) -> Result<TlsIdentity, HttpTlsUnavailable>;
}

/// [`HttpTlsIdentitySource`] backed by [`NyanpasuClient`] without forming a strong cycle.
pub struct NyanpasuClientHttpTls(WeakNyanpasuClient);

impl NyanpasuClientHttpTls {
    /// Reads the certificate through `client`.
    #[must_use]
    pub fn new(client: &NyanpasuClient) -> Self {
        Self(client.downgrade())
    }
}

#[async_trait::async_trait]
impl HttpTlsIdentitySource for NyanpasuClientHttpTls {
    async fn identity(&self) -> Result<TlsIdentity, HttpTlsUnavailable> {
        let client = self.0.upgrade().ok_or(HttpTlsUnavailable)?;
        client.remote_access_tls_identity().await.map_err(|error| {
            tracing::warn!(
                target: "nyanpasu::remote_access",
                %error,
                "the TLS certificate could not be prepared"
            );
            HttpTlsUnavailable
        })
    }
}

/// Filled once by the composition root after [`NyanpasuClient`] exists, like
/// [`super::auth::RpcHttpAuthenticator`]: the server actor is wired before the facade, and a
/// weak reference avoids a strong cycle. Until installed the certificate is unavailable.
#[derive(Default)]
pub struct RpcHttpTls {
    inner: OnceLock<Arc<dyn HttpTlsIdentitySource>>,
}

impl RpcHttpTls {
    /// Installs the concrete source once at composition time.
    ///
    /// # Errors
    /// Fails when a source was already installed.
    pub fn install(&self, source: Arc<dyn HttpTlsIdentitySource>) -> Result<(), SetupError> {
        self.inner
            .set(source)
            .map_err(|_| SetupError::InstallTlsIdentity)
    }
}

#[async_trait::async_trait]
impl HttpTlsIdentitySource for RpcHttpTls {
    async fn identity(&self) -> Result<TlsIdentity, HttpTlsUnavailable> {
        self.inner.get().ok_or(HttpTlsUnavailable)?.identity().await
    }
}

/// The certificate the listener presents, which a renewal replaces while it serves.
#[derive(Debug)]
pub(super) struct CertificateSlot {
    current: parking_lot::RwLock<(TlsFingerprint, Arc<CertifiedKey>, Arc<[String]>)>,
}

impl CertificateSlot {
    fn new(identity: &TlsIdentity) -> Result<Self, rustls::Error> {
        Ok(Self {
            current: parking_lot::RwLock::new((
                identity.fingerprint(),
                certified_key(identity)?,
                Arc::from(identity.dns_names().to_vec()),
            )),
        })
    }

    /// Presents `identity` from the next handshake on, unless it is the one presented already.
    ///
    /// # Errors
    /// Fails when the certificate and key do not form a usable pair; the current one stays.
    pub(super) fn present(&self, identity: &TlsIdentity) -> Result<(), rustls::Error> {
        if self.current.read().0 == identity.fingerprint() {
            return Ok(());
        }
        let key = certified_key(identity)?;
        *self.current.write() = (
            identity.fingerprint(),
            key,
            Arc::from(identity.dns_names().to_vec()),
        );
        Ok(())
    }

    /// DNS SANs covered by the currently presented leaf certificate, read dynamically by the Host
    /// header guard so renewed hostnames work without restarting the listener.
    pub(super) fn dns_names(&self) -> Arc<[String]> {
        self.current.read().2.clone()
    }
}

impl ResolvesServerCert for CertificateSlot {
    fn resolve(&self, _: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        Some(self.current.read().1.clone())
    }
}

/// The certificate followed by its issuing root, so a client that trusts the root can build the
/// chain, and its signing key.
fn certified_key(identity: &TlsIdentity) -> Result<Arc<CertifiedKey>, rustls::Error> {
    let key = aws_lc_rs::default_provider()
        .key_provider
        .load_private_key(PrivateKeyDer::from(PrivatePkcs8KeyDer::from(
            identity.private_key_der().to_vec(),
        )))?;
    let chain = vec![
        CertificateDer::from(identity.certificate_der().to_vec()),
        CertificateDer::from(identity.authority_der().to_vec()),
    ];
    let key = CertifiedKey::new(chain, key);
    key.keys_match()?;
    Ok(Arc::new(key))
}

/// An acceptor presenting `identity`, offering HTTP/2 and HTTP/1.1, and the slot that replaces
/// its certificate.
///
/// # Errors
/// Fails when the certificate and key do not form a usable pair.
pub(super) fn acceptor(
    identity: &TlsIdentity,
) -> Result<(TlsAcceptor, Arc<CertificateSlot>), rustls::Error> {
    let slot = Arc::new(CertificateSlot::new(identity)?);
    let mut config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
        .with_safe_default_protocol_versions()?
        .with_no_client_auth()
        .with_cert_resolver(slot.clone());
    config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Ok((TlsAcceptor::from(Arc::new(config)), slot))
}

/// Serves `app` over TLS to the peers `peers` admits until `stop` is cancelled, then drains the
/// open connections.
pub(super) async fn serve(
    listener: TcpListener,
    acceptor: TlsAcceptor,
    peers: PeerPolicy,
    app: Router,
    stop: CancellationToken,
) {
    let mut connections = JoinSet::new();
    let handshake_slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_TLS_HANDSHAKES));
    let connection_slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_TLS_CONNECTIONS));
    loop {
        tokio::select! {
            biased;
            () = stop.cancelled() => break,
            Some(joined) = connections.join_next() => {
                nyanpasu_owner_support::blocking::join(joined);
            }
            accepted = listener.accept() => match accepted {
                Ok((_, peer)) if !peers.admits(peer.ip()) => {
                    tracing::debug!(
                        target: "nyanpasu::remote_access",
                        %peer,
                        "connection from a network outside the LAN allow list dropped"
                    );
                }
                Ok((stream, peer)) => {
                    let Ok(connection_permit) = connection_slots.clone().try_acquire_owned() else {
                        tracing::warn!(
                            target: "nyanpasu::remote_access",
                            %peer,
                            "HTTPS connection limit reached; dropping peer"
                        );
                        continue;
                    };
                    let Ok(handshake_permit) = handshake_slots.clone().try_acquire_owned() else {
                        tracing::warn!(
                            target: "nyanpasu::remote_access",
                            %peer,
                            "HTTPS handshake concurrency limit reached; dropping peer"
                        );
                        drop(connection_permit);
                        continue;
                    };
                    let (acceptor, app, stop) = (acceptor.clone(), app.clone(), stop.child_token());
                    connections.spawn(async move {
                        let _connection_permit = connection_permit;
                        // A handshake in progress does not hold up shutdown.
                        let handshake = tokio::select! {
                            () = stop.cancelled() => return,
                            handshake = tokio::time::timeout(
                                HANDSHAKE_TIMEOUT,
                                acceptor.accept(stream),
                            ) => handshake,
                        };
                        drop(handshake_permit);
                        let Ok(Ok(stream)) = handshake else {
                            return;
                        };
                        if let Err(error) = listener::connection(stream, peer, app, stop).await {
                            tracing::debug!(%error, "HTTPS peer disconnected");
                        }
                    });
                }
                Err(error) if is_connection_error(&error) => {}
                Err(error) => {
                    // Typically descriptor exhaustion: back off instead of spinning or stopping.
                    tracing::error!(%error, "HTTPS accept failed");
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
        }
    }
    drop(listener);
    while let Some(joined) = connections.join_next().await {
        nyanpasu_owner_support::blocking::join(joined);
    }
}

/// A failure of one connection, not of the listener.
fn is_connection_error(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::ConnectionRefused
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::ConnectionReset
    )
}
