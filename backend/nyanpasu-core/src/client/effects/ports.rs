//! Effect dispatch, commit notifications and the capabilities consumed by the effects executor.
//!
//! The facade holds a single dispatch dependency and the
//! fan-out to actor clients and adapters stays inside the executor. There is no
//! lookup API here, so this is not a service locator.

use nyanpasu_config::{application::LoggingLevel, runtime::executor::ResolvedPortBindings};
use nyanpasu_runtime_values::configuration::EffectFailureCode;
use snafu::Snafu;

#[cfg(any(test, feature = "test-support"))]
use super::status::EffectHealth;
use super::{
    plan::ApplicationEffectPlan,
    status::{EffectRevision, EffectStatus},
};

/// Why the running logger could not be reconfigured.
#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum LoggerError {
    #[snafu(display("the logger reload thread has stopped"))]
    ReloadThreadStopped,
}

impl LoggerError {
    pub fn code(&self) -> EffectFailureCode {
        EffectFailureCode::LoggerRefreshFailed
    }
}

/// How the log file is split and how many of its files are kept. The two
/// limits change together because the file writer is rebuilt from both.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LogRotation {
    pub max_files: usize,
    /// Split the current file once it exceeds this many MiB.
    pub max_file_size: u64,
}

/// Reconfigures the running logger.
///
/// The two `Option`s are the shape the underlying reload signal already has:
/// `None` means "leave this half alone". The plan always carries both, but the
/// port keeps the signal's own vocabulary so the adapter stays a pass-through.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
pub trait LoggerRefresher: Send + Sync + 'static {
    fn refresh(
        &self,
        level: Option<LoggingLevel>,
        rotation: Option<LogRotation>,
    ) -> Result<(), LoggerError>;
}

#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
#[async_trait::async_trait]
pub trait ApplicationEffectsPort: Send + Sync + 'static {
    /// Applies the plan in its own order and reports one status per effect.
    ///
    /// Infallible by design: the configuration is already committed, so a
    /// failure has to surface as health rather than as an error that would
    /// suggest nothing was written. Each owner compares `revision` against what
    /// it last applied and reports `Superseded` for anything older.
    async fn apply(
        &self,
        revision: EffectRevision,
        plan: ApplicationEffectPlan,
    ) -> Vec<EffectStatus>;
}

/// Executes only presentation items, in plan order, with one status per item.
///
/// The application executor delegates each item at its original position among
/// shared effects. Failures are reported as health because configuration is
/// already committed; the supplied revision is preserved in every result.
#[cfg_attr(any(test, feature = "test-support"), mockall::automock)]
#[async_trait::async_trait]
pub trait PresentationEffectsPort: Send + Sync + 'static {
    /// `plan` contains only locale, hotkey, widget, widget-logo and tray effects.
    async fn apply(
        &self,
        revision: EffectRevision,
        plan: ApplicationEffectPlan,
    ) -> Vec<EffectStatus>;
}

/// Accepts every plan and changes nothing. The composition root now assembles
/// a real executor, so this is only for tests that care about the pipeline
/// rather than about any particular effect.
#[cfg(any(test, feature = "test-support"))]
#[derive(Debug, Default)]
pub struct NoopApplicationEffects;

#[cfg(any(test, feature = "test-support"))]
#[async_trait::async_trait]
impl ApplicationEffectsPort for NoopApplicationEffects {
    async fn apply(
        &self,
        revision: EffectRevision,
        plan: ApplicationEffectPlan,
    ) -> Vec<EffectStatus> {
        plan.effects()
            .iter()
            .map(|effect| EffectStatus {
                kind: effect.kind(),
                desired_revision: revision,
                applied_revision: revision,
                health: EffectHealth::Healthy,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::effects::plan::ApplicationEffectInputs;
    use nyanpasu_config::{application::NyanpasuAppConfig, clash::config::ClashConfig};

    #[tokio::test]
    async fn noop_port_reports_healthy_for_every_effect() {
        let inputs = ApplicationEffectInputs::project(
            &NyanpasuAppConfig::default(),
            &ClashConfig::default(),
            None,
        );
        let plan = ApplicationEffectPlan::full(&inputs);
        let revision = EffectRevision::new(3);

        let statuses = NoopApplicationEffects.apply(revision, plan.clone()).await;

        assert_eq!(statuses.len(), plan.effects().len());
        for (status, effect) in statuses.iter().zip(plan.effects()) {
            assert_eq!(status.kind, effect.kind());
            assert_eq!(status.desired_revision, revision);
            assert_eq!(status.applied_revision, revision);
            assert_eq!(status.health, EffectHealth::Healthy);
        }
    }
}

/// Post-commit notification only: never a source-transaction vote.
///
/// One method per slice of [`ApplicationEffectInputs`], and each slice has
/// exactly one sender: the serial owner of that domain. Nobody reads or
/// forwards a sibling's slice; the effects owner combines them.
///
/// [`ApplicationEffectInputs`]: super::plan::ApplicationEffectInputs
pub trait CommitNotifications: Send + Sync + 'static {
    /// The application owner, once its commit has settled. `requested` names
    /// the owners the request asked for even when their inputs did not move.
    fn application_committed(
        &self,
        attribution: crate::state::mutation::ports::Attribution,
        fields: super::plan::ApplicationEffectFields,
        requested: Vec<nyanpasu_runtime_values::configuration::EffectKind>,
    );

    /// The clash config owner, once its commit has settled.
    fn clash_committed(
        &self,
        attribution: crate::state::mutation::ports::Attribution,
        fields: super::plan::ClashEffectFields,
    );

    /// The profiles owner. No effect reads the profiles, so a commit only asks
    /// the tray for a partial refresh. `files` names the profiles whose file
    /// content the commit may have changed or removed.
    fn profiles_committed(
        &self,
        attribution: crate::state::mutation::ports::Attribution,
        files: Vec<nyanpasu_config::profile::ProfileId>,
    );

    /// The Runtime, after a mutation's Confirm or Cancel, a lifecycle command
    /// or a recovery: the ports the core is bound to now. `refresh` asks the
    /// tray for a partial refresh even when nothing it reads moved.
    fn runtime_bound(&self, ports: Option<ResolvedPortBindings>, refresh: bool);

    /// Hands every owner its complete desired value and rebuilds the tray.
    /// StartupReconcile sends it once (T10 §1.9), with the ports it bound.
    fn publish_full(&self, ports: Option<ResolvedPortBindings>);
}

/// Tells both receivers about every commit, the first one first.
impl<A: CommitNotifications, B: CommitNotifications> CommitNotifications for (A, B) {
    fn application_committed(
        &self,
        attribution: crate::state::mutation::ports::Attribution,
        fields: super::plan::ApplicationEffectFields,
        requested: Vec<nyanpasu_runtime_values::configuration::EffectKind>,
    ) {
        self.0
            .application_committed(attribution, fields.clone(), requested.clone());
        self.1.application_committed(attribution, fields, requested);
    }

    fn clash_committed(
        &self,
        attribution: crate::state::mutation::ports::Attribution,
        fields: super::plan::ClashEffectFields,
    ) {
        self.0.clash_committed(attribution, fields.clone());
        self.1.clash_committed(attribution, fields);
    }

    fn profiles_committed(
        &self,
        attribution: crate::state::mutation::ports::Attribution,
        files: Vec<nyanpasu_config::profile::ProfileId>,
    ) {
        self.0.profiles_committed(attribution, files.clone());
        self.1.profiles_committed(attribution, files);
    }

    fn runtime_bound(&self, ports: Option<ResolvedPortBindings>, refresh: bool) {
        self.0.runtime_bound(ports.clone(), refresh);
        self.1.runtime_bound(ports, refresh);
    }

    fn publish_full(&self, ports: Option<ResolvedPortBindings>) {
        self.0.publish_full(ports.clone());
        self.1.publish_full(ports);
    }
}

#[cfg(any(test, feature = "test-support"))]
pub(crate) struct NoopCommitNotifications;
#[cfg(any(test, feature = "test-support"))]
impl CommitNotifications for NoopCommitNotifications {
    fn application_committed(
        &self,
        _: crate::state::mutation::ports::Attribution,
        _: super::plan::ApplicationEffectFields,
        _: Vec<nyanpasu_runtime_values::configuration::EffectKind>,
    ) {
    }

    fn clash_committed(
        &self,
        _: crate::state::mutation::ports::Attribution,
        _: super::plan::ClashEffectFields,
    ) {
    }

    fn profiles_committed(
        &self,
        _: crate::state::mutation::ports::Attribution,
        _: Vec<nyanpasu_config::profile::ProfileId>,
    ) {
    }

    fn runtime_bound(&self, _: Option<ResolvedPortBindings>, _: bool) {}

    fn publish_full(&self, _: Option<ResolvedPortBindings>) {}
}
