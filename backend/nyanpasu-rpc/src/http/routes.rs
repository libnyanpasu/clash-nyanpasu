//! Audited HTTP command, archive and subscription routes.
use std::{
    convert::Infallible,
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
};

use axum::{
    Extension, Json, Router,
    body::Body,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response, Sse, sse::Event},
    routing::{get, post},
};
use futures::{StreamExt, stream};
use nyanpasu_rpc_protocol::{
    AuthContext, EventName, Request, RpcError, RpcOwner, RpcTarget, ServerInfo, ShellCapability,
};
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;

use crate::{
    audit::{AuditInvocation, AuditPhase, DeliveryOutcome, RpcTransport, SubscriptionOutcome},
    error::application_error_for,
    http::HttpSessionRevocation,
    registry::{
        CommandHandlers, RpcCaller, RpcDependencies, RpcFuture, SetupError, UnifiedRpc,
        dispatch_with_audit, unreported,
    },
};

fn response_prepared(audit: &AuditInvocation, response: Response) -> Response {
    audit.record(AuditPhase::Delivery {
        outcome: DeliveryOutcome::ResponsePrepared,
    });
    response
}

/// The inner stream releases its receiver before recording termination, even if
/// its body is dropped without ever being polled. No frame delivery is audited.
struct AuditedSubscription<S> {
    stream: Option<Pin<Box<S>>>,
    audit: AuditInvocation,
}

impl<S> AuditedSubscription<S> {
    fn new(stream: S, audit: &AuditInvocation) -> Self {
        audit.record(AuditPhase::Subscription {
            outcome: SubscriptionOutcome::Established,
        });
        Self {
            stream: Some(Box::pin(stream)),
            audit: audit.clone(),
        }
    }
}

impl<S: futures::Stream> futures::Stream for AuditedSubscription<S> {
    type Item = S::Item;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        let Some(stream) = &mut this.stream else {
            return Poll::Ready(None);
        };
        let result = stream.as_mut().poll_next(cx);
        if matches!(result, Poll::Ready(None)) {
            drop(this.stream.take());
            this.audit.record(AuditPhase::Subscription {
                outcome: SubscriptionOutcome::Failed,
            });
        }
        result
    }
}

impl<S> Drop for AuditedSubscription<S> {
    fn drop(&mut self) {
        if let Some(stream) = self.stream.take() {
            drop(stream);
            self.audit.record(AuditPhase::Subscription {
                outcome: SubscriptionOutcome::Disconnected,
            });
        }
    }
}

fn parse_client_nonce(
    headers: &HeaderMap,
    query_client_id: Option<&str>,
    visibility: nyanpasu_rpc_protocol::ResponseVisibility,
) -> Result<nyanpasu_rpc_protocol::ClientNonce, RpcError> {
    if let Some(header) = headers.get("x-nyanpasu-client-id") {
        let raw = header.to_str().map_err(|_| {
            RpcError::invalid_params_for(visibility, "x-nyanpasu-client-id must be valid ASCII")
        })?;
        return nyanpasu_rpc_protocol::ClientNonce::parse(raw)
            .map_err(|error| RpcError::invalid_params_for(visibility, error.to_string()));
    }
    if let Some(raw) = query_client_id {
        return nyanpasu_rpc_protocol::ClientNonce::parse(raw)
            .map_err(|error| RpcError::invalid_params_for(visibility, error.to_string()));
    }
    Ok(nyanpasu_rpc_protocol::ClientNonce::default())
}

fn http_owner(auth: Option<&AuthContext>, nonce: &nyanpasu_rpc_protocol::ClientNonce) -> RpcOwner {
    let principal = auth.map_or_else(
        || "unauthenticated".to_owned(),
        |auth| auth.principal.audit_label(),
    );
    RpcOwner::http(&principal, nonce)
}

/// Filled once by the composition root after the application facade exists.
/// A weak dependency graph avoids an idle HTTP actor retaining its own client.
struct InstalledHttpRoutes {
    dependencies: std::sync::Weak<RpcDependencies>,
    server: ServerInfo,
    provided: Vec<ShellCapability>,
    transport_policy: nyanpasu_rpc_protocol::permission::HostTransportPolicy,
    commands: CommandHandlers,
}

#[derive(Default)]
pub struct RpcHttpRoutes(std::sync::OnceLock<InstalledHttpRoutes>);

impl RpcHttpRoutes {
    pub fn install(&self, rpc: &UnifiedRpc) -> Result<(), SetupError> {
        self.0
            .set(InstalledHttpRoutes {
                dependencies: Arc::downgrade(&rpc.dependencies),
                server: rpc.server.clone(),
                provided: rpc.provided.clone(),
                transport_policy: rpc.transport_policy,
                commands: rpc.commands.clone(),
            })
            .map_err(|_| SetupError::InstallRoutes)
    }
}
impl super::HttpRoutes for RpcHttpRoutes {
    fn build(&self) -> anyhow::Result<Router> {
        let installed = self
            .0
            .get()
            .ok_or_else(|| anyhow::anyhow!("HTTP routes not installed"))?;
        Ok(UnifiedRpc {
            dependencies: installed
                .dependencies
                .upgrade()
                .ok_or_else(|| anyhow::anyhow!("application has shut down"))?,
            server: installed.server.clone(),
            provided: installed.provided.clone(),
            transport_policy: installed.transport_policy,
            commands: installed.commands.clone(),
        }
        .router())
    }
}

impl UnifiedRpc {
    pub fn router(self) -> Router {
        Router::new()
            .route("/bridge/rpc", post(http_call))
            .route("/bridge/logs/archive", get(http_logs_archive))
            .route("/bridge/icons/{*path}", get(http_icon))
            .route("/bridge/events", get(http_events))
            .route("/bridge/connection-details", get(http_connection_details))
            .with_state(self)
    }
}

fn until_cancelled<S>(
    stream: S,
    revocation: Option<CancellationToken>,
) -> impl futures::Stream<Item = S::Item>
where
    S: futures::Stream + Unpin,
{
    stream::unfold(
        (stream, revocation),
        |(mut stream, revocation)| async move {
            match revocation {
                Some(token) => tokio::select! {
                    biased;
                    _ = token.cancelled() => None,
                    item = stream.next() => item.map(|item| (item, (stream, Some(token)))),
                },
                None => stream.next().await.map(|item| (item, (stream, None))),
            }
        },
    )
}

async fn http_icon(
    State(rpc): State<UnifiedRpc>,
    auth: Option<Extension<AuthContext>>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    let auth = auth.map(|Extension(auth)| auth);
    let visibility = crate::redaction::for_caller(
        crate::permission::declared(crate::permission::ICON_FETCH),
        auth.as_ref(),
    );
    let nonce_result = parse_client_nonce(&headers, None, visibility);
    let audit_nonce = nonce_result.as_ref().ok().cloned().unwrap_or_default();
    let audit = rpc.dependencies.audit.invocation(
        RpcTransport::Http,
        &http_owner(auth.as_ref(), &audit_nonce),
        auth.as_ref().map(|auth| &auth.principal),
        "icon_fetch",
        None,
    );
    let result = dispatch_with_audit(&audit, || {
        rpc.authority().admit(
            crate::permission::declared(crate::permission::ICON_FETCH),
            RpcTarget::Http,
            auth.as_ref().map(|auth| &auth.permissions),
        )?;
        let _nonce = nonce_result?;
        let path = uri
            .path()
            .strip_prefix("/bridge/icons")
            .ok_or_else(|| RpcError::invalid_params_for(visibility, "invalid icon path"))?;
        let request = crate::icons::parse(path, uri.query())?;
        Ok(unreported(async move {
            let body = crate::icons::read(&rpc.dependencies, visibility, request).await?;
            let mut response = Response::builder()
                .header("content-type", body.content_type)
                .body(Body::from(body.bytes))
                .map_err(|error| application_error_for(visibility, error))?;
            response.extensions_mut().insert(body.cache_policy);
            Ok(response)
        }))
    })
    .await;
    let mut response = result.unwrap_or_else(|error| {
        let status = match error.kind {
            "invalid_icon" => StatusCode::UNPROCESSABLE_ENTITY,
            "unavailable" => StatusCode::NOT_IMPLEMENTED,
            _ => http_status(&error),
        };
        (status, Json(error)).into_response()
    });
    response.headers_mut().insert(
        "cache-control",
        axum::http::HeaderValue::from_static("no-store"),
    );
    for (name, value) in crate::icons::SECURITY_HEADERS {
        response
            .headers_mut()
            .insert(name, axum::http::HeaderValue::from_static(value));
    }
    response_prepared(&audit, response)
}

/// Exports the diagnostic log archive for HTTP callers.
///
/// The text redactor in `nyanpasu_config::redact` leaves opaque URL host/path tokens intact, so
/// its resource row (`commands/logs/app.rs`) is marked sensitive until a token-safe archive view
/// exists.
async fn http_logs_archive(
    State(rpc): State<UnifiedRpc>,
    auth: Option<Extension<AuthContext>>,
    headers: HeaderMap,
) -> Response {
    let auth = auth.map(|Extension(auth)| auth);
    let visibility = crate::redaction::for_caller(
        crate::permission::declared(crate::permission::LOGS_ARCHIVE),
        auth.as_ref(),
    );
    let nonce_result = parse_client_nonce(&headers, None, visibility);
    let audit_nonce = nonce_result.as_ref().ok().cloned().unwrap_or_default();
    let audit = rpc.dependencies.audit.invocation(
        RpcTransport::Http,
        &http_owner(auth.as_ref(), &audit_nonce),
        auth.as_ref().map(|auth| &auth.principal),
        "logs_archive",
        None,
    );
    let result = dispatch_with_audit(&audit, || {
        rpc.authority().admit(
            crate::permission::declared(crate::permission::LOGS_ARCHIVE),
            RpcTarget::Http,
            auth.as_ref().map(|auth| &auth.permissions),
        )?;
        let _nonce = nonce_result?;
        Ok(unreported(async move {
            let paths = rpc.dependencies.paths.clone();
            let archive =
                crate::commands::archive::logs_archive(paths, rpc.dependencies.client.clone())
                    .await
                    .map_err(|error| match visibility {
                        nyanpasu_rpc_protocol::ResponseVisibility::Full => {
                            RpcError::new("application_error", error.to_string())
                        }
                        nyanpasu_rpc_protocol::ResponseVisibility::Public => {
                            RpcError::new("application_error", "internal error")
                        }
                    })?;
            let file = tokio::fs::File::open(&archive)
                .await
                .map_err(|error| application_error_for(visibility, error))?;
            let body = stream::try_unfold((file, archive), |(mut file, _archive)| async move {
                use tokio::io::AsyncReadExt;

                let mut bytes = vec![0; 64 * 1024];
                let count = file.read(&mut bytes).await?;
                if count == 0 {
                    return Ok::<_, std::io::Error>(None);
                }
                bytes.truncate(count);
                Ok(Some((bytes, (file, _archive))))
            });
            let file_name = format!(
                "{}-log.zip",
                jiff::ZonedDateTime::now().strftime("%Y-%m-%d")
            );
            Response::builder()
                .header("content-type", "application/zip")
                .header(
                    "content-disposition",
                    format!("attachment; filename=\"{file_name}\""),
                )
                .body(Body::from_stream(body))
                .map_err(|error| application_error_for(visibility, error))
        }))
    })
    .await
    .unwrap_or_else(|error| http_rpc_error(error).into_response());
    response_prepared(&audit, result)
}

fn http_status(error: &RpcError) -> StatusCode {
    match error.kind {
        "unauthorized" => StatusCode::UNAUTHORIZED,
        "forbidden" => StatusCode::FORBIDDEN,
        "invalid_params" => StatusCode::BAD_REQUEST,
        "unknown_method" => StatusCode::NOT_FOUND,
        "unsupported" => StatusCode::NOT_IMPLEMENTED,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

fn http_rpc_error(error: RpcError) -> (StatusCode, Json<RpcError>) {
    (http_status(&error), Json(error))
}

#[derive(Deserialize)]
struct ConnectionDetailsQuery {
    client_id: Option<String>,
}

// Subscribe only while a page consumes full connection details. Dropping the
// SSE body releases the watch receiver, just like a native channel teardown.
async fn http_connection_details(
    State(rpc): State<UnifiedRpc>,
    auth: Option<Extension<AuthContext>>,
    revocation: Option<Extension<HttpSessionRevocation>>,
    headers: HeaderMap,
    query: Result<Query<ConnectionDetailsQuery>, QueryRejection>,
) -> Response {
    let auth = auth.map(|Extension(auth)| auth);
    let revocation = revocation.map(|Extension(revocation)| revocation.0);
    let visibility = crate::redaction::for_caller(
        crate::permission::declared(crate::permission::CONNECTION_DETAILS),
        auth.as_ref(),
    );
    let nonce_result = parse_client_nonce(
        &headers,
        query
            .as_ref()
            .ok()
            .and_then(|Query(q)| q.client_id.as_deref()),
        visibility,
    );
    let audit_nonce = nonce_result.as_ref().ok().cloned().unwrap_or_default();
    let audit = rpc.dependencies.audit.invocation(
        RpcTransport::Http,
        &http_owner(auth.as_ref(), &audit_nonce),
        auth.as_ref().map(|auth| &auth.principal),
        "connection_details_subscribe",
        None,
    );
    if let Err(error) = query {
        let rejection = if auth.is_none() {
            let _ = dispatch_with_audit(&audit, || {
                Err::<RpcFuture, _>(RpcError::unauthorized("authentication required"))
            })
            .await;
            http_rpc_error(RpcError::unauthorized("authentication required")).into_response()
        } else {
            let rpc_error = RpcError::invalid_params_for(visibility, error.to_string());
            let _ = dispatch_with_audit(&audit, || Err::<RpcFuture, _>(rpc_error.clone())).await;
            match visibility {
                nyanpasu_rpc_protocol::ResponseVisibility::Full => error.into_response(),
                nyanpasu_rpc_protocol::ResponseVisibility::Public => {
                    http_rpc_error(rpc_error).into_response()
                }
            }
        };
        audit.record(AuditPhase::Subscription {
            outcome: SubscriptionOutcome::Failed,
        });
        return response_prepared(&audit, rejection);
    }
    let stream_audit = audit.clone();
    let result = dispatch_with_audit(&audit, || {
        rpc.authority().admit(
            crate::permission::declared(crate::permission::CONNECTION_DETAILS),
            RpcTarget::Http,
            auth.as_ref().map(|auth| &auth.permissions),
        )?;
        let _nonce = nonce_result?;
        Ok(unreported(async move {
            let receiver = rpc
                .dependencies
                .client
                .subscribe_clash_connection_details()
                .await
                .map_err(|error| {
                    application_error_for(visibility, crate::error::IpcError::from(error))
                })?;
            let stream = until_cancelled(Box::pin(connection_detail_events(receiver)), revocation);
            Ok(Sse::new(AuditedSubscription::new(stream, &stream_audit))
                .keep_alive(axum::response::sse::KeepAlive::default())
                .into_response())
        }))
    })
    .await
    .unwrap_or_else(|error| {
        audit.record(AuditPhase::Subscription {
            outcome: SubscriptionOutcome::Failed,
        });
        http_rpc_error(error).into_response()
    });
    response_prepared(&audit, result)
}

pub(crate) fn connection_detail_events(
    receiver: tokio::sync::watch::Receiver<
        Option<Arc<nyanpasu_core::clash::ws::ClashConnectionDetails>>,
    >,
) -> impl futures::Stream<Item = Result<Event, Infallible>> {
    stream::unfold((receiver, true), |(mut receiver, mut first)| async move {
        loop {
            if !first && receiver.changed().await.is_err() {
                return None;
            }
            first = false;
            let frame = receiver.borrow_and_update().clone();
            if let Some(frame) = frame {
                let event = Event::default()
                    .json_data(frame.as_ref())
                    .expect("connection details serialize");
                return Some((Ok::<_, Infallible>(event), (receiver, false)));
            }
        }
    })
}

#[derive(Deserialize)]
struct EventRequest {
    name: Option<String>,
    client_id: Option<String>,
}

async fn http_events(
    State(rpc): State<UnifiedRpc>,
    auth: Option<Extension<AuthContext>>,
    revocation: Option<Extension<HttpSessionRevocation>>,
    headers: HeaderMap,
    request: Result<Query<EventRequest>, QueryRejection>,
) -> Response {
    let auth = auth.map(|Extension(auth)| auth);
    let revocation = revocation.map(|Extension(revocation)| revocation.0);
    let visibility = crate::redaction::UNADMITTED;
    let nonce_result = parse_client_nonce(
        &headers,
        request
            .as_ref()
            .ok()
            .and_then(|Query(q)| q.client_id.as_deref()),
        visibility,
    );
    let audit_nonce = nonce_result.as_ref().ok().cloned().unwrap_or_default();
    let owner = http_owner(auth.as_ref(), &audit_nonce);
    let audit = rpc.dependencies.audit.invocation(
        RpcTransport::Http,
        &owner,
        auth.as_ref().map(|auth| &auth.principal),
        "events_subscribe",
        None,
    );
    let request = match request {
        Ok(Query(request)) => request,
        Err(error) => {
            let rejection = if auth.is_none() {
                let _ = dispatch_with_audit(&audit, || {
                    Err::<RpcFuture, _>(RpcError::unauthorized("authentication required"))
                })
                .await;
                http_rpc_error(RpcError::unauthorized("authentication required")).into_response()
            } else {
                let rpc_error = RpcError::invalid_params_for(visibility, error.to_string());
                let _ =
                    dispatch_with_audit(&audit, || Err::<RpcFuture, _>(rpc_error.clone())).await;
                match visibility {
                    nyanpasu_rpc_protocol::ResponseVisibility::Full => error.into_response(),
                    nyanpasu_rpc_protocol::ResponseVisibility::Public => {
                        http_rpc_error(rpc_error).into_response()
                    }
                }
            };
            audit.record(AuditPhase::Subscription {
                outcome: SubscriptionOutcome::Failed,
            });
            return response_prepared(&audit, rejection);
        }
    };
    let audit_stream = audit.clone();
    let result = dispatch_with_audit(&audit, || {
        let caller = auth.ok_or_else(|| RpcError::unauthorized("authentication required"))?;
        let _nonce = nonce_result?;
        if let Some(name) = request.name.as_deref() {
            let event = EventName::from_name(name)
                .ok_or_else(|| RpcError::unknown_method_for(crate::redaction::UNADMITTED, name))?;
            rpc.authority()
                .admit(event.resource(), RpcTarget::Http, Some(&caller.permissions))?;
        }
        Ok(unreported(async move {
            let receiver = rpc.dependencies.events.subscribe();
            let name = request.name;
            let provided = rpc.provided.clone();
            let transport_policy = rpc.transport_policy;
            let events = stream::unfold(
                (receiver, name, provided, transport_policy, caller),
                |(mut receiver, name, provided, transport_policy, caller)| async move {
                    loop {
                        match receiver.recv().await {
                            Ok((event_name, payload))
                                if name.as_ref().is_none_or(|name| event_name == name) =>
                            {
                                let visible =
                                    EventName::from_name(event_name).is_some_and(|event| {
                                        crate::permission::Authority::with_policy(
                                            &provided,
                                            transport_policy,
                                        )
                                        .visible(
                                            event.resource(),
                                            RpcTarget::Http,
                                            &caller.permissions,
                                        )
                                    });
                                if !visible {
                                    continue;
                                }
                                let payload = if name.is_some() {
                                    payload
                                } else {
                                    serde_json::json!({"name": event_name, "payload": payload})
                                };
                                let data = serde_json::to_string(&payload).ok()?;
                                return Some((
                                    Ok::<Event, Infallible>(Event::default().data(data)),
                                    (receiver, name, provided, transport_policy, caller),
                                ));
                            }
                            Ok(_) => continue,
                            Err(broadcast::error::RecvError::Lagged(_)) => {
                                return Some((
                                    Ok(Event::default().event("resync").data("{}")),
                                    (receiver, name, provided, transport_policy, caller),
                                ));
                            }
                            Err(broadcast::error::RecvError::Closed) => return None,
                        }
                    }
                },
            );
            let ready =
                stream::once(async { Ok::<Event, Infallible>(Event::default().comment("ready")) });
            let stream = until_cancelled(Box::pin(ready.chain(events)), revocation);
            Ok(Sse::new(AuditedSubscription::new(stream, &audit_stream))
                .keep_alive(axum::response::sse::KeepAlive::default())
                .into_response())
        }))
    })
    .await
    .unwrap_or_else(|error| {
        audit.record(AuditPhase::Subscription {
            outcome: SubscriptionOutcome::Failed,
        });
        http_rpc_error(error).into_response()
    });
    response_prepared(&audit, result)
}

async fn http_call(
    State(rpc): State<UnifiedRpc>,
    auth: Option<Extension<AuthContext>>,
    headers: HeaderMap,
    request: Result<Json<Request>, JsonRejection>,
) -> Response {
    let auth = auth.map(|Extension(auth)| auth);
    let visibility = crate::redaction::UNADMITTED;
    let nonce_result = parse_client_nonce(&headers, None, visibility);
    let audit_nonce = nonce_result.as_ref().ok().cloned().unwrap_or_default();
    let owner = http_owner(auth.as_ref(), &audit_nonce);
    let request = match request {
        Ok(Json(request)) => request,
        Err(error) => {
            let audit = rpc.dependencies.audit.invocation(
                RpcTransport::Http,
                &owner,
                auth.as_ref().map(|auth| &auth.principal),
                "invalid_envelope",
                None,
            );
            let rpc_error = if auth.is_none() {
                RpcError::unauthorized("authentication required")
            } else {
                RpcError::invalid_params_for(visibility, error.to_string())
            };
            let result = dispatch_with_audit(&audit, || Err::<RpcFuture, _>(rpc_error))
                .await
                .map(Json::<Value>)
                .map_err(http_rpc_error)
                .into_response();
            return response_prepared(&audit, result);
        }
    };
    let audit = rpc.audit_invocation(
        RpcTransport::Http,
        &request.method,
        &owner,
        auth.as_ref().map(|auth| &auth.principal),
        None,
    );
    let caller = auth.map(|auth| RpcCaller::new(auth, owner));
    let result = rpc
        .call_with_admission(
            &audit,
            RpcTransport::Http,
            &request.method,
            caller,
            request.params,
            || nonce_result.map(|_| ()),
        )
        .await
        .map(Json)
        .map_err(|error| (http_status(&error), Json(error)))
        .into_response();
    response_prepared(&audit, result)
}

#[cfg(test)]
mod tests {
    use std::{
        pin::Pin,
        sync::Arc,
        task::{Context, Poll},
    };

    use futures::{Stream, StreamExt as _};
    use nyanpasu_rpc_protocol::RpcOwner;
    use tokio::sync::watch;

    use super::{AuditedSubscription, connection_detail_events};
    use crate::audit::{
        AuditPhase, RpcAudit, RpcAuditRecord, RpcAuditSink, RpcTransport, SubscriptionOutcome,
    };

    struct TeardownSink(
        watch::Sender<Option<Arc<nyanpasu_core::clash::ws::ClashConnectionDetails>>>,
    );

    impl RpcAuditSink for TeardownSink {
        fn record(&self, record: &RpcAuditRecord) {
            if matches!(
                record.phase,
                AuditPhase::Subscription {
                    outcome: SubscriptionOutcome::Disconnected | SubscriptionOutcome::Failed
                }
            ) {
                assert_eq!(
                    self.0.receiver_count(),
                    0,
                    "HTTP receiver is released before its audit fact"
                );
            }
        }
    }

    #[tokio::test]
    async fn http_subscription_audit_follows_receiver_teardown() {
        let (sender, receiver) = watch::channel(None);
        let sink = Arc::new(TeardownSink(sender));
        let audit = RpcAudit::new(sink.clone()).invocation(
            RpcTransport::Http,
            &RpcOwner::desktop("test"),
            None,
            "connection_details_subscribe",
            None,
        );
        let events = AuditedSubscription::new(connection_detail_events(receiver), &audit);
        assert_eq!(sink.0.receiver_count(), 1);
        drop(events);
        assert_eq!(
            sink.0.receiver_count(),
            0,
            "unpolled stream still tears down"
        );

        struct Ended(
            watch::Receiver<Option<Arc<nyanpasu_core::clash::ws::ClashConnectionDetails>>>,
        );
        impl Stream for Ended {
            type Item = ();
            fn poll_next(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<()>> {
                assert!(!self.0.has_changed().unwrap());
                Poll::Ready(None)
            }
        }
        let mut events = AuditedSubscription::new(Ended(sink.0.subscribe()), &audit);
        assert_eq!(events.next().await, None);
        assert_eq!(
            sink.0.receiver_count(),
            0,
            "upstream end also releases demand before audit"
        );
    }
}
