//! Process-scoped activity values. Only summary types are suitable for HTTP.

use nyanpasu_config::{application::ClashCore, profile::ProfileId};
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::configuration::EffectKind;

macro_rules! opaque_id {
    ($name:ident, $doc:literal) => {
        #[doc = $doc]
        #[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
        #[serde(transparent)]
        pub struct $name(pub String);
    };
}
opaque_id!(Epoch, "Identifies one lifetime of the activity owner.");
opaque_id!(
    OccurrenceId,
    "Stable across updates of one unresolved incident."
);
opaque_id!(TaskId, "Unique to one attempt, including after retries.");
opaque_id!(
    HistoryId,
    "Identifies one archived root independently of its domain key."
);
opaque_id!(UndoId, "Single-use handle bound to a caller and epoch.");
opaque_id!(
    SummaryId,
    "Opaque identifier unrelated to desktop record identifiers."
);

macro_rules! decimal {
    ($name:ident, $doc:literal) => {
        #[doc = $doc]
        #[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Type)]
        #[specta(transparent)]
        pub struct $name(#[specta(type = String)] pub u64);

        impl Serialize for $name {
            fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.collect_str(&self.0)
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                use serde::de::Error as _;
                let text = String::deserialize(deserializer)?;
                let value: u64 = text.parse().map_err(D::Error::custom)?;
                if text != value.to_string() {
                    return Err(D::Error::custom("expected canonical unsigned decimal"));
                }
                Ok(Self(value))
            }
        }
    };
}
decimal!(
    Revision,
    "Contiguous within a single projection and epoch. Decimal on the wire."
);
decimal!(
    ByteCount,
    "Unsigned byte count serialized losslessly for JavaScript."
);

/// Display time in milliseconds since the Unix epoch, never a sequencing key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(transparent)]
pub struct UnixMs(#[specta(type = f64)] pub i64);

/// Ordered from least to most urgent for escalation.
#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    Serialize,
    Deserialize,
    Type,
    strum::VariantArray,
    PartialOrd,
    Ord,
)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Info,
    Success,
    Warning,
    Error,
}

/// The owner determines terminal status, even after cancellation was requested.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

/// Trigger of the operation, independent of its current viewer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum Origin {
    User,
    Schedule,
    Resolution,
    System,
    Remote,
}

/// Resolution is independent of read and dismiss state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum NoticeState {
    Active,
    Resolved,
    History,
}

/// Domain used for filtering and diagnostic correlation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum ActivitySource {
    Core,
    Service,
    Profile,
    Effect,
    Sync,
    Update,
    Network,
}

/// Current operation within a task. Cancelling is nonterminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum TaskStep {
    Waiting,
    Checking,
    Downloading,
    Verifying,
    Cancelling,
    Decompressing,
    Replacing,
    Restarting,
    Installing,
    Synchronizing,
}

/// Closed diagnostic vocabulary, never a raw exception.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum DiagnosticCode {
    DownloadFailed,
    InstallFailed,
    GuardWriteFailed,
    SyncFailed,
    ApplyFailed,
}

/// Stable domain identity while a fault remains unresolved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NoticeKey {
    CoreRuntime,
    CoreHealth,
    ServiceConnection,
    ServiceHost,
    ProfileRefresh { profile: ProfileId },
    RefreshDay { day: String },
    Effect { effect: EffectKind },
    ProxyGuardWrite,
    SyncConfig,
    AppUpdate,
    CoreDownload { core: ClashCore },
    NetworkSwitch { occurrence: OccurrenceId },
}

/// Localized by the client. Contains no diagnostic text or infrastructure identifiers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ActivityMessage {
    Restarting {
        attempt: u32,
    },
    RestartRequested,
    Recovered {
        attempts: u32,
    },
    Crashed,
    Exhausted,
    Unresponsive,
    HostLost,
    ServiceExhausted,
    ServiceIncompatible,
    ServiceFallback,
    ServiceBusy,
    ServiceReady,
    RefreshFailed,
    Refreshed {
        count: u32,
    },
    EffectBlocked {
        effect: EffectKind,
    },
    EffectApplied,
    GuardWriteFailed,
    GuardRecovered,
    Syncing,
    SyncConflicts {
        count: u32,
    },
    SyncFailed,
    Synced,
    UpdateAvailable,
    UpdateChecking,
    UpdateDownloading,
    UpdateInstalling,
    UpdateInstalled,
    UpdateCancelled,
    UpToDate,
    UpdateReady,
    UpdateFailed,
    UpdateBlocked {
        reason: nyanpasu_contracts::core_compat::BlockReason,
    },
    InstallFailed,
    CoreDownloading,
    CoreUpdated,
    CoreDownloadFailed,
    NetworkSwitched {
        explicit: bool,
        outcomes: crate::network_automation::MechanismOutcomeKinds,
    },
}

/// Correlates an operation with its original owner across progress frames.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RunRef {
    CoreDownload { updater_id: String, core: ClashCore },
    AppUpdate { run: String },
    Sync { run: String },
}

/// Progress is advisory and does not imply successful installation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Progress {
    Indeterminate,
    Bytes {
        done: ByteCount,
        total: ByteCount,
        per_second: Option<ByteCount>,
    },
    Items {
        done: u32,
        total: u32,
        failed: u32,
        cancelled: u32,
    },
}

/// Suggested actions still require authorization at invocation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ActivityAction {
    Logs,
    Restart,
    Channel,
    Service,
    Settings,
    Sync,
    Update,
    RepairCore,
    Install,
    Details,
    Profile { profile: ProfileId },
    Cancel { task: TaskId },
    Retry { task: TaskId },
}

/// One incident, updated in place until archived.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Notice {
    pub id: OccurrenceId,
    pub key: NoticeKey,
    pub source: ActivitySource,
    pub revision: Revision,
    pub state: NoticeState,
    pub severity: Severity,
    pub message: ActivityMessage,
    pub count: u32,
    pub first_at: UnixMs,
    pub updated_at: UnixMs,
    pub task_id: Option<TaskId>,
    pub persistent: bool,
    pub busy: bool,
    pub silent: bool,
    pub actions: Vec<ActivityAction>,
    pub detail: Option<DiagnosticCode>,
    pub version: Option<String>,
}

/// One execution. Children remain with their parent until the group terminates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Task {
    pub id: TaskId,
    pub parent_id: Option<TaskId>,
    pub run_ref: RunRef,
    pub source: ActivitySource,
    pub origin: Origin,
    pub revision: Revision,
    pub status: TaskStatus,
    pub step: TaskStep,
    pub title: ActivityMessage,
    pub progress: Progress,
    pub started_at: UnixMs,
    pub updated_at: UnixMs,
    pub finished_at: Option<UnixMs>,
    pub actions: Vec<ActivityAction>,
    pub error: Option<DiagnosticCode>,
}

/// Unit of history retention, removal and restoration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HistoryItem {
    Notice { notice: Notice },
    Task { task: Task, children: Vec<Task> },
}

/// Sorted by archive revision even if wall time goes backwards.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct HistoryEntry {
    pub id: HistoryId,
    pub revision: Revision,
    pub archived_at: UnixMs,
    pub item: HistoryItem,
}

/// Desktop state at a single committed cursor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActivitySnapshot {
    pub epoch: Epoch,
    pub revision: Revision,
    pub notices: Vec<Notice>,
    pub tasks: Vec<Task>,
    pub history: Vec<HistoryEntry>,
    pub read_through: Revision,
    pub dismissed: Vec<NoticeVersion>,
    pub notifications_enabled: bool,
}

/// One desktop edit. Invalidate requires a fresh snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ActivityChange {
    Invalidate,
    PutNotice {
        value: Notice,
    },
    PutTask {
        value: Task,
    },
    PutHistory {
        value: HistoryEntry,
    },
    RemoveNotice {
        id: OccurrenceId,
    },
    RemoveTask {
        id: TaskId,
    },
    RemoveHistory {
        id: HistoryId,
    },
    View {
        read_through: Revision,
        dismissed: Vec<NoticeVersion>,
    },
    Settings {
        notifications_enabled: bool,
    },
}

/// Apply atomically only to the matching epoch and base revision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActivityDelta {
    pub epoch: Epoch,
    pub base_revision: Revision,
    pub revision: Revision,
    pub changes: Vec<ActivityChange>,
}

/// The complete list of areas disclosed to system readers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, strum::VariantArray)]
#[serde(rename_all = "snake_case")]
pub enum SummaryArea {
    Runtime,
    Health,
    Service,
    Proxy,
    Tun,
    Guard,
}

/// Public projection without actions, free text or desktop identifiers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct SummaryRow {
    pub id: SummaryId,
    pub revision: Revision,
    pub area: SummaryArea,
    pub state: NoticeState,
    pub severity: Severity,
    pub count: u32,
    pub updated_at: UnixMs,
    pub busy: bool,
}

/// Read-only state with its own history retention and cursor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActivitySummary {
    pub epoch: Epoch,
    pub revision: Revision,
    pub notices: Vec<SummaryRow>,
    pub history: Vec<SummaryRow>,
}

/// A change visible to system readers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ActivitySummaryChange {
    Invalidate,
    PutNotice { value: SummaryRow },
    PutHistory { value: SummaryRow },
    RemoveNotice { id: SummaryId },
    RemoveHistory { id: SummaryId },
}

/// Applies only to the public projection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActivitySummaryDelta {
    pub epoch: Epoch,
    pub base_revision: Revision,
    pub revision: Revision,
    pub changes: Vec<ActivitySummaryChange>,
}

/// Highest observed desktop cursor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ReadThrough {
    pub epoch: Epoch,
    pub through: Revision,
}

/// An explicit dismissal targets one version of one occurrence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct NoticeVersion {
    pub epoch: Epoch,
    pub id: OccurrenceId,
    pub revision: Revision,
}

/// Frozen at selection time to preserve concurrent updates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct HistoryVersion {
    pub id: HistoryId,
    pub revision: Revision,
}

/// Only matching archived roots are eligible.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ClearRequest {
    pub epoch: Epoch,
    pub items: Vec<HistoryVersion>,
}

/// History payloads stay on the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct RestoreRequest {
    pub epoch: Epoch,
    pub undo_id: UndoId,
}

/// Acknowledges the committed cursor without replacing stream state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActivityReceipt {
    pub epoch: Epoch,
    pub revision: Revision,
    pub changed: bool,
}

/// Only nonempty clears produce a new undo handle.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ClearReceipt {
    pub epoch: Epoch,
    pub revision: Revision,
    pub removed_ids: Vec<HistoryId>,
    pub skipped: u32,
    pub undo_id: Option<UndoId>,
    pub expires_at: Option<UnixMs>,
}

/// Actual restoration result after merging with newer history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct RestoreReceipt {
    pub epoch: Epoch,
    pub revision: Revision,
    pub restored_ids: Vec<HistoryId>,
    pub skipped: u32,
    pub evicted_ids: Vec<HistoryId>,
}

/// Progress may change during a click but the targeted run must still match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActionRequest {
    pub epoch: Epoch,
    pub task_id: TaskId,
    pub expected_run: RunRef,
}

/// Owner acceptance does not imply completion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ActionReceipt {
    pub epoch: Epoch,
    pub task_id: TaskId,
    pub accepted_run: RunRef,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counters_are_canonical_decimal_strings() {
        for value in [0, 1, u64::MAX] {
            let json = serde_json::to_string(&Revision(value)).unwrap();
            assert_eq!(
                serde_json::from_str::<ByteCount>(&json).unwrap(),
                ByteCount(value)
            );
        }
        for invalid in ["1", r#""00""#, r#""+1""#, r#""18446744073709551616""#] {
            assert!(serde_json::from_str::<Revision>(invalid).is_err());
        }
    }
}
