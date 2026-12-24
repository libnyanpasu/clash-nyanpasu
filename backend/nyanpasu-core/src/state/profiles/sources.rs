//! Receipts for background profile sources (T10 §3). Tauri-free.
//!
//! ProfilesActor keeps the latest result per profile and publishes the whole
//! set through the injected watch sender; readers never reach actor state.

use std::sync::Arc;

use indexmap::IndexMap;
use nyanpasu_config::profile::{ProfileId, Profiles};
use nyanpasu_runtime_values::configuration::{SourceOrigin, SourceOutcome, SourceStatus};
use tokio::sync::watch;

/// Domain observer invoked after the committed receipt has been recorded.
pub trait SourceObserver: Send + Sync + 'static {
    /// Report only the attempt that actually reached this ledger.
    fn receipt(&self, profile: &ProfileId, origin: SourceOrigin, outcome: &SourceOutcome);
    /// Drop streaks for a profile that no longer exists.
    fn removed(&self, profile: &ProfileId);
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SourcesSnapshot {
    pub event_seq: u64,
    pub entries: Vec<SourceStatus>,
}

/// The actor-owned ledger behind [`SourcesSnapshot`]. It only holds entries
/// for profiles that exist, so a deleted profile leaves no row behind.
pub(super) struct SourceLedger {
    observer: Option<Arc<dyn SourceObserver>>,
    entries: IndexMap<ProfileId, SourceStatus>,
    event_seq: u64,
    publish: watch::Sender<SourcesSnapshot>,
}

impl SourceLedger {
    pub(super) fn new(
        publish: watch::Sender<SourcesSnapshot>,
        observer: Option<Arc<dyn SourceObserver>>,
    ) -> Self {
        Self {
            entries: IndexMap::new(),
            event_seq: 0,
            observer,
            publish,
        }
    }

    pub(super) fn record(
        &mut self,
        profiles: &Profiles,
        profile: &ProfileId,
        origin: SourceOrigin,
        outcome: SourceOutcome,
    ) {
        let Some(item) = profiles.items.get(profile) else {
            return;
        };
        self.entries.insert(
            profile.clone(),
            SourceStatus {
                profile: profile.clone(),
                name: item.metadata.name.clone(),
                origin,
                health: outcome.health(),
                outcome,
                at: jiff::Timestamp::now().as_millisecond(),
            },
        );
        self.publish();
        if let Some(observer) = &self.observer {
            let row = &self.entries[profile];
            observer.receipt(profile, row.origin, &row.outcome);
        }
    }

    /// Every deferred profile file was completed: the rows that waited on
    /// one are healthy again.
    pub(super) fn complete_deferred(&mut self) {
        let mut changed = false;
        for status in self.entries.values_mut() {
            if let SourceOutcome::Committed { deferred, .. } = &mut status.outcome
                && deferred.take().is_some()
            {
                status.health = status.outcome.health();
                changed = true;
            }
        }
        if changed {
            self.publish();
        }
    }

    /// Drops the entries of deleted profiles and follows renames.
    pub(super) fn reconcile(&mut self, profiles: &Profiles) {
        let mut changed = false;
        self.entries
            .retain(|uid, status| match profiles.items.get(uid) {
                None => {
                    if let Some(observer) = &self.observer {
                        observer.removed(uid)
                    }
                    changed = true;
                    false
                }
                Some(item) => {
                    if status.name != item.metadata.name {
                        status.name = item.metadata.name.clone();
                        changed = true;
                    }
                    true
                }
            });
        if changed {
            self.publish();
        }
    }

    fn publish(&mut self) {
        self.event_seq += 1;
        self.publish.send_replace(SourcesSnapshot {
            event_seq: self.event_seq,
            entries: self.entries.values().cloned().collect(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_profile_transform::test_support::file_config;
    use nyanpasu_runtime_values::configuration::ConvergenceHealth;

    fn profiles(uids: &[&str]) -> Profiles {
        let mut profiles = Profiles::default();
        for uid in uids {
            profiles.append_item(file_config(uid, &format!("{uid}.yaml"), &[]));
        }
        profiles
    }

    fn failed() -> SourceOutcome {
        SourceOutcome::Failed {
            message: "download failed".into(),
            candidate_snapshot_id: None,
        }
    }

    #[test]
    fn health_marks_failed_and_rejected_as_blocked() {
        assert_eq!(
            SourceOutcome::Committed {
                operation_id: None,
                deferred: None,
            }
            .health(),
            ConvergenceHealth::Healthy
        );
        assert_eq!(
            SourceOutcome::Superseded {
                reason: "changed".into()
            }
            .health(),
            ConvergenceHealth::Healthy
        );
        assert_eq!(failed().health(), ConvergenceHealth::Blocked);
        assert_eq!(
            SourceOutcome::Rejected {
                code: SourceOutcome::SUBSCRIPTION_REJECTED.into(),
                message: "refused".into(),
                candidate_snapshot_id: None,
            }
            .health(),
            ConvergenceHealth::Blocked
        );
    }

    #[test]
    fn observer_sees_each_committed_attempt_once_before_deletion() {
        struct Observer(tokio::sync::mpsc::UnboundedSender<Option<SourceOrigin>>);
        impl SourceObserver for Observer {
            fn receipt(&self, _: &ProfileId, origin: SourceOrigin, _: &SourceOutcome) {
                self.0.send(Some(origin)).unwrap();
            }
            fn removed(&self, _: &ProfileId) {
                self.0.send(None).unwrap();
            }
        }
        let (sink, mut reports) = tokio::sync::mpsc::unbounded_channel();
        let (tx, _) = watch::channel(SourcesSnapshot::default());
        let mut ledger = SourceLedger::new(tx, Some(Arc::new(Observer(sink))));
        let profiles = profiles(&["a"]);
        let uid = ProfileId("a".into());
        for _ in 0..2 {
            ledger.record(&profiles, &uid, SourceOrigin::ScheduledRefresh, failed());
        }
        let empty = Profiles::default();
        ledger.reconcile(&empty);
        ledger.record(&empty, &uid, SourceOrigin::ScheduledRefresh, failed());
        assert_eq!(
            reports.try_recv().unwrap(),
            Some(SourceOrigin::ScheduledRefresh)
        );
        assert_eq!(
            reports.try_recv().unwrap(),
            Some(SourceOrigin::ScheduledRefresh)
        );
        assert_eq!(reports.try_recv().unwrap(), None);
        assert!(reports.try_recv().is_err());
    }

    #[test]
    fn ledger_keeps_the_latest_result_per_profile_and_advances_its_sequence() {
        let (tx, rx) = watch::channel(SourcesSnapshot::default());
        let mut ledger = SourceLedger::new(tx, None);
        let profiles = profiles(&["r1", "r2"]);
        let r1 = ProfileId("r1".into());

        ledger.record(&profiles, &r1, SourceOrigin::ScheduledRefresh, failed());
        ledger.record(
            &profiles,
            &ProfileId("r2".into()),
            SourceOrigin::ManualRefresh,
            failed(),
        );
        ledger.record(
            &profiles,
            &r1,
            SourceOrigin::ManualRefresh,
            SourceOutcome::Committed {
                operation_id: Some("op".into()),
                deferred: None,
            },
        );

        let snapshot = rx.borrow().clone();
        assert_eq!(snapshot.event_seq, 3);
        assert_eq!(snapshot.entries.len(), 2);
        assert_eq!(snapshot.entries[0].profile, r1);
        assert_eq!(snapshot.entries[0].origin, SourceOrigin::ManualRefresh);
        assert_eq!(snapshot.entries[0].health, ConvergenceHealth::Healthy);
        assert_eq!(snapshot.entries[0].name, "r1");
    }

    #[test]
    fn ledger_ignores_unknown_profiles_and_prunes_deleted_ones() {
        let (tx, rx) = watch::channel(SourcesSnapshot::default());
        let mut ledger = SourceLedger::new(tx, None);
        let before = profiles(&["r1", "r2"]);

        ledger.record(
            &before,
            &ProfileId("ghost".into()),
            SourceOrigin::ExternalFile,
            failed(),
        );
        assert_eq!(rx.borrow().event_seq, 0, "a missing profile gets no row");

        ledger.record(
            &before,
            &ProfileId("r1".into()),
            SourceOrigin::ScheduledRefresh,
            failed(),
        );
        ledger.record(
            &before,
            &ProfileId("r2".into()),
            SourceOrigin::ScheduledRefresh,
            failed(),
        );
        ledger.reconcile(&before);
        assert_eq!(
            rx.borrow().event_seq,
            2,
            "an unchanged set is not republished"
        );

        let mut after = profiles(&["r2", "cfg"]);
        after
            .items
            .get_mut(&ProfileId("r2".into()))
            .unwrap()
            .metadata
            .name = "Renamed".into();
        ledger.reconcile(&after);
        let snapshot = rx.borrow().clone();
        assert_eq!(snapshot.event_seq, 3);
        assert_eq!(snapshot.entries.len(), 1);
        assert_eq!(snapshot.entries[0].profile, ProfileId("r2".into()));
        assert_eq!(snapshot.entries[0].name, "Renamed");
    }
}
