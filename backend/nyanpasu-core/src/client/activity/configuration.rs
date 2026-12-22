//! Subscription streaks and effect failures survive clearing their history.
//! Domain messages are reduced to fixed classifications before entering the log.

use std::collections::HashMap;

use nyanpasu_config::profile::ProfileId;
use nyanpasu_runtime_values::{
    activity::{
        ActivityAction as Action, ActivityChange, ActivityMessage as Text,
        ActivitySource as Source, HistoryId, HistoryItem, NoticeKey as Key, OccurrenceId, Severity,
        UnixMs,
    },
    configuration::{
        ConvergenceHealth, EffectFailureCode, EffectKind, SourceOrigin, SourceOutcome,
    },
};

use super::{ActivityReporter, Fact, NoticeFact, actor::Observation, model::Log};
use crate::{
    client::effects::{actor::EffectsSnapshot, status::EffectHealth},
    state::profiles::sources::SourceObserver,
};

pub(super) enum Input {
    Failure(ProfileId),
    Success {
        profile: ProfileId,
        day: Option<String>,
    },
    Removed(ProfileId),
    Effects(Vec<(EffectKind, u64, ConvergenceHealth, u8)>),
}

impl SourceObserver for ActivityReporter {
    fn receipt(&self, profile: &ProfileId, origin: SourceOrigin, outcome: &SourceOutcome) {
        let scheduled = origin == SourceOrigin::ScheduledRefresh;
        let input = match outcome {
            SourceOutcome::Committed { .. } => Input::Success {
                profile: profile.clone(),
                day: scheduled.then(|| jiff::ZonedDateTime::now().date().to_string()),
            },
            SourceOutcome::Failed { .. } | SourceOutcome::Rejected { .. } if scheduled => {
                Input::Failure(profile.clone())
            }
            _ => return,
        };
        self.report(Observation::Configuration(input));
    }

    fn removed(&self, profile: &ProfileId) {
        self.report(Observation::Configuration(Input::Removed(profile.clone())));
    }
}

impl ActivityReporter {
    pub(crate) fn effects(&self, snapshot: &EffectsSnapshot) {
        let effects = snapshot
            .effects
            .iter()
            .filter(|entry| !lacks_feature(&entry.status.health))
            .map(|entry| {
                (
                    entry.status.kind,
                    entry.status.desired_revision.get(),
                    entry.health,
                    entry.automatic_remaining,
                )
            })
            .collect();
        self.send(
            snapshot.event_seq,
            Observation::Configuration(Input::Effects(effects)),
        );
    }

    pub(crate) fn guard_write(&self, succeeded: bool) {
        let key = Key::ProxyGuardWrite;
        let fact = if succeeded {
            Fact::Resolve {
                key,
                recovered: Some(Text::GuardRecovered),
            }
        } else {
            Fact::Active(NoticeFact::new(
                key,
                Source::Effect,
                Severity::Error,
                Text::GuardWriteFailed,
                vec![Action::Settings],
            ))
        };
        self.report(Observation::Facts(vec![fact]));
    }

    pub(crate) fn guard_disabled(&self) {
        self.report(Observation::Facts(vec![Fact::Resolve {
            key: Key::ProxyGuardWrite,
            recovered: None,
        }]));
    }

    pub(crate) fn network_applied(
        &self,
        explicit: bool,
        application: &nyanpasu_runtime_values::network_automation::NetworkAutomationApplication,
    ) {
        use nyanpasu_runtime_values::network_automation::{
            MechanismOutcomeKind, NetworkAutomationApplicationSummary,
        };
        let outcomes = NetworkAutomationApplicationSummary::from(application).outcomes;
        let failed = [
            outcomes.system_proxy,
            outcomes.tun,
            outcomes.transparent_proxy,
        ]
        .contains(&MechanismOutcomeKind::Failed);
        let severity = if failed {
            Severity::Warning
        } else {
            Severity::Info
        };
        self.report(Observation::Facts(vec![Fact::Archive(NoticeFact {
            silent: true,
            ..NoticeFact::new(
                Key::NetworkSwitch {
                    occurrence: OccurrenceId(nanoid::nanoid!()),
                },
                Source::Network,
                severity,
                Text::NetworkSwitched { explicit, outcomes },
                vec![],
            )
        })]));
    }
}

#[derive(Default)]
pub(super) struct Configuration {
    failures: HashMap<ProfileId, u32>,
    first: Option<(ProfileId, HistoryId)>,
    effects: HashMap<EffectKind, u64>,
}

impl Configuration {
    pub fn apply(&mut self, input: Input, log: &mut Log, now: UnixMs) {
        match input {
            Input::Failure(profile) => {
                let count = self.failures.entry(profile.clone()).or_default();
                *count = count.saturating_add(1);
                if *count == 1 && self.failures.len() == 1 {
                    log.apply(
                        Fact::Archive(NoticeFact {
                            silent: true,
                            ..failure(&profile, 1)
                        }),
                        now,
                    );
                    self.first = log.full.history.last().map(|row| (profile, row.id.clone()));
                } else {
                    if let Some((_, id)) = self.first.take() {
                        log.remove_first_failure(&id)
                    }
                    for (id, count) in &self.failures {
                        log.apply(Fact::Active(failure(id, *count)), now);
                    }
                }
            }
            Input::Success { profile, day } => {
                self.failures.remove(&profile);
                if self.first.as_ref().is_some_and(|(id, _)| id == &profile) {
                    self.first = None
                }
                log.apply(
                    Fact::Resolve {
                        key: Key::ProfileRefresh { profile },
                        recovered: Some(Text::Refreshed { count: 1 }),
                    },
                    now,
                );
                if let Some(day) = day {
                    log.daily_success(day, now)
                }
            }
            Input::Removed(profile) => {
                self.failures.remove(&profile);
                if self.first.as_ref().is_some_and(|(id, _)| id == &profile) {
                    self.first = None
                }
                log.apply(
                    Fact::Resolve {
                        key: Key::ProfileRefresh { profile },
                        recovered: None,
                    },
                    now,
                );
            }
            Input::Effects(effects) => {
                for (effect, revision, health, remaining) in effects {
                    let key = Key::Effect { effect };
                    if health == ConvergenceHealth::Healthy {
                        self.effects.remove(&effect);
                        log.apply(
                            Fact::Resolve {
                                key,
                                recovered: Some(Text::EffectApplied),
                            },
                            now,
                        );
                        continue;
                    }
                    if health != ConvergenceHealth::Blocked
                        && !(health == ConvergenceHealth::RetryScheduled && remaining == 0)
                    {
                        continue;
                    }
                    if self.effects.insert(effect, revision) == Some(revision) {
                        continue;
                    }
                    let mut fact = NoticeFact::new(
                        key,
                        Source::Effect,
                        Severity::Warning,
                        Text::EffectBlocked { effect },
                        vec![Action::Settings],
                    );
                    let change = if matches!(
                        effect,
                        EffectKind::SystemProxy
                            | EffectKind::TransparentProxy
                            | EffectKind::ProxyGuard
                    ) {
                        Fact::Active(fact)
                    } else {
                        fact.silent = true;
                        Fact::Archive(fact)
                    };
                    log.apply(change, now);
                }
            }
        }
    }
}

/// The host has no such feature at all, as on a phone or a headless server. Its settings are not
/// offered there, so nothing the user asked for failed.
fn lacks_feature(health: &EffectHealth) -> bool {
    matches!(
        health,
        EffectHealth::Unsupported {
            code: EffectFailureCode::AutoLaunchUnsupported
                | EffectFailureCode::PresentationUnsupported
                | EffectFailureCode::SystemProxyUnsupported
        }
    )
}

fn failure(profile: &ProfileId, count: u32) -> NoticeFact {
    NoticeFact {
        count,
        ..NoticeFact::new(
            Key::ProfileRefresh {
                profile: profile.clone(),
            },
            Source::Profile,
            Severity::Warning,
            Text::RefreshFailed,
            vec![Action::Profile {
                profile: profile.clone(),
            }],
        )
    }
}

impl Log {
    fn remove_first_failure(&mut self, id: &HistoryId) {
        if let Some(index) = self.full.history.iter().position(|row| row.id == *id) {
            self.full.history.remove(index);
            self.changes
                .push(ActivityChange::RemoveHistory { id: id.clone() });
        }
        if let Some(undo) = &mut self.undo {
            undo.rows.retain(|row| row.id != *id)
        }
    }

    fn daily_success(&mut self, day: String, now: UnixMs) {
        let key = Key::RefreshDay { day };
        if let Some(index) = self
            .full
            .history
            .iter()
            .position(|r| matches!(&r.item,HistoryItem::Notice{notice} if notice.key==key))
        {
            let mut value = self.full.history.remove(index);
            value.revision = self.next();
            value.archived_at = now;
            if let HistoryItem::Notice { notice } = &mut value.item {
                notice.count = notice.count.saturating_add(1);
                notice.message = Text::Refreshed {
                    count: notice.count,
                };
                notice.revision = value.revision;
                notice.updated_at = now;
            }
            self.full.history.push(value.clone());
            self.changes.push(ActivityChange::PutHistory { value });
        } else {
            self.apply(
                Fact::Archive(NoticeFact {
                    silent: true,
                    ..NoticeFact::new(
                        key,
                        Source::Profile,
                        Severity::Success,
                        Text::Refreshed { count: 1 },
                        vec![],
                    )
                }),
                now,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nyanpasu_runtime_values::activity::Epoch;

    #[test]
    fn concurrent_failures_promote_only_current_streaks_and_success_rolls_up() {
        let mut config = Configuration::default();
        let mut log = Log::new(Epoch("test".into()), true);
        let a = ProfileId("a".into());
        let b = ProfileId("b".into());
        let success = |profile| Input::Success {
            profile,
            day: Some("2026-12-21".into()),
        };
        config.apply(Input::Failure(a.clone()), &mut log, UnixMs(1));
        let old = log.full.history[0].id.clone();
        config.apply(success(a.clone()), &mut log, UnixMs(2));
        config.apply(Input::Failure(a.clone()), &mut log, UnixMs(3));
        assert!(log.full.notices.is_empty());
        config.apply(Input::Failure(b.clone()), &mut log, UnixMs(4));
        assert_eq!(log.full.notices.len(), 2);
        assert_eq!(log.full.history.len(), 2);
        assert_eq!(log.full.history[0].id, old);
        config.apply(Input::Removed(b), &mut log, UnixMs(5));
        config.apply(success(a), &mut log, UnixMs(6));
        assert!(log.full.notices.is_empty());
        assert!(log.full.history.iter().any(|row|matches!(&row.item,HistoryItem::Notice{notice} if notice.message==Text::Refreshed{count:2})));
    }

    #[test]
    fn a_feature_the_host_lacks_is_not_a_failure() {
        let unsupported = |code| lacks_feature(&EffectHealth::Unsupported { code });
        assert!(unsupported(EffectFailureCode::SystemProxyUnsupported));
        assert!(!unsupported(EffectFailureCode::PacUnsupported));
        assert!(!lacks_feature(&EffectHealth::Degraded {
            code: EffectFailureCode::SystemProxyApplyFailed,
            message: String::new(),
            retryable: true,
        }));
    }

    #[test]
    fn retry_budget_delays_proxy_failure_and_unrelated_effects_are_silent() {
        let mut config = Configuration::default();
        let mut log = Log::new(Epoch("test".into()), true);
        let mut report = |log: &mut Log, kind, health, remaining| {
            config.apply(
                Input::Effects(vec![(kind, 1, health, remaining)]),
                log,
                UnixMs(1),
            )
        };
        report(
            &mut log,
            EffectKind::SystemProxy,
            ConvergenceHealth::RetryScheduled,
            1,
        );
        assert!(log.commit().is_none());
        report(
            &mut log,
            EffectKind::SystemProxy,
            ConvergenceHealth::RetryScheduled,
            0,
        );
        report(&mut log, EffectKind::Logger, ConvergenceHealth::Blocked, 0);
        assert_eq!(log.full.notices.len(), 1);
        assert_eq!(log.full.history.len(), 1);
        report(
            &mut log,
            EffectKind::SystemProxy,
            ConvergenceHealth::Healthy,
            0,
        );
        assert!(log.full.notices.is_empty());
    }
}
