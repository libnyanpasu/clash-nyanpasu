//! Stable shared event identities, independent of desktop wrappers.

use strum::VariantArray;

use crate::permission::{self, ResourceKind, ResourceMetadata};

/// A shared event a shell publishes to its frontends. The names are the
/// Tauri event names the generated bindings listen on; the desktop shell
/// checks that the two lists agree.
///
/// Variants are declared in desktop bridge registration order so
/// [`VariantArray::VARIANTS`] preserves that order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, VariantArray)]
pub enum EventName {
    AppUpdateStateChanged,
    AppUpdateSummaryChanged,
    ClashWs,
    CoreLogsChanged,
    ConfigurationStatusChanged,
    CoreStatusChanged,
    SchemeRequestReceived,
    ServiceStatusChanged,
    StorageValueChanged,
    StorageResync,
    WindowMessage,
    StateChanged,
    ConfigurationStatusSummaryChanged,
    CoreStatusSummaryChanged,
    ServiceStatusSummaryChanged,
    CoreLogsSummaryChanged,
    SyncStatusChanged,
}

impl EventName {
    /// The existing event name used on every frontend transport.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::AppUpdateStateChanged => "app-update-state-changed",
            Self::AppUpdateSummaryChanged => "app-update-summary-changed",
            Self::ClashWs => "clash-ws-event",
            Self::ConfigurationStatusChanged => "configuration-status-changed",
            Self::ConfigurationStatusSummaryChanged => "configuration-status-summary-changed",
            Self::CoreLogsChanged => "core-logs-changed",
            Self::CoreLogsSummaryChanged => "core-logs-summary-changed",
            Self::CoreStatusChanged => "core-status-changed-event",
            Self::CoreStatusSummaryChanged => "core-status-summary-changed-event",
            Self::SchemeRequestReceived => "scheme-request-received-event",
            Self::ServiceStatusChanged => "service-status-changed-event",
            Self::ServiceStatusSummaryChanged => "service-status-summary-changed-event",
            Self::StateChanged => "state-changed-event",
            Self::SyncStatusChanged => "sync-status-changed-event",
            Self::StorageResync => "storage-resync-event",
            Self::StorageValueChanged => "storage-value-changed-event",
            Self::WindowMessage => "window-message-event",
        }
    }

    /// The resource table row that admits this event. Its scope, exposure and capability are
    /// declared with the other resources; a test keeps every identity paired with one row.
    pub fn resource(self) -> &'static ResourceMetadata {
        permission::find(ResourceKind::Event, self.as_str())
            .unwrap_or_else(|| panic!("event `{}` has no resource row", self.as_str()))
    }

    /// Look up an event identity by its wire event name.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::VARIANTS
            .iter()
            .copied()
            .find(|event| event.as_str() == name)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;
    use nyanpasu_config::application::{Access, Resource};

    use crate::{RpcTarget, permission::RESOURCES};

    /// Whether `rows` name every event identity exactly once and nothing else.
    fn rows_match_events(rows: &[&str]) -> Result<(), String> {
        let mut seen = BTreeSet::new();
        for row in rows {
            if EventName::from_name(row).is_none() {
                return Err(format!("`{row}` is not an event identity"));
            }
            if !seen.insert(*row) {
                return Err(format!("`{row}` is declared twice"));
            }
        }
        match EventName::VARIANTS
            .iter()
            .find(|event| !seen.contains(event.as_str()))
        {
            Some(event) => Err(format!("`{}` has no resource row", event.as_str())),
            None => Ok(()),
        }
    }

    fn event_rows() -> Vec<&'static str> {
        RESOURCES
            .iter()
            .filter(|resource| resource.kind == ResourceKind::Event)
            .map(|resource| resource.name)
            .collect()
    }

    #[test]
    fn every_event_has_one_row() {
        assert_eq!(rows_match_events(&event_rows()), Ok(()));
    }

    #[test]
    fn event_rows_reject_missing_extra_and_duplicate_events() {
        let mut rows = event_rows();
        let removed = rows.pop().unwrap();
        assert_eq!(
            rows_match_events(&rows),
            Err(format!("`{removed}` has no resource row"))
        );
        rows.push(removed);
        rows.push("not-an-event");
        assert_eq!(
            rows_match_events(&rows),
            Err("`not-an-event` is not an event identity".to_owned())
        );
        rows.pop();
        rows.push(removed);
        assert_eq!(
            rows_match_events(&rows),
            Err(format!("`{removed}` is declared twice"))
        );
    }

    /// Events only read; the sensitive ones are a reviewed list.
    #[test]
    fn event_requirements_are_pinned() {
        let by = |filter: &dyn Fn(&crate::permission::ResourceMetadata) -> bool| {
            EventName::VARIANTS
                .iter()
                .copied()
                .filter(|event| filter(event.resource()))
                .map(EventName::as_str)
                .collect::<Vec<_>>()
        };
        assert!(by(&|resource| resource.permission.access != Access::Read).is_empty());
        assert_eq!(
            by(&|resource| resource.sensitive),
            [
                "app-update-state-changed",
                "core-logs-changed",
                "configuration-status-changed",
                "core-status-changed-event",
                "service-status-changed-event",
                "storage-value-changed-event",
                "window-message-event",
                "sync-status-changed-event",
            ]
        );
        assert_eq!(
            by(&|resource| resource.permission.resource == Resource::Traffic),
            ["clash-ws-event"]
        );
        assert!(by(&|resource| resource.permission.resource == Resource::Remote).is_empty());
    }

    #[test]
    fn event_targets_keep_desktop_only_signals_off_remote_transports() {
        let by_target = |target| {
            EventName::VARIANTS
                .iter()
                .copied()
                .filter(|event| event.resource().targets.contains(&target))
                .map(EventName::as_str)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            by_target(RpcTarget::Desktop).len(),
            EventName::VARIANTS.len()
        );
        let http = by_target(RpcTarget::Http);
        assert!(!http.contains(&"window-message-event"));
        assert!(!http.contains(&"scheme-request-received-event"));
        assert!(!http.contains(&"sync-status-changed-event"));
        assert_eq!(http.len(), EventName::VARIANTS.len() - 3);

        let local = by_target(RpcTarget::Local);
        assert_eq!(
            local,
            [
                "app-update-state-changed",
                "clash-ws-event",
                "core-logs-changed",
                "configuration-status-changed",
                "core-status-changed-event",
                "service-status-changed-event",
            ]
        );
    }

    #[test]
    fn event_names_roundtrip_and_are_unique() {
        let mut names: Vec<_> = EventName::VARIANTS
            .iter()
            .copied()
            .map(EventName::as_str)
            .collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), EventName::VARIANTS.len());
        for &event in EventName::VARIANTS {
            assert_eq!(EventName::from_name(event.as_str()), Some(event));
        }
        assert_eq!(EventName::from_name("not-an-event"), None);
    }
}
