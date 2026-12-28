//! The scheduled sync cycle, registered as a job.
//!
//! A cycle appears in the existing jobs UI with its run history and logs, and
//! the jobs subsystem's no-overlap rule turns a scheduled cycle that meets a
//! manual one into a skip instead of two concurrent cycles.

use nyanpasu_contracts::sync::SyncSettings;
use nyanpasu_jobs::{Job, JobDefinition, JobError, JobsClient, Schedule};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

use super::client::SyncClient;

/// The one job every device registers.
pub const JOB_KEY: &str = "sync.config";
const SCOPE: &str = "sync";

#[derive(Default, serde::Serialize, serde::Deserialize)]
struct CycleInput {}

#[derive(serde::Serialize)]
struct CycleSummary {
    outcome: Option<nyanpasu_runtime_values::sync::SyncOutcome>,
    pushed: u32,
    pulled: u32,
    merged: u32,
}

/// Registers the interval cycle from the committed settings.
#[derive(Clone)]
pub struct SyncJobs {
    client: JobsClient,
}

impl SyncJobs {
    #[must_use]
    pub fn new(client: JobsClient) -> Self {
        Self { client }
    }

    pub(crate) async fn follow(
        self,
        mut settings: watch::Receiver<SyncSettings>,
        sync: SyncClient,
        shutdown: CancellationToken,
    ) {
        for revision in 1.. {
            let current = settings.borrow_and_update().clone();
            if let Err(error) = self.reconcile(&current, revision, sync.clone()).await {
                tracing::warn!("the sync schedule could not be registered: {error}");
            }
            tokio::select! {
                () = shutdown.cancelled() => break,
                changed = settings.changed() => {
                    if changed.is_err() {
                        break;
                    }
                }
            }
        }
    }

    /// Replaces the registered job with one whose schedule follows `settings`.
    ///
    /// `interval_minutes == 0` registers a manual job, as for remote profiles.
    async fn reconcile(
        &self,
        settings: &SyncSettings,
        revision: u64,
        sync: SyncClient,
    ) -> Result<(), nyanpasu_jobs::Error> {
        let mut definition = JobDefinition::manual(JOB_KEY);
        definition.scope = SCOPE.into();
        definition.name = "Configuration sync".into();
        if settings.enabled && settings.interval_minutes > 0 {
            definition.schedule = Schedule::Interval {
                every_ms: settings.interval_minutes.saturating_mul(60_000),
            };
        }
        let job = Job::new(
            definition,
            CycleInput::default(),
            move |_context, _input| {
                let sync_client = sync.clone();
                async move {
                    match sync_client.sync_scheduled().await {
                        Ok(report) => Ok(CycleSummary {
                            outcome: report.outcome,
                            pushed: report.pushed,
                            pulled: report.pulled,
                            merged: report.merged,
                        }),
                        Err(failure) => Err(JobError::new("sync_failed", failure.to_string())),
                    }
                }
            },
        )?;
        self.client.reconcile(SCOPE, revision, vec![job]).await
    }

    /// Runs the registered cycle now, as a manual trigger through the jobs UI.
    ///
    /// # Errors
    ///
    /// [`nyanpasu_jobs::Error`] when the job is not registered.
    pub async fn trigger(&self) -> Result<(), nyanpasu_jobs::Error> {
        self.client.run_now(JOB_KEY).await.map(drop)
    }
}
