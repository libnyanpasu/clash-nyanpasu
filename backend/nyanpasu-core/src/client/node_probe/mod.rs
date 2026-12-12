//! Typed actor client and facade helpers for proxy node inspection and probing.

mod actor;
#[cfg(test)]
mod tests;

use std::sync::Arc;

use clash_api::ProxyName;
use nyanpasu_contracts::node_probe::{
    NodeEntryResolver, NodeProbeEntry, NodeProbeKind, NodeProbeSnapshot, RunProxyNodeProbeRequest,
};
use nyanpasu_geodata::IpIndex;
use ractor::{Actor, ActorRef};
use tokio::sync::watch;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

use crate::{
    actor_v2::CoreClient,
    clash::node_inspect::{
        ProxyNodeConfigSource, ProxyNodeInspection, extract_server_endpoint, inspect_node,
    },
    client::{ClashReadError, NyanpasuClient},
};

pub use actor::NodeProbeError;
use actor::{Args, EntryProbeTarget, Message, NodeProbeActor};

struct ClientInner {
    actor: ActorRef<Message>,
}

impl Drop for ClientInner {
    fn drop(&mut self) {
        self.actor.stop(None);
    }
}

#[derive(Clone)]
pub(crate) struct NodeProbeClient(Arc<ClientInner>);

impl NodeProbeClient {
    pub(crate) async fn spawn(
        core_api: CoreClient,
        entry_resolver: Arc<dyn NodeEntryResolver>,
        geo_index: watch::Receiver<Option<Arc<IpIndex>>>,
        shutdown: CancellationToken,
        tasks: &TaskTracker,
    ) -> Result<Self, NodeProbeError> {
        let (actor, _) = Actor::spawn(
            None,
            NodeProbeActor,
            Args {
                core_api,
                entry_resolver,
                geo_index,
                shutdown: shutdown.clone(),
                tasks: tasks.clone(),
            },
        )
        .await
        .map_err(|source| NodeProbeError::SpawnActor { source })?;
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, actor.get_cell());
        Ok(Self(Arc::new(ClientInner { actor })))
    }

    pub(crate) async fn snapshot(
        &self,
        revision: String,
        names: Option<Vec<String>>,
    ) -> Result<NodeProbeSnapshot, NodeProbeError> {
        match self
            .0
            .actor
            .call(
                |reply| Message::GetSnapshot {
                    revision,
                    names,
                    reply,
                },
                None,
            )
            .await
        {
            Ok(ractor::rpc::CallResult::Success(snapshot)) => Ok(snapshot),
            _ => Err(NodeProbeError::Unavailable),
        }
    }

    pub(crate) async fn run_probe(
        &self,
        revision: String,
        node: String,
        probe: NodeProbeKind,
        force: bool,
        target: EntryProbeTarget,
    ) -> Result<NodeProbeEntry, NodeProbeError> {
        match self
            .0
            .actor
            .call(
                |reply| Message::Run {
                    revision,
                    node,
                    probe,
                    force,
                    target,
                    reply,
                },
                None,
            )
            .await
        {
            Ok(ractor::rpc::CallResult::Success(result)) => result,
            _ => Err(NodeProbeError::Unavailable),
        }
    }
}

impl NyanpasuClient {
    fn active_runtime_for_inspection(&self) -> (String, Option<Arc<str>>) {
        let state = self.inner.reconciler.runtime();
        let snapshot = state.applied.or(state.promoted);
        match snapshot {
            Some(snapshot) => {
                let revision = format!(
                    "{}:{}",
                    snapshot.revision.get(),
                    hex::encode(&snapshot.product_sha256[..8])
                );
                (revision, Some(Arc::clone(&snapshot.config_text)))
            }
            None => ("none".to_owned(), None),
        }
    }

    /// Inspects one proxy node by combining its runtime metadata with its
    /// static protocol definition from the active runtime profile or provider
    /// files. Credentials are stripped before returning.
    pub async fn inspect_proxy_node(
        &self,
        name: String,
    ) -> Result<ProxyNodeInspection, ClashReadError> {
        let proxies = self
            .inner
            .proxies
            .get(false)
            .await
            .map_err(|_| ClashReadError::ProxiesUnavailable)?;
        let proxy = proxies
            .nodes
            .get(&ProxyName::from(name.as_str()))
            .cloned()
            .ok_or(ClashReadError::UnknownProxy)?;
        let (_, runtime_yaml) = self.active_runtime_for_inspection();
        let app_data_dir = self.inner.paths.app_data_dir().as_std_path().to_path_buf();

        let inspection = nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                inspect_node(&proxy, runtime_yaml.as_deref(), Some(&app_data_dir))
            })
            .await,
        );
        Ok(inspection)
    }

    /// Reads cached probe results for the requested nodes, or all cached nodes
    /// for the current runtime revision when `names` is `None`.
    pub async fn get_proxy_node_probes(
        &self,
        names: Option<Vec<String>>,
    ) -> anyhow::Result<NodeProbeSnapshot> {
        let (revision, _) = self.active_runtime_for_inspection();
        Ok(self.inner.node_probe.snapshot(revision, names).await?)
    }

    /// Runs (or returns the cached) diagnostic probe for a single proxy node.
    pub async fn run_proxy_node_probe(
        &self,
        request: RunProxyNodeProbeRequest,
    ) -> anyhow::Result<NodeProbeEntry> {
        let (revision, _) = self.active_runtime_for_inspection();
        let target = if matches!(request.probe, NodeProbeKind::EntryAddress) {
            let inspection = self.inspect_proxy_node(request.name.clone()).await?;
            match &inspection.config_source {
                ProxyNodeConfigSource::BuiltInOrGroup => EntryProbeTarget::NotApplicable,
                _ => match extract_server_endpoint(&inspection) {
                    Some((host, port)) => EntryProbeTarget::Endpoint { host, port },
                    None => EntryProbeTarget::MissingConfig,
                },
            }
        } else {
            EntryProbeTarget::NotApplicable
        };

        Ok(self
            .inner
            .node_probe
            .run_probe(revision, request.name, request.probe, request.force, target)
            .await?)
    }
}
