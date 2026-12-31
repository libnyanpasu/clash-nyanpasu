//! The factory's WebDAV store against a real HTTP server.
//!
//! The in-memory and filesystem stores never reach OpenDAL's WebDAV service, so
//! these tests are what pins how requests are addressed and how a server's
//! answer becomes a [`RemoteError`].

use bytes::Bytes;
use nyanpasu_contracts::{
    auth::SecretString,
    sync::{
        ProviderConfig, ProviderSecrets, PutCondition, RemoteError, RemoteStoreFactory,
        SyncNetwork, test_support::assert_remote_store_contract,
    },
};
use opendal::OperationContext;
use opendal_http_transport_reqwest::ReqwestTransport;

use crate::{
    factory::build,
    store::map_error,
    test_support::{FakeWebdav, WebdavOptions, direct_factory as factory},
};

/// A server that sits behind a path, wants credentials and refuses a
/// recursive listing, as hosted WebDAV services commonly do.
fn hosted() -> WebdavOptions {
    WebdavOptions {
        mount: "/dav".to_owned(),
        credentials: Some(("user".to_owned(), "app-password".to_owned())),
        refuse_infinite_depth: true,
    }
}

/// Rewrites the endpoint's trailing slash, which users type both ways and
/// which `Url` adds to a bare origin.
fn with_trailing_slash(config: ProviderConfig, trailing: bool) -> ProviderConfig {
    let ProviderConfig::Webdav {
        endpoint,
        root,
        username,
    } = config
    else {
        panic!("a WebDAV server yields WebDAV settings");
    };
    let spelled = format!(
        "{}{}",
        endpoint.as_str().trim_end_matches('/'),
        if trailing { "/" } else { "" }
    );
    ProviderConfig::Webdav {
        endpoint: url::Url::parse(&spelled).expect("the endpoint stays a URL"),
        root,
        username,
    }
}

#[tokio::test]
async fn a_plain_server_passes_the_port_contract() {
    let server = FakeWebdav::start(WebdavOptions::default()).await;
    let store = factory()
        .open(&server.config("/"), &server.secrets(), SyncNetwork::Direct)
        .unwrap();
    assert_remote_store_contract(store.as_ref()).await;
}

#[tokio::test]
async fn a_hosted_server_passes_the_port_contract() {
    let server = FakeWebdav::start(hosted()).await;
    let store = factory()
        .open(
            &server.config("/sync"),
            &server.secrets(),
            SyncNetwork::Direct,
        )
        .unwrap();
    assert_remote_store_contract(store.as_ref()).await;
}

#[tokio::test]
async fn the_vault_lands_below_the_root_however_the_endpoint_is_spelled() {
    for mount in ["", "/dav"] {
        for trailing in [false, true] {
            for (root, below) in [("/", ""), ("", ""), ("/sync", "/sync"), ("sync/", "/sync")] {
                let server = FakeWebdav::start(WebdavOptions {
                    mount: mount.to_owned(),
                    ..WebdavOptions::default()
                })
                .await;
                let config = with_trailing_slash(server.config(root), trailing);
                let store = factory()
                    .open(&config, &server.secrets(), SyncNetwork::Direct)
                    .unwrap();
                let case = format!("mount {mount:?}, trailing slash {trailing}, root {root:?}");

                store
                    .put("objects/aa/x", Bytes::from_static(b"1"), PutCondition::Any)
                    .await
                    .unwrap_or_else(|error| panic!("{case}: {error:?}"));

                let expected = format!("{mount}{below}/nyanpasu-sync/objects/aa/x");
                assert_eq!(
                    server.files().keys().collect::<Vec<_>>(),
                    [&expected],
                    "{case}"
                );
                for request in server.requests() {
                    assert!(
                        !request.path.contains("//"),
                        "{case}: an empty path segment in {request:?}"
                    );
                }
            }
        }
    }
}

#[tokio::test]
async fn webdav_without_a_username_sends_no_authorization() {
    let secret = ProviderSecrets::default().with("password", SecretString::new("pending"));
    for (username, has_authorization) in [(None, false), (Some(""), false), (Some("user"), true)] {
        let server = FakeWebdav::start(WebdavOptions::default()).await;
        let ProviderConfig::Webdav { endpoint, root, .. } = server.config("/") else {
            panic!("a WebDAV server yields WebDAV settings");
        };
        let config = ProviderConfig::Webdav {
            endpoint,
            root,
            username: username.map(str::to_owned),
        };
        let store = factory()
            .open(&config, &secret, SyncNetwork::Direct)
            .unwrap();
        store.check().await.unwrap();

        let requests = server.requests();
        assert!(!requests.is_empty());
        assert!(
            requests
                .iter()
                .all(|request| request.has_authorization == has_authorization),
            "unexpected authorization for username {username:?}"
        );
    }
}

#[tokio::test]
async fn wrong_credentials_are_reported_as_such() {
    let server = FakeWebdav::start(hosted()).await;
    let ProviderConfig::Webdav { endpoint, root, .. } = server.config("/") else {
        panic!("a WebDAV server yields WebDAV settings");
    };
    let config = ProviderConfig::Webdav {
        endpoint,
        root,
        username: Some("user".to_owned()),
    };
    let wrong =
        ProviderSecrets::default().with("password", SecretString::new("the account password"));
    let store = factory()
        .open(&config, &wrong, SyncNetwork::Direct)
        .unwrap();

    assert!(matches!(
        store.check().await,
        Err(RemoteError::Unauthorized { .. })
    ));
    assert!(matches!(
        store
            .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
            .await,
        Err(RemoteError::Unauthorized { .. })
    ));
}

#[tokio::test]
async fn a_rate_limited_server_is_unavailable_not_failed() {
    let server = FakeWebdav::start(WebdavOptions::default()).await;
    let store = factory()
        .open(&server.config("/"), &server.secrets(), SyncNetwork::Direct)
        .unwrap();
    server.fail("*", 429, None);

    assert!(matches!(
        store.check().await,
        Err(RemoteError::Unavailable { .. })
    ));
}

#[tokio::test]
async fn a_transient_server_error_is_retried() {
    let server = FakeWebdav::start(WebdavOptions::default()).await;
    let store = factory()
        .open(&server.config("/"), &server.secrets(), SyncNetwork::Direct)
        .unwrap();
    server.fail("PUT", 503, Some(1));

    store
        .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
        .await
        .expect("the retry after one 503 succeeds");
    assert_eq!(
        server
            .requests()
            .iter()
            .filter(|request| request.method == "PUT")
            .count(),
        2
    );
}

/// OpenDAL's retry layer marks an error it gave up on as persistent, which
/// hides that its cause was a server that could not answer.
#[tokio::test]
async fn a_server_error_that_outlasted_the_retries_is_unavailable() {
    let server = FakeWebdav::start(WebdavOptions::default()).await;
    let operator = build(&server.config("/"), &server.secrets())
        .unwrap()
        .0
        .with_context(
            OperationContext::new().with_http_transport(opendal::HttpTransporter::new(
                ReqwestTransport::new(reqwest::Client::builder().no_proxy().build().unwrap()),
            )),
        );
    server.fail("*", 503, None);

    let error = operator.check().await.unwrap_err().set_persistent();

    assert!(matches!(
        map_error(error, ""),
        RemoteError::Unavailable { .. }
    ));
}

#[tokio::test]
async fn an_unexpected_status_stays_a_failure() {
    let server = FakeWebdav::start(WebdavOptions::default()).await;
    let store = factory()
        .open(&server.config("/"), &server.secrets(), SyncNetwork::Direct)
        .unwrap();
    server.fail("PUT", 507, None);

    assert!(matches!(
        store
            .put("format.json", Bytes::from_static(b"{}"), PutCondition::Any)
            .await,
        Err(RemoteError::Other { .. })
    ));
}
