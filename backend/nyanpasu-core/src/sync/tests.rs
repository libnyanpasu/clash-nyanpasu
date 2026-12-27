//! Two simulated devices over one in-memory vault.
//!
//! These exercise the real engine, planner, merge and commit format against
//! the contracts fake, so a protocol regression fails here without a network.

use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

use nyanpasu_config::{
    application::NyanpasuAppConfig, clash::config::ClashConfig, profile::Profiles,
    sync::PortableDocument,
};
use nyanpasu_contracts::sync::{
    ProviderConfig, ProviderKind, ProviderSecrets, RemoteError, RemoteStore, RemoteStoreFactory,
    SyncSettings,
    test_support::{ConditionalCreate, MemoryRemoteStore},
};
use nyanpasu_paths::{LogicalPath, PathResolver};
use nyanpasu_runtime_values::sync::{
    SyncBlockedReason, SyncChanges, SyncOutcome, SyncPhase, SyncStatus,
};
use nyanpasu_state_engine::Version;

mod recovery;
mod webdav;

use super::{
    engine::{CycleInput, run_cycle},
    ports::{
        ApplyError, ApplyOutcome, CommittedDocument, CommittedProfiles, PortableStatePort,
        SyncFilePort, SyncPorts, SyncSnapshotPort, SyncStatusSink,
    },
    state::{LoadedState, RedbSyncStateStore, StateError, SyncMeta, SyncStateStore},
};

mod merging;
mod ownership;

#[derive(Default)]
struct DeviceDocuments {
    application: NyanpasuAppConfig,
    clash: ClashConfig,
    profiles: Profiles,
    version: u64,
}

struct FakePortable {
    documents: Mutex<DeviceDocuments>,
    /// Scripted apply outcomes, consumed one per apply; a refusal test queues
    /// one per call it expects.
    script: Mutex<std::collections::VecDeque<ApplyOutcome>>,
    /// The bytes the guarded capture returns. It is deliberately separate from
    /// the file port so a test can make a later direct read answer differently
    /// and prove the cycle uses the captured bytes.
    captured: Mutex<BTreeMap<LogicalPath, Vec<u8>>>,
    /// When set, the capture reads the files the catalog names from this port,
    /// as the profiles owner does, instead of returning `captured`.
    owned_files: Mutex<Option<Arc<dyn SyncFilePort>>>,
}

impl FakePortable {
    fn new() -> Self {
        Self {
            documents: Mutex::new(DeviceDocuments::default()),
            captured: Mutex::new(BTreeMap::new()),
            owned_files: Mutex::new(None),
            script: Mutex::new(std::collections::VecDeque::new()),
        }
    }

    fn capture_file(&self, logical: LogicalPath, bytes: Vec<u8>) {
        self.captured.lock().unwrap().insert(logical, bytes);
    }

    /// Queues the outcome the next apply reports. A scripted rejection or
    /// conflict returns without committing; a scripted deferred commit really
    /// commits and only changes how the result is reported.
    fn script(&self, outcome: ApplyOutcome) {
        self.script.lock().unwrap().push_back(outcome);
    }

    fn take_script(&self) -> Option<ApplyOutcome> {
        self.script.lock().unwrap().pop_front()
    }
}

fn next_version(state: &mut DeviceDocuments) -> Version {
    state.version += 1;
    Version::new(state.version)
}

#[async_trait::async_trait]
impl PortableStatePort for FakePortable {
    async fn application(&self) -> Result<CommittedDocument<NyanpasuAppConfig>, ApplyError> {
        let state = self.documents.lock().unwrap();
        Ok(CommittedDocument {
            state: state.application.clone(),
            version: Version::new(state.version),
        })
    }

    async fn clash(&self) -> Result<CommittedDocument<ClashConfig>, ApplyError> {
        let state = self.documents.lock().unwrap();
        Ok(CommittedDocument {
            state: state.clash.clone(),
            version: Version::new(state.version),
        })
    }

    async fn profiles(&self) -> Result<CommittedProfiles, ApplyError> {
        let state = self.documents.lock().unwrap();
        let mut files = std::collections::BTreeMap::new();
        if let Some(port) = self.owned_files.lock().unwrap().as_ref() {
            for name in nyanpasu_config::sync::portable_profile_files(&state.profiles) {
                let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
                if let Some(bytes) = port.read_text(&logical)? {
                    files.insert(name, bytes);
                }
            }
        } else {
            for (logical, bytes) in self.captured.lock().unwrap().iter() {
                if let Some(name) = logical.as_str().strip_prefix("profiles/") {
                    files.insert(name.to_owned(), bytes.clone());
                }
            }
        }
        Ok(CommittedProfiles {
            state: state.profiles.clone(),
            version: Version::new(state.version),
            files,
            document: Vec::new(),
        })
    }

    async fn apply_application(
        &self,
        expected: Version,
        merged: &PortableDocument,
    ) -> Result<ApplyOutcome, ApplyError> {
        let scripted = self.take_script();
        if let Some(
            outcome @ (ApplyOutcome::Refused { .. }
            | ApplyOutcome::Unavailable { .. }
            | ApplyOutcome::VersionConflict),
        ) = &scripted
        {
            return Ok(outcome.clone());
        }
        let mut state = self.documents.lock().unwrap();
        if Version::new(state.version) != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        state.application = nyanpasu_config::sync::apply_application(&state.application, merged)
            .map_err(|error| ApplyError::Rejected {
                item: "app/application".to_owned(),
                reason: error.to_string(),
            })?;
        next_version(&mut state);
        Ok(scripted.unwrap_or(ApplyOutcome::Committed { deferred: false }))
    }

    async fn apply_clash(
        &self,
        expected: Version,
        merged: &PortableDocument,
    ) -> Result<ApplyOutcome, ApplyError> {
        let scripted = self.take_script();
        if let Some(
            outcome @ (ApplyOutcome::Refused { .. }
            | ApplyOutcome::Unavailable { .. }
            | ApplyOutcome::VersionConflict),
        ) = &scripted
        {
            return Ok(outcome.clone());
        }
        let mut state = self.documents.lock().unwrap();
        if Version::new(state.version) != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        state.clash =
            nyanpasu_config::sync::apply_clash(&state.clash, merged).map_err(|error| {
                ApplyError::Rejected {
                    item: "app/clash".to_owned(),
                    reason: error.to_string(),
                }
            })?;
        next_version(&mut state);
        Ok(scripted.unwrap_or(ApplyOutcome::Committed { deferred: false }))
    }

    async fn apply_profiles(
        &self,
        expected: Version,
        merged: &PortableDocument,
        files: super::ports::ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError> {
        let scripted = self.take_script();
        if let Some(
            outcome @ (ApplyOutcome::Refused { .. }
            | ApplyOutcome::Unavailable { .. }
            | ApplyOutcome::VersionConflict),
        ) = &scripted
        {
            return Ok(outcome.clone());
        }
        let mut state = self.documents.lock().unwrap();
        if Version::new(state.version) != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        let next =
            nyanpasu_config::sync::apply_profiles(&state.profiles, merged).map_err(|error| {
                ApplyError::Rejected {
                    item: "app/profiles".to_owned(),
                    reason: error.to_string(),
                }
            })?;
        // The owner's check reads every file the running configuration needs.
        if let Some(port) = self.owned_files.lock().unwrap().as_ref() {
            for name in nyanpasu_config::sync::portable_profile_files(&next) {
                let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
                let content = match files.arriving.get(&name) {
                    Some(content) => Some(content.clone().into_bytes()),
                    None => port.read_text(&logical)?,
                };
                if content.is_none_or(|content| content == b"invalid\n") {
                    let reason = format!("{name} has no usable content");
                    return Ok(ApplyOutcome::Refused { reason });
                }
            }
        }
        state.profiles = next;
        next_version(&mut state);
        Ok(scripted.unwrap_or(ApplyOutcome::Committed { deferred: false }))
    }

    async fn apply_profile_file(
        &self,
        files: &dyn SyncFilePort,
        change: super::ports::FileChange<'_>,
        active: Option<&str>,
    ) -> Result<ApplyOutcome, ApplyError> {
        let state = self.documents.lock().unwrap();
        super::ports::apply_profile_file(&state.profiles, active, files, change)
    }

    async fn active_profile(&self) -> Option<String> {
        None
    }
}

#[derive(Default)]
struct FakeFiles {
    text: Mutex<BTreeMap<LogicalPath, Vec<u8>>>,
}

impl SyncFilePort for FakeFiles {
    fn read_text(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        Ok(self.text.lock().unwrap().get(logical).cloned())
    }

    fn write_text(&self, logical: &LogicalPath, bytes: &[u8]) -> Result<(), ApplyError> {
        self.text
            .lock()
            .unwrap()
            .insert(logical.clone(), bytes.to_vec());
        Ok(())
    }

    fn remove_text(&self, logical: &LogicalPath) -> Result<(), ApplyError> {
        self.text.lock().unwrap().remove(logical);
        Ok(())
    }

    fn read_binary(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        self.read_text(logical)
    }

    fn write_binary(&self, logical: &LogicalPath, bytes: &[u8]) -> Result<(), ApplyError> {
        self.write_text(logical, bytes)
    }

    fn remove_binary(&self, logical: &LogicalPath) -> Result<(), ApplyError> {
        self.remove_text(logical)
    }

    fn read_document(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        Ok(self.text.lock().unwrap().get(logical).cloned())
    }
}

struct NoSnapshots;

impl SyncSnapshotPort for NoSnapshots {
    fn capture(&self, _items: &BTreeMap<LogicalPath, Vec<u8>>) -> Result<String, ApplyError> {
        Ok("test".to_owned())
    }

    fn restore(&self, _snapshot_id: &str) -> Result<(), ApplyError> {
        Ok(())
    }
}

#[derive(Default)]
struct NoStatus;

impl SyncStatusSink for NoStatus {
    fn publish(&self, _status: &SyncStatus) {}
}

struct FixedFactory(Arc<MemoryRemoteStore>);

impl RemoteStoreFactory for FixedFactory {
    fn kinds(&self) -> Vec<ProviderKind> {
        vec![ProviderKind::Fs]
    }

    fn open(
        &self,
        _config: &ProviderConfig,
        _secrets: &ProviderSecrets,
    ) -> Result<Arc<dyn RemoteStore>, RemoteError> {
        Ok(self.0.clone())
    }
}

struct NoSettings;

impl super::settings::SyncSettingsStore for NoSettings {
    fn load(&self) -> Result<SyncSettings, super::settings::SettingsError> {
        Ok(SyncSettings::default())
    }

    fn save(&self, _settings: &SyncSettings) -> Result<(), super::settings::SettingsError> {
        Ok(())
    }
}

struct NoSecrets;

impl nyanpasu_contracts::sync::SecretStore for NoSecrets {
    fn load(&self) -> Result<Option<ProviderSecrets>, nyanpasu_contracts::sync::SecretStoreError> {
        Ok(None)
    }

    fn save(
        &self,
        _secrets: &ProviderSecrets,
    ) -> Result<(), nyanpasu_contracts::sync::SecretStoreError> {
        Ok(())
    }

    fn clear(&self) -> Result<(), nyanpasu_contracts::sync::SecretStoreError> {
        Ok(())
    }
}

/// One simulated device: its owners, files, baseline and settings.
///
/// The file port is `ports.files` and nothing else, so replacing it (as
/// `resolver_device` does) keeps the helpers and the cycle on one port.
struct Device {
    portable: Arc<FakePortable>,
    state: Arc<RedbSyncStateStore>,
    ports: SyncPorts,
    settings: SyncSettings,
    _directory: tempfile::TempDir,
}

impl Device {
    fn new(store: &MemoryRemoteStore, name: &str) -> Self {
        let directory = tempfile::tempdir().unwrap();
        let state =
            Arc::new(RedbSyncStateStore::open(&directory.path().join("sync/state.redb")).unwrap());
        let portable = Arc::new(FakePortable::new());
        let paths = PathResolver::with_base_dirs(
            directory.path().join("config").try_into().unwrap(),
            directory.path().join("data").try_into().unwrap(),
        );
        let ports = SyncPorts {
            state: state.clone(),
            settings: Arc::new(NoSettings),
            secrets: Arc::new(NoSecrets),
            remote: Arc::new(FixedFactory(Arc::new(store.connect()))),
            portable: portable.clone(),
            files: Arc::new(FakeFiles::default()),
            snapshots: Arc::new(NoSnapshots),
            status: Arc::new(NoStatus),
            paths: paths.clone(),
            shutdown: tokio_util::sync::CancellationToken::new(),
        };
        Self {
            portable,
            state,
            ports,
            settings: SyncSettings {
                enabled: true,
                device_name: name.to_owned(),
                ..Default::default()
            },
            _directory: directory,
        }
    }

    async fn sync(&self, store: &MemoryRemoteStore) -> super::engine::CycleReport {
        let mut status = SyncStatus::default();
        run_cycle(CycleInput {
            ports: &self.ports,
            store: Arc::new(store.connect()),
            settings: &self.settings,
            status: &mut status,
            retry_blocked: false,
        })
        .await
        .unwrap()
    }

    fn put_file(&self, name: &str, bytes: &[u8]) {
        let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
        // Both the guarded capture and the file port see a locally written file.
        self.portable.capture_file(logical.clone(), bytes.to_vec());
        self.ports.files.write_text(&logical, bytes).unwrap();
    }

    fn read_file(&self, name: &str) -> Option<Vec<u8>> {
        let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
        self.ports.files.read_text(&logical).unwrap()
    }

    /// Registers a managed local profile, as the profiles owner would.
    fn add_local_profile(&self, file: &str) {
        let mut state = self.portable.documents.lock().unwrap();
        let uid =
            nyanpasu_config::profile::ProfileId(format!("p{}", file.trim_end_matches(".yaml")));
        let item = nyanpasu_config::profile::ProfileItem {
            uid: uid.clone(),
            metadata: nyanpasu_config::profile::ProfileMetadata {
                name: file.to_owned(),
                desc: None,
                custom_name: true,
            },
            definition: nyanpasu_config::profile::ProfileDefinition::Config {
                config: nyanpasu_config::profile::ConfigDefinition::File(
                    nyanpasu_config::profile::FileConfig {
                        source: nyanpasu_config::profile::ProfileSource::Local {
                            binding: nyanpasu_config::profile::LocalBinding::Managed {
                                materialized: nyanpasu_config::profile::MaterializedFile {
                                    file: nyanpasu_config::profile::ManagedProfilePath::new(file)
                                        .unwrap(),
                                    updated_at: None,
                                },
                            },
                        },
                        transforms: Vec::new(),
                    },
                ),
            },
        };
        state.profiles.items.insert(uid, item);
        state.version += 1;
    }

    fn set_theme(&self, theme: nyanpasu_config::application::ThemeMode) {
        let mut state = self.portable.documents.lock().unwrap();
        state.application.theme_mode = theme;
        state.version += 1;
    }

    fn theme(&self) -> nyanpasu_config::application::ThemeMode {
        self.portable
            .documents
            .lock()
            .unwrap()
            .application
            .theme_mode
    }

    fn set_language(&self, language: nyanpasu_config::application::I18nLanguage) {
        let mut state = self.portable.documents.lock().unwrap();
        state.application.language = language;
        state.version += 1;
    }

    fn language(&self) -> nyanpasu_config::application::I18nLanguage {
        self.portable.documents.lock().unwrap().application.language
    }
}

fn store() -> MemoryRemoteStore {
    MemoryRemoteStore::new(ConditionalCreate::Honored)
}

/// Runs one cycle for the device with an explicit retry flag.
async fn sync_with(
    device: &Device,
    vault: &MemoryRemoteStore,
    retry_blocked: bool,
) -> super::engine::CycleReport {
    let mut status = SyncStatus::default();
    run_cycle(CycleInput {
        ports: &device.ports,
        store: Arc::new(vault.connect()),
        settings: &device.settings,
        status: &mut status,
        retry_blocked,
    })
    .await
    .unwrap()
}

/// A refused pull keeps the baseline and is not retried until the user asks.
#[tokio::test]
async fn a_refused_apply_is_blocked_and_not_retried_unchanged() {
    let vault = store();
    // The device establishes its baseline first, then the remote moves, so the
    // device's next cycle plans a pull.
    let device = Device::new(&vault, "device");
    device.sync(&vault).await;
    let publisher = Device::new(&vault, "publisher");
    publisher.sync(&vault).await;
    publisher.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    publisher.sync(&vault).await;

    device.portable.script(ApplyOutcome::Refused {
        reason: "the core rejected the candidate".to_owned(),
    });
    let report = sync_with(&device, &vault, false).await;
    assert!(
        report
            .blocked
            .iter()
            .any(|item| matches!(item.reason, SyncBlockedReason::RuntimeRefused { .. })),
        "{:?}",
        report.blocked
    );
    let loaded = device.state.load().unwrap();
    assert!(
        loaded
            .blocked
            .iter()
            .any(|record| record.logical.as_str() == "app/application"),
        "{:?}",
        loaded.blocked
    );
    // The refused document kept its old base.
    let baseline = loaded
        .baseline_documents
        .get(&LogicalPath::parse("app/application").unwrap())
        .expect("a baseline document");
    assert_eq!(
        baseline.payload["theme_mode"],
        serde_json::json!("system"),
        "the refused unit keeps its base"
    );

    // A scheduled cycle does not retry the unchanged candidate.
    let before = super::engine::list_commits(&vault).await.unwrap();
    let scheduled = sync_with(&device, &vault, false).await;
    assert_eq!(super::engine::list_commits(&vault).await.unwrap(), before);
    assert!(
        scheduled
            .blocked
            .iter()
            .any(|item| matches!(item.reason, SyncBlockedReason::RuntimeRefused { .. })),
        "{:?}",
        scheduled.blocked
    );
    assert_eq!(
        device.theme(),
        nyanpasu_config::application::ThemeMode::System,
        "the refusal is still in force"
    );

    // An explicit retry applies it.
    let retried = sync_with(&device, &vault, true).await;
    assert!(!retried.replan);
    assert_eq!(
        device.theme(),
        nyanpasu_config::application::ThemeMode::Dark,
        "an explicit retry applies the refused candidate"
    );
    assert!(
        device.state.load().unwrap().blocked.is_empty(),
        "the record is cleared once the candidate applies"
    );
}

/// A transient check failure keeps no record and is retried next cycle.
#[tokio::test]
async fn a_transient_failure_is_retried_and_keeps_no_record() {
    let vault = store();
    let device = Device::new(&vault, "device");
    device.sync(&vault).await;
    let publisher = Device::new(&vault, "publisher");
    publisher.sync(&vault).await;
    publisher.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    publisher.sync(&vault).await;

    device.portable.script(ApplyOutcome::Unavailable {
        reason: "the candidate could not be checked".to_owned(),
    });
    let report = sync_with(&device, &vault, false).await;
    assert!(
        report
            .blocked
            .iter()
            .any(|item| matches!(item.reason, SyncBlockedReason::RuntimeUnavailable { .. })),
        "{:?}",
        report.blocked
    );
    assert!(
        device.state.load().unwrap().blocked.is_empty(),
        "a transient failure is not recorded as a refusal"
    );

    // The next scheduled cycle retries and applies.
    let retried = sync_with(&device, &vault, false).await;
    assert_eq!(
        device.theme(),
        nyanpasu_config::application::ThemeMode::Dark,
        "{retried:?}"
    );
}

/// A committed mutation whose runtime application is deferred still advances
/// the baseline, because the source was saved.
#[tokio::test]
async fn a_deferred_commit_advances_the_baseline() {
    let vault = store();
    let device = Device::new(&vault, "device");
    device.sync(&vault).await;
    let publisher = Device::new(&vault, "publisher");
    publisher.sync(&vault).await;
    publisher.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    publisher.sync(&vault).await;

    // The owner commits the source but reports a deferral; the fake still
    // records the committed document because a deferral is not a failed write.
    device
        .portable
        .script(ApplyOutcome::Committed { deferred: true });
    let report = sync_with(&device, &vault, false).await;
    assert!(report.blocked.is_empty(), "{:?}", report.blocked);
    let loaded = device.state.load().unwrap();
    assert_eq!(
        loaded
            .baseline_documents
            .get(&LogicalPath::parse("app/application").unwrap())
            .expect("a baseline document")
            .payload["theme_mode"],
        serde_json::json!("dark"),
        "a deferred commit still advances the baseline"
    );
    assert_eq!(
        device.theme(),
        nyanpasu_config::application::ThemeMode::Dark,
        "the deferred commit saved the source"
    );
}

/// An owner that moved during the cycle asks for a replan rather than a
/// refusal, and the next cycle converges.
#[tokio::test]
async fn a_stale_version_asks_for_a_replan() {
    let vault = store();
    let device = Device::new(&vault, "device");
    device.sync(&vault).await;
    let publisher = Device::new(&vault, "publisher");
    publisher.sync(&vault).await;
    publisher.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    publisher.sync(&vault).await;

    device.portable.script(ApplyOutcome::VersionConflict);
    let report = sync_with(&device, &vault, false).await;
    assert!(report.replan, "a stale version asks for a replan");
    assert!(report.blocked.is_empty());

    // A fresh cycle sees the current version and applies.
    let converged = sync_with(&device, &vault, false).await;
    assert!(!converged.replan);
    assert_eq!(
        device.theme(),
        nyanpasu_config::application::ThemeMode::Dark,
        "{converged:?}"
    );
}

/// Records the pre-images a cycle hands to the snapshot port.
#[derive(Default)]
struct RecordingSnapshots {
    captured: Mutex<Option<BTreeMap<LogicalPath, Vec<u8>>>>,
}

impl SyncSnapshotPort for RecordingSnapshots {
    fn capture(&self, pre_images: &BTreeMap<LogicalPath, Vec<u8>>) -> Result<String, ApplyError> {
        *self.captured.lock().unwrap() = Some(pre_images.clone());
        Ok("cycle-test".to_owned())
    }

    fn restore(&self, _snapshot_id: &str) -> Result<(), ApplyError> {
        Ok(())
    }
}

/// A device whose file port answers with content that differs from the guarded
/// capture, standing in for a write that lands after the guard is released.
struct MismatchedDevice {
    portable: Arc<FakePortable>,
    snapshots: Arc<RecordingSnapshots>,
    state: Arc<RedbSyncStateStore>,
    ports: SyncPorts,
    settings: SyncSettings,
    _directory: tempfile::TempDir,
}

impl MismatchedDevice {
    fn new(store: &MemoryRemoteStore) -> Self {
        let directory = tempfile::tempdir().unwrap();
        let state =
            Arc::new(RedbSyncStateStore::open(&directory.path().join("sync/state.redb")).unwrap());
        let portable = Arc::new(FakePortable::new());
        let snapshots = Arc::new(RecordingSnapshots::default());
        let paths = PathResolver::with_base_dirs(
            directory.path().join("config").try_into().unwrap(),
            directory.path().join("data").try_into().unwrap(),
        );
        let ports = SyncPorts {
            state: state.clone(),
            settings: Arc::new(NoSettings),
            secrets: Arc::new(NoSecrets),
            remote: Arc::new(FixedFactory(Arc::new(store.connect()))),
            portable: portable.clone(),
            files: Arc::new(FakeFiles::default()),
            snapshots: snapshots.clone(),
            status: Arc::new(NoStatus),
            paths,
            shutdown: tokio_util::sync::CancellationToken::new(),
        };
        Self {
            portable,
            snapshots,
            state,
            ports,
            settings: SyncSettings {
                enabled: true,
                device_name: "mismatched".to_owned(),
                ..Default::default()
            },
            _directory: directory,
        }
    }

    fn add_local_profile(&self, file: &str) {
        let mut state = self.portable.documents.lock().unwrap();
        let uid =
            nyanpasu_config::profile::ProfileId(format!("p{}", file.trim_end_matches(".yaml")));
        state.profiles.items.insert(
            uid.clone(),
            nyanpasu_config::profile::ProfileItem {
                uid,
                metadata: nyanpasu_config::profile::ProfileMetadata {
                    name: file.to_owned(),
                    desc: None,
                    custom_name: true,
                },
                definition: nyanpasu_config::profile::ProfileDefinition::Config {
                    config: nyanpasu_config::profile::ConfigDefinition::File(
                        nyanpasu_config::profile::FileConfig {
                            source: nyanpasu_config::profile::ProfileSource::Local {
                                binding: nyanpasu_config::profile::LocalBinding::Managed {
                                    materialized: nyanpasu_config::profile::MaterializedFile {
                                        file: nyanpasu_config::profile::ManagedProfilePath::new(
                                            file,
                                        )
                                        .unwrap(),
                                        updated_at: None,
                                    },
                                },
                            },
                            transforms: Vec::new(),
                        },
                    ),
                },
            },
        );
        state.version += 1;
    }

    async fn sync(&self, store: &MemoryRemoteStore) -> super::engine::CycleReport {
        let mut status = SyncStatus::default();
        run_cycle(CycleInput {
            ports: &self.ports,
            store: Arc::new(store.connect()),
            settings: &self.settings,
            status: &mut status,
            retry_blocked: false,
        })
        .await
        .unwrap()
    }
}

/// The bytes a cycle uploads and snapshots are the ones the guarded capture
/// returned, even if the file changed after the guard was released.
#[tokio::test]
async fn a_cycle_uses_the_guarded_capture_not_a_second_read() {
    let vault = store();
    let device = MismatchedDevice::new(&vault);
    device.add_local_profile("local.yaml");
    // The guarded capture holds these bytes; a later direct read would answer
    // with the different ones in the file port.
    let captured = b"committed: 1\n".to_vec();
    device.portable.capture_file(
        LogicalPath::parse("profiles/local.yaml").unwrap(),
        captured.clone(),
    );
    device
        .ports
        .files
        .write_text(
            &LogicalPath::parse("profiles/local.yaml").unwrap(),
            b"uncommitted: 2\n",
        )
        .unwrap();

    device.sync(&vault).await;

    let committed_hash = nyanpasu_config::sync::ObjectId::of(&captured);
    assert!(
        vault
            .keys()
            .iter()
            .any(|key| key.ends_with(committed_hash.as_str())),
        "the captured bytes must be uploaded: {:?}",
        vault.keys()
    );
}

/// A pull's pre-image is the bytes the guarded capture returned, not a later
/// read of the live file.
#[tokio::test]
async fn a_pull_snapshots_the_guarded_capture_not_a_second_read() {
    let vault = store();
    // The remote already holds a file the pulling device will overwrite.
    let publisher = Device::new(&vault, "publisher");
    publisher.add_local_profile("local.yaml");
    publisher.put_file("local.yaml", b"remote: 1\n");
    publisher.sync(&vault).await;

    // The second device holds the file with `committed`, while its file port
    // answers `rewritten`, standing in for a write after the guard.
    let device = MismatchedDevice::new(&vault);
    device.add_local_profile("local.yaml");
    let committed = b"committed: 1\n".to_vec();
    device.portable.capture_file(
        LogicalPath::parse("profiles/local.yaml").unwrap(),
        committed.clone(),
    );
    device
        .ports
        .files
        .write_text(
            &LogicalPath::parse("profiles/local.yaml").unwrap(),
            b"rewritten: 2\n",
        )
        .unwrap();

    device.sync(&vault).await;

    let snapshot = device.snapshots.captured.lock().unwrap().clone().unwrap();
    assert_eq!(
        snapshot.get(&LogicalPath::parse("profiles/local.yaml").unwrap()),
        Some(&committed),
        "a pre-image must be the captured pair, not a later read"
    );
    assert_eq!(
        device
            .ports
            .files
            .read_text(&LogicalPath::parse("profiles/local.yaml").unwrap())
            .unwrap()
            .unwrap(),
        b"rewritten: 2\n",
        "a write after the guard is not overwritten"
    );
}

#[tokio::test]
async fn a_backend_honouring_create_if_absent_gets_linear_history() {
    let vault = MemoryRemoteStore::new(ConditionalCreate::Honored);
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let format = nyanpasu_core_sync_format(&vault).await;
    assert_eq!(format, super::commit::CommitNaming::Exclusive);
    // Exclusive naming writes one commit per generation, with no id suffix.
    assert!(
        vault
            .keys()
            .iter()
            .any(|key| key == "commits/000000000001.json"),
        "{:?}",
        vault.keys()
    );
}

#[tokio::test]
async fn a_backend_ignoring_the_condition_gets_content_named_commits() {
    // The fake advertises create-if-absent but overwrites: the self-test must
    // trust the probe, not the flag.
    let vault = MemoryRemoteStore::new(ConditionalCreate::Ignored);
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let format = nyanpasu_core_sync_format(&vault).await;
    assert_eq!(format, super::commit::CommitNaming::Content);
    assert!(
        vault
            .keys()
            .iter()
            .any(|key| key.starts_with("commits/000000000001-")),
        "{:?}",
        vault.keys()
    );
}

#[tokio::test]
async fn a_webdav_like_backend_falls_back_to_content_naming() {
    let vault = MemoryRemoteStore::new(ConditionalCreate::Unsupported);
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let format = nyanpasu_core_sync_format(&vault).await;
    assert_eq!(format, super::commit::CommitNaming::Content);
}

/// Reads the vault format the way a device would.
async fn nyanpasu_core_sync_format(vault: &MemoryRemoteStore) -> super::commit::CommitNaming {
    let bytes = RemoteStore::get(vault, "format.json").await.unwrap();
    super::commit::VaultFormat::parse(&bytes)
        .unwrap()
        .commit_naming
}

#[tokio::test]
async fn a_second_device_pulls_the_first_devices_changes() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");

    first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    let report = first.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Synced));
    assert_eq!(report.pushed, 3, "the three documents are pushed");

    let report = second.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Synced));
    // Only the application document differs; the other two are equal on both
    // sides and join the baseline without a merge.
    assert_eq!(report.merged, 1, "{report:?}");
    assert_eq!(report.pulled, 0, "{report:?}");
    assert_eq!(
        second.theme(),
        nyanpasu_config::application::ThemeMode::Dark
    );
}

#[tokio::test]
async fn non_overlapping_edits_merge_without_a_conflict() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;

    first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    second.set_language(nyanpasu_config::application::I18nLanguage::Japanese);
    first.sync(&vault).await;
    let report = second.sync(&vault).await;

    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    assert_eq!(
        second.theme(),
        nyanpasu_config::application::ThemeMode::Dark
    );
    assert_eq!(
        second.language(),
        nyanpasu_config::application::I18nLanguage::Japanese
    );
    first.sync(&vault).await;
    assert_eq!(
        first.language(),
        nyanpasu_config::application::I18nLanguage::Japanese,
        "the merged field reaches the first device"
    );
}

#[tokio::test]
async fn a_profile_file_travels_between_devices() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    // The catalog must name the file for enumeration to select it.
    first.add_local_profile("local.yaml");
    first.put_file("local.yaml", b"proxies: []\n");
    first.sync(&vault).await;
    let report = second.sync(&vault).await;
    assert_eq!(
        second.read_file("local.yaml"),
        Some(b"proxies: []\n".to_vec()),
        "{report:?}"
    );
}

#[tokio::test]
async fn an_unchanged_vault_reports_up_to_date() {
    let vault = store();
    let device = Device::new(&vault, "only");
    device.sync(&vault).await;
    let report = device.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::UpToDate));
}

#[tokio::test]
async fn the_baseline_is_persisted_for_the_next_cycle() {
    let vault = store();
    let device = Device::new(&vault, "only");
    device.sync(&vault).await;
    let loaded: LoadedState = device.state.load().unwrap();
    assert!(loaded.meta.baseline_commit.is_some());
    assert_eq!(loaded.baseline.len(), 3);
    assert!(
        loaded
            .baseline_documents
            .contains_key(&LogicalPath::parse("app/application").unwrap())
    );
}

#[tokio::test]
async fn a_broken_state_store_stops_the_cycle() {
    struct Broken;
    impl SyncStateStore for Broken {
        fn load(&self) -> Result<LoadedState, StateError> {
            Err(StateError::MalformedPath {
                value: "../escape".to_owned(),
            })
        }
        fn save_baseline(
            &self,
            _meta: &SyncMeta,
            _baseline: &BTreeMap<LogicalPath, super::state::BaselineItem>,
            _documents: &BTreeMap<LogicalPath, PortableDocument>,
        ) -> Result<(), StateError> {
            Ok(())
        }
        fn save_conflicts(
            &self,
            _conflicts: &[nyanpasu_runtime_values::sync::SyncConflict],
        ) -> Result<(), StateError> {
            Ok(())
        }
        fn save_blocked(&self, _blocked: &[super::state::BlockedRecord]) -> Result<(), StateError> {
            Ok(())
        }
    }
    let vault = store();
    let directory = tempfile::tempdir().unwrap();
    let ports = SyncPorts {
        state: Arc::new(Broken),
        settings: Arc::new(NoSettings),
        secrets: Arc::new(NoSecrets),
        remote: Arc::new(FixedFactory(Arc::new(vault.connect()))),
        portable: Arc::new(FakePortable::new()),
        files: Arc::new(FakeFiles::default()),
        snapshots: Arc::new(NoSnapshots),
        status: Arc::new(NoStatus),
        paths: PathResolver::with_base_dirs(
            directory.path().join("config").try_into().unwrap(),
            directory.path().join("data").try_into().unwrap(),
        ),
        shutdown: tokio_util::sync::CancellationToken::new(),
    };
    let mut status = SyncStatus {
        phase: SyncPhase::Idle,
        ..SyncStatus::default()
    };
    let result = run_cycle(CycleInput {
        ports: &ports,
        store: Arc::new(vault.connect()),
        settings: &SyncSettings::default(),
        status: &mut status,
        retry_blocked: false,
    })
    .await;
    assert!(result.is_err(), "a broken baseline stops the cycle");
}

/// Runs one cycle and returns the status it left, to read what it recorded.
async fn status_after(device: &Device, vault: &MemoryRemoteStore) -> SyncStatus {
    let mut status = SyncStatus::default();
    run_cycle(CycleInput {
        ports: &device.ports,
        store: Arc::new(vault.connect()),
        settings: &device.settings,
        status: &mut status,
        retry_blocked: false,
    })
    .await
    .unwrap();
    status
}

#[tokio::test]
async fn a_synced_cycle_reports_what_it_moved() {
    let vault = store();
    let device = Device::new(&vault, "only");
    device.put_file("a.yaml", b"proxies: []\n");
    device.add_local_profile("a.yaml");
    let status = status_after(&device, &vault).await;
    assert_eq!(status.phase, SyncPhase::Idle);
    let changes = status
        .last_changes
        .expect("a completed cycle reports changes");
    assert!(changes.pushed > 0, "{changes:?}");
    assert_eq!(changes.pulled, 0);
    assert_eq!(changes.merged, 0);

    let other = Device::new(&vault, "other");
    let status = status_after(&other, &vault).await;
    let changes = status
        .last_changes
        .expect("a completed cycle reports changes");
    assert!(changes.pulled > 0, "{changes:?}");
    assert_eq!(changes.pushed, 0);
}

#[tokio::test]
async fn an_up_to_date_cycle_reports_zero_changes() {
    let vault = store();
    let device = Device::new(&vault, "only");
    device.sync(&vault).await;
    let status = status_after(&device, &vault).await;
    assert_eq!(status.last_result, Some(SyncOutcome::UpToDate));
    assert_eq!(status.last_changes, Some(SyncChanges::default()));
}

impl Device {
    /// Ports for an actor over this device's state and documents.
    fn actor_ports(&self, vault: &MemoryRemoteStore) -> SyncPorts {
        SyncPorts {
            state: self.state.clone(),
            settings: Arc::new(NoSettings),
            secrets: Arc::new(NoSecrets),
            remote: Arc::new(FixedFactory(Arc::new(vault.connect()))),
            portable: self.portable.clone(),
            files: self.ports.files.clone(),
            snapshots: Arc::new(NoSnapshots),
            status: Arc::new(NoStatus),
            paths: self.ports.paths.clone(),
            shutdown: tokio_util::sync::CancellationToken::new(),
        }
    }

    /// Starts the owner over this device, configured for the vault.
    async fn client(&self, vault: &MemoryRemoteStore) -> super::SyncClient {
        let settings = vault_settings(self);
        let (settings_tx, _settings_rx) = tokio::sync::watch::channel(settings.clone());
        let adapters: Arc<dyn RemoteStoreFactory> =
            Arc::new(FixedFactory(Arc::new(vault.connect())));
        super::SyncClient::spawn(
            self.actor_ports(vault),
            settings,
            Some(adapters),
            settings_tx,
            tokio_util::sync::CancellationToken::new(),
            &tokio_util::task::TaskTracker::new(),
        )
        .await
        .unwrap()
    }
}

/// Leaves `second` with open theme and language conflicts against `first`.
async fn two_open_conflicts(vault: &MemoryRemoteStore) -> (Device, Device) {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let first = Device::new(vault, "first");
    let second = Device::new(vault, "second");
    // Pin the baseline language so host locale defaults cannot match either side.
    first.set_language(I18nLanguage::English);
    second.set_language(I18nLanguage::English);
    first.sync(vault).await;
    second.sync(vault).await;
    first.set_theme(ThemeMode::Dark);
    first.set_language(I18nLanguage::Japanese);
    second.set_theme(ThemeMode::Light);
    second.set_language(I18nLanguage::Korean);
    first.sync(vault).await;
    let report = second.sync(vault).await;
    assert_eq!(report.conflicts.len(), 2, "{:?}", report.conflicts);
    (first, second)
}

fn resolution(
    conflict: &nyanpasu_runtime_values::sync::SyncConflict,
    choice: nyanpasu_runtime_values::sync::ConflictChoice,
) -> nyanpasu_runtime_values::sync::SyncResolution {
    nyanpasu_runtime_values::sync::SyncResolution {
        conflict_id: conflict.id.clone(),
        choice,
    }
}

#[tokio::test]
async fn a_batch_of_resolutions_is_consumed_by_one_cycle() {
    use nyanpasu_runtime_values::sync::ConflictChoice;
    let vault = store();
    let (_first, second) = two_open_conflicts(&vault).await;
    let client = second.client(&vault).await;
    let conflicts = client.conflicts().await.unwrap();
    let resolutions = conflicts
        .iter()
        .map(|conflict| {
            let choice = if conflict.unit.contains("theme") {
                ConflictChoice::Local
            } else {
                ConflictChoice::Remote
            };
            resolution(conflict, choice)
        })
        .collect();

    let report = client.resolve_conflicts(resolutions).await.unwrap();

    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    assert!(client.conflicts().await.unwrap().is_empty());
    assert_eq!(client.status().await.unwrap().open_conflicts, 0);
}

#[tokio::test]
async fn a_batch_with_an_unknown_conflict_records_nothing() {
    use nyanpasu_runtime_values::sync::{ConflictChoice, SyncResolution};
    let vault = store();
    let (_first, second) = two_open_conflicts(&vault).await;
    let client = second.client(&vault).await;
    let conflicts = client.conflicts().await.unwrap();
    let mut resolutions = vec![resolution(&conflicts[0], ConflictChoice::Local)];
    resolutions.push(SyncResolution {
        conflict_id: "missing".to_owned(),
        choice: ConflictChoice::Remote,
    });

    let result = client.resolve_conflicts(resolutions).await;

    assert!(result.is_err(), "{result:?}");
    let after = client.conflicts().await.unwrap();
    assert!(
        after.iter().all(|conflict| conflict.resolution.is_none()),
        "{after:?}"
    );
}

/// Settings that point the owner at the test vault.
fn vault_settings(device: &Device) -> SyncSettings {
    SyncSettings {
        provider: Some(ProviderConfig::Fs {
            root: "vault".to_owned(),
        }),
        ..device.settings.clone()
    }
}

#[tokio::test]
async fn a_connection_test_reports_an_empty_endpoint() {
    let vault = store();
    let device = Device::new(&vault, "only");
    let client = device.client(&vault).await;

    let report = client
        .test_connection(vault_settings(&device), None)
        .await
        .unwrap();

    assert_eq!(report.head, None);
}

#[tokio::test]
async fn a_connection_test_reports_the_head_of_an_existing_vault() {
    let vault = store();
    let publisher = Device::new(&vault, "publisher");
    publisher.put_file("a.yaml", b"proxies: []\n");
    publisher.add_local_profile("a.yaml");
    let published = publisher.sync(&vault).await;
    let joiner = Device::new(&vault, "joiner");
    let client = joiner.client(&vault).await;

    let report = client
        .test_connection(vault_settings(&joiner), None)
        .await
        .unwrap();

    let head = report.head.expect("the vault has a commit");
    assert_eq!(head.device_name, "publisher");
    assert_eq!(Some(head), published.head);
}

#[tokio::test]
async fn each_device_commits_under_its_own_stable_id() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.put_file("a.yaml", b"proxies: []\n");
    second.add_local_profile("a.yaml");
    second.sync(&vault).await;
    first.sync(&vault).await;
    first.set_theme(ThemeMode::Dark);
    first.sync(&vault).await;

    let store = vault.connect();
    let commits = super::engine::list_commits(&store).await.unwrap();
    let id_of = |name: &str| -> Vec<String> {
        let mut ids: Vec<String> = commits
            .iter()
            .filter(|commit| commit.device.name == name)
            .map(|commit| commit.device.id.as_str().to_owned())
            .collect();
        ids.dedup();
        ids
    };
    let first_ids = id_of("first");
    let second_ids = id_of("second");
    assert_eq!(first_ids.len(), 1, "{commits:?}");
    assert_eq!(second_ids.len(), 1, "{commits:?}");
    assert_ne!(first_ids, second_ids);
    assert_eq!(
        first.state.load().unwrap().meta.device_id.unwrap().as_str(),
        first_ids[0]
    );
}

#[tokio::test]
async fn devices_are_listed_once_each_newest_first() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.put_file("a.yaml", b"proxies: []\n");
    second.add_local_profile("a.yaml");
    second.sync(&vault).await;
    first.sync(&vault).await;
    first.set_theme(ThemeMode::Dark);
    let head = first.sync(&vault).await.head.expect("first committed");
    let client = second.client(&vault).await;

    let devices = client.devices().await.unwrap();

    let names: Vec<&str> = devices.iter().map(|device| device.name.as_str()).collect();
    assert_eq!(names, ["first", "second"]);
    assert_eq!(devices[0].generation, head.generation);
    assert_eq!(devices[0].last_commit_at, head.created_at);
    assert!(!devices[0].this_device);
    assert!(devices[1].this_device);
}

#[tokio::test]
async fn devices_are_not_listed_while_sync_is_off() {
    let vault = store();
    let device = Device::new(&vault, "only");
    let client = device.client(&vault).await;
    client.disable().await.unwrap();

    assert_eq!(
        client.devices().await,
        Err(super::SyncFailure::NotConfigured)
    );
}

/// A device whose file port is the production one: it serves only `profiles/`
/// and `icons/`, as the resolver's paths do.
fn resolver_device(store: &MemoryRemoteStore, name: &str) -> Device {
    let mut device = Device::new(store, name);
    let config = device.ports.paths.app_config_dir().to_owned();
    std::fs::create_dir_all(&config).unwrap();
    // An installed device has the three documents on disk, so the manifest
    // enumerates their rows.
    for file in ["application.yaml", "clash-config.yaml", "profiles.yaml"] {
        std::fs::write(config.join(file), b"{}").unwrap();
    }
    device.ports.files = Arc::new(crate::client::sync::ResolverFilePort::new(
        device.ports.paths.clone(),
    ));
    device
}

/// A device whose capture also follows its catalog, so what one cycle writes or
/// removes is what the next cycle scans.
fn owner_device(store: &MemoryRemoteStore, name: &str) -> Device {
    let device = resolver_device(store, name);
    *device.portable.owned_files.lock().unwrap() = Some(device.ports.files.clone());
    device
}

/// A document row names a configuration file, not a syncable file: the file
/// port refuses `app/*`, so a cycle must not ask it for one.
#[tokio::test]
async fn a_document_row_is_not_read_through_the_file_port() {
    let vault = store();
    let device = resolver_device(&vault, "only");

    let report = device.sync(&vault).await;

    assert!(
        report.blocked.is_empty(),
        "a document row must not be blocked: {:?}",
        report.blocked
    );
    assert_eq!(report.outcome, Some(SyncOutcome::Synced));
    assert_eq!(report.pushed, 3, "the three documents are pushed");

    let commits = super::engine::list_commits(&vault.connect())
        .await
        .unwrap()
        .len();
    let idle = device.sync(&vault).await;
    assert_eq!(idle.outcome, Some(SyncOutcome::UpToDate));
    assert_eq!(
        super::engine::list_commits(&vault.connect())
            .await
            .unwrap()
            .len(),
        commits,
        "an idle cycle writes no commit"
    );
}

/// A document row is not a file, so a remote tombstone for one cannot be
/// applied: the local projection is pushed back and the document survives.
/// Every pinned document key is exercised, because the pin is by key.
#[tokio::test]
async fn a_remote_tombstone_never_deletes_a_document() {
    let keys = super::engine::document_keys();
    assert_eq!(
        keys.iter().map(LogicalPath::as_str).collect::<Vec<_>>(),
        ["app/application", "app/clash", "app/profiles"],
        "the pinned set is the three configuration documents"
    );
    for key in keys {
        assert_tombstone_keeps_document(key.as_str()).await;
    }
}

/// Another device commits on top of the head, after `edit` changes its items.
async fn commit_elsewhere(
    vault: &MemoryRemoteStore,
    edit: impl FnOnce(
        &super::commit::CommitManifest,
        &mut BTreeMap<LogicalPath, super::commit::CommitItem>,
    ),
) {
    use super::commit::{CommitDevice, CommitManifest, DeviceId};
    use nyanpasu_contracts::sync::PutCondition;

    let store = vault.connect();
    let head = super::engine::list_commits(&store)
        .await
        .unwrap()
        .into_iter()
        .next()
        .expect("the vault has a head");
    let mut items = head.items.clone();
    edit(&head, &mut items);
    let manifest = CommitManifest::new(
        head.next_generation(),
        Some(head.id.clone()),
        head.child_ancestors(),
        CommitDevice {
            id: DeviceId::new("other"),
            name: "other".to_owned(),
        },
        "2026-12-26T00:00:00Z".to_owned(),
        None,
        items,
    )
    .unwrap();
    RemoteStore::put(
        &store,
        &format!("commits/{:012}.json", manifest.generation),
        manifest.to_bytes().unwrap().into(),
        PutCondition::IfAbsent,
    )
    .await
    .unwrap();
}

async fn assert_tombstone_keeps_document(key: &str) {
    use super::commit::{CommitItem, DeviceId, Tombstone, TombstoneBody};

    let vault = store();
    let device = resolver_device(&vault, "only");
    device.sync(&vault).await;
    let store = vault.connect();
    let committed = device.state.load().unwrap();
    let document = committed
        .baseline
        .get(&LogicalPath::parse(key).unwrap())
        .expect("the baseline holds the document")
        .sha256
        .clone();

    commit_elsewhere(&vault, |head, items| {
        items.insert(
            LogicalPath::parse(key).unwrap(),
            CommitItem::Deleted(Tombstone {
                deleted: TombstoneBody {
                    generation: head.next_generation(),
                    device: DeviceId::new("other"),
                    at: "2026-12-26T00:00:00Z".to_owned(),
                    last_sha256: document.clone(),
                },
            }),
        );
    })
    .await;

    let report = device.sync(&vault).await;

    assert!(
        report.blocked.is_empty(),
        "a tombstoned document must not be blocked: {:?}",
        report.blocked
    );
    assert!(
        report.conflicts.is_empty(),
        "the cycle restores the document, so it asks for no choice: {:?}",
        report.conflicts
    );
    assert_eq!(report.outcome, Some(SyncOutcome::Synced));
    assert_eq!(
        report.pushed, 1,
        "the document is published again instead of pulling its tombstone"
    );
    assert_eq!(report.pulled, 0);
    assert_eq!(
        device
            .state
            .load()
            .unwrap()
            .baseline
            .get(&LogicalPath::parse(key).unwrap())
            .map(|item| item.sha256.clone()),
        Some(document.clone()),
        "the document stays live on this device"
    );
    let head = super::engine::list_commits(&store)
        .await
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    assert_eq!(
        head.items[&LogicalPath::parse(key).unwrap()].sha256(),
        Some(&document),
        "the head carries the document live again"
    );

    assert!(device.state.load().unwrap().conflicts.is_empty());
    let next = device.sync(&vault).await;
    assert!(
        next.conflicts.is_empty(),
        "the restored document leaves no open conflict: {:?}",
        next.conflicts
    );
    assert_eq!(next.outcome, Some(SyncOutcome::UpToDate));
    assert!(device.state.load().unwrap().conflicts.is_empty());
}

/// Both devices withdraw the edits that conflicted, so the next plan is empty.
/// A restart reads the recorded conflicts back, so they must be gone from disk.
#[tokio::test]
async fn withdrawn_conflicts_do_not_return_after_a_restart() {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let vault = store();
    let (first, second) = two_open_conflicts(&vault).await;
    for device in [&first, &second] {
        device.set_theme(ThemeMode::System);
        device.set_language(I18nLanguage::English);
    }
    first.sync(&vault).await;
    let report = second.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::UpToDate));

    let client = second.client(&vault).await;

    assert_eq!(client.status().await.unwrap().open_conflicts, 0);
    assert_eq!(client.conflicts().await.unwrap(), Vec::new());
}

/// A refusal holds only while its candidate is on offer. Once the remote takes
/// the value back, publishing it again is a new offer.
#[tokio::test]
async fn a_withdrawn_refusal_does_not_block_the_same_value_later() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let device = Device::new(&vault, "device");
    device.sync(&vault).await;
    let publisher = Device::new(&vault, "publisher");
    publisher.sync(&vault).await;
    publisher.set_theme(ThemeMode::Dark);
    publisher.sync(&vault).await;
    device.portable.script(ApplyOutcome::Refused {
        reason: "the core rejected the candidate".to_owned(),
    });
    let refused = device.sync(&vault).await;
    assert_eq!(refused.outcome, Some(SyncOutcome::Degraded));

    publisher.set_theme(ThemeMode::System);
    publisher.sync(&vault).await;
    let withdrawn = device.sync(&vault).await;
    assert_eq!(withdrawn.outcome, Some(SyncOutcome::UpToDate));
    publisher.set_theme(ThemeMode::Dark);
    publisher.sync(&vault).await;
    let offered_again = device.sync(&vault).await;

    assert_eq!(offered_again.outcome, Some(SyncOutcome::Synced));
    assert_eq!(device.theme(), ThemeMode::Dark);
}

/// A file the scan cannot sync stays reported, but it changes nothing in the
/// vault, so an idle device must not add a commit per interval for it.
#[tokio::test]
async fn a_skipped_file_is_reported_without_a_commit() {
    let vault = store();
    let device = Device::new(&vault, "only");
    device.portable.capture_file(
        LogicalPath::parse("profiles/latin1.yaml").unwrap(),
        b"name: caf\xe9\n".to_vec(),
    );
    device.sync(&vault).await;
    let before = super::engine::list_commits(&vault.connect()).await.unwrap();

    let idle = device.sync(&vault).await;

    assert_eq!(idle.outcome, Some(SyncOutcome::Degraded));
    assert!(
        matches!(
            idle.blocked.as_slice(),
            [item] if item.reason == SyncBlockedReason::NotUtf8
        ),
        "{:?}",
        idle.blocked
    );
    assert_eq!(
        super::engine::list_commits(&vault.connect()).await.unwrap(),
        before
    );
}

#[tokio::test]
async fn a_skipped_profile_keeps_its_last_good_copy_and_retries_after_repair() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let publisher = resolver_device(&vault, "publisher");
    let peer = resolver_device(&vault, "peer");
    let path = LogicalPath::parse("profiles/local.yaml").unwrap();
    for device in [&publisher, &peer] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"original\n");
        device.sync(&vault).await;
    }
    let before = publisher.state.load().unwrap();
    publisher.put_file("local.yaml", b"invalid: \xff\n");
    publisher.set_theme(ThemeMode::Dark);
    let degraded = publisher.sync(&vault).await;
    assert_eq!(degraded.outcome, Some(SyncOutcome::Degraded));
    assert_eq!(degraded.pushed, 1, "only the theme can be published");
    assert_eq!(
        publisher.state.load().unwrap().baseline[&path],
        before.baseline[&path]
    );
    peer.sync(&vault).await;
    assert_eq!(peer.theme(), ThemeMode::Dark);
    assert_eq!(peer.read_file("local.yaml").unwrap(), b"original\n");

    peer.put_file("local.yaml", b"peer edit\n");
    peer.sync(&vault).await;
    let blocked = publisher.sync(&vault).await;
    assert_eq!(blocked.outcome, Some(SyncOutcome::Degraded));
    assert_eq!(
        publisher.read_file("local.yaml").unwrap(),
        b"invalid: \xff\n"
    );
    publisher.put_file("local.yaml", b"original\n");
    publisher.sync(&vault).await;
    assert_eq!(publisher.read_file("local.yaml").unwrap(), b"peer edit\n");
}

/// A device on an older version commits every interval without changing an item.
/// An idle device must follow that head: left behind, its commit drops out of
/// the ancestor window and the next merge has no base.
#[tokio::test]
async fn an_idle_device_follows_commits_that_change_nothing() {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.set_language(I18nLanguage::English);
    second.set_language(I18nLanguage::English);
    first.sync(&vault).await;
    second.sync(&vault).await;
    for _ in 0..=super::commit::MAX_ANCESTORS {
        commit_elsewhere(&vault, |_, _| {}).await;
    }
    let idle = second.sync(&vault).await;
    assert_eq!(idle.outcome, Some(SyncOutcome::UpToDate));
    assert!(!idle.diverged, "an idle cycle merges no branch");

    first.set_theme(ThemeMode::Dark);
    first.sync(&vault).await;
    second.set_language(I18nLanguage::Japanese);
    let merged = second.sync(&vault).await;

    assert_eq!(merged.conflicts, Vec::new());
    assert_eq!(second.theme(), ThemeMode::Dark);
    assert_eq!(second.language(), I18nLanguage::Japanese);
}

/// An idle cycle still checked the vault, so the status names the head it found
/// and when. The time is stored, because a restart shows it before any cycle.
#[tokio::test]
async fn an_idle_cycle_reports_the_head_and_the_sync_time() {
    let vault = store();
    let device = Device::new(&vault, "only");
    let head = device.sync(&vault).await.head.expect("the first commit");
    let mut stored = device.state.load().unwrap();
    stored.meta.last_success_at = Some(1);
    device
        .state
        .save_baseline(&stored.meta, &stored.baseline, &stored.baseline_documents)
        .unwrap();
    let client = device.client(&vault).await;
    assert_eq!(client.status().await.unwrap().last_success_at, Some(1));

    let report = client.sync_now().await.unwrap();

    assert_eq!(report.outcome, Some(SyncOutcome::UpToDate));
    let status = client.status().await.unwrap();
    assert_eq!(status.head, Some(head));
    assert!(status.last_success_at > Some(1), "{status:?}");
    let stored = device.state.load().unwrap();
    assert!(stored.meta.last_success_at > Some(1), "{:?}", stored.meta);
}
