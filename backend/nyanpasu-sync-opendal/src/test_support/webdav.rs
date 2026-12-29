//! A WebDAV server that follows RFC 4918 strictly, with switchable quirks.

use std::{
    collections::BTreeMap,
    fmt::Write as _,
    net::SocketAddr,
    sync::{Arc, Mutex},
};

use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{HeaderValue, StatusCode, header},
    response::Response,
};
use bytes::Bytes;
use nyanpasu_contracts::{
    auth::SecretString,
    sync::{ProviderConfig, ProviderSecrets},
};
use tokio::{net::TcpListener, task::JoinHandle};
use url::Url;

/// How the server differs from the most permissive WebDAV server.
#[derive(Debug, Clone, Default)]
pub struct WebdavOptions {
    /// The path the server is mounted at, such as `/dav`, and the path prefix
    /// of every `href` it returns. Empty serves from the origin.
    pub mount: String,
    /// `(user, password)` required as Basic credentials. `None` accepts anyone.
    pub credentials: Option<(String, String)>,
    /// Answers `Depth: infinity` with 403 and `propfind-finite-depth`, which
    /// RFC 4918 section 9.1 allows. Hosted services commonly do.
    pub refuse_infinite_depth: bool,
}

/// One request the server received.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedRequest {
    pub method: String,
    /// The percent-decoded request path.
    pub path: String,
    pub depth: Option<String>,
    /// Whether the request carried an Authorization header.
    pub has_authorization: bool,
}

#[derive(Debug, Clone)]
enum Node {
    Collection,
    File(Bytes),
}

#[derive(Debug)]
struct Fault {
    method: String,
    status: StatusCode,
    /// `None` fails every matching request.
    remaining: Option<u32>,
}

struct Shared {
    options: WebdavOptions,
    tree: Mutex<BTreeMap<String, Node>>,
    faults: Mutex<Vec<Fault>>,
    log: Mutex<Vec<RecordedRequest>>,
}

/// A WebDAV server on `127.0.0.1`, stopped when dropped.
pub struct FakeWebdav {
    address: SocketAddr,
    shared: Arc<Shared>,
    task: JoinHandle<()>,
}

impl FakeWebdav {
    /// Binds a free port and serves until dropped. The mount point exists as
    /// an empty collection.
    pub async fn start(options: WebdavOptions) -> Self {
        let mount = options.mount.trim_end_matches('/').to_owned();
        let shared = Arc::new(Shared {
            options: WebdavOptions { mount, ..options },
            tree: Mutex::new(BTreeMap::new()),
            faults: Mutex::default(),
            log: Mutex::default(),
        });
        shared
            .lock_tree()
            .insert(shared.options.mount.clone(), Node::Collection);
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("the loopback interface accepts a listener");
        let address = listener
            .local_addr()
            .expect("a bound listener has an address");
        let app = Router::new()
            .fallback(handle)
            .with_state(Arc::clone(&shared));
        let task = tokio::spawn(async move {
            // The server ends when the test drops it; a serve error then is not a failure.
            let _ = axum::serve(listener, app).await;
        });
        Self {
            address,
            shared,
            task,
        }
    }

    /// The provider settings that point at this server, with the vault below
    /// `root`.
    pub fn config(&self, root: &str) -> ProviderConfig {
        ProviderConfig::Webdav {
            endpoint: Url::parse(&format!(
                "http://{}{}",
                self.address, self.shared.options.mount
            ))
            .expect("a loopback address and a mount point form a URL"),
            root: root.to_owned(),
            username: self
                .shared
                .options
                .credentials
                .as_ref()
                .map(|(user, _)| user.clone()),
        }
    }

    /// The password for [`FakeWebdav::config`]; empty without credentials.
    pub fn secrets(&self) -> ProviderSecrets {
        match &self.shared.options.credentials {
            Some((_, password)) => {
                ProviderSecrets::default().with("password", SecretString::new(password.as_str()))
            }
            None => ProviderSecrets::default(),
        }
    }

    /// Answers the next `times` requests with `method` (`*` for any) with
    /// `status` and no body, or every one when `times` is `None`.
    pub fn fail(&self, method: &str, status: u16, times: Option<u32>) {
        self.shared.lock_faults().push(Fault {
            method: method.to_owned(),
            status: StatusCode::from_u16(status).expect("a test names a valid status"),
            remaining: times,
        });
    }

    /// Stops injecting faults.
    pub fn clear_faults(&self) {
        self.shared.lock_faults().clear();
    }

    /// The files on the server by absolute path, collections left out.
    pub fn files(&self) -> BTreeMap<String, Bytes> {
        self.shared
            .lock_tree()
            .iter()
            .filter_map(|(path, node)| match node {
                Node::File(body) => Some((path.clone(), body.clone())),
                Node::Collection => None,
            })
            .collect()
    }

    /// Every request received so far, in order.
    pub fn requests(&self) -> Vec<RecordedRequest> {
        self.shared.lock_log().clone()
    }
}

impl Drop for FakeWebdav {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Shared {
    fn lock_tree(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, Node>> {
        self.tree
            .lock()
            .expect("no holder panics while the tree is locked")
    }

    fn lock_faults(&self) -> std::sync::MutexGuard<'_, Vec<Fault>> {
        self.faults
            .lock()
            .expect("no holder panics while the faults are locked")
    }

    fn lock_log(&self) -> std::sync::MutexGuard<'_, Vec<RecordedRequest>> {
        self.log
            .lock()
            .expect("no holder panics while the log is locked")
    }

    /// The injected status for this request, consuming one use of the fault.
    fn injected(&self, method: &str) -> Option<StatusCode> {
        let mut faults = self.lock_faults();
        let index = faults
            .iter()
            .position(|fault| fault.method == "*" || fault.method == method)?;
        let status = faults[index].status;
        match &mut faults[index].remaining {
            Some(remaining) if *remaining <= 1 => {
                faults.remove(index);
            }
            Some(remaining) => *remaining -= 1,
            None => {}
        }
        Some(status)
    }

    fn authorized(&self, request: &Request) -> bool {
        let Some((user, password)) = &self.options.credentials else {
            return true;
        };
        let expected = basic(user, password);
        request
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            == Some(expected.as_str())
    }
}

async fn handle(State(shared): State<Arc<Shared>>, request: Request) -> Response {
    let method = request.method().as_str().to_owned();
    let path = percent_decode(request.uri().path());
    let depth = request
        .headers()
        .get("Depth")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    shared.lock_log().push(RecordedRequest {
        method: method.clone(),
        path: path.clone(),
        depth: depth.clone(),
        has_authorization: request.headers().contains_key(header::AUTHORIZATION),
    });

    if !shared.authorized(&request) {
        let mut response = empty(StatusCode::UNAUTHORIZED);
        response.headers_mut().insert(
            header::WWW_AUTHENTICATE,
            HeaderValue::from_static("Basic realm=\"fake\""),
        );
        return response;
    }
    if let Some(status) = shared.injected(&method) {
        return empty(status);
    }
    let Ok(body) = to_bytes(request.into_body(), usize::MAX).await else {
        return empty(StatusCode::BAD_REQUEST);
    };

    let mount = shared.options.mount.as_str();
    let path = path.trim_end_matches('/');
    let inside = path == mount
        || path
            .strip_prefix(mount)
            .is_some_and(|rest| rest.starts_with('/'));
    if !inside {
        return empty(StatusCode::NOT_FOUND);
    }
    match method.as_str() {
        "PROPFIND" => propfind(&shared, path, depth.as_deref()),
        "MKCOL" => mkcol(&shared, path),
        "PUT" => put(&shared, path, body),
        "GET" => get(&shared, path),
        "DELETE" => delete(&shared, path),
        _ => empty(StatusCode::METHOD_NOT_ALLOWED),
    }
}

/// RFC 4918 section 9.3: 405 for an existing resource, 409 for a missing parent.
fn mkcol(shared: &Shared, path: &str) -> Response {
    let mut tree = shared.lock_tree();
    if tree.contains_key(path) {
        return empty(StatusCode::METHOD_NOT_ALLOWED);
    }
    if !matches!(tree.get(parent(path)), Some(Node::Collection)) {
        return empty(StatusCode::CONFLICT);
    }
    tree.insert(path.to_owned(), Node::Collection);
    empty(StatusCode::CREATED)
}

/// RFC 4918 section 9.7.1: 409 when the parent collection does not exist.
fn put(shared: &Shared, path: &str, body: Bytes) -> Response {
    let mut tree = shared.lock_tree();
    if !matches!(tree.get(parent(path)), Some(Node::Collection)) {
        return empty(StatusCode::CONFLICT);
    }
    match tree.insert(path.to_owned(), Node::File(body)) {
        None => empty(StatusCode::CREATED),
        Some(Node::File(_)) => empty(StatusCode::NO_CONTENT),
        Some(Node::Collection) => {
            tree.insert(path.to_owned(), Node::Collection);
            empty(StatusCode::METHOD_NOT_ALLOWED)
        }
    }
}

fn get(shared: &Shared, path: &str) -> Response {
    match shared.lock_tree().get(path) {
        Some(Node::File(body)) => Response::new(Body::from(body.clone())),
        Some(Node::Collection) => empty(StatusCode::METHOD_NOT_ALLOWED),
        None => empty(StatusCode::NOT_FOUND),
    }
}

fn delete(shared: &Shared, path: &str) -> Response {
    let mut tree = shared.lock_tree();
    if tree.remove(path).is_none() {
        return empty(StatusCode::NOT_FOUND);
    }
    let below = format!("{path}/");
    tree.retain(|key, _| !key.starts_with(&below));
    empty(StatusCode::NO_CONTENT)
}

fn propfind(shared: &Shared, path: &str, depth: Option<&str>) -> Response {
    // RFC 4918 section 9.1: a missing Depth header means infinity.
    let depth = depth.unwrap_or("infinity");
    if depth == "infinity" && shared.options.refuse_infinite_depth {
        let mut response = empty(StatusCode::FORBIDDEN);
        *response.body_mut() = Body::from(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\
             <D:error xmlns:D=\"DAV:\"><D:propfind-finite-depth/></D:error>",
        );
        return response;
    }
    let tree = shared.lock_tree();
    let Some(node) = tree.get(path) else {
        return empty(StatusCode::NOT_FOUND);
    };
    let mut xml =
        String::from("<?xml version=\"1.0\" encoding=\"utf-8\"?><D:multistatus xmlns:D=\"DAV:\">");
    entry(&mut xml, path, node);
    let below = format!("{path}/");
    for (key, node) in tree.range(below.clone()..) {
        if !key.starts_with(&below) {
            break;
        }
        if depth == "infinity" || (depth == "1" && parent(key) == path) {
            entry(&mut xml, key, node);
        }
    }
    xml.push_str("</D:multistatus>");
    let mut response = Response::new(Body::from(xml));
    *response.status_mut() = StatusCode::MULTI_STATUS;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/xml; charset=utf-8"),
    );
    response
}

fn entry(xml: &mut String, path: &str, node: &Node) {
    let (href, properties) = match node {
        Node::Collection => (
            format!("{}/", percent_encode(path)),
            "<D:resourcetype><D:collection/></D:resourcetype>".to_owned(),
        ),
        Node::File(body) => (
            percent_encode(path),
            format!(
                "<D:resourcetype/><D:getcontentlength>{}</D:getcontentlength>\
                 <D:getcontenttype>application/octet-stream</D:getcontenttype>",
                body.len()
            ),
        ),
    };
    write!(
        xml,
        "<D:response><D:href>{href}</D:href><D:propstat><D:prop>{properties}\
         <D:getlastmodified>Sun, 01 May 2022 06:39:47 GMT</D:getlastmodified>\
         </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>"
    )
    .expect("writing to a String cannot fail");
}

/// The path without its last segment.
fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(parent, _)| parent)
}

fn empty(status: StatusCode) -> Response {
    let mut response = Response::new(Body::empty());
    *response.status_mut() = status;
    response
}

fn basic(user: &str, password: &str) -> String {
    opendal::raw::format_authorization_by_basic(user, password)
        .expect("a test's credentials fit a header")
}

fn percent_encode(path: &str) -> String {
    let mut encoded = String::with_capacity(path.len());
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || b"/-_.~".contains(&byte) {
            encoded.push(char::from(byte));
        } else {
            write!(encoded, "%{byte:02X}").expect("writing to a String cannot fail");
        }
    }
    encoded
}

fn percent_decode(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let escaped = (bytes[index] == b'%')
            .then(|| bytes.get(index + 1..index + 3))
            .flatten()
            .and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        match escaped {
            Some(byte) => {
                decoded.push(byte);
                index += 3;
            }
            None => {
                decoded.push(bytes[index]);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&decoded).into_owned()
}
