//! ServiceActor: the daemon as a managed OS resource (integration design §6).
//!
//! Owns install/uninstall/start/stop/update of the privileged daemon —
//! serialized by the mailbox because elevated commands must never interleave —
//! plus health observation, the fail-closed version gate (its only
//! implementation point), endpoint supply, and a bounded auto-restart with an
//! exhaustion latch. It never touches core lifecycle: that belongs to the
//! `CoreControl` running *inside* the daemon.
//!
//! Desired state arrives by facade orchestration, never by config-watch
//! subscription — two owners racing one change was the audited 5d/5e failure
//! shape.
//!
//! The facade's host-transition lock coordinates only this app process. A
//! second app instance or CLI can still race before the daemon is stopped;
//! stopping it inside this mailbox turn is the point after which its control
//! plane cannot admit another reconcile.

use std::sync::Arc;

use futures::future::BoxFuture;
use nyanpasu_contracts::service::{
    ParseServiceStatusSnafu, ServiceCommand, ServiceCommandError, ServiceHostManagement,
    ServiceProcessControl, StillRunningSnafu, TaskCancelledSnafu, TimedOutSnafu,
};
use nyanpasu_runtime_values::core_status::{ServiceCompat, ServiceHostStatus, ServicePhase};
use ractor::{Actor, ActorProcessingErr, ActorRef, RpcReplyPort};
use snafu::ResultExt as _;
use tokio::sync::watch;

use nyanpasu_core_manager::{CoreError, CoreErrorKind};
use nyanpasu_ipc::{
    api::status::CoreStateDetail,
    types::{ServiceStatus, StatusInfo},
};

use super::endpoint::EndpointHandle;

/// Constructs a control endpoint after the daemon passes the application's version gate.
pub trait ServiceEndpointFactory: Send + Sync + 'static {
    fn endpoint(&self) -> EndpointHandle;
}

/// Which mutating command an elevated call belongs to. It names the helper
/// the actor still owns when that call outlives its bound.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceCommandKind {
    EnsureReady,
    Install,
    Update,
    Uninstall,
    StartDaemon,
    StopDaemon,
    RecoverEndpoint,
}

pub enum ServiceActorMessage {
    /// Idempotent convergence to `Ready`: install → start → probe → gate, as
    /// needed. The reply carries the endpoint the CoreActor will route to.
    EnsureReady {
        reply: RpcReplyPort<Result<EndpointHandle, CoreError>>,
    },
    Install {
        reply: RpcReplyPort<Result<(), CoreError>>,
    },
    Update {
        reply: RpcReplyPort<Result<(), CoreError>>,
    },
    /// Guarded twice: the facade only reaches this after a handoff away from
    /// Service, and the actor itself refuses while the daemon owns a running
    /// core.
    Uninstall {
        reply: RpcReplyPort<Result<(), CoreError>>,
    },
    StartDaemon {
        reply: RpcReplyPort<Result<(), CoreError>>,
    },
    StopDaemon {
        reply: RpcReplyPort<Result<(), CoreError>>,
    },
    /// Adopt-only counterpart to `EnsureReady`: one probe, and the endpoint
    /// back only if that same probe says `Ready`. It never installs, starts,
    /// or updates, so a caller that must not raise a UAC prompt -- boot
    /// restoring a persisted host -- can ask for the daemon without ever
    /// converging one. Deciding from a cached phase and then calling
    /// `EnsureReady` is not the same thing: the daemon can stop in between,
    /// and the convergence would run.
    AdoptIfReady {
        reply: RpcReplyPort<Result<EndpointHandle, CoreError>>,
    },
    /// Explicit probe. It reports and never escapes: `Exhausted` is cleared
    /// only by `EnsureReady` or a successful explicit start, matching the
    /// variant's own doc.
    Probe {
        reply: RpcReplyPort<ServiceHostStatus>,
    },
    /// Recover a failed endpoint without installing or upgrading a daemon.
    RecoverEndpoint {
        reply: RpcReplyPort<Result<EndpointHandle, CoreError>>,
    },
    /// Whether every command this actor accepted has finished. The mailbox
    /// answers it only after the commands queued ahead of it, and `false`
    /// while a helper that outlived its bound is still running. A stable
    /// phase is not this evidence, and neither is `Exhausted`.
    CommandSettled { reply: RpcReplyPort<bool> },
    /// Whether the OS reports the daemon not running -- stopped or not
    /// installed. A daemon that is not running cannot be holding a core open,
    /// so this is the proof a handoff away from an unreachable Service host
    /// needs. `false` covers "running" and "cannot tell" alike, and it is
    /// the answer while a command helper may still be changing the daemon.
    DaemonNotRunning { reply: RpcReplyPort<bool> },
    /// Turns the periodic health check on or off. It runs only while service
    /// mode is preferred, so the daemon is not probed for a user who never
    /// asked for it.
    SetHealthCheck { enabled: bool },
    /// One health-check probe, sent by the timer `SetHealthCheck` arms. It
    /// catches a daemon that stopped or came back while nothing else probed:
    /// it never installs, starts or updates one. `round` names the timer that
    /// sent it, so a tick from a check turned off since is dropped.
    HealthCheck { round: u64 },
}

pub struct ServiceActor;

/// Elevated commands are slow (UAC + SCM) but must still be bounded (F6): a
/// wedged daemon must not hang the actor's single, serialized mailbox
/// forever. Production policy; tests inject a short bound instead so a hang
/// test does not wait on this wall clock (see `ServiceClient::spawn_with_bounds`).
const DEFAULT_SERVICE_COMMAND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(100);

/// How often the health check probes while it is on. A probe is one
/// unelevated `status` query.
const HEALTH_CHECK_INTERVAL: std::time::Duration = std::time::Duration::from_secs(10);

pub struct ServiceActorArgs {
    observer: Option<Arc<dyn super::StatusObserver<ServiceHostStatus>>>,
    pub process_control: Arc<dyn ServiceProcessControl>,
    pub endpoint_factory: Arc<dyn ServiceEndpointFactory>,
    pub status_tx: watch::Sender<ServiceHostStatus>,
    /// Auto-restart attempts before the exhaustion latch (design OQ-6; the
    /// number is host policy, injected).
    pub restart_budget: u8,
    /// Bound applied to every adapter call the actor makes, `probe` included
    /// (F6).
    pub command_timeout: std::time::Duration,
    pub health_interval: std::time::Duration,
    /// Whether this host installs/mutates the daemon, adopts an externally
    /// supervised one, or has no service host at all.
    pub management: ServiceHostManagement,
    /// The config dir this instance installs the daemon with.
    pub instance_config_dir: std::path::PathBuf,
}

pub struct ServiceActorState {
    process_control: Arc<dyn ServiceProcessControl>,
    endpoint_factory: Arc<dyn ServiceEndpointFactory>,
    observer: Option<Arc<dyn super::StatusObserver<ServiceHostStatus>>>,
    status_tx: watch::Sender<ServiceHostStatus>,
    restart_budget: u8,
    restart_attempts: u8,
    /// The auto-restart budget is spent. A latch and not a comparison: the
    /// counter alone is cleared by anything that resets it, and a probe that
    /// happens to find the daemon up would then publish `Ready` for a host
    /// nobody has re-armed.
    exhausted: bool,
    command_timeout: std::time::Duration,
    management: ServiceHostManagement,
    /// A mutating adapter call that outlived `command_timeout`. An elevated
    /// command is not cancelled by dropping its future, so the helper keeps
    /// running and stays owned here until it ends; until then nothing that
    /// hands out the endpoint, and no other mutating command, is served.
    outstanding: Option<(
        ServiceCommandKind,
        tokio::task::JoinHandle<Result<(), ServiceCommandError>>,
    )>,
    health_interval: std::time::Duration,
    /// The round of the health check while it is on. Each probe arms the
    /// next one only after it finished, so a slow probe never piles ticks up
    /// in the mailbox.
    health_round: Option<u64>,
    health_rounds: u64,
    health_timer:
        Option<tokio::task::JoinHandle<Result<(), ractor::MessagingErr<ServiceActorMessage>>>>,
}

impl ServiceActorState {
    /// The settled readiness and its generation that publishing `phase` over
    /// `current` yields. Only a settled not-ready before a settled ready makes
    /// a new generation: a probe that failed in between proves no restart.
    fn readiness(current: &ServiceHostStatus, phase: ServicePhase) -> (bool, u64) {
        match phase.readiness() {
            Some(true) if !current.settled_ready => (true, current.ready_generation + 1),
            Some(ready) => (ready, current.ready_generation),
            None => (current.settled_ready, current.ready_generation),
        }
    }

    fn publish(&self, phase: ServicePhase, compat: ServiceCompat) {
        let current = self.status_tx.borrow().clone();
        let (settled_ready, ready_generation) = Self::readiness(&current, phase);
        self.status_tx.send_replace(ServiceHostStatus {
            settled_ready,
            ready_generation,
            name: current.name.clone(),
            version: current.version.clone(),
            status: current.status,
            server: current.server.clone(),
            phase,
            compat,
            restart_attempts: self.restart_attempts,
        });
        if let Some(observer) = &self.observer {
            observer.published(&self.status_tx.borrow())
        }
    }

    fn publish_probe(
        &self,
        phase: ServicePhase,
        compat: ServiceCompat,
        info: Option<&StatusInfo<'static>>,
    ) {
        let current = self.status_tx.borrow().clone();
        let (settled_ready, ready_generation) = Self::readiness(&current, phase);
        self.status_tx.send_replace(ServiceHostStatus {
            settled_ready,
            ready_generation,
            name: info.map_or_else(|| current.name.clone(), |info| info.name.clone()),
            version: info.map_or_else(|| current.version.clone(), |info| info.version.clone()),
            status: info.map_or(current.status, |info| info.status),
            server: info.map_or_else(|| current.server.clone(), |info| info.server.clone()),
            phase,
            compat,
            restart_attempts: self.restart_attempts,
        });
        if let Some(observer) = &self.observer {
            observer.published(&self.status_tx.borrow())
        }
    }

    fn command_error(what: &str, error: ServiceCommandError) -> CoreError {
        CoreError::new(
            CoreErrorKind::BackendUnavailable,
            format!("service {what} failed: {error}"),
            !matches!(
                error,
                ServiceCommandError::AuthorizeServiceCommand { .. }
                    | ServiceCommandError::HostAbsent { .. }
                    | ServiceCommandError::ExternallyManaged { .. }
            ),
        )
    }

    fn refuse_mutation(&self, what: &str, command: ServiceCommand) -> Option<CoreError> {
        match self.management {
            ServiceHostManagement::Installable => None,
            ServiceHostManagement::Absent => Some(Self::command_error(
                what,
                ServiceCommandError::HostAbsent { command },
            )),
            ServiceHostManagement::ExternallyManaged => Some(Self::command_error(
                what,
                ServiceCommandError::ExternallyManaged { command },
            )),
        }
    }

    /// One update command, then a probe for what runs now: the command exiting
    /// successfully does not prove that the bundled version is active.
    async fn update(&mut self) -> Result<(), CoreError> {
        let updated = self
            .tracked(ServiceCommandKind::Update, |adapter| {
                Box::pin(async move { adapter.update().await })
            })
            .await;
        let (probed, compat, phase) = self.probe_and_publish().await;
        updated.map_err(|error| Self::command_error("update", error))?;
        if let Some((running, bundled)) = probed
            .as_ref()
            .ok()
            .and_then(crate::service::compat::outdated)
        {
            return Err(CoreError::new(
                CoreErrorKind::BackendUnavailable,
                format!(
                    "service update finished, but the daemon still runs {running} instead of {bundled}"
                ),
                false,
            ));
        }
        // A stopped daemon stays stopped, and one that just restarted may not
        // answer yet, so an unknown version is reported but is no failure.
        if phase == ServicePhase::Ready {
            tracing::info!("service update finished; the daemon is {phase:?} ({compat:?})");
        } else {
            tracing::warn!(
                "service update finished, but the running version is not confirmed: the daemon is {phase:?} ({compat:?})"
            );
        }
        Ok(())
    }

    /// Bounds one adapter call (F6). An elapsed bound becomes the same
    /// `Err` shape an adapter-reported failure would, so every existing call
    /// site's error handling covers both alike.
    async fn bounded<T>(
        &self,
        call: BoxFuture<'_, Result<T, ServiceCommandError>>,
    ) -> Result<T, ServiceCommandError> {
        match tokio::time::timeout(self.command_timeout, call).await {
            Ok(result) => result,
            Err(_) => TimedOutSnafu {
                limit_ms: self.command_timeout.as_millis() as u64,
            }
            .fail(),
        }
    }

    /// Bounds one mutating adapter call without abandoning it. The call runs
    /// as a helper task the actor owns; when the bound elapses the helper is
    /// kept in `outstanding` rather than dropped, because an elevated command
    /// whose caller stopped waiting may still be changing the daemon.
    async fn tracked(
        &mut self,
        command: ServiceCommandKind,
        call: impl FnOnce(
            Arc<dyn ServiceProcessControl>,
        ) -> BoxFuture<'static, Result<(), ServiceCommandError>>,
    ) -> Result<(), ServiceCommandError> {
        debug_assert!(
            self.outstanding.is_none(),
            "a mutating call only starts once no helper is outstanding"
        );
        let mut helper = tokio::spawn(call(self.process_control.clone()));
        match tokio::time::timeout(self.command_timeout, &mut helper).await {
            Ok(Ok(result)) => result,
            Ok(Err(error)) => match error.try_into_panic() {
                Ok(panic) => std::panic::resume_unwind(panic),
                Err(_) => TaskCancelledSnafu.fail(),
            },
            Err(_) => {
                self.outstanding = Some((command, helper));
                StillRunningSnafu {
                    limit_ms: self.command_timeout.as_millis() as u64,
                }
                .fail()
            }
        }
    }

    /// Whether no command helper is still running. A finished one is reaped
    /// here without a probe of its own: every gated message probes as part of
    /// its own legs, and its caller budget has no room for another (F6).
    async fn reap_outstanding(&mut self) -> bool {
        match &self.outstanding {
            None => return true,
            Some((_, helper)) if !helper.is_finished() => return false,
            Some(_) => {}
        }
        let (command, helper) = self.outstanding.take().expect("checked above");
        match helper.await {
            Ok(Ok(())) => {
                tracing::info!("the service {command:?} command finished after its bound")
            }
            Ok(Err(error)) => {
                tracing::warn!("the service {command:?} command failed after its bound: {error}")
            }
            Err(error) => match error.try_into_panic() {
                Ok(panic) => std::panic::resume_unwind(panic),
                Err(error) => {
                    tracing::warn!("the service {command:?} command's task was cancelled: {error}")
                }
            },
        }
        true
    }

    /// `CommandSettled`: whether every accepted command has ended. Reaping a
    /// finished helper probes once, since the phase published when its bound
    /// elapsed says nothing about what it went on to do.
    async fn settle_outstanding(&mut self) -> bool {
        let reaping = self.outstanding.is_some();
        if !self.reap_outstanding().await {
            return false;
        }
        if reaping {
            let _ = self.probe_and_publish().await;
        }
        true
    }

    /// The refusal every endpoint-handing or mutating message gets while a
    /// helper is still running. A probe that reports `Ready` meanwhile does
    /// not lift it: the helper can still be installing or updating the very
    /// daemon that probe answered for.
    async fn refuse_while_running(&mut self) -> Option<CoreError> {
        if self.reap_outstanding().await {
            return None;
        }
        let (command, _) = self
            .outstanding
            .as_ref()
            .expect("an unsettled helper is outstanding");
        Some(CoreError::new(
            CoreErrorKind::OperationConflict,
            format!("a service {command:?} command started earlier is still running"),
            true,
        ))
    }

    /// Turns one probe answer into the compat fact and the phase it implies.
    /// `Err` -- an adapter failure, or (via `bounded`) an elapsed timeout --
    /// is `ServicePhase::Unknown`: it must never be read as `DaemonStopped`,
    /// which is what let a hung probe wave the uninstall guard through (F5).
    fn classify_probe(
        result: &Result<StatusInfo<'static>, ServiceCommandError>,
    ) -> (ServiceCompat, ServicePhase) {
        match result {
            Ok(info) => {
                let compat = crate::service::compat::classify(info);
                let phase = match info.status {
                    ServiceStatus::Running
                        if crate::service::compat::allows_service_backend(&compat) =>
                    {
                        ServicePhase::Ready
                    }
                    ServiceStatus::Running => ServicePhase::Incompatible,
                    ServiceStatus::Stopped => ServicePhase::DaemonStopped,
                    ServiceStatus::NotInstalled => ServicePhase::NotInstalled,
                };
                (compat, phase)
            }
            Err(error) => {
                tracing::warn!("service probe failed or timed out: {error}");
                (ServiceCompat::Unknown, ServicePhase::Unknown)
            }
        }
    }

    /// Parses inside the bound: unparseable output is as unknown as no answer.
    async fn probe(&self) -> Result<StatusInfo<'static>, ServiceCommandError> {
        if self.management == ServiceHostManagement::Absent {
            return Ok(StatusInfo {
                name: std::borrow::Cow::Borrowed("nyanpasu-service"),
                version: std::borrow::Cow::Borrowed(""),
                status: ServiceStatus::NotInstalled,
                server: None,
            });
        }
        self.bounded(Box::pin(async {
            let status = self.process_control.probe().await?;
            serde_json::from_str(&status).context(ParseServiceStatusSnafu)
        }))
        .await
    }

    /// One probe, classified. The classification is what the daemon actually
    /// is; the latch decides what gets published.
    async fn probe_and_publish(
        &self,
    ) -> (
        Result<StatusInfo<'static>, ServiceCommandError>,
        ServiceCompat,
        ServicePhase,
    ) {
        let result = self.probe().await;
        let (compat, phase) = Self::classify_probe(&result);
        // A latched host stays latched no matter what a probe finds. `compat`
        // still refreshes: the version fact is true either way.
        let published = if self.exhausted {
            ServicePhase::Exhausted
        } else {
            phase
        };
        self.publish_probe(published, compat.clone(), result.as_ref().ok());
        (result, compat, phase)
    }

    /// One health-check probe. Unlike `probe_and_publish` it publishes only
    /// when what the daemon is has changed, so a steady daemon does not wake
    /// every subscriber on each tick.
    async fn health_check(&mut self) {
        if !self.reap_outstanding().await {
            return;
        }
        let result = self.probe().await;
        let (compat, phase) = Self::classify_probe(&result);
        let published = if self.exhausted {
            ServicePhase::Exhausted
        } else {
            phase
        };
        // A failed probe keeps the rest of the status as it was, so only the
        // phase and the compat fact can change then.
        let unchanged = {
            let current = self.status_tx.borrow();
            current.phase == published
                && current.compat == compat
                && result.as_ref().ok().is_none_or(|info| {
                    info.status == current.status && info.version == current.version
                })
        };
        if !unchanged {
            self.publish_probe(published, compat, result.as_ref().ok());
        }
    }

    /// Arms the next health-check tick of the current round, if it is on.
    fn arm_health_check(&mut self, myself: &ActorRef<ServiceActorMessage>) {
        self.health_timer = self.health_round.map(|round| {
            myself.send_after(self.health_interval, move || {
                ServiceActorMessage::HealthCheck { round }
            })
        });
    }

    async fn recover_endpoint(&mut self) -> Result<EndpointHandle, CoreError> {
        if self.management == ServiceHostManagement::Absent {
            return Err(Self::command_error(
                "recovery",
                ServiceCommandError::HostAbsent {
                    command: ServiceCommand::Start,
                },
            ));
        }
        if self.exhausted {
            return Err(CoreError::new(
                CoreErrorKind::BackendUnavailable,
                "daemon restart budget exhausted; explicitly reconnect the service host",
                false,
            ));
        }
        let (_, mut compat, mut phase) = self.probe_and_publish().await;
        // An unreachable probe is not proof of death. Only the OS-confirmed
        // stopped state permits a start; a live daemon needs a fresh endpoint.
        if phase == ServicePhase::DaemonStopped {
            if let Some(refusal) = self.refuse_mutation("recovery start", ServiceCommand::Start) {
                return Err(refusal);
            }
            if self.restart_attempts >= self.restart_budget {
                self.exhausted = true;
                self.publish(ServicePhase::Exhausted, ServiceCompat::Unknown);
                return Err(CoreError::new(
                    CoreErrorKind::BackendUnavailable,
                    "daemon restart budget exhausted; explicitly reconnect the service host",
                    false,
                ));
            }
            self.restart_attempts += 1;
            self.publish(ServicePhase::Restarting, ServiceCompat::Unknown);
            let started = self
                .tracked(ServiceCommandKind::RecoverEndpoint, |adapter| {
                    Box::pin(async move { adapter.start_daemon().await })
                })
                .await;
            let still_running = self.outstanding.is_some();
            let observed = self.probe_and_publish().await;
            compat = observed.1;
            phase = observed.2;
            // A returned OS error is a completed attempt. A timeout leaves
            // the elevated command running in its helper.
            if still_running {
                return Err(CoreError::new(
                    CoreErrorKind::Internal,
                    "daemon recovery start timed out; the elevated command may still be running",
                    false,
                ));
            }
            started.map_err(|error| Self::command_error("recovery start", error))?;
        }
        if phase == ServicePhase::Ready {
            Ok(self.endpoint_factory.endpoint())
        } else {
            Err(CoreError::new(
                CoreErrorKind::BackendUnavailable,
                format!("daemon endpoint recovery did not reach Ready: {phase:?}"),
                matches!(phase, ServicePhase::Unknown | ServicePhase::DaemonStopped)
                    || (phase == ServicePhase::Incompatible && compat == ServiceCompat::Unknown),
            ))
        }
    }

    /// The idempotent convergence: at most one install and one start per
    /// call, then the gate decides. Explicit convergence clears the exhaustion
    /// latch; a successful explicit daemon start also re-arms it.
    async fn ensure_ready(&mut self) -> Result<EndpointHandle, CoreError> {
        self.exhausted = false;
        self.restart_attempts = 0;
        let result = self.converge().await;
        if result.is_err() {
            // The last thing published is a transitional phase --
            // `Installing` or `StartingDaemon` -- which reads as "still
            // working" forever. One more probe replaces it with what the
            // daemon actually is; the command's own error is what returns.
            let _ = self.probe_and_publish().await;
        }
        result
    }

    async fn converge(&mut self) -> Result<EndpointHandle, CoreError> {
        if self.management == ServiceHostManagement::Absent {
            return Err(Self::command_error(
                "ensure_ready",
                ServiceCommandError::HostAbsent {
                    command: ServiceCommand::Install,
                },
            ));
        }
        let (_, compat, phase) = self.probe_and_publish().await;
        if self.management == ServiceHostManagement::ExternallyManaged {
            return match phase {
                ServicePhase::Ready => Ok(self.endpoint_factory.endpoint()),
                ServicePhase::Incompatible => Err(CoreError::new(
                    CoreErrorKind::BackendUnavailable,
                    format!("daemon version gate failed closed: {compat:?}; upgrade required"),
                    false,
                )),
                _ => Err(Self::command_error(
                    "ensure_ready",
                    ServiceCommandError::ExternallyManaged {
                        command: ServiceCommand::Start,
                    },
                )),
            };
        }
        if phase == ServicePhase::NotInstalled {
            self.publish(ServicePhase::Installing, ServiceCompat::Unknown);
            self.tracked(ServiceCommandKind::EnsureReady, |adapter| {
                Box::pin(async move { adapter.install().await })
            })
            .await
            .map_err(|error| Self::command_error("install", error))?;
        }
        let (_, _, phase) = self.probe_and_publish().await;
        if phase == ServicePhase::DaemonStopped {
            self.publish(ServicePhase::StartingDaemon, ServiceCompat::Unknown);
            self.tracked(ServiceCommandKind::EnsureReady, |adapter| {
                Box::pin(async move { adapter.start_daemon().await })
            })
            .await
            .map_err(|error| Self::command_error("start", error))?;
        }
        let (_, compat, phase) = self.probe_and_publish().await;
        match phase {
            ServicePhase::Ready => Ok(self.endpoint_factory.endpoint()),
            ServicePhase::Incompatible => Err(CoreError::new(
                CoreErrorKind::BackendUnavailable,
                format!("daemon version gate failed closed: {compat:?}; upgrade required"),
                false,
            )),
            // `Unknown` lands here too (F5): a probe we cannot trust is a
            // retry candidate, exactly like any other not-yet-Ready phase.
            other => Err(CoreError::new(
                CoreErrorKind::BackendUnavailable,
                format!("daemon did not reach Ready: {other:?}"),
                true,
            )),
        }
    }
}

impl Actor for ServiceActor {
    type Msg = ServiceActorMessage;
    type State = ServiceActorState;
    type Arguments = ServiceActorArgs;

    async fn pre_start(
        &self,
        _myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        let mut state = ServiceActorState {
            process_control: args.process_control,
            endpoint_factory: args.endpoint_factory,
            observer: args.observer,
            status_tx: args.status_tx,
            restart_budget: args.restart_budget,
            restart_attempts: 0,
            exhausted: false,
            command_timeout: args.command_timeout,
            management: args.management,
            outstanding: None,
            health_interval: args.health_interval,
            health_round: None,
            health_rounds: 0,
            health_timer: None,
        };
        // Startup version reconcile: a running daemon that is incompatible or
        // older than the bundled one is updated once, with the UAC prompt that
        // takes. After a failed update a compatible daemon still serves, and
        // an incompatible one never passes the gate. An update restarts the
        // daemon, so a compatible one of another instance is left alone.
        let (probed, compat, phase) = state.probe_and_publish().await;
        let outdated = probed.as_ref().is_ok_and(|info| {
            crate::service::compat::outdated(info).is_some()
                && info.server.as_ref().is_some_and(|server| {
                    crate::service::compat::serves_instance(server, &args.instance_config_dir)
                })
        });
        if (phase == ServicePhase::Incompatible || outdated)
            && state.management == ServiceHostManagement::Installable
        {
            let bundled = probed.as_ref().ok().map(|info| info.version.as_ref());
            tracing::info!(
                "daemon needs an update at startup ({compat:?}, bundled: {bundled:?}); attempting one"
            );
            // Tracked like every other mutating call: this runs before any
            // facade exists, so an update that outlives its bound is known
            // only to `outstanding`, and nothing can adopt the daemon until
            // it ends.
            if let Err(error) = state.update().await {
                tracing::warn!("startup daemon update failed: {}", error.message);
            }
        }
        Ok(state)
    }

    async fn post_stop(
        &self,
        _myself: ActorRef<Self::Msg>,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        if let Some(timer) = state.health_timer.take() {
            timer.abort();
            let _ = timer.await;
        }
        Ok(())
    }

    async fn handle(
        &self,
        myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        match message {
            ServiceActorMessage::EnsureReady { reply } => {
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let _ = reply.send(state.ensure_ready().await);
            }
            ServiceActorMessage::AdoptIfReady { reply } => {
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let (_, compat, phase) = state.probe_and_publish().await;
                let result = if phase == ServicePhase::Ready {
                    Ok(state.endpoint_factory.endpoint())
                } else {
                    Err(CoreError::new(
                        CoreErrorKind::BackendUnavailable,
                        format!(
                            "the daemon is {phase:?} ({compat:?}); adopting it would have to install or start it"
                        ),
                        true,
                    ))
                };
                let _ = reply.send(result);
            }
            ServiceActorMessage::Install { reply } => {
                if let Some(refusal) = state.refuse_mutation("install", ServiceCommand::Install) {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                state.publish(ServicePhase::Installing, ServiceCompat::Unknown);
                let result = state
                    .tracked(ServiceCommandKind::Install, |adapter| {
                        Box::pin(async move { adapter.install().await })
                    })
                    .await
                    .map_err(|error| ServiceActorState::command_error("install", error));
                let _ = state.probe_and_publish().await;
                let _ = reply.send(result);
            }
            ServiceActorMessage::Update { reply } => {
                if let Some(refusal) = state.refuse_mutation("update", ServiceCommand::Update) {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let _ = reply.send(state.update().await);
            }
            ServiceActorMessage::Uninstall { reply } => {
                if let Some(refusal) = state.refuse_mutation("uninstall", ServiceCommand::Uninstall)
                {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let result = async {
                    // Self-check half of the double guard: never uninstall
                    // under a daemon that may still own a core. Fail-closed --
                    // the refusal covers "we know it does" and "we cannot tell
                    // that it does not" alike, because uninstalling out from
                    // under a live core orphans it either way.
                    //
                    // The coarse `CoreState` takes no part in this: it
                    // collapses Starting and Restarting into a Stopped shape,
                    // and Switching and Stopping into a Running one. Neither
                    // shape proves a terminal state.
                    let probe_result = state.probe().await;
                    // F5: the probe call itself can fail outright -- not
                    // merely quiet, unreachable. That is strictly less known
                    // than the in-band "running but blind" case below, so it
                    // is refused the same way, and must never be read as the
                    // "not running" case that follows.
                    let info = match &probe_result {
                        Ok(info) => info,
                        Err(_) => {
                            return Err(CoreError {
                                kind: None,
                                message: "the daemon's status probe failed, so whether it owns a core cannot be determined; stop the daemon first".to_owned(),
                                retryable: false,
                                operation_id: None,
                            });
                        }
                    };
                    //
                    // The kind says what is known, not merely that the answer
                    // was no: `AlreadyRunning` asserts a running core exists,
                    // which is a claim only the first case can make. The other
                    // two know nothing, and callers branch on the kind rather
                    // than on the message.
                    let running = matches!(info.status, ServiceStatus::Running);
                    let refusal = match (&info.status, info.server.as_ref()) {
                        // A daemon that is not running cannot be holding a
                        // core process open.
                        (ServiceStatus::NotInstalled | ServiceStatus::Stopped, _) => None,
                        (ServiceStatus::Running, None) => Some((
                            None,
                            "the daemon is running but did not answer its status probe, so whether it owns a core cannot be determined; stop the daemon first",
                        )),
                        (ServiceStatus::Running, Some(server)) => {
                            match &server.core_infos.detail {
                                Some(CoreStateDetail::Stopped { .. }) => None,
                                Some(_) => Some((
                                    Some(CoreErrorKind::AlreadyRunning),
                                    "the daemon still owns a running core; hand off to Local first",
                                )),
                                None => Some((
                                    None,
                                    "the daemon published no core state detail, so whether it owns a core cannot be determined; stop the daemon first",
                                )),
                            }
                        }
                    };
                    if let Some((kind, message)) = refusal {
                        return Err(CoreError {
                            kind,
                            message: message.to_owned(),
                            retryable: false,
                            operation_id: None,
                        });
                    }
                    state.publish(ServicePhase::Uninstalling, ServiceCompat::Unknown);
                    // Only a running daemon is stopped first: `stop` fails on
                    // one that is already stopped, and that failure would
                    // refuse an uninstall nothing stands in the way of.
                    if running {
                        state
                            .tracked(ServiceCommandKind::Uninstall, |adapter| {
                                Box::pin(async move { adapter.stop_daemon().await })
                            })
                            .await
                            .map_err(|error| ServiceActorState::command_error("stop", error))?;
                        let stopped = state.probe().await;
                        if !matches!(
                            stopped,
                            Ok(StatusInfo {
                                status: ServiceStatus::Stopped | ServiceStatus::NotInstalled,
                                ..
                            })
                        ) {
                            return Err(CoreError::new(
                                CoreErrorKind::AlreadyRunning,
                                "the daemon did not prove it stopped; uninstall was refused",
                                false,
                            ));
                        }
                    }
                    state
                        .tracked(ServiceCommandKind::Uninstall, |adapter| {
                            Box::pin(async move { adapter.uninstall().await })
                        })
                        .await
                        .map_err(|error| ServiceActorState::command_error("uninstall", error))
                }
                .await;
                let _ = state.probe_and_publish().await;
                let _ = reply.send(result);
            }
            ServiceActorMessage::StartDaemon { reply } => {
                if let Some(refusal) = state.refuse_mutation("start", ServiceCommand::Start) {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let result = state
                    .tracked(ServiceCommandKind::StartDaemon, |adapter| {
                        Box::pin(async move { adapter.start_daemon().await })
                    })
                    .await
                    .map_err(|error| ServiceActorState::command_error("start", error));
                if result.is_ok() {
                    state.exhausted = false;
                    state.restart_attempts = 0;
                }
                let _ = state.probe_and_publish().await;
                let _ = reply.send(result);
            }
            ServiceActorMessage::StopDaemon { reply } => {
                if let Some(refusal) = state.refuse_mutation("stop", ServiceCommand::Stop) {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let result = state
                    .tracked(ServiceCommandKind::StopDaemon, |adapter| {
                        Box::pin(async move { adapter.stop_daemon().await })
                    })
                    .await
                    .map_err(|error| ServiceActorState::command_error("stop", error));
                let _ = state.probe_and_publish().await;
                let _ = reply.send(result);
            }
            ServiceActorMessage::Probe { reply } => {
                let _ = state.probe_and_publish().await;
                let _ = reply.send(state.status_tx.borrow().clone());
            }
            ServiceActorMessage::RecoverEndpoint { reply } => {
                if let Some(refusal) = state.refuse_while_running().await {
                    let _ = reply.send(Err(refusal));
                    return Ok(());
                }
                let _ = reply.send(state.recover_endpoint().await);
            }
            ServiceActorMessage::CommandSettled { reply } => {
                let _ = reply.send(state.settle_outstanding().await);
            }
            ServiceActorMessage::DaemonNotRunning { reply } => {
                let not_running = state.refuse_while_running().await.is_none() && {
                    let (result, _, _) = state.probe_and_publish().await;
                    matches!(
                        result,
                        Ok(StatusInfo {
                            status: ServiceStatus::Stopped | ServiceStatus::NotInstalled,
                            ..
                        })
                    )
                };
                let _ = reply.send(not_running);
            }
            ServiceActorMessage::SetHealthCheck { enabled } => {
                if enabled == state.health_round.is_some() {
                    return Ok(());
                }
                if let Some(timer) = state.health_timer.take() {
                    timer.abort();
                }
                state.health_round = enabled.then(|| {
                    state.health_rounds += 1;
                    state.health_rounds
                });
                state.arm_health_check(&myself);
            }
            ServiceActorMessage::HealthCheck { round } => {
                // A tick from a check turned off since is dropped.
                if state.health_round == Some(round) {
                    state.health_check().await;
                    state.arm_health_check(&myself);
                }
            }
        }
        Ok(())
    }
}

/// Scheduling and mailbox-hop slack layered on top of the worst-case leg sum
/// for every caller-facing budget below. Mirrors `CoreClient`'s
/// `CALL_BUDGET_SLACK` in `mod.rs` (F3): not a place to hide another retry,
/// it only has to cover the time between an internal path finishing
/// honestly and the reply crossing back to the caller.
const CALL_BUDGET_SLACK: std::time::Duration = std::time::Duration::from_secs(10);

/// Caller bound for [`ServiceClient::probe`]. One leg: `probe_and_publish`'s
/// single bounded `adapter.probe()` call -- the `Probe` handler does nothing
/// else.
fn probe_budget(command_timeout: std::time::Duration) -> std::time::Duration {
    command_timeout + CALL_BUDGET_SLACK
}

/// Caller bound for [`ServiceClient::install`], [`ServiceClient::update`],
/// [`ServiceClient::start_daemon`], and [`ServiceClient::stop_daemon`]. Each
/// of those four handlers is exactly two bounded legs: the command itself,
/// then the unconditional follow-up `probe_and_publish` that replaces the
/// transitional phase it published with what the daemon actually is.
fn command_and_probe_budget(command_timeout: std::time::Duration) -> std::time::Duration {
    command_timeout * 2 + CALL_BUDGET_SLACK
}

/// Caller bound for [`ServiceClient::uninstall`]. Five legs: the guard probe,
/// `stop_daemon`, the structural stopped-state proof, `uninstall`, and the
/// handler's final `probe_and_publish`.
fn uninstall_budget(command_timeout: std::time::Duration) -> std::time::Duration {
    command_timeout * 5 + CALL_BUDGET_SLACK
}

/// Caller bound for [`ServiceClient::ensure_ready`]. Six legs, worst case:
/// `converge` always runs three unconditional `probe_and_publish` calls (the
/// entry read, the post-install read, and the final gate read) and, between
/// them, up to two conditional adapter calls -- `install` when the entry
/// read is `NotInstalled`, `start_daemon` when the post-install read is
/// `DaemonStopped` -- both of which fire on the same path when installing a
/// daemon that does not auto-start itself. If the final gate read still is
/// not `Ready` (e.g. `Incompatible`), `converge` returns `Err` and
/// `ensure_ready` runs one more recovery `probe_and_publish` so the last
/// published phase is not left transitional. 3 probes + install + start + 1
/// recovery probe = 6.
fn ensure_ready_budget(command_timeout: std::time::Duration) -> std::time::Duration {
    command_timeout * 6 + CALL_BUDGET_SLACK
}

// Honesty note: the mailbox is strictly serialized, so any caller can also
// sit queued behind whatever message is already being handled before its
// own turn even starts. The budgets above bound a message's own legs once
// the actor is handling it; queue residence ahead of that is a separate,
// real exposure this file does not attempt to bound.

/// Typed wrapper; callers never hold the raw `ActorRef`.
#[derive(Clone)]
pub struct ServiceClient {
    actor: ActorRef<ServiceActorMessage>,
    status_rx: watch::Receiver<ServiceHostStatus>,
    /// Per-message caller bounds derived from the injected `command_timeout`
    /// at spawn time -- this actor's twin of `CoreClient`'s F3 fix in
    /// `mod.rs`. Each must exceed the worst-case sum of bounded legs its
    /// message can take internally (see the `*_budget` functions above), or
    /// the client gives up on a call the actor is still legitimately
    /// working through.
    probe_budget: std::time::Duration,
    command_and_probe_budget: std::time::Duration,
    uninstall_budget: std::time::Duration,
    ensure_ready_budget: std::time::Duration,
}

impl ServiceClient {
    /// Registers cleanup immediately after construction, including partial startup.
    pub fn drain_on_shutdown(
        &self,
        tasks: &tokio_util::task::TaskTracker,
        shutdown: tokio_util::sync::CancellationToken,
    ) {
        nyanpasu_owner_support::shutdown::drain_on_shutdown(tasks, shutdown, self.actor.get_cell());
    }

    pub async fn spawn(
        process_control: Arc<dyn ServiceProcessControl>,
        endpoint_factory: Arc<dyn ServiceEndpointFactory>,
        restart_budget: u8,
    ) -> Result<Self, ractor::SpawnErr> {
        Self::spawn_with_management(
            process_control,
            endpoint_factory,
            restart_budget,
            ServiceHostManagement::Installable,
        )
        .await
    }

    pub async fn spawn_with_management(
        process_control: Arc<dyn ServiceProcessControl>,
        endpoint_factory: Arc<dyn ServiceEndpointFactory>,
        restart_budget: u8,
        management: ServiceHostManagement,
    ) -> Result<Self, ractor::SpawnErr> {
        Self::spawn_with_bounds_and_management(
            process_control,
            endpoint_factory,
            restart_budget,
            DEFAULT_SERVICE_COMMAND_TIMEOUT,
            management,
            Default::default(),
            None,
        )
        .await
    }

    /// Turns the periodic health check on or off. Best effort: an actor that
    /// is gone has nothing left to check.
    pub fn set_health_check(&self, enabled: bool) {
        let _ = self
            .actor
            .cast(ServiceActorMessage::SetHealthCheck { enabled });
    }

    /// Whether the OS reports the daemon not running, which proves it holds
    /// no core. See [`ServiceActorMessage::DaemonNotRunning`].
    ///
    /// It waits for the real answer: the probe inside is bounded at the
    /// adapter, and a proof that arrives late is still the proof.
    pub async fn daemon_not_running(&self) -> Result<bool, CoreError> {
        match self
            .actor
            .call(
                |reply| ServiceActorMessage::DaemonNotRunning { reply },
                None,
            )
            .await
        {
            Ok(ractor::rpc::CallResult::Success(not_running)) => Ok(not_running),
            _ => Err(CoreError::new(
                CoreErrorKind::Internal,
                "the service actor is gone",
                false,
            )),
        }
    }

    /// Test seam (F6): lets a test inject a short `command_timeout` so a
    /// hang test is bounded by the actor's own timeout instead of the
    /// production wall clock. Not `pub` -- production code always goes
    /// through `spawn`, which pins the policy constant.
    async fn spawn_with_bounds(
        process_control: Arc<dyn ServiceProcessControl>,
        endpoint_factory: Arc<dyn ServiceEndpointFactory>,
        restart_budget: u8,
        command_timeout: std::time::Duration,
    ) -> Result<Self, ractor::SpawnErr> {
        Self::spawn_with_bounds_and_management(
            process_control,
            endpoint_factory,
            restart_budget,
            command_timeout,
            ServiceHostManagement::Installable,
            Default::default(),
            None,
        )
        .await
    }

    /// Attach the observer before the initial daemon probe.
    pub async fn spawn_observed(
        process_control: Arc<dyn ServiceProcessControl>,
        endpoint_factory: Arc<dyn ServiceEndpointFactory>,
        restart_budget: u8,
        management: ServiceHostManagement,
        instance_config_dir: std::path::PathBuf,
        observer: Arc<dyn super::StatusObserver<ServiceHostStatus>>,
    ) -> Result<Self, ractor::SpawnErr> {
        Self::spawn_with_bounds_and_management(
            process_control,
            endpoint_factory,
            restart_budget,
            DEFAULT_SERVICE_COMMAND_TIMEOUT,
            management,
            instance_config_dir,
            Some(observer),
        )
        .await
    }

    async fn spawn_with_bounds_and_management(
        process_control: Arc<dyn ServiceProcessControl>,
        endpoint_factory: Arc<dyn ServiceEndpointFactory>,
        restart_budget: u8,
        command_timeout: std::time::Duration,
        management: ServiceHostManagement,
        instance_config_dir: std::path::PathBuf,
        observer: Option<Arc<dyn super::StatusObserver<ServiceHostStatus>>>,
    ) -> Result<Self, ractor::SpawnErr> {
        let (status_tx, status_rx) = watch::channel(ServiceHostStatus {
            name: std::borrow::Cow::Borrowed("nyanpasu-service"),
            version: std::borrow::Cow::Borrowed(""),
            status: ServiceStatus::NotInstalled,
            server: None,
            phase: ServicePhase::Probing,
            compat: ServiceCompat::Unknown,
            restart_attempts: 0,
            settled_ready: false,
            ready_generation: 0,
        });
        let (actor, _handle) = Actor::spawn(
            None,
            ServiceActor,
            ServiceActorArgs {
                observer,
                process_control,
                endpoint_factory,
                status_tx,
                restart_budget,
                command_timeout,
                health_interval: HEALTH_CHECK_INTERVAL,
                management,
                instance_config_dir,
            },
        )
        .await?;
        Ok(Self {
            actor,
            status_rx,
            probe_budget: probe_budget(command_timeout),
            command_and_probe_budget: command_and_probe_budget(command_timeout),
            uninstall_budget: uninstall_budget(command_timeout),
            ensure_ready_budget: ensure_ready_budget(command_timeout),
        })
    }

    /// The same seam for a workflow test that needs an elevated command to
    /// outlive a short bound.
    #[cfg(any(test, feature = "test-support"))]
    pub async fn spawn_bounded(
        process_control: Arc<dyn ServiceProcessControl>,
        endpoint_factory: Arc<dyn ServiceEndpointFactory>,
        restart_budget: u8,
        command_timeout: std::time::Duration,
    ) -> Result<Self, ractor::SpawnErr> {
        Self::spawn_with_bounds(
            process_control,
            endpoint_factory,
            restart_budget,
            command_timeout,
        )
        .await
    }

    pub fn status(&self) -> ServiceHostStatus {
        self.status_rx.borrow().clone()
    }

    pub fn subscribe(&self) -> watch::Receiver<ServiceHostStatus> {
        self.status_rx.clone()
    }

    pub async fn ensure_ready(&self) -> Result<EndpointHandle, CoreError> {
        self.call(
            |reply| ServiceActorMessage::EnsureReady { reply },
            self.ensure_ready_budget,
        )
        .await?
    }

    /// The endpoint of a daemon that is already `Ready`, or an error. Unlike
    /// [`Self::ensure_ready`] this never converges, so its worst case is a
    /// single probe leg and it borrows `probe`'s budget.
    pub async fn adopt_if_ready(&self) -> Result<EndpointHandle, CoreError> {
        self.call(
            |reply| ServiceActorMessage::AdoptIfReady { reply },
            self.probe_budget,
        )
        .await?
    }

    pub async fn install(&self) -> Result<(), CoreError> {
        self.call(
            |reply| ServiceActorMessage::Install { reply },
            self.command_and_probe_budget,
        )
        .await?
    }

    pub async fn update(&self) -> Result<(), CoreError> {
        self.call(
            |reply| ServiceActorMessage::Update { reply },
            self.command_and_probe_budget,
        )
        .await?
    }

    pub async fn uninstall(&self) -> Result<(), CoreError> {
        self.call(
            |reply| ServiceActorMessage::Uninstall { reply },
            self.uninstall_budget,
        )
        .await?
    }

    pub async fn start_daemon(&self) -> Result<(), CoreError> {
        self.call(
            |reply| ServiceActorMessage::StartDaemon { reply },
            self.command_and_probe_budget,
        )
        .await?
    }

    pub async fn stop_daemon(&self) -> Result<(), CoreError> {
        self.call(
            |reply| ServiceActorMessage::StopDaemon { reply },
            self.command_and_probe_budget,
        )
        .await?
    }

    pub async fn probe(&self) -> Result<ServiceHostStatus, CoreError> {
        self.call(
            |reply| ServiceActorMessage::Probe { reply },
            self.probe_budget,
        )
        .await
    }

    pub async fn recover_endpoint(&self) -> Result<EndpointHandle, CoreError> {
        self.call(
            |reply| ServiceActorMessage::RecoverEndpoint { reply },
            // Initial probe, optional start, and the post-start probe.
            self.probe_budget + self.command_and_probe_budget,
        )
        .await?
    }

    /// Positive evidence that every command this actor accepted has ended,
    /// including a helper that outlived its bound. Reaping a finished helper
    /// probes once, so this borrows `probe`'s budget.
    pub async fn command_settled(&self) -> Result<bool, CoreError> {
        self.call(
            |reply| ServiceActorMessage::CommandSettled { reply },
            self.probe_budget,
        )
        .await
    }

    async fn call<T: Send + 'static>(
        &self,
        message: impl FnOnce(RpcReplyPort<T>) -> ServiceActorMessage,
        timeout: std::time::Duration,
    ) -> Result<T, CoreError> {
        // `timeout` is one of the per-message `*_budget`s above, each
        // derived to exceed that message's own worst-case leg sum (F6); this
        // gives up only after the actor could no longer still be honestly
        // working through it.
        match self.actor.call(message, Some(timeout)).await {
            Ok(ractor::rpc::CallResult::Success(value)) => Ok(value),
            // Past the budget the remaining explanation is mailbox residence
            // behind another message, which means the elevated command may be
            // running right now. Saying so is the only honest answer: it is
            // not retryable, because a blind retry would queue a second
            // elevated command behind the first.
            Ok(ractor::rpc::CallResult::Timeout) => Err(CoreError::new(
                CoreErrorKind::Internal,
                "the service actor did not answer within its bound; the command may still be running",
                false,
            )),
            Ok(ractor::rpc::CallResult::SenderError) | Err(_) => Err(CoreError::new(
                CoreErrorKind::Internal,
                "the service actor is gone",
                false,
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    };

    use super::*;
    use crate::actor_v2::endpoint::{ControlEndpoint, CoreStatusSnapshot, CoreSubmission};
    use nyanpasu_ipc::api::status::{CoreInfos, CoreState, StatusResBody};
    use nyanpasu_runtime_values::execution_host::ExecutionHost;
    use std::borrow::Cow;

    /// A scriptable daemon: `state` drives what probe answers; commands
    /// mutate it the way the real SCM would.
    struct FakeDaemon {
        /// (installed, running, version)
        state: Mutex<(bool, bool, String)>,
        /// The version of the binary shipped with the application, which
        /// `update` installs.
        bundled: Mutex<&'static str>,
        /// The config dir the daemon was installed with.
        installed_for: Mutex<&'static str>,
        /// `update` succeeds but the old daemon keeps running.
        update_changes_nothing: AtomicBool,
        installs: AtomicUsize,
        starts: AtomicUsize,
        updates: AtomicUsize,
        uninstalls: AtomicUsize,
        /// What `/status` publishes as the core's detail. `None` is a daemon
        /// that answered without one -- the pre-detail wire.
        core_detail: Mutex<Option<CoreStateDetail>>,
        /// A running daemon whose `/status` does not come back at all.
        probe_blind: AtomicBool,
        command_failure: Mutex<Option<ServiceCommandError>>,
        fail_install: AtomicBool,
        fail_start: AtomicBool,
        /// F5: the probe call itself fails -- not "answered Stopped", not
        /// "answered Running without a server body", but no answer at all.
        probe_fail: AtomicBool,
        session_ending: AtomicBool,
        /// F6: `install` never resolves, so only the actor's own bound can
        /// end it.
        hang_install: AtomicBool,
        hang_start: AtomicBool,
        /// `install` and `update` held at a barrier the test releases, the
        /// shape of an elevated command that outlives the actor's bound and
        /// then finishes on its own.
        park_install: AtomicBool,
        park_update: AtomicBool,
        parked: tokio::sync::Notify,
        release: tokio::sync::Notify,
        stop_succeeds: AtomicBool,
        calls: Mutex<Vec<&'static str>>,
    }

    impl FakeDaemon {
        fn new(installed: bool, running: bool, version: &str) -> Arc<Self> {
            Arc::new(Self {
                state: Mutex::new((installed, running, version.to_owned())),
                bundled: Mutex::new("3.0.0"),
                installed_for: Mutex::new(""),
                update_changes_nothing: AtomicBool::new(false),
                installs: AtomicUsize::new(0),
                starts: AtomicUsize::new(0),
                updates: AtomicUsize::new(0),
                uninstalls: AtomicUsize::new(0),
                core_detail: Mutex::new(Some(CoreStateDetail::Stopped { reason: None })),
                probe_blind: AtomicBool::new(false),
                command_failure: Mutex::new(None),
                fail_install: AtomicBool::new(false),
                fail_start: AtomicBool::new(false),
                probe_fail: AtomicBool::new(false),
                session_ending: AtomicBool::new(false),
                hang_install: AtomicBool::new(false),
                hang_start: AtomicBool::new(false),
                park_install: AtomicBool::new(false),
                park_update: AtomicBool::new(false),
                parked: tokio::sync::Notify::new(),
                release: tokio::sync::Notify::new(),
                stop_succeeds: AtomicBool::new(true),
                calls: Mutex::new(Vec::new()),
            })
        }

        fn set_detail(&self, detail: Option<CoreStateDetail>) {
            *self.core_detail.lock().unwrap() = detail;
        }
    }

    struct NullEndpoint;
    #[async_trait::async_trait]
    impl ControlEndpoint for NullEndpoint {
        fn host(&self) -> ExecutionHost {
            ExecutionHost::Service
        }
        async fn submit(
            &self,
            _submission: CoreSubmission,
        ) -> Result<nyanpasu_ipc::api::core::v2::OperationInfo, CoreError> {
            unimplemented!("routing is the CoreActor business")
        }
        async fn wait_operation(
            &self,
            _id: nyanpasu_core_manager::OperationId,
            _timeout: std::time::Duration,
        ) -> Option<nyanpasu_ipc::api::core::v2::OperationInfo> {
            unimplemented!()
        }
        async fn status(&self) -> Result<CoreStatusSnapshot, CoreError> {
            unimplemented!()
        }
    }

    #[async_trait::async_trait]
    impl ServiceProcessControl for FakeDaemon {
        async fn probe(&self) -> Result<String, nyanpasu_contracts::service::ServiceCommandError> {
            self.calls.lock().unwrap().push("probe");
            if self.session_ending.load(Ordering::SeqCst) {
                return Err(ServiceCommandError::SessionEnding);
            }
            if self.probe_fail.load(Ordering::SeqCst) {
                return Err(crate::service::test_support::service_command_error(
                    "probe unreachable",
                ));
            }
            let (installed, running, version) = self.state.lock().unwrap().clone();
            let status = match (installed, running) {
                (false, _) => ServiceStatus::NotInstalled,
                (true, false) => ServiceStatus::Stopped,
                (true, true) => ServiceStatus::Running,
            };
            let detail = self.core_detail.lock().unwrap().clone();
            let blind = self.probe_blind.load(Ordering::SeqCst);
            let server = (installed && running && !blind).then(|| StatusResBody {
                core_compat_sha256: Some(crate::service::compat::policy_digest()),
                log_query_version: None,
                version: Cow::Owned(version.clone()),
                core_infos: CoreInfos {
                    instance_id: None,
                    r#type: None,
                    // The coarse projection a real daemon publishes: every
                    // transitional detail collapses into one of these two
                    // shapes, which is exactly why it cannot be a guard.
                    state: match detail {
                        Some(CoreStateDetail::Running { .. })
                        | Some(CoreStateDetail::Switching { .. })
                        | Some(CoreStateDetail::Stopping { .. }) => CoreState::Running,
                        _ => CoreState::Stopped(None),
                    },
                    state_changed_at: 0,
                    config_path: None,
                    controller: None,
                    health: None,
                    revision: None,
                    detail,
                },
                runtime_infos: nyanpasu_ipc::api::status::RuntimeInfos {
                    service_data_dir: Cow::Owned(std::path::PathBuf::new()),
                    service_config_dir: Cow::Owned(std::path::PathBuf::new()),
                    nyanpasu_config_dir: Cow::Owned((*self.installed_for.lock().unwrap()).into()),
                    nyanpasu_data_dir: Cow::Owned(std::path::PathBuf::new()),
                },
                logs: None,
            });
            Ok(serde_json::to_string(&StatusInfo {
                name: Cow::Borrowed("nyanpasu-service"),
                version: Cow::Borrowed(*self.bundled.lock().unwrap()),
                status,
                server,
            })
            .expect("test service status serializes"))
        }
        async fn install(&self) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            if self.hang_install.load(Ordering::SeqCst) {
                // Never resolves: only the actor's own `command_timeout`
                // bound (F6) can end this call.
                return std::future::pending::<
                    Result<(), nyanpasu_contracts::service::ServiceCommandError>,
                >()
                .await;
            }
            if self.park_install.load(Ordering::SeqCst) {
                self.parked.notify_one();
                self.release.notified().await;
            }

            self.installs.fetch_add(1, Ordering::SeqCst);
            if let Some(error) = self.command_failure.lock().unwrap().take() {
                return Err(error);
            }
            if self.fail_install.load(Ordering::SeqCst) {
                return Err(crate::service::test_support::service_command_error(
                    "install refused",
                ));
            }
            let mut state = self.state.lock().unwrap();
            state.0 = true;
            state.1 = true; // install auto-starts, like most platforms
            Ok(())
        }
        async fn uninstall(&self) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.calls.lock().unwrap().push("uninstall");
            self.uninstalls.fetch_add(1, Ordering::SeqCst);
            *self.state.lock().unwrap() = (false, false, String::new());
            Ok(())
        }
        async fn start_daemon(
            &self,
        ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.starts.fetch_add(1, Ordering::SeqCst);
            if let Some(error) = self.command_failure.lock().unwrap().take() {
                return Err(error);
            }
            if self.hang_start.load(Ordering::SeqCst) {
                return std::future::pending().await;
            }
            if self.fail_start.load(Ordering::SeqCst) {
                return Err(crate::service::test_support::service_command_error(
                    "start refused",
                ));
            }
            self.state.lock().unwrap().1 = true;
            Ok(())
        }
        async fn stop_daemon(
            &self,
        ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            self.calls.lock().unwrap().push("stop_daemon");
            if let Some(error) = self.command_failure.lock().unwrap().take() {
                return Err(error);
            }
            // Like `nyanpasu-service stop`, which exits with an error for a
            // service that is already stopped.
            if !self.state.lock().unwrap().1 {
                return Err(crate::service::test_support::service_command_error(
                    "service already stopped",
                ));
            }
            if self.stop_succeeds.load(Ordering::SeqCst) {
                self.state.lock().unwrap().1 = false;
            }
            Ok(())
        }
        async fn update(&self) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
            if self.park_update.load(Ordering::SeqCst) {
                self.parked.notify_one();
                self.release.notified().await;
            }
            self.updates.fetch_add(1, Ordering::SeqCst);
            if let Some(error) = self.command_failure.lock().unwrap().take() {
                return Err(error);
            }
            if !self.update_changes_nothing.load(Ordering::SeqCst) {
                self.state.lock().unwrap().2 = (*self.bundled.lock().unwrap()).to_owned();
            }
            Ok(())
        }
    }

    impl crate::actor_v2::service_actor::ServiceEndpointFactory for FakeDaemon {
        fn endpoint(&self) -> EndpointHandle {
            Arc::new(NullEndpoint)
        }
    }

    fn probes(daemon: &FakeDaemon) -> usize {
        daemon
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| **call == "probe")
            .count()
    }

    /// Retries `adopt_if_ready` until the released helper has ended and is
    /// reaped. The helper ends on its own task, so the first tries can race
    /// it; each is a real mailbox round trip, not a timed guess. A refusal
    /// probes nothing, and the message that reaps probes only its own leg, so
    /// the whole loop costs exactly one probe (F6).
    async fn adopt_once_reaped(client: &ServiceClient, daemon: &FakeDaemon) -> EndpointHandle {
        let before = probes(daemon);
        let result = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                match client.adopt_if_ready().await {
                    Err(error) if error.kind == Some(CoreErrorKind::OperationConflict) => {
                        tokio::task::yield_now().await;
                    }
                    result => break result,
                }
            }
        })
        .await
        .expect("the released helper must end");
        assert_eq!(
            probes(daemon) - before,
            1,
            "reaping a finished helper adds no leg to the message that reaps it"
        );
        result.unwrap_or_else(|error| panic!("the reaped daemon is adoptable: {error}"))
    }

    /// N3 (T10 §1.11): an install that outlives its bound is still running,
    /// and a probe that finds the daemon `Ready` meanwhile proves nothing
    /// about it. Until the helper ends nothing may hand the endpoint out or
    /// start another elevated command.
    #[tokio::test]
    async fn a_helper_that_outlives_its_bound_blocks_endpoint_handing_until_it_ends() {
        let daemon = FakeDaemon::new(false, false, "3.0.0");
        let client = ServiceClient::spawn_with_bounds(
            daemon.clone(),
            daemon.clone(),
            2,
            std::time::Duration::from_millis(50),
        )
        .await
        .unwrap();

        daemon.park_install.store(true, Ordering::SeqCst);
        let error = client.install().await.unwrap_err();
        assert_eq!(error.kind, Some(CoreErrorKind::BackendUnavailable));
        assert!(error.message.contains("still running"), "{}", error.message);
        daemon.parked.notified().await;

        // The elevated install has already taken effect; its helper has not
        // returned. A probe now reads a stable `Ready`.
        *daemon.state.lock().unwrap() = (true, true, "3.0.0".to_owned());
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Ready);
        let conflicts = [
            client.adopt_if_ready().await.err().map(|error| error.kind),
            client.ensure_ready().await.err().map(|error| error.kind),
            client
                .recover_endpoint()
                .await
                .err()
                .map(|error| error.kind),
            client.install().await.err().map(|error| error.kind),
            client.update().await.err().map(|error| error.kind),
            client.uninstall().await.err().map(|error| error.kind),
            client.start_daemon().await.err().map(|error| error.kind),
            client.stop_daemon().await.err().map(|error| error.kind),
        ];
        assert_eq!(
            conflicts,
            [Some(Some(CoreErrorKind::OperationConflict)); 8],
            "nothing is served past a helper that is still running"
        );
        assert_eq!(daemon.installs.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);

        daemon.release.notify_one();
        let endpoint = adopt_once_reaped(&client, &daemon).await;
        assert_eq!(endpoint.host(), ExecutionHost::Service);
        assert_eq!(daemon.installs.load(Ordering::SeqCst), 1);
    }

    /// S21 (T10 §1.3): the startup auto-update runs before any facade exists,
    /// so the actor alone knows it outlived its bound. Adopting the daemon on
    /// the strength of a `Ready` probe would race the update that is still
    /// replacing it.
    #[tokio::test]
    async fn a_startup_update_that_outlives_its_bound_blocks_adoption_until_it_ends() {
        let daemon = FakeDaemon::new(true, true, "1.4.5");
        daemon.park_update.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn_with_bounds(
            daemon.clone(),
            daemon.clone(),
            2,
            std::time::Duration::from_millis(50),
        )
        .await
        .unwrap();
        daemon.parked.notified().await;

        daemon.state.lock().unwrap().2 = "3.0.0".to_owned();
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Ready);
        assert_eq!(
            client.adopt_if_ready().await.err().map(|error| error.kind),
            Some(Some(CoreErrorKind::OperationConflict))
        );

        daemon.release.notify_one();
        let endpoint = adopt_once_reaped(&client, &daemon).await;
        assert_eq!(endpoint.host(), ExecutionHost::Service);
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 1);
        assert_eq!(client.status().phase, ServicePhase::Ready);
    }

    /// `CommandSettled` is the completion evidence (T10 §1.11): false while a
    /// helper runs, true for a command that answered and left none, and the
    /// query that reaps a finished helper probes once so the published phase
    /// follows what the helper did.
    #[tokio::test]
    async fn command_settled_waits_out_a_running_helper_and_reaps_it_with_one_probe() {
        let daemon = FakeDaemon::new(false, false, "3.0.0");
        daemon.fail_start.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn_with_bounds(
            daemon.clone(),
            daemon.clone(),
            2,
            std::time::Duration::from_millis(50),
        )
        .await
        .unwrap();

        // A command that failed on its own is finished the moment it answers.
        assert!(client.start_daemon().await.is_err());
        assert!(client.command_settled().await.unwrap());

        daemon.park_install.store(true, Ordering::SeqCst);
        assert!(client.install().await.is_err());
        daemon.parked.notified().await;
        let before = probes(&daemon);
        assert!(!client.command_settled().await.unwrap());
        assert_eq!(probes(&daemon), before, "a running helper is not probed");

        daemon.release.notify_one();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while !client.command_settled().await.unwrap() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the released helper must end");
        assert_eq!(probes(&daemon), before + 1);
        assert_eq!(client.status().phase, ServicePhase::Ready);
        assert!(client.command_settled().await.unwrap());
        assert_eq!(probes(&daemon), before + 1, "nothing left to reap");
    }

    #[tokio::test]
    async fn ensure_ready_converges_from_not_installed_through_the_gate() {
        let daemon = FakeDaemon::new(false, false, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let endpoint = client.ensure_ready().await.unwrap();
        assert_eq!(endpoint.host(), ExecutionHost::Service);
        assert_eq!(daemon.installs.load(Ordering::SeqCst), 1);
        assert_eq!(client.status().phase, ServicePhase::Ready);
        assert!(matches!(
            client.status().compat,
            ServiceCompat::Compatible { .. }
        ));
    }

    #[tokio::test]
    async fn an_outdated_daemon_is_upgraded_once_at_startup() {
        for version in ["1.4.5", "2.0.0", "2.0.1"] {
            let daemon = FakeDaemon::new(true, true, version);
            let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
                .await
                .unwrap();
            // pre_start already reconciled: one update, then the gate passes.
            assert_eq!(daemon.updates.load(Ordering::SeqCst), 1);
            assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Ready);
        }
    }

    #[tokio::test]
    async fn a_compatible_daemon_older_than_the_bundled_one_is_updated_once_at_startup() {
        let daemon = FakeDaemon::new(true, true, "3.0.4");
        *daemon.bundled.lock().unwrap() = "3.0.5";
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        assert_eq!(
            client.status().compat,
            ServiceCompat::Compatible {
                server_version: "3.0.5".to_owned()
            }
        );
        client.probe().await.unwrap();
        client.ensure_ready().await.unwrap();
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn startup_leaves_a_daemon_that_is_not_older_alone() {
        for (installed, running, version, bundled) in [
            (true, true, "3.0.5", "3.0.5"),
            (true, true, "3.0.6", "3.0.5"),
            (true, true, "3.0.4", "unknown"),
            (true, false, "3.0.4", "3.0.5"),
            (false, false, "", "3.0.5"),
        ] {
            let daemon = FakeDaemon::new(installed, running, version);
            *daemon.bundled.lock().unwrap() = bundled;
            ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
                .await
                .unwrap();
            assert_eq!(
                daemon.updates.load(Ordering::SeqCst),
                0,
                "{version:?} with {bundled:?} bundled"
            );
        }
    }

    /// The update would stop the core that instance runs in the daemon.
    #[tokio::test]
    async fn startup_does_not_update_a_compatible_daemon_of_another_instance() {
        let daemon = FakeDaemon::new(true, true, "3.0.4");
        *daemon.bundled.lock().unwrap() = "3.0.5";
        *daemon.installed_for.lock().unwrap() = "/another-instance/config";
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 0);
        assert_eq!(client.status().phase, ServicePhase::Ready);
    }

    #[tokio::test]
    async fn a_compatible_daemon_still_serves_after_a_failed_startup_update() {
        let daemon = FakeDaemon::new(true, true, "3.0.4");
        *daemon.bundled.lock().unwrap() = "3.0.5";
        *daemon.command_failure.lock().unwrap() = Some(
            crate::service::test_support::service_command_error("elevation cancelled"),
        );
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        assert_eq!(client.status().phase, ServicePhase::Ready);
        client.adopt_if_ready().await.unwrap();
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn an_update_that_leaves_the_old_daemon_running_is_an_error() {
        let daemon = FakeDaemon::new(true, true, "3.0.4");
        *daemon.bundled.lock().unwrap() = "3.0.5";
        daemon.update_changes_nothing.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        let error = client.update().await.unwrap_err();
        assert!(error.message.contains("3.0.4"), "{}", error.message);
        assert!(error.message.contains("3.0.5"), "{}", error.message);
        assert_eq!(client.status().phase, ServicePhase::Ready);
    }

    #[tokio::test]
    async fn rc7_is_upgraded_before_serving_core_requests() {
        let daemon = FakeDaemon::new(true, true, "2.0.0-rc.7");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 1);
        assert_eq!(
            client.ensure_ready().await.unwrap().host(),
            ExecutionHost::Service
        );
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Ready);
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn the_version_gate_fails_closed() {
        let daemon = FakeDaemon::new(true, true, "2.0.0-rc.7");
        // A failed startup update leaves the incompatible daemon in place.
        struct StubbornDaemon(Arc<FakeDaemon>);
        #[async_trait::async_trait]
        impl ServiceProcessControl for StubbornDaemon {
            async fn probe(
                &self,
            ) -> Result<String, nyanpasu_contracts::service::ServiceCommandError> {
                self.0.probe().await
            }
            async fn install(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.install().await
            }
            async fn uninstall(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.uninstall().await
            }
            async fn start_daemon(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.start_daemon().await
            }
            async fn stop_daemon(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.stop_daemon().await
            }
            async fn update(&self) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                Err(crate::service::test_support::service_command_error(
                    "service upgrade failed",
                ))
            }
        }

        impl crate::actor_v2::service_actor::ServiceEndpointFactory for StubbornDaemon {
            fn endpoint(&self) -> EndpointHandle {
                self.0.endpoint()
            }
        }
        let client = {
            let process_control = Arc::new(StubbornDaemon(daemon));
            ServiceClient::spawn(process_control.clone(), process_control, 2)
        }
        .await
        .unwrap();
        let error = client
            .ensure_ready()
            .await
            .err()
            .expect("the gate must fail closed");
        assert!(!error.retryable, "fail-closed is not a retry loop");
        assert_eq!(client.status().phase, ServicePhase::Incompatible);
    }

    #[tokio::test]
    async fn uninstall_refuses_while_the_daemon_owns_a_running_core() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.set_detail(Some(CoreStateDetail::Running { epoch: 1, pid: 42 }));
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client.uninstall().await.unwrap_err();
        assert_eq!(error.kind, Some(CoreErrorKind::AlreadyRunning));
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);

        // After the core is handed off, uninstall proceeds (stop + uninstall).
        daemon.set_detail(Some(CoreStateDetail::Stopped { reason: None }));
        client.uninstall().await.unwrap();
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 1);
        assert_eq!(client.status().phase, ServicePhase::NotInstalled);
    }

    #[tokio::test]
    async fn uninstall_stops_the_daemon_before_removing_it() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.set_detail(Some(CoreStateDetail::Stopped { reason: None }));
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        daemon.calls.lock().unwrap().clear();

        client.uninstall().await.unwrap();

        let calls = daemon.calls.lock().unwrap().clone();
        assert_eq!(&calls[..4], &["probe", "stop_daemon", "probe", "uninstall"]);
    }

    #[tokio::test]
    async fn uninstall_refuses_when_the_daemon_will_not_stop() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.set_detail(Some(CoreStateDetail::Stopped { reason: None }));
        daemon.stop_succeeds.store(false, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        daemon.calls.lock().unwrap().clear();

        let error = client.uninstall().await.unwrap_err();

        assert_eq!(error.kind, Some(CoreErrorKind::AlreadyRunning));
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn explicit_start_rearms_an_exhausted_daemon() {
        let daemon = FakeDaemon::new(true, false, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon, 0)
            .await
            .unwrap();
        assert!(client.recover_endpoint().await.is_err());
        assert_eq!(client.status().phase, ServicePhase::Exhausted);
        client.start_daemon().await.unwrap();
        assert_eq!(client.status().phase, ServicePhase::Ready);
        assert!(client.recover_endpoint().await.is_ok());
    }

    #[tokio::test]
    async fn recovery_distinguishes_failed_start_from_an_unconfirmed_timeout() {
        for hangs in [false, true] {
            let daemon = FakeDaemon::new(true, false, "3.0.0");
            daemon.fail_start.store(!hangs, Ordering::SeqCst);
            daemon.hang_start.store(hangs, Ordering::SeqCst);
            let client = ServiceClient::spawn_with_bounds(
                daemon.clone(),
                daemon.clone(),
                3,
                std::time::Duration::from_millis(50),
            )
            .await
            .unwrap();
            let error = client.recover_endpoint().await.err().unwrap();
            assert_eq!(error.retryable, !hangs);
            assert_eq!(
                error.kind,
                Some(if hangs {
                    CoreErrorKind::Internal
                } else {
                    CoreErrorKind::BackendUnavailable
                })
            );
            assert_eq!(daemon.starts.load(Ordering::SeqCst), 1);
            assert_eq!(
                client.probe().await.unwrap().phase,
                ServicePhase::DaemonStopped
            );
        }
    }

    #[tokio::test]
    async fn recovery_retries_a_live_daemon_without_a_status_response() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 3)
            .await
            .unwrap();
        daemon.probe_blind.store(true, Ordering::SeqCst);
        let error = client.recover_endpoint().await.err().unwrap();
        assert!(error.retryable);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), 0);
        daemon.probe_blind.store(false, Ordering::SeqCst);
        assert!(client.recover_endpoint().await.is_ok());
    }

    #[tokio::test]
    async fn endpoint_down_restarts_within_budget_then_latches_exhausted() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 1)
            .await
            .unwrap();

        // Daemon dies; the first report restarts it within budget.
        daemon.state.lock().unwrap().1 = false;
        let _ = client.recover_endpoint().await;
        let status = client.probe().await.unwrap();
        assert_eq!(status.phase, ServicePhase::Ready);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), 1);

        // Dies again with the budget spent: honest exhaustion latch.
        daemon.state.lock().unwrap().1 = false;
        let _ = client.recover_endpoint().await; // attempt 2 > budget 1 -> Exhausted
        let mut status_rx = client.subscribe();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                if status_rx.borrow_and_update().phase == ServicePhase::Exhausted {
                    break;
                }
                status_rx.changed().await.unwrap();
            }
        })
        .await
        .expect("the spent budget must latch Exhausted");

        // EnsureReady is the explicit escape: it resets the budget and
        // converges again.
        client.ensure_ready().await.unwrap();
        assert_eq!(client.status().phase, ServicePhase::Ready);
    }

    /// M-10: a transitional detail is not a terminal state. The coarse
    /// `CoreState` a real daemon publishes alongside `Starting` is
    /// `Stopped`-shaped, so a guard reading it would uninstall out from under
    /// a core that is coming up.
    #[tokio::test]
    async fn uninstall_refuses_on_transitional_detail() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.set_detail(Some(CoreStateDetail::Starting { epoch: 3 }));
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client.uninstall().await.unwrap_err();
        assert_eq!(error.kind, Some(CoreErrorKind::AlreadyRunning));
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }

    /// A running daemon that does not answer its probe tells us nothing, and
    /// nothing is not permission.
    #[tokio::test]
    async fn uninstall_refuses_when_the_running_daemon_cannot_be_probed() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.probe_blind.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client.uninstall().await.unwrap_err();
        assert_eq!(
            error.kind, None,
            "the daemon might own a core; that it does is not something we know"
        );
        assert!(
            error.message.contains("cannot be determined"),
            "an unknown is reported as one, got: {}",
            error.message
        );
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }

    /// A daemon too old to publish `detail` is equally unknown. It is
    /// `Incompatible` under the version gate anyway; the way out is
    /// `StopDaemon` first, which makes the answer knowable.
    #[tokio::test]
    async fn uninstall_refuses_when_detail_is_missing() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.set_detail(None);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client.uninstall().await.unwrap_err();
        assert_eq!(
            error.kind, None,
            "the daemon might own a core; that it does is not something we know"
        );
        assert!(
            error.message.contains("cannot be determined"),
            "an unknown is reported as one, got: {}",
            error.message
        );
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }

    /// The escape hatch the refusals point at: a stopped daemon holds no core,
    /// whatever its last published detail said.
    #[tokio::test]
    async fn uninstall_proceeds_when_the_daemon_is_stopped() {
        let daemon = FakeDaemon::new(true, false, "3.0.0");
        daemon.set_detail(Some(CoreStateDetail::Running { epoch: 1, pid: 42 }));
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        daemon.calls.lock().unwrap().clear();

        client.uninstall().await.unwrap();
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 1);
        assert_eq!(client.status().phase, ServicePhase::NotInstalled);
        // #5444: a stopped daemon is not stopped again on the way out.
        let calls = daemon.calls.lock().unwrap().clone();
        assert_eq!(&calls[..2], &["probe", "uninstall"]);
    }

    /// M-11: the latch is a latch. A probe that happens to find the daemon up
    /// must not publish `Ready` for a host nobody re-armed, and must not let
    /// the next `RecoverEndpoint` restart it.
    #[tokio::test]
    async fn exhausted_survives_probes_until_an_explicit_ensure_ready() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 0)
            .await
            .unwrap();

        daemon.state.lock().unwrap().1 = false;
        let _ = client.recover_endpoint().await;
        let mut status_rx = client.subscribe();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                if status_rx.borrow_and_update().phase == ServicePhase::Exhausted {
                    break;
                }
                status_rx.changed().await.unwrap();
            }
        })
        .await
        .expect("a spent budget must latch Exhausted");

        // The daemon comes back on its own; a probe still reports the latch.
        daemon.state.lock().unwrap().1 = true;
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Exhausted);

        // And a further down report does not pull it up behind our back.
        let starts = daemon.starts.load(Ordering::SeqCst);
        let _ = client.recover_endpoint().await;
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Exhausted);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), starts);

        // The one escape.
        client.ensure_ready().await.unwrap();
        let status = client.status();
        assert_eq!(status.phase, ServicePhase::Ready);
        assert_eq!(status.restart_attempts, 0);
    }

    fn consent_refusal(
        command: nyanpasu_contracts::service::ServiceCommand,
    ) -> ServiceCommandError {
        ServiceCommandError::AuthorizeServiceCommand {
            command,
            source: nyanpasu_contracts::elevation::ElevationConsentError::AuthorizeElevation {
                operation: nyanpasu_contracts::elevation::ElevationOperation::Service { command },
            },
        }
    }

    #[tokio::test]
    async fn refused_service_command_keeps_the_probed_phase() {
        use nyanpasu_contracts::service::ServiceCommand;

        for (installed, command, phase) in [
            (false, ServiceCommand::Install, ServicePhase::NotInstalled),
            (true, ServiceCommand::Start, ServicePhase::DaemonStopped),
        ] {
            let daemon = FakeDaemon::new(installed, false, "3.0.0");
            *daemon.command_failure.lock().unwrap() = Some(consent_refusal(command));
            let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
                .await
                .unwrap();
            let error = client
                .ensure_ready()
                .await
                .err()
                .expect("consent must be refused");
            assert!(!error.retryable);
            assert_eq!(client.status().phase, phase);
            assert_eq!(client.probe().await.unwrap().phase, phase);
        }

        let daemon = FakeDaemon::new(true, true, "3.0.0");
        *daemon.command_failure.lock().unwrap() = Some(consent_refusal(ServiceCommand::Stop));
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        let error = client.stop_daemon().await.unwrap_err();
        assert!(!error.retryable);
        assert_eq!(client.status().phase, ServicePhase::Ready);
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Ready);
        assert!(
            daemon.state.lock().unwrap().1,
            "refusal does not stop the daemon"
        );
    }

    #[tokio::test]
    async fn service_consent_refusal_is_not_retryable() {
        use nyanpasu_contracts::service::ServiceCommand;

        for (failure, retryable) in [
            (consent_refusal(ServiceCommand::Start), false),
            (
                ServiceCommandError::RunElevated {
                    command: ServiceCommand::Start,
                    source: std::io::Error::other("OS dialog cancelled"),
                },
                true,
            ),
            (
                ServiceCommandError::ServiceCommandExit {
                    command: ServiceCommand::Start,
                    exit_code: Some(1),
                    signal: None,
                },
                true,
            ),
        ] {
            let daemon = FakeDaemon::new(true, false, "3.0.0");
            *daemon.command_failure.lock().unwrap() = Some(failure);
            let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 3)
                .await
                .unwrap();
            let error = client
                .recover_endpoint()
                .await
                .err()
                .expect("scripted command fails");
            assert_eq!(error.retryable, retryable);
            assert_eq!(client.status().phase, ServicePhase::DaemonStopped);
            assert_eq!(daemon.starts.load(Ordering::SeqCst), 1);
        }
    }

    /// Minor-A3: a convergence that fails must not leave a transitional phase
    /// published. `Installing` forever reads as "still working".
    #[tokio::test]
    async fn a_failed_install_leaves_the_probed_phase_not_the_transitional_one() {
        let daemon = FakeDaemon::new(false, false, "3.0.0");
        daemon.fail_install.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client
            .ensure_ready()
            .await
            .err()
            .expect("the convergence must fail");
        assert!(
            error.message.contains("install refused"),
            "the adapter's own error is what returns, got: {}",
            error.message
        );
        assert_eq!(client.status().phase, ServicePhase::NotInstalled);
    }

    #[tokio::test]
    async fn a_failed_start_leaves_the_probed_phase_not_the_transitional_one() {
        let daemon = FakeDaemon::new(true, false, "3.0.0");
        daemon.fail_start.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client
            .ensure_ready()
            .await
            .err()
            .expect("the convergence must fail");
        assert!(
            error.message.contains("start refused"),
            "the adapter's own error is what returns, got: {}",
            error.message
        );
        assert_eq!(client.status().phase, ServicePhase::DaemonStopped);
    }

    /// F5: pre-fix, `probe` had no error channel at all, so a probe failure
    /// could only be represented as `ServiceStatus::Stopped` -- which the
    /// uninstall guard's `(NotInstalled | Stopped, _) => None` arm read as
    /// "no core held" and let straight through. An unreachable probe must
    /// refuse exactly like the in-band "running but blind" case, with a
    /// `kind: None` (nothing is known, not even that a core is running) and
    /// a "cannot be determined" message.
    #[tokio::test]
    async fn uninstall_refuses_when_the_probe_fails_outright() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.probe_fail.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let error = client.uninstall().await.unwrap_err();
        assert_eq!(
            error.kind, None,
            "an unreachable probe proves nothing about a held core"
        );
        assert!(
            error.message.contains("cannot be determined"),
            "an unknown probe is reported as one, got: {}",
            error.message
        );
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }

    /// F5: `converge`'s final match already treats any non-Ready/Incompatible
    /// phase as a retryable `BackendUnavailable`. Pre-fix this could not even
    /// be exercised -- there was no way for `probe` to fail -- and the
    /// nearest equivalent (a hung probe) was defined to answer `Stopped`,
    /// which would have driven `ensure_ready` into a doomed install/start
    /// loop instead of reporting the true, retryable unknown.
    #[tokio::test]
    async fn ensure_ready_reports_a_retryable_error_when_the_probe_fails() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.probe_fail.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        // `EndpointHandle` is a trait object and has no `Debug`, so the error
        // has to be taken by match rather than `unwrap_err`.
        let Err(error) = client.ensure_ready().await else {
            panic!("an undetermined probe must not hand out an endpoint");
        };
        assert!(
            error.retryable,
            "an undetermined probe is a retry candidate, not a fatal gate"
        );
        assert_eq!(client.status().phase, ServicePhase::Unknown);
    }

    /// F5 x F7: the literal contract this fixes -- the trait doc used to say
    /// a hung probe "answers Stopped-shaped", which is exactly the phase
    /// `RecoverEndpoint` restarts from. An unreachable probe must not start
    /// anything: it does not know there is nothing already running.
    #[tokio::test]
    async fn endpoint_down_does_not_start_when_the_probe_fails() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        daemon.probe_fail.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();

        let starts = daemon.starts.load(Ordering::SeqCst);
        let _ = client.recover_endpoint().await;
        let status = client.probe().await.unwrap();
        assert_eq!(status.phase, ServicePhase::Unknown);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), starts);
    }

    #[tokio::test]
    async fn session_end_probe_publishes_unknown_without_starting_the_daemon() {
        let daemon = FakeDaemon::new(true, false, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        assert_eq!(client.status().phase, ServicePhase::DaemonStopped);
        daemon.session_ending.store(true, Ordering::SeqCst);

        let error = client.recover_endpoint().await.err().unwrap();
        assert_eq!(error.kind, Some(CoreErrorKind::BackendUnavailable));
        assert_eq!(client.status().phase, ServicePhase::Unknown);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), 0);
    }

    /// F6: every adapter call the actor makes is bounded, `install` included.
    /// Pre-fix there was no timeout anywhere in this file, so a wedged
    /// `install` would hang `ensure_ready` -- and with it the actor's single
    /// serialized mailbox -- forever. `spawn_with_bounds` injects a short
    /// bound so the assertion is reached by the actor's own timer, not the
    /// test's wall clock.
    #[tokio::test]
    async fn ensure_ready_times_out_a_hung_install_and_the_actor_stays_responsive() {
        let daemon = FakeDaemon::new(false, false, "3.0.0");
        daemon.hang_install.store(true, Ordering::SeqCst);
        let client = ServiceClient::spawn_with_bounds(
            daemon.clone(),
            daemon.clone(),
            2,
            std::time::Duration::from_millis(50),
        )
        .await
        .unwrap();

        let outcome =
            tokio::time::timeout(std::time::Duration::from_secs(5), client.ensure_ready())
                .await
                .expect("a bounded adapter call must not hang the actor");
        let Err(error) = outcome else {
            panic!("a wedged install must not hand out a ready endpoint");
        };
        assert!(
            error.message.contains("timed out"),
            "got: {}",
            error.message
        );

        // The mailbox is still alive and answering after the bounded call
        // gave up.
        let status = client.probe().await.unwrap();
        assert_eq!(status.phase, ServicePhase::NotInstalled);
    }

    /// F7: `RecoverEndpoint` must only call `start_daemon` when the probed
    /// phase is `DaemonStopped`. Pre-fix the guard excluded only `Ready`, so
    /// an incompatible-but-running daemon fell through to a pointless
    /// restart of a daemon that was never stopped.
    #[tokio::test]
    async fn endpoint_down_does_not_restart_an_incompatible_running_daemon() {
        let daemon = FakeDaemon::new(true, true, "1.4.5");
        // Stub the startup auto-update so the daemon stays `Incompatible`
        // instead of being upgraded by `pre_start`.
        struct StubbornDaemon(Arc<FakeDaemon>);
        #[async_trait::async_trait]
        impl ServiceProcessControl for StubbornDaemon {
            async fn probe(
                &self,
            ) -> Result<String, nyanpasu_contracts::service::ServiceCommandError> {
                self.0.probe().await
            }
            async fn install(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.install().await
            }
            async fn uninstall(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.uninstall().await
            }
            async fn start_daemon(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.start_daemon().await
            }
            async fn stop_daemon(
                &self,
            ) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                self.0.stop_daemon().await
            }
            async fn update(&self) -> Result<(), nyanpasu_contracts::service::ServiceCommandError> {
                Ok(()) // succeeds without changing anything
            }
        }

        impl crate::actor_v2::service_actor::ServiceEndpointFactory for StubbornDaemon {
            fn endpoint(&self) -> EndpointHandle {
                self.0.endpoint()
            }
        }
        let client = {
            let process_control = Arc::new(StubbornDaemon(daemon.clone()));
            ServiceClient::spawn(process_control.clone(), process_control, 2)
        }
        .await
        .unwrap();
        assert_eq!(client.status().phase, ServicePhase::Incompatible);

        let starts = daemon.starts.load(Ordering::SeqCst);
        let _ = client.recover_endpoint().await;
        let status = client.probe().await.unwrap();
        assert_eq!(status.phase, ServicePhase::Incompatible);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), starts);
    }

    /// The `ServiceClient` twin of `CoreClient`'s F3 fix: a caller bound has
    /// to outlast the sum of every internal leg its message can honestly
    /// take, not one fixed number shared by all of them. Pre-fix,
    /// `call_timeout` was a single `command_timeout + 30s` used for every
    /// message; `EnsureReady`'s own worst case is six sequential bounded legs
    /// (`converge`'s three probes plus its conditional install and start,
    /// plus `ensure_ready`'s recovery probe on failure -- see
    /// `ensure_ready_budget`'s doc), and `Uninstall`'s is five. A timing test
    /// cannot discriminate this at safe-for-CI durations: shrinking
    /// `command_timeout` shrinks every leg together, so the fixed 30s slack
    /// swamps the gap at any tiny bound and the pre-fix code would pass a
    /// 50ms timing test regardless. The arithmetic itself is what has to be
    /// tested, at both a tiny bound and the production one. This test does
    /// not compile against the pre-fix module, which has no per-message
    /// `*_budget` functions at all -- only a single `call_timeout` field.
    #[test]
    fn every_message_budget_outlasts_its_own_worst_case_leg_sum() {
        for command_timeout in [
            std::time::Duration::from_millis(50),
            DEFAULT_SERVICE_COMMAND_TIMEOUT,
        ] {
            let one_leg = command_timeout;
            let two_legs = command_timeout * 2;
            let five_legs = command_timeout * 5;
            let six_legs = command_timeout * 6;

            assert!(
                probe_budget(command_timeout) > one_leg,
                "probe_budget must outlast {one_leg:?} at command_timeout={command_timeout:?}"
            );
            assert!(
                command_and_probe_budget(command_timeout) > two_legs,
                "command_and_probe_budget must outlast {two_legs:?} at command_timeout={command_timeout:?}"
            );
            assert!(
                uninstall_budget(command_timeout) > five_legs,
                "uninstall_budget must outlast {five_legs:?} at command_timeout={command_timeout:?}"
            );
            assert!(
                ensure_ready_budget(command_timeout) > six_legs,
                "ensure_ready_budget must outlast {six_legs:?} at command_timeout={command_timeout:?}"
            );
        }

        // The exact numbers this fixes: at the production 100s
        // `command_timeout`, the old fixed `command_timeout + 30s` (130s)
        // caller bound was far short of `EnsureReady`'s ~600s worst case (and
        // `Uninstall`'s ~400s), so a caller received a non-retryable
        // `Internal` while the actor kept going with elevated install/stop/
        // uninstall side effects still in flight.
        let old_fixed_budget = DEFAULT_SERVICE_COMMAND_TIMEOUT + std::time::Duration::from_secs(30);
        let ensure_ready_worst_case = DEFAULT_SERVICE_COMMAND_TIMEOUT * 6;
        let uninstall_worst_case = DEFAULT_SERVICE_COMMAND_TIMEOUT * 5;
        assert!(ensure_ready_worst_case > old_fixed_budget);
        assert!(uninstall_worst_case > old_fixed_budget);
        assert!(ensure_ready_budget(DEFAULT_SERVICE_COMMAND_TIMEOUT) > ensure_ready_worst_case);
        assert!(uninstall_budget(DEFAULT_SERVICE_COMMAND_TIMEOUT) > uninstall_worst_case);
    }
    /// The health check probes only while it is on, publishes only what
    /// changed, and never converges the daemon it finds stopped.
    #[tokio::test]
    async fn the_health_check_probes_while_on_and_publishes_only_changes() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        let mut status = client.subscribe();
        status.mark_unchanged();
        // Rounds start at 1, so round 1 is the one turning the check on arms.
        let check = |client: &ServiceClient| {
            client
                .actor
                .cast(ServiceActorMessage::HealthCheck { round: 1 })
                .unwrap();
        };

        let before = probes(&daemon);
        check(&client);
        assert!(client.command_settled().await.unwrap());
        assert_eq!(probes(&daemon), before, "off: a stray tick probes nothing");

        client.set_health_check(true);
        check(&client);
        assert!(client.command_settled().await.unwrap());
        assert_eq!(probes(&daemon), before + 1);
        assert!(
            !status.has_changed().unwrap(),
            "a steady daemon is not republished"
        );

        daemon.state.lock().unwrap().1 = false;
        check(&client);
        assert!(client.command_settled().await.unwrap());
        assert!(status.has_changed().unwrap());
        assert_eq!(
            status.borrow_and_update().phase,
            ServicePhase::DaemonStopped
        );
        assert_eq!(daemon.starts.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.installs.load(Ordering::SeqCst), 0);

        // A probe that keeps failing is not republished either.
        daemon.probe_fail.store(true, Ordering::SeqCst);
        check(&client);
        assert!(client.command_settled().await.unwrap());
        assert_eq!(status.borrow_and_update().phase, ServicePhase::Unknown);
        check(&client);
        assert!(client.command_settled().await.unwrap());
        assert!(!status.has_changed().unwrap());

        client.set_health_check(false);
        let before = probes(&daemon);
        check(&client);
        assert!(client.command_settled().await.unwrap());
        assert_eq!(probes(&daemon), before);
    }

    /// A new ready generation needs a settled not-ready in between: a probe
    /// that failed proves no restart, a daemon seen stopped does.
    #[tokio::test]
    async fn only_a_settled_restart_makes_a_new_ready_generation() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        let first = client.status();
        assert_eq!(first.phase, ServicePhase::Ready);

        daemon.probe_fail.store(true, Ordering::SeqCst);
        assert_eq!(client.probe().await.unwrap().phase, ServicePhase::Unknown);
        daemon.probe_fail.store(false, Ordering::SeqCst);
        let after_failure = client.probe().await.unwrap();
        assert_eq!(after_failure.phase, ServicePhase::Ready);
        assert_eq!(after_failure.ready_generation, first.ready_generation);

        daemon.state.lock().unwrap().1 = false;
        assert!(!client.probe().await.unwrap().settled_ready);
        daemon.state.lock().unwrap().1 = true;
        let restarted = client.probe().await.unwrap();
        assert!(restarted.settled_ready);
        assert_eq!(restarted.ready_generation, first.ready_generation + 1);
    }

    /// Only the OS reporting the daemon not running releases a Service owner
    /// that stopped answering.
    #[tokio::test]
    async fn daemon_not_running_answers_from_the_os_state() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn(daemon.clone(), daemon.clone(), 2)
            .await
            .unwrap();
        assert!(!client.daemon_not_running().await.unwrap());

        daemon.state.lock().unwrap().1 = false;
        assert!(client.daemon_not_running().await.unwrap());

        *daemon.state.lock().unwrap() = (false, false, String::new());
        assert!(client.daemon_not_running().await.unwrap());
    }

    #[tokio::test]
    async fn absent_host_never_probes_os_and_refuses_all_mutations() {
        let daemon = FakeDaemon::new(true, true, "3.0.0");
        let client = ServiceClient::spawn_with_management(
            daemon.clone(),
            daemon.clone(),
            2,
            ServiceHostManagement::Absent,
        )
        .await
        .unwrap();

        assert_eq!(client.status().phase, ServicePhase::NotInstalled);
        assert_eq!(
            client.probe().await.unwrap().phase,
            ServicePhase::NotInstalled
        );
        assert!(client.daemon_not_running().await.unwrap());
        assert!(!client.ensure_ready().await.err().expect("absent").retryable);
        assert!(client.adopt_if_ready().await.is_err());
        assert!(
            !client
                .recover_endpoint()
                .await
                .err()
                .expect("absent")
                .retryable
        );
        assert!(!client.install().await.unwrap_err().retryable);
        assert!(!client.update().await.unwrap_err().retryable);
        assert!(!client.uninstall().await.unwrap_err().retryable);
        assert!(!client.start_daemon().await.unwrap_err().retryable);
        assert!(!client.stop_daemon().await.unwrap_err().retryable);

        assert!(
            daemon.calls.lock().unwrap().is_empty(),
            "absent service host must not invoke process_control"
        );
        assert_eq!(daemon.installs.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn externally_managed_host_adopts_ready_daemon_without_mutating() {
        // An incompatible daemon at startup is observed, never auto-updated.
        let daemon = FakeDaemon::new(true, true, "1.0.0");
        let client = ServiceClient::spawn_with_management(
            daemon.clone(),
            daemon.clone(),
            2,
            ServiceHostManagement::ExternallyManaged,
        )
        .await
        .unwrap();
        assert_eq!(client.status().phase, ServicePhase::Incompatible);
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 0);
        assert!(
            !client
                .ensure_ready()
                .await
                .err()
                .expect("incompatible")
                .retryable
        );

        // Once the external supervisor upgrades the daemon, ensure_ready and
        // adopt_if_ready both return its endpoint, while all mutations remain refused.
        daemon.state.lock().unwrap().2 = "3.0.0".into();
        assert!(client.ensure_ready().await.is_ok());
        assert!(client.adopt_if_ready().await.is_ok());
        assert!(!client.install().await.unwrap_err().retryable);
        assert!(!client.update().await.unwrap_err().retryable);
        assert!(!client.uninstall().await.unwrap_err().retryable);
        assert!(!client.start_daemon().await.unwrap_err().retryable);
        assert!(!client.stop_daemon().await.unwrap_err().retryable);

        // If the external daemon stops, neither ensure_ready nor recover_endpoint starts it.
        daemon.state.lock().unwrap().1 = false;
        assert!(
            !client
                .ensure_ready()
                .await
                .err()
                .expect("externally managed")
                .retryable
        );
        assert!(
            !client
                .recover_endpoint()
                .await
                .err()
                .expect("externally managed")
                .retryable
        );
        assert_eq!(daemon.installs.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.starts.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.updates.load(Ordering::SeqCst), 0);
        assert_eq!(daemon.uninstalls.load(Ordering::SeqCst), 0);
    }
}
