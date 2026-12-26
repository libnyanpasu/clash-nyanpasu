//! The `nyanpasu-icons` scheme over the shared icon entry, as in the desktop shell.

use std::sync::Arc;

use nyanpasu_rpc::{
    audit::RpcTransport,
    icons,
    registry::{RpcDependencies, dispatch_audited, unreported},
};
use nyanpasu_rpc_protocol::{Principal, ResponseVisibility, RpcError, RpcOwner};
use tauri::{
    Manager as _,
    http::{HeaderValue, Method, Request, Response, StatusCode},
};

use crate::ipc::Ipc;

/// The origin of the packaged frontend on Android.
const APP_ORIGIN: &str = "http://tauri.localhost";

pub(crate) fn handle(
    context: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let Some(ipc) = context.app_handle().try_state::<Ipc>() else {
        responder.respond(status(StatusCode::SERVICE_UNAVAILABLE));
        return;
    };
    let dependencies = ipc.rpc.dependencies();
    let owner = RpcOwner::desktop(context.webview_label());
    let token = ipc.client.shutdown_child_token();
    let task = ipc.client.track_until_shutdown(&token, async move {
        responder.respond(response(dependencies, owner, request).await);
    });
    tauri::async_runtime::spawn(task);
}

async fn response(
    dependencies: Arc<RpcDependencies>,
    owner: RpcOwner,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let principal = Principal::Desktop {
        window: owner.label().to_owned(),
    };
    let origin = request.headers().get("origin").cloned();
    let result = dispatch_audited(
        &dependencies.audit,
        RpcTransport::TauriProtocol,
        owner,
        Some(&principal),
        || "icon_fetch",
        None,
        || {
            if request.method() != Method::GET {
                return Err(RpcError::new(
                    "method_not_allowed",
                    "icon entry requires GET",
                ));
            }
            if origin.as_ref().is_some_and(|origin| origin != APP_ORIGIN) {
                return Err(RpcError::new("forbidden", "invalid icon origin"));
            }
            let input = icons::parse(request.uri().path(), request.uri().query())?;
            Ok(unreported(icons::read(
                &dependencies,
                ResponseVisibility::Full,
                input,
            )))
        },
    )
    .await;
    let mut response = match result {
        Ok(body) => {
            let mut response = Response::new(body.bytes);
            let headers = response.headers_mut();
            headers.insert("content-type", HeaderValue::from_static(body.content_type));
            headers.insert(
                "cache-control",
                HeaderValue::from_static(body.cache_policy.header()),
            );
            headers.insert("vary", HeaderValue::from_static("Origin"));
            if let Some(origin) = origin {
                headers.insert("access-control-allow-origin", origin);
            }
            response
        }
        // Only an image element reads this, so the status is all it needs.
        Err(error) => status(match error.kind {
            "invalid_params" => StatusCode::BAD_REQUEST,
            "forbidden" => StatusCode::FORBIDDEN,
            "method_not_allowed" => StatusCode::METHOD_NOT_ALLOWED,
            "unavailable" => StatusCode::NOT_IMPLEMENTED,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        }),
    };
    for (name, value) in icons::SECURITY_HEADERS {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    response
}

fn status(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    response
}
