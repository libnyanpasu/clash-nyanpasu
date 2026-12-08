//! Derives the current notice status and records an explicit acceptance.

use jiff::Timestamp;
use nyanpasu_config::application::{
    FirstRunState, I18nLanguage, NoticeAcceptance, NoticeRevision, NyanpasuAppConfigPatch,
};
use nyanpasu_runtime_values::runtime::MutationOutcome;
use semver::Version;
use serde::Serialize;
use snafu::Snafu;
use specta::Type;

use super::{ClientError, NyanpasuClient};

/// Raise this revision together with a substantive change to the notice in all six locales.
/// Typo fixes and corrections to translations leave it unchanged.
pub const USAGE_NOTICE_REVISION: NoticeRevision = NoticeRevision(1);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct FirstRunStatus {
    pub notice: NoticeStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NoticeStatus {
    Accepted {
        revision: NoticeRevision,
        #[specta(type = String)]
        accepted_at: Timestamp,
    },
    Required {
        revision: NoticeRevision,
        previous: Option<NoticeRevision>,
    },
}

impl FirstRunStatus {
    #[must_use]
    pub fn derive(state: &FirstRunState, current: NoticeRevision) -> Self {
        let notice = match &state.notice {
            Some(accepted) if accepted.revision >= current => NoticeStatus::Accepted {
                revision: accepted.revision,
                accepted_at: accepted.accepted_at,
            },
            previous => NoticeStatus::Required {
                revision: current,
                previous: previous.as_ref().map(|accepted| accepted.revision),
            },
        };
        Self { notice }
    }

    #[must_use]
    pub fn notice_required(&self) -> bool {
        matches!(self.notice, NoticeStatus::Required { .. })
    }
}

#[derive(Debug, Snafu)]
pub enum AcceptNoticeError {
    #[snafu(display("notice revision {shown:?} is not the current {current:?}"))]
    StaleRevision {
        shown: NoticeRevision,
        current: NoticeRevision,
    },
    #[snafu(transparent)]
    Commit { source: ClientError },
}

impl NyanpasuClient {
    /// Read the notice status from the committed configuration, not a draft.
    #[must_use]
    pub fn first_run_status(&self) -> FirstRunStatus {
        FirstRunStatus::derive(
            &self.inner.application.snapshot().state.first_run,
            USAGE_NOTICE_REVISION,
        )
    }

    /// The GUI entry gate is meaningful only for a host that supplies window control.
    #[must_use]
    pub fn usage_notice_required_for_gui(&self) -> bool {
        self.inner.window.is_some() && self.first_run_status().notice_required()
    }

    pub async fn accept_usage_notice(
        &self,
        shown: NoticeRevision,
        language: I18nLanguage,
    ) -> Result<MutationOutcome<()>, AcceptNoticeError> {
        if shown != USAGE_NOTICE_REVISION {
            return Err(AcceptNoticeError::StaleRevision {
                shown,
                current: USAGE_NOTICE_REVISION,
            });
        }
        let acceptance = NoticeAcceptance {
            revision: shown,
            accepted_at: Timestamp::now(),
            language,
            app_version: Version::parse(self.inner.bundle_metadata.app_version)
                .map_err(anyhow::Error::from)
                .map_err(ClientError::from)?,
        };
        let patch = NyanpasuAppConfigPatch {
            first_run: Some(FirstRunState {
                notice: Some(acceptance),
            }),
            ..Default::default()
        };
        Ok(self
            .persist_app_config_patch_for(patch, Default::default())
            .await?)
    }
}

#[cfg(test)]
mod tests {
    use jiff::Timestamp;
    use nyanpasu_config::application::{
        FirstRunState, I18nLanguage, NoticeAcceptance, NoticeRevision, NyanpasuAppConfigPatch,
    };
    use semver::Version;

    use super::{AcceptNoticeError, FirstRunStatus, NoticeStatus, USAGE_NOTICE_REVISION};
    use crate::client::{ClientError, NyanpasuClient, test_support};

    #[test]
    fn notice_status_distinguishes_never_current_older_and_newer_revisions() {
        let current = NoticeRevision(2);
        assert_eq!(
            FirstRunStatus::derive(&FirstRunState::default(), current).notice,
            NoticeStatus::Required {
                revision: current,
                previous: None
            }
        );
        for revision in [NoticeRevision(1), current, NoticeRevision(3)] {
            let accepted_at = Timestamp::UNIX_EPOCH;
            let state = FirstRunState {
                notice: Some(NoticeAcceptance {
                    revision,
                    accepted_at,
                    language: I18nLanguage::English,
                    app_version: Version::new(2, 0, 1),
                }),
            };
            let status = FirstRunStatus::derive(&state, current);
            let expected = if revision < current {
                NoticeStatus::Required {
                    revision: current,
                    previous: Some(revision),
                }
            } else {
                NoticeStatus::Accepted {
                    revision,
                    accepted_at,
                }
            };
            assert_eq!(status.notice, expected);
            assert_eq!(status.notice_required(), revision < current);
        }
    }

    #[tokio::test]
    async fn only_the_current_notice_can_be_accepted_through_the_dedicated_operation() {
        let dir = tempfile::tempdir().unwrap();
        let args = test_support::test_client_args_with_endpoint(
            &dir,
            test_support::TestControlEndpoint::succeeding(),
            test_support::profile_test_adapters(&dir),
        )
        .await;
        let version = Version::parse(args.bundle_metadata.app_version).unwrap();
        let client = NyanpasuClient::try_new(args).await.unwrap();
        assert!(client.first_run_status().notice_required());
        assert!(client.usage_notice_required_for_gui());
        let old = NoticeRevision(0);
        assert!(
            matches!(client.accept_usage_notice(old, I18nLanguage::English).await,
            Err(AcceptNoticeError::StaleRevision { shown, current }) if shown == old && current == USAGE_NOTICE_REVISION)
        );
        assert_eq!(
            client.app_config_snapshot().first_run,
            FirstRunState::default()
        );
        assert!(matches!(
            client
                .patch_app_config(NyanpasuAppConfigPatch {
                    first_run: Some(FirstRunState::default()),
                    proxy_layout_column: Some(3),
                    ..Default::default()
                })
                .await,
            Err(ClientError::FirstRunRequiresDedicatedCommand)
        ));
        assert_eq!(
            client.app_config_snapshot().first_run,
            FirstRunState::default()
        );
        let before = Timestamp::now();
        client
            .accept_usage_notice(USAGE_NOTICE_REVISION, I18nLanguage::SimplifiedChinese)
            .await
            .unwrap();
        let after = Timestamp::now();
        let record = client.app_config_snapshot().first_run.notice.unwrap();
        assert_eq!(record.revision, USAGE_NOTICE_REVISION);
        assert_eq!(record.language, I18nLanguage::SimplifiedChinese);
        assert_eq!(record.app_version, version);
        assert!(record.accepted_at >= before && record.accepted_at <= after);
        assert_eq!(
            client.first_run_status().notice,
            NoticeStatus::Accepted {
                revision: record.revision,
                accepted_at: record.accepted_at,
            }
        );
        assert!(!client.usage_notice_required_for_gui());
        client.request_shutdown();
        client.wait_shutdown().await;
    }

    #[tokio::test]
    async fn stale_sync_candidate_cannot_overwrite_persisted_acceptance() {
        use crate::state::config_error::ConfigError;
        use nyanpasu_config::application::NyanpasuAppConfig;
        use tokio::sync::oneshot;

        let dir = tempfile::tempdir().unwrap();
        let args = test_support::test_client_args_with_endpoint(
            &dir,
            test_support::TestControlEndpoint::succeeding(),
            test_support::profile_test_adapters(&dir),
        )
        .await;
        let path = args.paths.application_config_path();
        let client = NyanpasuClient::try_new(args).await.unwrap();
        let owner = &client.inner.application;
        let (merged, candidate_ready) = oneshot::channel();
        let (accepted, acceptance_committed) = oneshot::channel();
        let (result, committed) = tokio::join!(
            async {
                let current = owner.snapshot();
                let mut next = current.state;
                next.proxy_layout_column = 3;
                merged.send(()).unwrap();
                acceptance_committed.await.unwrap();
                owner
                    .replace_for(next, Some(current.version), Default::default())
                    .await
            },
            async {
                candidate_ready.await.unwrap();
                client
                    .accept_usage_notice(USAGE_NOTICE_REVISION, I18nLanguage::English)
                    .await
                    .unwrap();
                let committed = owner.snapshot();
                accepted.send(()).unwrap();
                committed
            },
        );
        assert!(matches!(
            result,
            Err(ConfigError::VersionConflict { actual, .. }) if actual == *committed.version.as_ref()
        ));
        assert_eq!(owner.snapshot().version, committed.version);
        let persisted: NyanpasuAppConfig =
            yaml_serde::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(persisted.first_run, committed.state.first_run);
        assert_eq!(
            persisted.first_run.notice.unwrap().revision,
            USAGE_NOTICE_REVISION
        );
        client.request_shutdown();
        client.wait_shutdown().await;
    }

    #[cfg(not(target_os = "linux"))]
    #[tokio::test]
    async fn acceptance_saves_without_revalidating_an_existing_redir_port() {
        let dir = tempfile::tempdir().unwrap();
        let args = test_support::test_client_args_with_endpoint(
            &dir,
            test_support::TestControlEndpoint::succeeding(),
            test_support::profile_test_adapters(&dir),
        )
        .await;
        let path = args.paths.clash_config_path();
        let mut clash = test_support::test_clash_config();
        clash.redir_port = Some(Default::default());
        test_support::write_clash_config(&path, &clash);
        let client = NyanpasuClient::try_new(args).await.unwrap();
        let before = std::fs::read(&path).unwrap();
        assert!(matches!(
            client.patch_app_config(Default::default()).await,
            Err(ClientError::Config(
                crate::state::config_error::ConfigError::InvalidTransparentProxy { .. }
            ))
        ));
        let mut settings = client.inner.application.subscribe_settings_changes();
        client
            .accept_usage_notice(USAGE_NOTICE_REVISION, I18nLanguage::English)
            .await
            .unwrap();
        settings.changed().await.unwrap();
        assert!(settings.borrow().first_run.notice.is_some());
        assert_eq!(std::fs::read(path).unwrap(), before);
        client.request_shutdown();
        client.wait_shutdown().await;
    }

    #[tokio::test]
    async fn a_headless_host_does_not_require_the_gui_gate() {
        let dir = tempfile::tempdir().unwrap();
        let mut args = test_support::test_client_args_with_endpoint(
            &dir,
            test_support::TestControlEndpoint::succeeding(),
            test_support::profile_test_adapters(&dir),
        )
        .await;
        args.window = None;
        let client = NyanpasuClient::try_new(args).await.unwrap();
        assert!(client.first_run_status().notice_required());
        assert!(!client.usage_notice_required_for_gui());
        client.request_shutdown();
        client.wait_shutdown().await;
    }
}
