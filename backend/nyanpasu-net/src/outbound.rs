//! Outbound SSRF, redirect, post-DNS resolution, and streaming response byte-cap helpers.

use std::{io, net::SocketAddr, sync::Arc};

use bytes::{Bytes, BytesMut};
use nyanpasu_contracts::net::{OutboundPolicy, is_forbidden_public_ip, validate_outbound_url};
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use snafu::Snafu;

/// Default maximum icon download size (2 MiB).
pub const DEFAULT_MAX_ICON_BYTES: usize = 2 * 1024 * 1024;
/// Default maximum subscription response size (16 MiB).
pub const DEFAULT_MAX_SUBSCRIPTION_BYTES: usize = 16 * 1024 * 1024;
/// Default maximum HTTP redirect hops.
pub const DEFAULT_MAX_REDIRECTS: usize = 5;

#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum BoundedReadError {
    #[snafu(display("response exceeded maximum allowed size of {limit} bytes"))]
    BodyTooLarge { limit: usize },
    #[snafu(display("failed to read HTTP response chunk"))]
    ReadChunk { source: reqwest::Error },
}

/// DNS resolver that rejects any host resolving to a forbidden non-public IP address.
///
/// Used when `OutboundPolicy::PublicOnly` is active to prevent DNS rebinding and
/// private-network SSRF after hostname resolution.
#[derive(Debug, Default)]
pub struct PublicOnlyDnsResolver;

impl Resolve for PublicOnlyDnsResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let resolved: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|error| Box::new(error) as Box<dyn std::error::Error + Send + Sync>)?
                .collect();
            if resolved.is_empty() {
                return Err(Box::new(io::Error::new(
                    io::ErrorKind::AddrNotAvailable,
                    format!("outbound host `{host}` resolved to no addresses"),
                ))
                    as Box<dyn std::error::Error + Send + Sync>);
            }
            for addr in &resolved {
                if is_forbidden_public_ip(addr.ip()) {
                    return Err(Box::new(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        format!(
                            "outbound host `{host}` resolved to forbidden IP {}",
                            addr.ip()
                        ),
                    ))
                        as Box<dyn std::error::Error + Send + Sync>);
                }
            }
            let addrs: Addrs = Box::new(resolved.into_iter());
            Ok(addrs)
        })
    }
}

/// Builds a redirect policy that caps redirect hops and re-validates every hop against `policy`.
#[must_use]
pub fn redirect_policy(policy: OutboundPolicy, max_hops: usize) -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= max_hops {
            return attempt.error(io::Error::other(format!(
                "too many redirects (limit {max_hops})"
            )));
        }
        if let Err(error) = validate_outbound_url(attempt.url(), policy) {
            return attempt.error(io::Error::new(
                io::ErrorKind::PermissionDenied,
                error.to_string(),
            ));
        }
        attempt.follow()
    })
}

/// Applies `policy`'s redirect validation and post-DNS resolver to a `reqwest::ClientBuilder`.
pub fn apply_outbound_policy(
    builder: reqwest::ClientBuilder,
    policy: OutboundPolicy,
) -> reqwest::ClientBuilder {
    let builder = builder.redirect(redirect_policy(policy, DEFAULT_MAX_REDIRECTS));
    match policy {
        OutboundPolicy::Unrestricted => builder,
        OutboundPolicy::PublicOnly => builder.dns_resolver(Arc::new(PublicOnlyDnsResolver)),
    }
}

/// Streams a response body up to `max_bytes`, aborting early if `Content-Length` or
/// accumulated chunks exceed the cap.
pub async fn read_bounded_bytes(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<Bytes, BoundedReadError> {
    if let Some(declared) = response.content_length()
        && declared > max_bytes as u64
    {
        return Err(BoundedReadError::BodyTooLarge { limit: max_bytes });
    }
    let url = response.url().clone();
    let mut buffer = BytesMut::new();
    while let Some(chunk) =
        response
            .chunk()
            .await
            .map_err(|source| BoundedReadError::ReadChunk {
                source: source.with_url(url.clone()),
            })?
    {
        if buffer.len().saturating_add(chunk.len()) > max_bytes {
            return Err(BoundedReadError::BodyTooLarge { limit: max_bytes });
        }
        buffer.extend_from_slice(&chunk);
    }
    Ok(buffer.freeze())
}
