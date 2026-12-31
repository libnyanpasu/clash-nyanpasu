//! Bounded HTTP reads for manifest documents and parser responses.

use manifest_core::RequestPlan;
use manifest_parser::{Limits, RemoteResponse};
use reqwest::{Client, Response};
use snafu::{ResultExt as _, Snafu};

/// Network and byte-stream failures, kept separate from policy rejections.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub(super)))]
pub enum TransferError {
    /// Transport or non-success status code.
    #[snafu(display("Resource request failed: {source}"))]
    Request { source: reqwest::Error },
    /// A response exceeded the limit for this operation.
    TooLarge,
    /// Required textual response was not UTF-8.
    Encoding,
    /// The artifact checksum did not match.
    DigestMismatch,
    /// The plan did not identify one safe ordinary executable.
    ArchiveEntry,
    /// Staging file or archive I/O failed.
    #[snafu(display("Artifact I/O failed: {source}"))]
    Io { source: std::io::Error },
    /// Malformed zip.
    #[snafu(display("Invalid zip: {source}"))]
    Zip { source: zip::result::ZipError },
}

pub(super) async fn get(client: &Client, url: &str) -> Result<Response, TransferError> {
    client
        .get(url)
        .send()
        .await
        .and_then(Response::error_for_status)
        .context(RequestSnafu)
}

pub(super) async fn open(client: &Client, plan: &RequestPlan) -> Result<Response, TransferError> {
    if let Some(mirror) = plan.mirror_url()
        && mirror != plan.canonical_url()
        && let Ok(response) = get(client, mirror).await
    {
        return Ok(response);
    }
    get(client, plan.canonical_url()).await
}

pub(super) async fn text(mut response: Response, limit: usize) -> Result<String, TransferError> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.context(RequestSnafu)? {
        if chunk.len() > limit - body.len() {
            return TooLargeSnafu.fail();
        }
        body.extend_from_slice(&chunk);
    }
    String::from_utf8(body).map_err(|_| TransferError::Encoding)
}

pub(super) struct ParserInput {
    body: String,
    headers: Vec<(String, String)>,
}

impl ParserInput {
    pub(super) fn response(&self) -> RemoteResponse<'_> {
        RemoteResponse {
            body: &self.body,
            headers: &self.headers,
        }
    }
}

fn github_release_metadata(url: &str) -> bool {
    let Some(path) = url.strip_prefix("https://api.github.com/repos/") else {
        return false;
    };
    if path.contains(['?', '#']) {
        return false;
    }
    let mut segments = path.splitn(5, '/').skip(2);
    segments.next() == Some("releases")
        && segments.next() == Some("tags")
        && segments.next().is_some_and(|tag| !tag.is_empty())
}

pub(super) async fn parser_input(
    client: &Client,
    plan: &RequestPlan,
    limits: &Limits,
    github_api: Option<&Client>,
) -> Result<ParserInput, TransferError> {
    let response = match github_api {
        Some(api) if github_release_metadata(plan.canonical_url()) => {
            get(api, plan.canonical_url()).await?
        }
        _ => open(client, plan).await?,
    };
    let headers = response
        .headers()
        .iter()
        .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
        .collect();
    let body = text(response, limits.body_bytes()).await?;
    Ok(ParserInput { body, headers })
}

#[test]
fn only_canonical_github_release_requests_use_the_ci_client() {
    assert!(github_release_metadata(
        "https://api.github.com/repos/MetaCubeX/meta-rules-dat/releases/tags/latest"
    ));
    for other in [
        "https://mirror.test/https://api.github.com/repos/a/b/releases/tags/latest",
        "https://api.github.com.example.org/repos/a/b/releases/tags/latest",
        "https://api.github.com@mirror.test/repos/a/b/releases/tags/latest",
        "http://api.github.com/repos/a/b/releases/tags/latest",
        "https://github.com/a/b/releases/download/latest/db",
        "https://api.github.com/repos/a/b/releases/assets/123",
        "https://api.github.com/repos/a/b/contents/config",
        "https://api.github.com/repos/a/b/contents/config?q=/releases/tags/latest",
        "https://api.github.com/repos/a/b?q=/releases/tags/latest",
    ] {
        assert!(!github_release_metadata(other));
    }
}
