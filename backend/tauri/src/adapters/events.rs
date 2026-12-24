//! GUI event wrappers for application status, streams, and storage changes.

use nyanpasu_core::{clash::ws::ClashWsUpdate, client::StateChanged};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri_specta::Event;

use nyanpasu_runtime_values::{
    app_update::{AppUpdateSnapshot, AppUpdateSummary},
    core_status::{CoreStatusInfo, ServiceHostStatus},
    observation::{CoreStatusSummary, ServiceStatusSummary},
    storage::StorageRevision,
};

/// What changed in the state the frontend reads, so it refetches what depends
/// on it.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
pub struct StateChangedEvent(pub StateChanged);

#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(transparent)]
pub struct AppUpdateStateChanged(pub AppUpdateSnapshot);

#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(transparent)]
pub struct AppUpdateSummaryChanged(pub AppUpdateSummary);

/// Full sync status, revisioned so a delayed read cannot replace a newer value.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(transparent)]
#[tauri_specta(event_name = "sync-status-changed-event")]
pub struct SyncStatusChanged(pub nyanpasu_runtime_values::sync::SyncStatus);

/// Desktop-only changes, including private view state.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(transparent)]
#[tauri_specta(event_name = "activity-changed")]
pub struct ActivityChanged(pub nyanpasu_runtime_values::activity::ActivityDelta);

/// Independent, system-only activity changes.
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
#[serde(transparent)]
#[tauri_specta(event_name = "activity-summary-changed")]
pub struct ActivitySummaryChanged(pub nyanpasu_runtime_values::activity::ActivitySummaryDelta);

#[derive(Debug, Clone, serde::Serialize, specta::Type, tauri_specta::Event)]
pub struct CoreStatusChangedEvent(pub CoreStatusInfo);

#[derive(Debug, Clone, serde::Serialize, specta::Type, tauri_specta::Event)]
pub struct ServiceStatusChangedEvent(pub ServiceHostStatus);

#[derive(Debug, Clone, serde::Serialize, specta::Type, tauri_specta::Event)]
pub struct CoreStatusSummaryChangedEvent(pub CoreStatusSummary);

#[derive(Debug, Clone, serde::Serialize, specta::Type, tauri_specta::Event)]
pub struct ServiceStatusSummaryChangedEvent(pub ServiceStatusSummary);

/// Attaches Tauri event registration to the canonical payload.
#[derive(Debug, Clone, Serialize, Deserialize, tauri_specta::Event)]
#[serde(transparent)]
#[tauri_specta(event_name = "core-logs-changed")]
pub struct CoreLogsChangedEvent(pub nyanpasu_rpc_protocol::types::CoreLogsChanged);

impl Type for CoreLogsChangedEvent {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        nyanpasu_rpc_protocol::types::CoreLogsChanged::definition(types)
    }
}

/// Attaches Tauri event registration to the summary-only core-log status payload.
#[derive(Debug, Clone, Serialize, Deserialize, tauri_specta::Event)]
#[serde(transparent)]
#[tauri_specta(event_name = "core-logs-summary-changed")]
pub struct CoreLogsSummaryChangedEvent(pub nyanpasu_rpc_protocol::types::CoreLogsSummaryChanged);

impl Type for CoreLogsSummaryChangedEvent {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        nyanpasu_rpc_protocol::types::CoreLogsSummaryChanged::definition(types)
    }
}

#[derive(Debug, Clone, Type, Serialize, Deserialize, Event)]
pub struct ClashWsEvent {
    pub sequence: u64,
    pub update: ClashWsUpdate,
}

/// Event emitted to all windows when storage changes were dropped, so every
/// storage value must be read again.
/// Event name: `storage-resync-event`
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct StorageResyncEvent {}

/// Event emitted to all windows when a storage value changes.
/// Event name: `storage-value-changed-event`
#[derive(Debug, Clone, Serialize, Deserialize, Type, Event)]
pub struct StorageValueChangedEvent {
    pub key: String,
    /// The new JSON-encoded value, or `None` if the key was removed.
    pub value: Option<String>,
    pub revision: StorageRevision,
}
