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

/// The open streams by id, each with the label of the webview that owns it.
type Streams = HashMap<u64, (String, CancellationToken)>;

/// Every webview's live detail streams, each owned by the label of the webview that opened it.
#[derive(Default)]
struct DetailSubscriptions {
    inner: Mutex<(u64, Streams)>,
}

impl DetailSubscriptions {
    fn register(&self, owner: &str, parent: &CancellationToken) -> (u64, CancellationToken) {
        let cancel = parent.child_token();
        let mut inner = self.inner.lock().expect("subscriptions lock");
        inner.0 += 1;
        let id = inner.0;
        inner.1.insert(id, (owner.to_owned(), cancel.clone()));
        (id, cancel)
    }

    /// Another webview's stream is left alone.
    fn unsubscribe(&self, owner: &str, id: u64) {
        let mut inner = self.inner.lock().expect("subscriptions lock");
        if inner.1.get(&id).is_some_and(|(label, _)| label == owner)
            && let Some((_, cancel)) = inner.1.remove(&id)
        {
            cancel.cancel();
        }
    }

    fn end(&self, owner: &str) {
        self.inner
            .lock()
            .expect("subscriptions lock")
            .1
            .retain(|_, (label, cancel)| {
                let owned = label == owner;
                if owned {
                    cancel.cancel();
                }
                !owned
            });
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

    /// Ends a webview's streams when its page is replaced or its window is gone. A reloaded
    /// page keeps its webview, so a channel cannot tell its streams are gone.
    pub(crate) fn end_streams(&self, label: &str) {
        self.details.end(label);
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
                    .call_native(method, caller, |_| {
                        self.unsubscribe_details(webview.label(), params)
                    })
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

        let owner = webview.label().to_owned();
        let channel: Channel<Arc<ClashConnectionDetails>> =
            parse::<Params>(params)?.on_frame.channel_on(webview);
        let client = self.client.clone();
        let details = self.details.clone();
        Ok(Box::pin(unreported(async move {
            let receiver = client
                .subscribe_clash_connection_details()
                .await
                .map_err(application_error)?;
            let (id, cancel) = details.register(&owner, &client.shutdown_child_token());
            tauri::async_runtime::spawn(
                client.track_until_shutdown(&cancel, forward_details(receiver, channel)),
            );
            Ok(id.into())
        })))
    }

    fn unsubscribe_details(&self, owner: &str, params: Value) -> Result<RpcFuture, RpcError> {
        #[derive(Deserialize)]
        struct Params {
            id: u64,
        }

        let id = parse::<Params>(params)?.id;
        let owner = owner.to_owned();
        let details = self.details.clone();
        Ok(Box::pin(unreported(async move {
            details.unsubscribe(&owner, id);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_webview_ends_only_its_own_detail_streams() {
        let shutdown = CancellationToken::new();
        let details = DetailSubscriptions::default();
        let (main, main_cancel) = details.register("main", &shutdown);
        let (_, editor_cancel) = details.register("editor-1", &shutdown);

        details.unsubscribe("editor-1", main);
        assert!(!main_cancel.is_cancelled());

        details.end("editor-1");
        assert!(editor_cancel.is_cancelled());
        assert!(!main_cancel.is_cancelled());

        details.unsubscribe("main", main);
        assert!(main_cancel.is_cancelled());
    }
}
