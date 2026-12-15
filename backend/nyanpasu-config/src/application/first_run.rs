//! First-run progress of this installation: the usage notice the user accepted.

use jiff::Timestamp;
use semver::Version;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::I18nLanguage;

/// Revision of the usage notice text. Raised only for a substantive change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Type)]
#[serde(transparent)]
pub struct NoticeRevision(pub u32);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct NoticeAcceptance {
    pub revision: NoticeRevision,
    #[specta(type = String)]
    pub accepted_at: Timestamp,
    /// The language the notice was shown in.
    pub language: I18nLanguage,
    /// The app version that recorded the acceptance.
    #[specta(type = String)]
    pub app_version: Version,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct FirstRunState {
    /// `None`: never accepted on this installation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<NoticeAcceptance>,
}

#[cfg(test)]
mod tests {
    use super::{FirstRunState, NoticeAcceptance, NoticeRevision};
    use crate::application::{I18nLanguage, NyanpasuAppConfig};

    #[test]
    fn older_application_yaml_defaults_to_unaccepted() {
        let mut document = yaml_serde::to_value(NyanpasuAppConfig::default()).unwrap();
        document.as_mapping_mut().unwrap().remove("first_run");
        let yaml = yaml_serde::to_string(&document).unwrap();
        let config: NyanpasuAppConfig = yaml_serde::from_str(&yaml).unwrap();
        assert_eq!(config.first_run, FirstRunState::default());
        let saved = yaml_serde::to_value(&config).unwrap();
        assert!(
            !saved["first_run"]
                .as_mapping()
                .unwrap()
                .contains_key("notice")
        );
    }

    #[test]
    fn acceptance_round_trips_in_application_yaml() {
        let first_run = FirstRunState {
            notice: Some(NoticeAcceptance {
                revision: NoticeRevision(1),
                accepted_at: "2026-12-08T08:00:00Z".parse().unwrap(),
                language: I18nLanguage::SimplifiedChinese,
                app_version: "2.0.1".parse().unwrap(),
            }),
        };
        let config = NyanpasuAppConfig {
            first_run: first_run.clone(),
            ..Default::default()
        };
        let yaml = yaml_serde::to_string(&config).unwrap();
        let decoded: NyanpasuAppConfig = yaml_serde::from_str(&yaml).unwrap();
        assert_eq!(decoded.first_run, first_run);
    }
}
