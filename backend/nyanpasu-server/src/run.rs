//! Starts one application, then owns transport admission, forwarding and ordered shutdown.

use std::{path::PathBuf, sync::Arc};

use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_owner_support::blocking;
use nyanpasu_rpc::{
    events::BusUiEventSink,
    forward,
    http::{Frontend, listener::LoopbackListener},
    local::{
        ENDPOINT_NAMESPACE,
        server::{ConnectionLimits, LocalServer},
    },
};
use nyanpasu_single_instance::endpoint::{Endpoint, EndpointError, EndpointListener};
use snafu::{ResultExt as _, Snafu};
use tokio::{
    sync::oneshot,
    task::{JoinError, JoinSet},
};
use tokio_util::sync::CancellationToken;

use crate::compose::{HostProfile, Server, ServerSetupArgs};

#[cfg(test)]
mod tests;

/// Explicit transport choices. HTTP is disabled by default.
#[derive(Default)]
pub struct RunOptions {
    /// Existing app-data root, shared with endpoint discovery by desktop and local clients.
    pub data_directory: PathBuf,
    /// Optional endpoint override, subject to the same E3 endpoint validation.
    pub endpoint: Option<PathBuf>,
    /// Enable authenticated loopback HTTP on an OS-assigned port.
    pub http: bool,
    /// Optional frontend supplied by the executable.
    pub frontend: Option<Frontend>,
    #[cfg(test)]
    startup_gate: Option<(oneshot::Sender<()>, oneshot::Receiver<()>)>,
    #[cfg(test)]
    http_listener: Option<tokio::net::TcpListener>,
}

/// Published only after observations, forwarders and all requested listeners are ready.
#[derive(Debug)]
pub struct Ready {
    /// The bound local endpoint, resolved by the shared discovery rules.
    pub endpoint: PathBuf,
    /// Contains a credential; expose only to the launching user, not shared logs.
    pub http_url: Option<String>,
}

/// A startup or transport failure, after resources already acquired have been released.
#[derive(Debug, Snafu)]
pub enum Error {
    #[snafu(display("failed to compose the application"))]
    Compose { source: anyhow::Error },
    #[snafu(display("failed to activate application observations"))]
    Observations {
        #[snafu(source(from(nyanpasu_core::client::ClientError, Box::new)))]
        source: Box<nyanpasu_core::client::ClientError>,
    },
    #[snafu(display("failed to discover, bind or serve the local endpoint"))]
    Local { source: EndpointError },
    #[snafu(display("failed to bind or serve HTTP"))]
    Http {
        source: nyanpasu_rpc::http::listener::Error,
    },
    #[snafu(display("failed to issue an HTTP launch URL"))]
    LaunchUrl {
        source: nyanpasu_core::client::RemoteAuthError,
    },
}

/// Constructs exactly one application for all connections and transports.
///
/// # Errors
/// Returns startup/transport failures after draining acquired resources and owners.
pub async fn run(
    setup: ServerSetupArgs,
    options: RunOptions,
    stop: CancellationToken,
    ready: oneshot::Sender<Ready>,
) -> Result<(), Error> {
    let accept_ubus = setup.host_profile == HostProfile::OpenWrt;
    let server = Server::try_new(setup).await.context(ComposeSnafu)?;
    serve(server, accept_ubus, options, stop, ready).await
}

async fn serve(
    server: Server,
    accept_ubus: bool,
    options: RunOptions,
    stop: CancellationToken,
    ready: oneshot::Sender<Ready>,
) -> Result<(), Error> {
    let client = server.client();
    let mut forwarding = spawn_forwarders(&server);
    let transport_stop = CancellationToken::new();
    let mut listeners = JoinSet::new();
    let started = async {
        activate(client).await?;
        #[cfg(test)]
        if let Some((entered, release)) = options.startup_gate {
            let _ = entered.send(());
            release.await.expect("test releases stream activation");
        }
        let endpoint = blocking::join(
            tokio::task::spawn_blocking(move || {
                Endpoint::discover(
                    ENDPOINT_NAMESPACE,
                    &options.data_directory,
                    options.endpoint.as_deref(),
                )
            })
            .await,
        )
        .context(LocalSnafu)?;
        let local = EndpointListener::bind(&endpoint)
            .await
            .context(LocalSnafu)?;
        // Keep the bound local claim on the stack until all binds succeed.
        let http = if options.http {
            let access = nyanpasu_config::application::HttpAccessConfig {
                enabled: true,
                ..Default::default()
            };
            let authenticator: Arc<dyn nyanpasu_rpc::http::auth::HttpAuthenticator> =
                Arc::new(nyanpasu_rpc::http::auth::NyanpasuClientHttpAuthenticator::new(client));
            #[cfg(test)]
            let bound = if let Some(listener) = options.http_listener {
                LoopbackListener::from_listener(
                    listener,
                    server.rpc().clone().router(),
                    options.frontend,
                    access,
                    authenticator,
                )
            } else {
                LoopbackListener::bind(
                    server.rpc().clone().router(),
                    options.frontend,
                    access,
                    authenticator,
                )
                .await
            };
            #[cfg(not(test))]
            let bound = LoopbackListener::bind(
                server.rpc().clone().router(),
                options.frontend,
                access,
                authenticator,
            )
            .await;
            Some(bound.context(HttpSnafu)?)
        } else {
            // Reconcile the managed HTTP server actor against committed `remote_access.http`
            // settings. Listener faults degrade remote access without failing server startup.
            match client.reconcile_http_server().await {
                Ok(outcome) => {
                    for degradation in outcome.degradations() {
                        tracing::warn!(
                            message = %degradation.message,
                            "managed HTTP listener startup degraded"
                        );
                    }
                }
                Err(error) => {
                    tracing::debug!(%error, "managed HTTP listener reconcile skipped or failed");
                }
            }
            None
        };
        let http_url = match http.as_ref() {
            Some(listener) => Some(
                client
                    .launch_url_for(listener.origin())
                    .await
                    .context(LaunchUrlSnafu)?,
            ),
            None => None,
        };
        if let Some(http) = http {
            let stop = transport_stop.child_token();
            listeners.spawn(async move { http.serve(stop).await.context(HttpSnafu) });
        }
        let mut local_server = LocalServer::new(server.rpc().clone(), ConnectionLimits::default());
        if accept_ubus {
            local_server = local_server.accept_ubus();
        }
        let local_stop = transport_stop.child_token();
        listeners.spawn(async move {
            local_server
                .serve(local, local_stop)
                .await
                .context(LocalSnafu)
        });
        let _ = ready.send(Ready {
            endpoint: endpoint.path().to_owned(),
            http_url,
        });
        Ok(())
    }
    .await;
    let mut panic = None;
    let mut result = started;
    if result.is_ok() {
        tokio::select! {
            biased;
            () = stop.cancelled() => (),
            Some(joined) = listeners.join_next() => collect(joined, &mut result, &mut panic),
            Some(joined) = forwarding.join_next() => collect(joined.map(|()| Ok(())), &mut result, &mut panic),
        }
    }
    // Close admission/IO and drain accepted local work before asking owners to stop.
    // HTTP's network timeout is entirely inside its transport, never around owners.
    transport_stop.cancel();
    while let Some(joined) = listeners.join_next().await {
        collect(joined, &mut result, &mut panic);
    }
    server.shutdown().await;
    while let Some(joined) = forwarding.join_next().await {
        collect(joined.map(|()| Ok(())), &mut result, &mut panic);
    }
    if let Some(error) = panic {
        blocking::join::<()>(Err(error));
    }
    result
}

/// Forwards the application's observations to the server's bus until shutdown. Subscriptions
/// are acquired synchronously, so a shell calls this before [`activate`].
pub fn spawn_forwarders(server: &Server) -> JoinSet<()> {
    let client = server.client();
    let forwarders = forward::forwarders(
        client,
        server.storage(),
        server.events(),
        Arc::new(BusUiEventSink::new(server.events().clone())),
    );
    let mut forwarding = JoinSet::new();
    for forwarder in forwarders {
        let token = client.shutdown_child_token();
        forwarding.spawn(client.track_until_shutdown(&token, forwarder));
    }
    forwarding
}

/// Reconciles the committed state, then starts the observations. A shell admits calls after it.
///
/// # Errors
/// Returns [`Error::Observations`] when a source or stream cannot start.
pub async fn activate(client: &NyanpasuClient) -> Result<(), Error> {
    let report = client.startup_reconcile().await;
    tracing::info!(outcome = ?report.outcome, "application startup reconciled");
    client
        .start_background_sources()
        .context(ObservationsSnafu)?;
    client
        .start_clash_streams()
        .await
        .context(ObservationsSnafu)
}

fn collect(
    joined: Result<Result<(), Error>, JoinError>,
    result: &mut Result<(), Error>,
    panic: &mut Option<JoinError>,
) {
    match joined {
        Ok(Err(error)) if result.is_ok() => *result = Err(error),
        Err(error) => {
            panic.get_or_insert(error);
        }
        _ => (),
    }
}
