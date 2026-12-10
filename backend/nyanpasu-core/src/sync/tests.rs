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
use nyanpasu_runtime_values::sync::{SyncBlockedReason, SyncOutcome, SyncPhase, SyncStatus};
use nyanpasu_state_engine::Version;

use super::{
    engine::{CycleInput, run_cycle},
    ports::{
        ApplyError, ApplyOutcome, CommittedDocument, CommittedProfiles, PortableStatePort,
        SyncFilePort, SyncPorts, SyncSnapshotPort, SyncStatusSink,
    },
    state::{LoadedState, RedbSyncStateStore, StateError, SyncMeta, SyncStateStore},
};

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
}

impl FakePortable {
    fn new() -> Self {
        Self {
            documents: Mutex::new(DeviceDocuments::default()),
            captured: Mutex::new(BTreeMap::new()),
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
        for (logical, bytes) in self.captured.lock().unwrap().iter() {
            if let Some(name) = logical.as_str().strip_prefix("profiles/") {
                files.insert(name.to_owned(), bytes.clone());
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
        state.profiles =
            nyanpasu_config::sync::apply_profiles(&state.profiles, merged).map_err(|error| {
                ApplyError::Rejected {
                    item: "app/profiles".to_owned(),
                    reason: error.to_string(),
                }
            })?;
        next_version(&mut state);
        Ok(scripted.unwrap_or(ApplyOutcome::Committed { deferred: false }))
    }

    async fn active_profile(&self) -> Option<String> {
        None
    }
}

#[derive(Default)]
struct FakeFiles {
    text: Mutex<BTreeMap<LogicalPath, Vec<u8>>>,
}

impl FakeFiles {
    fn put(&self, path: &str, bytes: &[u8]) {
        self.text
            .lock()
            .unwrap()
            .insert(LogicalPath::parse(path).unwrap(), bytes.to_vec());
    }

    fn get(&self, path: &str) -> Option<Vec<u8>> {
        self.text
            .lock()
            .unwrap()
            .get(&LogicalPath::parse(path).unwrap())
            .cloned()
    }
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

#[async_trait::async_trait]
impl SyncSnapshotPort for NoSnapshots {
    async fn backup_join(&self) -> Result<(), ApplyError> {
        Ok(())
    }

    fn capture(&self, _items: &BTreeMap<LogicalPath, Vec<u8>>) -> Result<String, ApplyError> {
        Ok("test".to_owned())
    }

    async fn restore(&self, _snapshot_id: &str) -> Result<(), ApplyError> {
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
struct Device {
    portable: Arc<FakePortable>,
    files: Arc<FakeFiles>,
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
        let files = Arc::new(FakeFiles::default());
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
            files: files.clone(),
            snapshots: Arc::new(NoSnapshots),
            status: Arc::new(NoStatus),
            paths: paths.clone(),
            shutdown: tokio_util::sync::CancellationToken::new(),
        };
        Self {
            portable,
            files,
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
        let meta = self.state.load().unwrap().meta;
        let mut status = SyncStatus::default();
        run_cycle(CycleInput {
            ports: &self.ports,
            store: Arc::new(store.connect()),
            meta: &meta,
            settings: &self.settings,
            status: &mut status,
            retry_blocked: false,
            approved_deletions: None,
        })
        .await
        .unwrap()
    }

    fn reopen_state(self) -> Self {
        let Self {
            portable,
            files,
            state,
            ports,
            settings,
            _directory,
        } = self;
        drop(state);
        drop(ports.state);
        let state =
            Arc::new(RedbSyncStateStore::open(&_directory.path().join("sync/state.redb")).unwrap());
        Self {
            portable,
            files,
            ports: SyncPorts {
                state: state.clone(),
                ..ports
            },
            state,
            settings,
            _directory,
        }
    }

    fn put_file(&self, name: &str, bytes: &[u8]) {
        let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
        // Both the guarded capture and the file port see a locally written file.
        self.portable.capture_file(logical.clone(), bytes.to_vec());
        self.files.put(&format!("profiles/{name}"), bytes);
    }

    fn read_file(&self, name: &str) -> Option<Vec<u8>> {
        self.files.get(&format!("profiles/{name}"))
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

async fn fixture_head(vault: &MemoryRemoteStore) -> super::commit::CommitManifest {
    let mut commits = Vec::new();
    for entry in vault.list("commits/").await.unwrap() {
        let bytes = vault.get(&entry.key).await.unwrap();
        commits.push(super::commit::CommitManifest::parse(&bytes).unwrap());
    }
    super::commit::head_of(commits).unwrap()
}

/// Runs one cycle for the device with an explicit retry flag.
async fn sync_with(
    device: &Device,
    vault: &MemoryRemoteStore,
    retry_blocked: bool,
) -> super::engine::CycleReport {
    let meta = device.state.load().unwrap().meta;
    let mut status = SyncStatus::default();
    run_cycle(CycleInput {
        ports: &device.ports,
        store: Arc::new(vault.connect()),
        meta: &meta,
        settings: &device.settings,
        status: &mut status,
        retry_blocked,
        approved_deletions: None,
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
    let scheduled = sync_with(&device, &vault, false).await;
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

#[async_trait::async_trait]
impl SyncSnapshotPort for RecordingSnapshots {
    async fn backup_join(&self) -> Result<(), ApplyError> {
        Ok(())
    }

    fn capture(&self, pre_images: &BTreeMap<LogicalPath, Vec<u8>>) -> Result<String, ApplyError> {
        *self.captured.lock().unwrap() = Some(pre_images.clone());
        Ok("cycle-test".to_owned())
    }

    async fn restore(&self, _snapshot_id: &str) -> Result<(), ApplyError> {
        Ok(())
    }
}

/// A device whose file port answers with content that differs from the guarded
/// capture, standing in for a write that lands after the guard is released.
struct MismatchedDevice {
    portable: Arc<FakePortable>,
    files: Arc<FakeFiles>,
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
        let files = Arc::new(FakeFiles::default());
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
            files: files.clone(),
            snapshots: snapshots.clone(),
            status: Arc::new(NoStatus),
            paths,
            shutdown: tokio_util::sync::CancellationToken::new(),
        };
        Self {
            portable,
            files,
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
        let meta = self.state.load().unwrap().meta;
        let mut status = SyncStatus::default();
        run_cycle(CycleInput {
            ports: &self.ports,
            store: Arc::new(store.connect()),
            meta: &meta,
            settings: &self.settings,
            status: &mut status,
            retry_blocked: false,
            approved_deletions: None,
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
    device.files.put("profiles/local.yaml", b"uncommitted: 2\n");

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
    device.files.put("profiles/local.yaml", b"rewritten: 2\n");

    device.sync(&vault).await;

    let snapshot = device.snapshots.captured.lock().unwrap().clone().unwrap();
    assert_eq!(
        snapshot.get(&LogicalPath::parse("profiles/local.yaml").unwrap()),
        Some(&committed),
        "a pre-image must be the captured pair, not a later read"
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
    // A fresh device's default theme is not a conflicting edit.
    assert_eq!(report.merged, 0, "{report:?}");
    assert_eq!(report.pulled, 1, "{report:?}");
    assert!(report.conflicts.is_empty(), "{report:?}");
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
async fn a_non_utf8_profile_is_not_a_remote_deletion() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    let original = b"proxies: []\n";
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", original);
        device.sync(&vault).await;
    }
    let baseline = first.state.load().unwrap().baseline[&logical].clone();

    // The catalog still names the file, but its contents cannot be decoded.
    first.put_file("local.yaml", &[0xff]);
    let report = first.sync(&vault).await;
    assert!(report.blocked.iter().any(|item| {
        item.item == logical.as_str() && item.reason == SyncBlockedReason::NotUtf8
    }));
    assert_eq!(
        first.state.load().unwrap().baseline.get(&logical),
        Some(&baseline)
    );
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&baseline.sha256)
    );

    second.sync(&vault).await;
    assert_eq!(second.read_file("local.yaml"), Some(original.to_vec()));
}

#[tokio::test]
async fn a_failed_guarded_profile_read_is_not_a_remote_deletion() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    let original = b"proxies: []\n";
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", original);
        device.sync(&vault).await;
    }
    let baseline = first.state.load().unwrap().baseline[&logical].clone();

    // The adapter could not read the managed file in the guarded capture.
    first.portable.captured.lock().unwrap().remove(&logical);
    let report = first.sync(&vault).await;
    assert!(
        report
            .blocked
            .iter()
            .any(|item| item.item == logical.as_str())
    );
    assert_eq!(
        first.state.load().unwrap().baseline.get(&logical),
        Some(&baseline)
    );
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&baseline.sha256)
    );

    second.sync(&vault).await;
    assert_eq!(second.read_file("local.yaml"), Some(original.to_vec()));
}

#[tokio::test]
async fn a_corrupt_remote_profile_does_not_advance_the_baseline() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    let original = b"proxies: []\n";
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", original);
        device.sync(&vault).await;
    }
    let baseline = second.state.load().unwrap().baseline[&logical].clone();

    first.put_file("local.yaml", b"proxies: []\nmode: rule\n");
    first.sync(&vault).await;
    let hash = first.state.load().unwrap().baseline[&logical]
        .sha256
        .clone();
    let key = vault
        .keys()
        .into_iter()
        .find(|key| key.ends_with(hash.as_str()))
        .unwrap();
    // Model storage corruption using the in-memory test adapter only.
    vault
        .put(
            &key,
            b"corrupt".to_vec().into(),
            nyanpasu_contracts::sync::PutCondition::Any,
        )
        .await
        .unwrap();

    let report = second.sync(&vault).await;
    assert!(
        report
            .blocked
            .iter()
            .any(|item| item.item == logical.as_str())
    );
    assert_eq!(second.read_file("local.yaml"), Some(original.to_vec()));
    assert_eq!(
        second.state.load().unwrap().baseline.get(&logical),
        Some(&baseline)
    );
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&hash)
    );
}

#[tokio::test]
async fn a_corrupt_remote_document_does_not_advance_the_baseline() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("app/application").unwrap();
    first.sync(&vault).await;
    second.sync(&vault).await;
    let before = second.state.load().unwrap();

    first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    first.sync(&vault).await;
    let hash = first.state.load().unwrap().baseline[&logical]
        .sha256
        .clone();
    let key = vault
        .keys()
        .into_iter()
        .find(|key| key.ends_with(hash.as_str()))
        .unwrap();
    vault
        .put(
            &key,
            b"corrupt".to_vec().into(),
            nyanpasu_contracts::sync::PutCondition::Any,
        )
        .await
        .unwrap();

    let report = second.sync(&vault).await;
    assert!(
        report
            .blocked
            .iter()
            .any(|item| item.item == logical.as_str())
    );
    assert_eq!(
        second.theme(),
        nyanpasu_config::application::ThemeMode::System
    );
    let after = second.state.load().unwrap();
    assert_eq!(after.baseline.get(&logical), before.baseline.get(&logical));
    assert_eq!(
        after.baseline_documents.get(&logical),
        before.baseline_documents.get(&logical)
    );
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&hash)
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
        meta: &SyncMeta::default(),
        settings: &SyncSettings::default(),
        status: &mut status,
        retry_blocked: false,
        approved_deletions: None,
    })
    .await;
    assert!(result.is_err(), "a broken baseline stops the cycle");
}

/// Simulates a newer device writing a valid projection and a new immutable
/// commit through the memory-only vault. The older owner remains unchanged.
async fn publish_application_fixture(
    vault: &MemoryRemoteStore,
    document: &PortableDocument,
) -> nyanpasu_config::sync::ObjectId {
    use super::commit::{
        ChangedAt, CommitCodec, CommitDevice, CommitItem, CommitManifest, DeviceId, LiveItem,
    };
    use nyanpasu_contracts::sync::PutCondition;

    let head = fixture_head(vault).await;
    let generation = head.next_generation();
    let bytes = document.to_canonical_bytes();
    let hash = document.object_id();
    let size = bytes.len() as u64;
    let device = CommitDevice {
        id: DeviceId::new("newer-fixture"),
        name: "newer-fixture".to_owned(),
    };
    vault
        .put(
            &format!("objects/{}/{}", &hash.as_str()[..2], hash.as_str()),
            bytes.into(),
            PutCondition::IfAbsent,
        )
        .await
        .unwrap();
    let mut items = head.items.clone();
    items.insert(
        LogicalPath::parse("app/application").unwrap(),
        CommitItem::Live(LiveItem {
            codec: CommitCodec::Document,
            sha256: hash.clone(),
            size,
            portable_revision: Some(document.portable_revision),
            changed: ChangedAt {
                generation,
                device: device.id.clone(),
            },
        }),
    );
    let next = CommitManifest::new(
        generation,
        Some(head.id.clone()),
        head.child_ancestors(),
        device,
        "2026-12-08T00:00:00Z".to_owned(),
        None,
        items,
    )
    .unwrap();
    // This fixture uses the honored conditional-create store.
    vault
        .put(
            &format!("commits/{generation:012}.json"),
            next.to_bytes().unwrap().into(),
            PutCondition::IfAbsent,
        )
        .await
        .unwrap();
    hash
}

#[tokio::test]
async fn an_older_device_preserves_additive_portable_fields() {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let vault = store();
    let newer = Device::new(&vault, "newer");
    let older = Device::new(&vault, "older");
    newer.sync(&vault).await;
    older.sync(&vault).await;
    let logical = LogicalPath::parse("app/application").unwrap();
    let mut projected = newer.state.load().unwrap().baseline_documents[&logical].clone();
    projected.payload.insert(
        "fixture_future_field".to_owned(),
        serde_json::json!("preserve me"),
    );
    projected
        .payload
        .insert("theme_mode".to_owned(), serde_json::json!("dark"));
    let hash = publish_application_fixture(&vault, &projected).await;

    older.sync(&vault).await;
    let settled = fixture_head(&vault).await.id;
    for _ in 0..2 {
        let report = older.sync(&vault).await;
        assert!(report.conflicts.is_empty(), "{report:?}");
        assert_eq!(older.theme(), ThemeMode::Dark);
        let head = fixture_head(&vault).await;
        assert_eq!(head.items[&logical].sha256(), Some(&hash));
        assert_eq!(
            head.id, settled,
            "unchanged known units must not create another commit"
        );
    }

    older.set_language(I18nLanguage::Japanese);
    older.sync(&vault).await;
    let head = fixture_head(&vault).await;
    let hash = head.items[&logical].sha256().unwrap().as_str();
    let bytes = vault
        .get(&format!("objects/{}/{}", &hash[..2], hash))
        .await
        .unwrap();
    let merged = PortableDocument::from_bytes(&bytes).unwrap();
    assert_eq!(
        merged.payload["fixture_future_field"],
        projected.payload["fixture_future_field"]
    );
    assert_eq!(
        merged.payload["language"],
        serde_json::to_value(I18nLanguage::Japanese).unwrap()
    );
}

#[tokio::test]
async fn a_newer_portable_revision_remains_intact_in_manual_mode() {
    assert_newer_revision_protected(nyanpasu_config::sync::ConflictPolicy::Manual).await;
}

#[tokio::test]
async fn a_newer_portable_revision_remains_intact_under_local_wins() {
    assert_newer_revision_protected(nyanpasu_config::sync::ConflictPolicy::LocalWins).await;
}

#[tokio::test]
async fn a_newer_portable_revision_remains_intact_under_remote_wins() {
    assert_newer_revision_protected(nyanpasu_config::sync::ConflictPolicy::RemoteWins).await;
}

async fn assert_newer_revision_protected(policy: nyanpasu_config::sync::ConflictPolicy) {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let newer = Device::new(&vault, "newer");
    let mut older = Device::new(&vault, "older");
    newer.sync(&vault).await;
    older.sync(&vault).await;
    older.settings.conflict_policy = policy;
    older.set_theme(ThemeMode::Light);
    let logical = LogicalPath::parse("app/application").unwrap();
    let baseline = older.state.load().unwrap().baseline[&logical].clone();
    let mut projected = newer.state.load().unwrap().baseline_documents[&logical].clone();
    projected.portable_revision += 1;
    projected
        .payload
        .insert("theme_mode".to_owned(), serde_json::json!("dark"));
    let hash = publish_application_fixture(&vault, &projected).await;
    let report = older.sync(&vault).await;
    assert!(
        report
            .blocked
            .iter()
            .any(|item| item.item == logical.as_str()),
        "{report:?}"
    );
    assert_eq!(older.theme(), ThemeMode::Light);
    assert_eq!(
        older.state.load().unwrap().baseline.get(&logical),
        Some(&baseline)
    );
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&hash)
    );
}

#[tokio::test]
async fn replacing_a_vault_never_deletes_a_previously_synced_local_file() {
    let old_vault = store();
    let new_vault = store();
    let first = Device::new(&old_vault, "first");
    let second = Device::new(&new_vault, "second");
    first.add_local_profile("local.yaml");
    first.put_file("local.yaml", b"proxies: []\n");
    first.sync(&old_vault).await;
    assert!(first.sync(&new_vault).await.vault_changed);
    assert_eq!(
        first.read_file("local.yaml"),
        Some(b"proxies: []\n".to_vec())
    );
    second.sync(&new_vault).await;
    assert_eq!(
        second.read_file("local.yaml"),
        Some(b"proxies: []\n".to_vec())
    );
    assert!(!first.sync(&new_vault).await.vault_changed);
}

#[tokio::test]
async fn an_initialized_replacement_vault_is_joined_without_local_deletion() {
    let old_vault = store();
    let new_vault = store();
    let first = Device::new(&old_vault, "first");
    let second = Device::new(&new_vault, "second");
    first.add_local_profile("local.yaml");
    first.put_file("local.yaml", b"proxies: []\n");
    first.sync(&old_vault).await;
    second.add_local_profile("remote.yaml");
    second.put_file("remote.yaml", b"mode: rule\n");
    second.sync(&new_vault).await;

    assert!(first.sync(&new_vault).await.vault_changed);
    assert_eq!(
        first.read_file("local.yaml"),
        Some(b"proxies: []\n".to_vec())
    );
    assert_eq!(
        first.read_file("remote.yaml"),
        Some(b"mode: rule\n".to_vec())
    );
    let format =
        super::commit::VaultFormat::parse(&new_vault.get("format.json").await.unwrap()).unwrap();
    assert_eq!(
        first.state.load().unwrap().meta.vault_id,
        Some(format.vault_id)
    );
}

#[tokio::test]
async fn a_fast_forward_beyond_the_ancestor_cache_merges_disjoint_edits() {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    second.set_language(I18nLanguage::Japanese);
    // Run enough real commits to move outside the manifest's 64-entry cache.
    for index in 0..100 {
        first.set_theme(if index % 2 == 0 {
            ThemeMode::Light
        } else {
            ThemeMode::Dark
        });
        first.sync(&vault).await;
    }
    let report = second.sync(&vault).await;
    assert!(!report.diverged, "{report:?}");
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(second.theme(), ThemeMode::Dark);
    assert_eq!(second.language(), I18nLanguage::Japanese);
    first.sync(&vault).await;
    assert_eq!(first.language(), I18nLanguage::Japanese);
}

#[tokio::test]
async fn a_truncated_parent_chain_is_not_evidence_of_deletion() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"proxies: []\n");
        device.sync(&vault).await;
    }
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    let hash = second.state.load().unwrap().baseline[&logical]
        .sha256
        .clone();
    // Remove the catalog entry and its captured bytes on the other device.
    first
        .portable
        .documents
        .lock()
        .unwrap()
        .profiles
        .items
        .clear();
    first.portable.captured.lock().unwrap().remove(&logical);
    first.files.remove_text(&logical).unwrap();
    first.sync(&vault).await;
    let intervening = fixture_head(&vault).await.generation;
    first.set_theme(ThemeMode::Dark);
    first.sync(&vault).await;
    // The verified head no longer has a parent chain back to the baseline.
    vault
        .delete(&format!("commits/{intervening:012}.json"))
        .await
        .unwrap();
    assert!(second.sync(&vault).await.diverged);
    assert_eq!(
        second.read_file("local.yaml"),
        Some(b"proxies: []\n".to_vec())
    );
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&hash)
    );
}

/// Gates the commit phase only. Both cycles must finish reading and planning
/// before either writes the next generation.
struct CommitGate {
    store: MemoryRemoteStore,
    barrier: Arc<tokio::sync::Barrier>,
    prefix: String,
}

#[async_trait::async_trait]
impl RemoteStore for CommitGate {
    fn capabilities(&self) -> nyanpasu_contracts::sync::RemoteCapabilities {
        self.store.capabilities()
    }

    async fn check(&self) -> Result<(), RemoteError> {
        self.store.check().await
    }

    async fn list(
        &self,
        prefix: &str,
    ) -> Result<Vec<nyanpasu_contracts::sync::RemoteEntry>, RemoteError> {
        self.store.list(prefix).await
    }

    async fn get(&self, key: &str) -> Result<bytes::Bytes, RemoteError> {
        self.store.get(key).await
    }

    async fn put(
        &self,
        key: &str,
        body: bytes::Bytes,
        condition: nyanpasu_contracts::sync::PutCondition,
    ) -> Result<(), RemoteError> {
        if key.starts_with(&self.prefix) {
            self.barrier.wait().await;
        }
        self.store.put(key, body, condition).await
    }

    async fn delete(&self, key: &str) -> Result<(), RemoteError> {
        self.store.delete(key).await
    }
}

async fn gated_cycle(device: &Device, store: Arc<dyn RemoteStore>) -> super::engine::CycleReport {
    let meta = device.state.load().unwrap().meta;
    let mut status = SyncStatus::default();
    run_cycle(CycleInput {
        ports: &device.ports,
        store,
        meta: &meta,
        settings: &device.settings,
        status: &mut status,
        retry_blocked: false,
        approved_deletions: None,
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn an_exclusive_commit_loser_keeps_its_local_edit() {
    assert_concurrent_edits_converge(ConditionalCreate::Honored).await;
}

#[tokio::test]
async fn a_content_named_sibling_merges_against_the_common_ancestor() {
    assert_concurrent_edits_converge(ConditionalCreate::Unsupported).await;
}

#[tokio::test]
async fn a_content_named_fork_uses_ancestor_hashes_for_files() {
    let vault = MemoryRemoteStore::new(ConditionalCreate::Unsupported);
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        for name in ["a.yaml", "b.yaml"] {
            device.add_local_profile(name);
            device.put_file(name, b"base: 1\n");
        }
        device.sync(&vault).await;
    }
    let generation = fixture_head(&vault).await.next_generation();
    first.put_file("a.yaml", b"a: 2\n");
    second.put_file("b.yaml", b"b: 2\n");
    let barrier = Arc::new(tokio::sync::Barrier::new(2));
    let gate = |store: MemoryRemoteStore| -> Arc<dyn RemoteStore> {
        Arc::new(CommitGate {
            store,
            barrier: barrier.clone(),
            prefix: format!("commits/{generation:012}"),
        })
    };
    tokio::join!(
        gated_cycle(&first, gate(vault.connect())),
        gated_cycle(&second, gate(vault.connect()))
    );
    for _ in 0..2 {
        for device in [&first, &second] {
            let report = device.sync(&vault).await;
            assert!(report.conflicts.is_empty(), "{report:?}");
            // Follow-up scans read the committed file port's new bytes.
            for name in ["a.yaml", "b.yaml"] {
                device.put_file(name, &device.read_file(name).unwrap());
            }
        }
    }
    for device in [&first, &second] {
        assert_eq!(device.read_file("a.yaml"), Some(b"a: 2\n".to_vec()));
        assert_eq!(device.read_file("b.yaml"), Some(b"b: 2\n".to_vec()));
    }
}

async fn assert_concurrent_edits_converge(naming: ConditionalCreate) {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let vault = MemoryRemoteStore::new(naming);
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    let generation = fixture_head(&vault).await.next_generation();
    let first_baseline = first.state.load().unwrap();
    let second_baseline = second.state.load().unwrap();
    first.set_theme(ThemeMode::Dark);
    second.set_language(I18nLanguage::Japanese);
    let barrier = Arc::new(tokio::sync::Barrier::new(2));
    let gate = |store: MemoryRemoteStore| -> Arc<dyn RemoteStore> {
        Arc::new(CommitGate {
            store,
            barrier: barrier.clone(),
            prefix: format!("commits/{generation:012}"),
        })
    };
    let (first_report, second_report) = tokio::join!(
        gated_cycle(&first, gate(vault.connect())),
        gated_cycle(&second, gate(vault.connect())),
    );
    if matches!(naming, ConditionalCreate::Honored) {
        assert_ne!(first_report.contended, second_report.contended);
        let (loser, before) = if first_report.contended {
            (&first, &first_baseline)
        } else {
            (&second, &second_baseline)
        };
        let after = loser.state.load().unwrap();
        assert_eq!(after.meta, before.meta);
        assert_eq!(after.baseline, before.baseline);
        assert_eq!(after.baseline_documents, before.baseline_documents);
    } else {
        assert!(!first_report.contended && !second_report.contended);
        assert_eq!(
            vault
                .list(&format!("commits/{generation:012}"))
                .await
                .unwrap()
                .len(),
            2
        );
    }

    let mut diverged = false;
    for _ in 0..2 {
        for device in [&first, &second] {
            let report = device.sync(&vault).await;
            assert!(report.conflicts.is_empty(), "{report:?}");
            diverged |= report.diverged;
        }
    }
    if matches!(naming, ConditionalCreate::Unsupported) {
        assert!(
            diverged,
            "the content-named fork must use a common ancestor"
        );
    }
    for device in [&first, &second] {
        assert_eq!(device.theme(), ThemeMode::Dark);
        assert_eq!(device.language(), I18nLanguage::Japanese);
    }
}

#[tokio::test]
async fn manual_conflict_preserves_both_values_until_explicit_resolution() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_runtime_values::sync::ConflictChoice;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    first.sync(&vault).await;
    let head_before = fixture_head(&vault).await.id;
    let report = second.sync(&vault).await;
    assert_eq!(second.theme(), ThemeMode::Light);
    assert_eq!(first.theme(), ThemeMode::Dark);
    assert_eq!(report.conflicts.len(), 1, "{report:?}");
    assert_eq!(fixture_head(&vault).await.id, head_before);
    assert_eq!(second.state.load().unwrap().conflicts.len(), 1);
    let second = second.reopen_state();
    assert_eq!(second.state.load().unwrap().conflicts.len(), 1);
    let repeated = second.sync(&vault).await;
    assert_eq!(repeated.conflicts.len(), 1);
    assert_eq!(second.theme(), ThemeMode::Light);
    assert_eq!(fixture_head(&vault).await.id, head_before);
    let mut conflicts = second.state.load().unwrap().conflicts;
    conflicts[0].resolution = Some(ConflictChoice::Local);
    second.state.save_conflicts(&conflicts).unwrap();
    let resolved = second.sync(&vault).await;
    assert!(resolved.conflicts.is_empty(), "{resolved:?}");
    first.sync(&vault).await;
    assert_eq!(first.theme(), ThemeMode::Light);
    assert_eq!(second.theme(), ThemeMode::Light);
}

#[tokio::test]
async fn a_held_conflict_does_not_publish_an_unchanged_remote_commit() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    first.sync(&vault).await;
    let head = fixture_head(&vault).await.id;
    let version = second.portable.documents.lock().unwrap().version;
    assert_eq!(second.sync(&vault).await.conflicts.len(), 1);
    assert_eq!(fixture_head(&vault).await.id, head);
    assert_eq!(second.portable.documents.lock().unwrap().version, version);
}

#[tokio::test]
async fn a_manual_file_conflict_keeps_both_files_and_the_old_base() {
    use nyanpasu_config::sync::ObjectId;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"base: 1\n");
        device.sync(&vault).await;
    }
    let base = second.state.load().unwrap().baseline[&logical].clone();
    first.put_file("local.yaml", b"remote: 2\n");
    second.put_file("local.yaml", b"local: 3\n");
    first.sync(&vault).await;
    let report = second.sync(&vault).await;
    assert_eq!(report.conflicts.len(), 1, "{report:?}");
    assert_eq!(second.read_file("local.yaml"), Some(b"local: 3\n".to_vec()));
    assert_eq!(
        fixture_head(&vault).await.items[&logical].sha256(),
        Some(&ObjectId::of(b"remote: 2\n"))
    );
    assert_eq!(second.state.load().unwrap().baseline[&logical], base);
}

#[tokio::test]
async fn local_wins_keeps_the_local_file_and_publishes_matching_bytes() {
    use nyanpasu_config::sync::{ConflictPolicy, ObjectId};
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"base: 1\n");
        device.sync(&vault).await;
    }
    first.put_file("local.yaml", b"remote: 2\n");
    second.put_file("local.yaml", b"local: 3\n");
    first.sync(&vault).await;
    second.settings.conflict_policy = ConflictPolicy::LocalWins;
    let report = second.sync(&vault).await;
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(second.read_file("local.yaml"), Some(b"local: 3\n".to_vec()));
    let hash = ObjectId::of(b"local: 3\n");
    let head = fixture_head(&vault).await;
    assert_eq!(head.items[&logical].sha256(), Some(&hash));
    let body = vault
        .get(&format!(
            "objects/{}/{}",
            &hash.as_str()[..2],
            hash.as_str()
        ))
        .await
        .unwrap();
    assert_eq!(ObjectId::of(&body), hash);
    assert_eq!(second.state.load().unwrap().baseline[&logical].sha256, hash);
    first.sync(&vault).await;
    assert_eq!(first.read_file("local.yaml"), Some(b"local: 3\n".to_vec()));
}

fn remove_managed_fixture(device: &Device, name: &str) {
    let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
    let uid = nyanpasu_config::profile::ProfileId(format!("p{}", name.trim_end_matches(".yaml")));
    let mut documents = device.portable.documents.lock().unwrap();
    documents.profiles.items.shift_remove(&uid);
    documents.version += 1;
    drop(documents);
    device.portable.captured.lock().unwrap().remove(&logical);
    device.files.remove_text(&logical).unwrap();
}

#[tokio::test]
async fn a_manual_modify_delete_conflict_keeps_the_modified_local_file() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    for device in [&first, &second] {
        device.add_local_profile("local.yaml");
        device.put_file("local.yaml", b"base: 1\n");
        device.sync(&vault).await;
    }
    remove_managed_fixture(&first, "local.yaml");
    second.put_file("local.yaml", b"local: 2\n");
    first.sync(&vault).await;
    let report = second.sync(&vault).await;
    assert!(
        report
            .conflicts
            .iter()
            .any(|conflict| conflict.item == logical.as_str()),
        "{report:?}"
    );
    assert_eq!(second.read_file("local.yaml"), Some(b"local: 2\n".to_vec()));
    assert!(
        fixture_head(&vault)
            .await
            .items
            .get(&logical)
            .and_then(|item| item.sha256())
            .is_none()
    );
}

#[tokio::test]
async fn remote_wins_applies_a_remote_delete_on_a_modified_local_file() {
    use nyanpasu_config::sync::ConflictPolicy;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    let logical = LogicalPath::parse("profiles/local.yaml").unwrap();
    for device in [&first, &second] {
        for name in ["local.yaml", "keep-a.yaml", "keep-b.yaml"] {
            device.add_local_profile(name);
            device.put_file(name, b"base: 1\n");
        }
        device.sync(&vault).await;
    }
    remove_managed_fixture(&first, "local.yaml");
    second.put_file("local.yaml", b"local: 2\n");
    first.sync(&vault).await;
    second.settings.conflict_policy = ConflictPolicy::RemoteWins;
    let report = second.sync(&vault).await;
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(second.read_file("local.yaml"), None);
    assert!(
        second
            .state
            .load()
            .unwrap()
            .baseline
            .get(&logical)
            .is_none()
    );
}

#[tokio::test]
async fn a_joining_device_does_not_conflict_with_remote_edits_to_default_fields() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    first.sync(&vault).await;
    let report = second.sync(&vault).await;
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert_eq!(second.theme(), ThemeMode::Dark);
}

#[tokio::test]
async fn a_join_preferring_local_keeps_custom_local_values() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_contracts::sync::JoinStrategy;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    second.settings.join_strategy = Some(JoinStrategy::PreferLocal);
    first.sync(&vault).await;
    assert!(second.sync(&vault).await.conflicts.is_empty());
    first.sync(&vault).await;
    assert_eq!(first.theme(), ThemeMode::Light);
    assert_eq!(second.theme(), ThemeMode::Light);
}

#[tokio::test]
async fn a_join_preferring_remote_applies_remote_custom_values() {
    use nyanpasu_config::application::ThemeMode;
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    first.sync(&vault).await;
    assert!(second.sync(&vault).await.conflicts.is_empty());
    assert_eq!(second.theme(), ThemeMode::Dark);
}

#[tokio::test]
async fn a_review_join_keeps_custom_values_on_both_sides() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_contracts::sync::JoinStrategy;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    second.settings.join_strategy = Some(JoinStrategy::Review);
    second.settings.conflict_policy = nyanpasu_config::sync::ConflictPolicy::LocalWins;
    first.sync(&vault).await;
    let head = fixture_head(&vault).await.id;
    for _ in 0..2 {
        assert_eq!(second.sync(&vault).await.conflicts.len(), 1);
        assert_eq!(second.theme(), ThemeMode::Light);
        assert_eq!(first.theme(), ThemeMode::Dark);
        assert_eq!(fixture_head(&vault).await.id, head);
    }
}

#[tokio::test]
async fn failed_join_backup_prevents_any_apply_or_publication() {
    use nyanpasu_config::application::ThemeMode;
    struct FailedBackup;
    #[async_trait::async_trait]
    impl SyncSnapshotPort for FailedBackup {
        async fn backup_join(&self) -> Result<(), ApplyError> {
            Err(ApplyError::File {
                path: "fixture".to_owned(),
                reason: "backup failed".to_owned(),
            })
        }
        fn capture(&self, _: &BTreeMap<LogicalPath, Vec<u8>>) -> Result<String, ApplyError> {
            panic!("must not capture pre-images after a failed backup")
        }
        async fn restore(&self, _: &str) -> Result<(), ApplyError> {
            Ok(())
        }
    }
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    first.sync(&vault).await;
    let head = fixture_head(&vault).await.id;
    second.ports.snapshots = Arc::new(FailedBackup);
    let mut status = SyncStatus::default();
    let result = run_cycle(CycleInput {
        ports: &second.ports,
        store: Arc::new(vault.connect()),
        meta: &SyncMeta::default(),
        settings: &second.settings,
        status: &mut status,
        retry_blocked: false,
        approved_deletions: None,
    })
    .await;
    assert!(result.is_err());
    assert_eq!(second.theme(), ThemeMode::Light);
    assert_eq!(fixture_head(&vault).await.id, head);
    assert!(second.state.load().unwrap().baseline.is_empty());
}

#[tokio::test]
async fn a_cycle_that_would_delete_more_than_half_the_local_files_pauses() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        for name in ["a.yaml", "b.yaml", "c.yaml"] {
            device.add_local_profile(name);
            device.put_file(name, b"proxies: []\n");
        }
        device.sync(&vault).await;
    }
    let before = second.state.load().unwrap();
    remove_managed_fixture(&first, "a.yaml");
    remove_managed_fixture(&first, "b.yaml");
    first.sync(&vault).await;
    let approval = second
        .sync(&vault)
        .await
        .pending_deletions
        .expect("mass delete requires approval");
    assert_eq!(approval.items.len(), 2);
    assert_eq!(approval.total_files, 3);
    for name in ["a.yaml", "b.yaml", "c.yaml"] {
        assert_eq!(second.read_file(name), Some(b"proxies: []\n".to_vec()));
    }
    assert_eq!(second.state.load().unwrap().baseline, before.baseline);
    // An intervening commit changes the exact reviewed plan. It cannot be
    // deleted under the old approval, even if the deletion count is unchanged.
    first.put_file("c.yaml", b"proxies: []\nmode: rule\n");
    first.sync(&vault).await;
    let updated = sync_with_approval(&second, &vault, &approval.id)
        .await
        .pending_deletions
        .unwrap();
    assert_ne!(approval.id, updated.id);
    assert_eq!(second.state.load().unwrap().baseline, before.baseline);
    let confirmed = sync_with_approval(&second, &vault, &updated.id).await;
    assert!(confirmed.pending_deletions.is_none());
    assert!(second.read_file("a.yaml").is_none());
    assert!(second.read_file("b.yaml").is_none());
    assert!(second.read_file("c.yaml").is_some());
}

async fn sync_with_approval(
    device: &Device,
    vault: &MemoryRemoteStore,
    approval: &str,
) -> super::engine::CycleReport {
    let mut status = SyncStatus::default();
    let meta = device.state.load().unwrap().meta;
    run_cycle(CycleInput {
        ports: &device.ports,
        store: Arc::new(vault.connect()),
        meta: &meta,
        settings: &device.settings,
        status: &mut status,
        retry_blocked: true,
        approved_deletions: Some(approval),
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn keep_both_is_rejected_without_applying_a_conflict_choice() {
    use nyanpasu_runtime_values::sync::{ConflictChoice, SyncConflict, SyncConflictKind};
    use tokio_util::task::TaskTracker;
    let vault = store();
    let Device {
        ports,
        mut settings,
        state,
        _directory,
        ..
    } = Device::new(&vault, "device");
    settings.provider = Some(ProviderConfig::Fs {
        root: "fixture".to_owned(),
    });
    let conflict = SyncConflict {
        id: "app/application#theme_mode".to_owned(),
        item: "app/application".to_owned(),
        unit: "theme_mode".to_owned(),
        kind: SyncConflictKind::ModifyModify,
        local: Some("\"dark\"".to_owned()),
        remote: Some("\"light\"".to_owned()),
        resolution: None,
    };
    state
        .save_conflicts(std::slice::from_ref(&conflict))
        .unwrap();
    let shutdown = ports.shutdown.clone();
    let tasks = TaskTracker::new();
    let (settings_tx, _settings_rx) = tokio::sync::watch::channel(settings.clone());
    let client = super::SyncClient::spawn(
        ports,
        settings,
        Some(Arc::new(FixedFactory(Arc::new(vault.connect())))),
        settings_tx,
        shutdown.clone(),
        &tasks,
    )
    .await
    .unwrap();
    let result = client
        .resolve_conflict(conflict.id.clone(), ConflictChoice::KeepBoth)
        .await;
    let actual = state.load().unwrap().conflicts;
    shutdown.cancel();
    tasks.close();
    tasks.wait().await;
    assert!(
        result.is_err(),
        "keep-both cannot silently become remote-wins"
    );
    assert_eq!(actual, vec![conflict]);
    assert!(
        vault.keys().is_empty(),
        "rejected resolution must not run a cycle"
    );
}
