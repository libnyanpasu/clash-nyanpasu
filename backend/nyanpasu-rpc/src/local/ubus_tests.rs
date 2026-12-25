//! Admission, ownership and response limits of a peer that negotiated the ubus target.

use std::sync::Arc;

use nyanpasu_rpc_protocol::{
    RpcDescribeResponse, RpcError, RpcTarget,
    frame::{Frame, MAX_FRAME_LEN, Reply},
};
use serde_json::{Value, json};

use super::{ConnectionLimits, ListeningServer, LocalServer, Peer};
use crate::{
    registry::{RpcCallMeta, RpcCaller, RpcDependencies, RpcFuture, unreported},
    test_support::Fixture,
};

async fn reply(peer: &mut Peer, method: &str, params: Value) -> Reply {
    peer.request(method, params).await;
    match peer.read().await {
        Frame::Response { reply, .. } => reply,
        other => panic!("expected a response, got {other:?}"),
    }
}

async fn result(peer: &mut Peer, method: &str, params: Value) -> Value {
    match reply(peer, method, params).await {
        Reply::Result(value) => value,
        Reply::Error(error) => panic!("{method} failed: {error}"),
    }
}

async fn described(peer: &mut Peer) -> RpcDescribeResponse {
    serde_json::from_value(result(peer, "rpc_describe", json!({})).await).unwrap()
}

#[tokio::test]
async fn ubus_target_requires_a_server_that_accepts_it() {
    let fixture = Fixture::new(false).await;
    let local = LocalServer::new(fixture.rpc.clone(), ConnectionLimits::default());
    let ordinary = ListeningServer::start(local).await;
    let mut peer = ordinary.connect(&["ubus"]).await;
    assert_eq!(described(&mut peer).await.transport, RpcTarget::Local);
    peer.disconnect().await;
    ordinary.finish().await;

    let local = LocalServer::new(fixture.rpc.clone(), ConnectionLimits::default()).accept_ubus();
    let openwrt = ListeningServer::start(local).await;
    let mut cli = openwrt.connect(&[]).await;
    assert_eq!(described(&mut cli).await.transport, RpcTarget::Local);
    cli.disconnect().await;

    let mut rpcd = openwrt.connect(&["ubus"]).await;
    let response = described(&mut rpcd).await;
    assert_eq!(response.transport, RpcTarget::Ubus);
    let allowed = |name: &str| {
        response
            .commands
            .iter()
            .any(|command| command.name == name && command.allowed)
    };
    assert!(allowed("set_remote_access"), "not limited to `expose`");
    assert!(!allowed("set_hotkeys"));
    assert!(matches!(
        reply(&mut rpcd, "set_hotkeys", json!({"hotkeys": []})).await,
        Reply::Error(error) if error["kind"] == "unsupported"
    ));
    rpcd.disconnect().await;
    openwrt.finish().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn ubus_log_session_outlives_the_call_that_opened_it() {
    let fixture = super::logs::fixture(None).await;
    let server = ListeningServer::start(
        LocalServer::new(fixture.rpc.clone(), ConnectionLimits::default()).accept_ubus(),
    )
    .await;
    let mut opener = server.connect(&["ubus"]).await;
    let session = result(
        &mut opener,
        "open_log_session",
        json!({"source": "app", "request": {"request_id": "one"}}),
    )
    .await;
    opener.disconnect().await;

    let mut reader = server.connect(&["ubus"]).await;
    let query = json!({
        "source": "app",
        "request": serde_json::to_value(super::logs::query(session["id"].as_str().unwrap())).unwrap(),
    });
    result(&mut reader, "query_logs", query).await;
    result(
        &mut reader,
        "close_log_session",
        json!({"source": "app", "session": session["id"]}),
    )
    .await;
    reader.disconnect().await;
    server.finish().await;
    fixture.shutdown().await;
}

fn oversized(
    _: Arc<RpcDependencies>,
    _: RpcCallMeta,
    _: RpcCaller,
    _: Value,
) -> Result<RpcFuture, RpcError> {
    Ok(Box::pin(unreported(async {
        Ok(Value::from("x".repeat(MAX_FRAME_LEN)))
    })))
}

#[tokio::test]
async fn an_oversized_response_becomes_an_error_and_keeps_the_connection() {
    let mut fixture = Fixture::new(false).await;
    fixture
        .rpc
        .enable_local_test_command("audit_echo", Some(oversized));
    // One slot shows that the replaced response also released its request.
    let limits = ConnectionLimits {
        in_flight: 1,
        ..Default::default()
    };
    let mut peer = Peer::start(LocalServer::new(fixture.rpc.clone(), limits), &[]).await;
    for _ in 0..2 {
        assert!(matches!(
            reply(&mut peer, "audit_echo", Value::Null).await,
            Reply::Error(error) if error["kind"] == "response_too_large"
        ));
    }
    described(&mut peer).await;
    peer.finish().await;
    fixture.shutdown().await;
}
