//! The webview's RPC binding. Its wire format is the desktop's: one `call_rpc` entry point over
//! the shared registry, plus the connection-detail stream, which needs a native channel.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use nyanpasu_core::{clash::ws::ClashConnectionDetails, client::NyanpasuClient};
use nyanpasu_rpc::{
    audit::RpcTransport,
    error::application_error,
    registry::{RpcCaller, RpcFuture, UnifiedRpc, unreported},
};
use nyanpasu_rpc_protocol::{RpcError, RpcValue};
use serde::Deserialize;
use serde_json::Value;
use tauri::{Manager as _, ipc::Channel};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

const SUBSCRIBE_DETAILS: &str = "subscribe_clash_connection_details";
const UNSUBSCRIBE_DETAILS: &str = "unsubscribe_clash_connection_details";

pub(crate) struct Ipc {
    pub(crate) rpc: UnifiedRpc,
    pub(crate) client: NyanpasuClient,
    details: Arc<DetailSubscriptions>,
}

/// The webview's live detail streams. There is one webview, so ids need no owner.
#[derive(Default)]
struct DetailSubscriptions {
    inner: Mutex<(u64, HashMap<u64, CancellationToken>)>,
}

impl DetailSubscriptions {
    fn register(&self, parent: &CancellationToken) -> (u64, CancellationToken) {
        let cancel = parent.child_token();
        let mut inner = self.inner.lock().expect("subscriptions lock");
        inner.0 += 1;
        let id = inner.0;
        inner.1.insert(id, cancel.clone());
        (id, cancel)
    }

    fn unsubscribe(&self, id: u64) {
        if let Some(cancel) = self.inner.lock().expect("subscriptions lock").1.remove(&id) {
            cancel.cancel();
        }
    }

    fn clear(&self) {
        for (_, cancel) in self.inner.lock().expect("subscriptions lock").1.drain() {
            cancel.cancel();
        }
    }
}

impl Ipc {
    pub(crate) fn new(mut rpc: UnifiedRpc, client: NyanpasuClient) -> Self {
        rpc.mark_native_linked([SUBSCRIBE_DETAILS, UNSUBSCRIBE_DETAILS]);
        Self {
            rpc,
            client,
            details: Default::default(),
        }
    }

    /// A reloaded page keeps its webview, so a channel cannot tell its streams are gone.
    pub(crate) fn end_streams(&self) {
        self.details.clear();
    }

    async fn call(
        &self,
        webview: tauri::Webview,
        method: &str,
        params: Value,
    ) -> Result<Value, RpcError> {
        let caller = RpcCaller::desktop(webview.label());
        match method {
            SUBSCRIBE_DETAILS => {
                self.rpc
                    .call_native(method, caller, |_| self.subscribe_details(webview, params))
                    .await
            }
            UNSUBSCRIBE_DETAILS => {
                self.rpc
                    .call_native(method, caller, |_| self.unsubscribe_details(params))
                    .await
            }
            _ => {
                self.rpc
                    .call(RpcTransport::TauriIpc, method, caller, params)
                    .await
            }
        }
    }

    fn subscribe_details(
        &self,
        webview: tauri::Webview,
        params: Value,
    ) -> Result<RpcFuture, RpcError> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Params {
            on_frame: tauri::ipc::JavaScriptChannelId,
        }

        let channel: Channel<Arc<ClashConnectionDetails>> =
            parse::<Params>(params)?.on_frame.channel_on(webview);
        let client = self.client.clone();
        let details = self.details.clone();
        Ok(Box::pin(unreported(async move {
            let receiver = client
                .subscribe_clash_connection_details()
                .await
                .map_err(application_error)?;
            let (id, cancel) = details.register(&client.shutdown_child_token());
            tauri::async_runtime::spawn(
                client.track_until_shutdown(&cancel, forward_details(receiver, channel)),
            );
            Ok(id.into())
        })))
    }

    fn unsubscribe_details(&self, params: Value) -> Result<RpcFuture, RpcError> {
        #[derive(Deserialize)]
        struct Params {
            id: u64,
        }

        let id = parse::<Params>(params)?.id;
        let details = self.details.clone();
        Ok(Box::pin(unreported(async move {
            details.unsubscribe(id);
            Ok(Value::Null)
        })))
    }
}

fn parse<T: serde::de::DeserializeOwned>(params: Value) -> Result<T, RpcError> {
    serde_json::from_value(params)
        .map_err(|error| RpcError::new("invalid_params", error.to_string()))
}

/// Sends the current frame, then the latest one after every change.
async fn forward_details(
    mut receiver: watch::Receiver<Option<Arc<ClashConnectionDetails>>>,
    channel: Channel<Arc<ClashConnectionDetails>>,
) {
    loop {
        let frame = receiver.borrow_and_update().clone();
        if let Some(frame) = frame
            && channel.send(frame).is_err()
        {
            return;
        }
        if receiver.changed().await.is_err() {
            return;
        }
    }
}

/// The transport entry point, not an application operation.
#[tauri::command]
pub(crate) async fn call_rpc(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    method: String,
    params: RpcValue,
) -> Result<RpcValue, RpcError> {
    let ipc = app.state::<Ipc>();
    ipc.call(webview, &method, params.0).await.map(RpcValue)
}
