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

mod replicas;
mod webdav;

use super::{
    engine::{CycleInput, run_cycle},
    ports::{
        ApplyError, ApplyOutcome, CommittedDocument, CommittedProfiles, PortableStatePort,
        ProfileCapture, SyncFilePort, SyncPorts, SyncSnapshotPort, SyncStatusSink,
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

    fn add_local_profile(&self, file: &str) {
        let uid = format!("p{}", file.trim_end_matches(".yaml"));
        let mut item = nyanpasu_profile_transform::test_support::file_config(&uid, file, &[]);
        item.metadata.name = file.to_owned();
        self.edit_documents(|state| {
            state.profiles.items.insert(item.uid.clone(), item);
        });
    }

    fn edit_documents(&self, edit: impl FnOnce(&mut DeviceDocuments)) {
        let mut state = self.documents.lock().unwrap();
        edit(&mut state);
        next_version(&mut state);
    }

    async fn projection(&self, key: &str) -> PortableDocument {
        use nyanpasu_config::sync::{project_application, project_clash, project_profiles};

        match key {
            super::APPLICATION_ITEM => {
                project_application(&self.application().await.unwrap().state)
            }
            super::CLASH_ITEM => project_clash(&self.clash().await.unwrap().state),
            super::PROFILES_ITEM => project_profiles(&self.documents.lock().unwrap().profiles),
            _ => panic!("not a document: {key}"),
        }
        .unwrap()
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

    async fn profiles(&self, capture: ProfileCapture) -> Result<CommittedProfiles, ApplyError> {
        let state = self.documents.lock().unwrap();
        let mut files = std::collections::BTreeMap::new();
        if let Some(port) = self.owned_files.lock().unwrap().as_ref() {
            for name in nyanpasu_config::sync::portable_profile_files(&state.profiles) {
                if !capture.includes(&name) {
                    continue;
                }
                let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
                if let Some(read) = port.read_text(&logical).transpose() {
                    files.insert(name, read);
                }
            }
        } else {
            for (logical, bytes) in self.captured.lock().unwrap().iter() {
                if let Some(name) = logical.as_str().strip_prefix("profiles/")
                    && capture.includes(name)
                {
                    files.insert(name.to_owned(), Ok(bytes.clone()));
                }
            }
        }
        let mut document = Vec::new();
        if matches!(capture, ProfileCapture::RestoreCatalog) {
            use nyanpasu_persistence::format::Format as _;
            nyanpasu_migration::modules::profiles::ProfilesFormat::default()
                .serialize(&mut document, &state.profiles, None)
                .unwrap();
        }
        Ok(CommittedProfiles {
            state: state.profiles.clone(),
            version: Version::new(state.version),
            files,
            document,
        })
    }

    fn versions(&self) -> [Version; 3] {
        [Version::new(self.documents.lock().unwrap().version); 3]
    }

    async fn validate_merge(
        &self,
        expected: Version,
        merged: &PortableDocument,
        _files: super::ports::ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError> {
        if self.versions()[0] != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        if merged.document == nyanpasu_config::sync::DocumentKind::Profiles {
            nyanpasu_config::sync::apply_profiles(&self.documents.lock().unwrap().profiles, merged)
                .map_err(|e| ApplyError::Rejected {
                    item: super::PROFILES_ITEM.into(),
                    reason: e.to_string(),
                })?;
        }
        let mut script = self.script.lock().unwrap();
        Ok(script
            .pop_front_if(|outcome| matches!(outcome, ApplyOutcome::Refused { .. }))
            .unwrap_or(ApplyOutcome::Validated))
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
        if let Err(errors) = next.validate() {
            let reason = format!("{errors:?}");
            return Ok(ApplyOutcome::Refused { reason });
        }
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

    async fn restore_profiles(
        &self,
        expected: Version,
        candidate: Profiles,
        _files: super::ports::ProfileFiles,
    ) -> Result<ApplyOutcome, ApplyError> {
        let mut state = self.documents.lock().unwrap();
        if Version::new(state.version) != expected {
            return Ok(ApplyOutcome::VersionConflict);
        }
        state.profiles = candidate;
        next_version(&mut state);
        Ok(ApplyOutcome::Committed { deferred: false })
    }

    async fn apply_profile_file(
        &self,
        files: &dyn SyncFilePort,
        change: super::ports::FileChange<'_>,
        active: Option<&str>,
    ) -> Result<ApplyOutcome, ApplyError> {
        let state = self.documents.lock().unwrap();
        let outcome = super::ports::apply_profile_file(&state.profiles, active, files, change)?;
        // Devices without a live file reader use the captured bytes on the next scan.
        if matches!(outcome, ApplyOutcome::Committed { .. })
            && self.owned_files.lock().unwrap().is_none()
        {
            if change.replacement.is_some() {
                // A canonical match can leave the original line endings on disk.
                let bytes = files
                    .read_text(change.logical)?
                    .expect("committed profile file");
                self.capture_file(change.logical.clone(), bytes);
            } else {
                self.captured.lock().unwrap().remove(change.logical);
            }
        }
        Ok(outcome)
    }
}

#[derive(Default)]
struct FakeFiles {
    text: Mutex<BTreeMap<LogicalPath, Vec<u8>>>,
    denied: Mutex<Option<LogicalPath>>,
    denied_reads: std::sync::atomic::AtomicUsize,
}

impl SyncFilePort for FakeFiles {
    fn read_text(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        if self.denied.lock().unwrap().as_ref() == Some(logical) {
            self.denied_reads
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            return Err(ApplyError::File {
                path: logical.to_string(),
                reason: std::io::ErrorKind::PermissionDenied.to_string(),
            });
        }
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

    fn read_document(&self, logical: &LogicalPath) -> Result<Option<Vec<u8>>, ApplyError> {
        Ok(self.text.lock().unwrap().get(logical).cloned())
    }
}

struct NoSnapshots;

impl SyncSnapshotPort for NoSnapshots {
    fn capture(
        &self,
        _items: &BTreeMap<LogicalPath, Vec<u8>>,
        _keep: Option<&str>,
    ) -> Result<String, ApplyError> {
        Ok("test".to_owned())
    }

    fn load(&self, _snapshot_id: &str) -> Result<BTreeMap<LogicalPath, Vec<u8>>, ApplyError> {
        Ok(BTreeMap::new())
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
        _network: nyanpasu_contracts::sync::SyncNetwork,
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
            machine: crate::client::test_support::test_machine(),
            state: state.clone(),
            settings: Arc::new(NoSettings),
            secrets: Arc::new(NoSecrets),
            backup: Arc::new(|| Ok(())),
            remote: Arc::new(FixedFactory(Arc::new(store.connect()))),
            portable: portable.clone(),
            files: Arc::new(FakeFiles::default()),
            snapshots: Arc::new(NoSnapshots),
            status: Arc::new(NoStatus),
            paths: paths.clone(),
            dirty: super::SyncDirty::default(),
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
        sync_with(self, store, false).await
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
        self.portable.add_local_profile(file);
    }

    fn add_local_profile_with_content(&self, file: &str, content: &[u8]) {
        self.add_local_profile(file);
        self.put_file(file, content);
    }

    fn edit_all_documents(&self) {
        self.portable.edit_documents(|state| {
            state.application.theme_mode = nyanpasu_config::application::ThemeMode::Dark;
            state.clash.web_ui_list = vec!["https://local.example".to_owned()];
        });
        self.add_local_profile_with_content("local.yaml", b"local\n");
    }

    fn set_theme(&self, theme: nyanpasu_config::application::ThemeMode) {
        self.portable.edit_documents(|state| {
            state.application.theme_mode = theme;
        });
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
        self.portable.edit_documents(|state| {
            state.application.language = language;
        });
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
        approval: None,
        ports: &device.ports,
        store: Arc::new(vault.connect()),
        settings: &device.settings,
        status: &mut status,
        retry_blocked,
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn application_restore_does_not_read_an_unrelated_managed_file() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_migration::modules::application::ApplicationFormat;
    use nyanpasu_persistence::format::Format as _;

    let vault = store();
    let mut device = Device::new(&vault, "restorer");
    device.set_theme(ThemeMode::Light);
    device.add_local_profile("unreadable.yaml");
    let path = LogicalPath::parse("profiles/unreadable.yaml").unwrap();
    let files = Arc::new(FakeFiles::default());
    *files.denied.lock().unwrap() = Some(path);
    *device.portable.owned_files.lock().unwrap() = Some(files.clone());
    device.ports.files = files.clone();
    device.ports.snapshots = Arc::new(crate::client::sync::FsSnapshotPort::new(
        &device.ports.paths,
        crate::client::test_support::test_machine(),
    ));

    let key = LogicalPath::parse(super::APPLICATION_ITEM).unwrap();
    let document = NyanpasuAppConfig {
        theme_mode: ThemeMode::Dark,
        ..Default::default()
    };
    let mut bytes = Vec::new();
    ApplicationFormat::default()
        .serialize(&mut bytes, &document, None)
        .unwrap();
    let snapshot = device
        .ports
        .snapshots
        .capture(&BTreeMap::from([(key, bytes)]), None)
        .unwrap();
    use futures::FutureExt as _;
    let mut ports = device.actor_ports(&vault);
    ports.snapshots = device.ports.snapshots.clone();
    let dirty = ports.dirty.clone();
    let client = client_with(ports, vault_settings(&device)).await;
    assert!(dirty.changed().now_or_never().is_none());
    client.restore_snapshot(snapshot).await.unwrap();
    assert!(dirty.changed().now_or_never().is_some());
    assert!(dirty.changed().now_or_never().is_none());

    assert_eq!(device.theme(), ThemeMode::Dark);
    assert_eq!(
        files
            .denied_reads
            .load(std::sync::atomic::Ordering::Relaxed),
        0
    );
}

/// A device whose snapshots are real, with one profile file and a theme on disk.
fn restoring_device(vault: &MemoryRemoteStore) -> (Device, Arc<FakeFiles>) {
    use nyanpasu_config::application::ThemeMode;

    let mut device = Device::new(vault, "restorer");
    let files = Arc::new(FakeFiles::default());
    *device.portable.owned_files.lock().unwrap() = Some(files.clone());
    device.ports.files = files.clone();
    device.ports.snapshots = Arc::new(crate::client::sync::FsSnapshotPort::new(
        &device.ports.paths,
        device.ports.machine.clone(),
    ));
    device.add_local_profile_with_content("a.yaml", b"new\n");
    device.set_theme(ThemeMode::Light);
    files.text.lock().unwrap().insert(
        LogicalPath::parse(super::APPLICATION_ITEM).unwrap(),
        application_bytes(ThemeMode::Light),
    );
    (device, files)
}

fn application_bytes(theme_mode: nyanpasu_config::application::ThemeMode) -> Vec<u8> {
    use nyanpasu_persistence::format::Format as _;

    let document = NyanpasuAppConfig {
        theme_mode,
        ..Default::default()
    };
    let mut bytes = Vec::new();
    nyanpasu_migration::modules::application::ApplicationFormat::default()
        .serialize(&mut bytes, &document, None)
        .unwrap();
    bytes
}

#[tokio::test]
async fn a_restore_snapshots_what_it_replaces_so_it_can_be_undone() {
    use nyanpasu_config::application::ThemeMode;

    let vault = store();
    let (device, _files) = restoring_device(&vault);
    let snapshots =
        crate::client::sync::FsSnapshotPort::new(&device.ports.paths, device.ports.machine.clone());
    let application = LogicalPath::parse(super::APPLICATION_ITEM).unwrap();
    let file = LogicalPath::parse("profiles/a.yaml").unwrap();
    let older = device
        .ports
        .snapshots
        .capture(
            &BTreeMap::from([
                (application.clone(), application_bytes(ThemeMode::Dark)),
                (file.clone(), b"old\n".to_vec()),
            ]),
            None,
        )
        .unwrap();

    super::engine::restore_snapshot(&device.ports, &older)
        .await
        .unwrap();

    assert_eq!(device.theme(), ThemeMode::Dark);
    assert_eq!(device.read_file("a.yaml").unwrap(), b"old\n");
    let taken = snapshots
        .list()
        .into_iter()
        .find(|snapshot| snapshot.id != older)
        .expect("a snapshot of the replaced values");
    assert_eq!(taken.items, [application, file]);

    super::engine::restore_snapshot(&device.ports, &taken.id)
        .await
        .unwrap();

    assert_eq!(device.theme(), ThemeMode::Light);
    assert_eq!(device.read_file("a.yaml").unwrap(), b"new\n");
}

#[tokio::test]
async fn restoring_the_catalog_snapshots_the_files_it_can_drop() {
    let vault = store();
    let (device, _files) = restoring_device(&vault);
    let snapshots =
        crate::client::sync::FsSnapshotPort::new(&device.ports.paths, device.ports.machine.clone());
    let catalog = LogicalPath::parse(super::PROFILES_ITEM).unwrap();
    let empty = device
        .ports
        .snapshots
        .capture(&BTreeMap::from([(catalog.clone(), Vec::new())]), None)
        .unwrap();

    super::engine::restore_snapshot(&device.ports, &empty)
        .await
        .unwrap();

    let taken = snapshots
        .list()
        .into_iter()
        .find(|snapshot| snapshot.id != empty)
        .expect("a snapshot of the replaced values");
    let file = LogicalPath::parse("profiles/a.yaml").unwrap();
    assert_eq!(taken.items, [catalog, file.clone()]);
    assert_eq!(snapshots.load(&taken.id).unwrap()[&file], b"new\n");
}

/// Holds one snapshot and cannot take another.
struct FullDisk(BTreeMap<LogicalPath, Vec<u8>>);

impl SyncSnapshotPort for FullDisk {
    fn capture(
        &self,
        _pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
        _keep: Option<&str>,
    ) -> Result<String, ApplyError> {
        Err(ApplyError::File {
            path: "snapshots".to_owned(),
            reason: "no space left".to_owned(),
        })
    }

    fn load(&self, _snapshot_id: &str) -> Result<BTreeMap<LogicalPath, Vec<u8>>, ApplyError> {
        Ok(self.0.clone())
    }
}

#[tokio::test]
async fn nothing_is_restored_when_the_current_values_cannot_be_snapshotted() {
    use nyanpasu_config::application::ThemeMode;

    let vault = store();
    let (mut device, _files) = restoring_device(&vault);
    device.ports.snapshots = Arc::new(FullDisk(BTreeMap::from([
        (
            LogicalPath::parse(super::APPLICATION_ITEM).unwrap(),
            application_bytes(ThemeMode::Dark),
        ),
        (
            LogicalPath::parse("profiles/a.yaml").unwrap(),
            b"old\n".to_vec(),
        ),
    ])));

    super::engine::restore_snapshot(&device.ports, "older")
        .await
        .unwrap_err();

    assert_eq!(device.theme(), ThemeMode::Light);
    assert_eq!(device.read_file("a.yaml").unwrap(), b"new\n");
}

#[tokio::test]
async fn icon_restore_skips_an_unreadable_profile_tree() {
    let vault = store();
    let mut device = resolver_device(&vault, "restorer");
    let paths = &device.ports.paths;
    let profile_root = paths.app_profiles_dir();
    std::fs::write(&profile_root, b"regular file").unwrap();
    let error = paths.enumerate_sync_items(&Default::default()).unwrap_err();
    assert!(matches!(
        error,
        nyanpasu_paths::layout::EnumerateError::ReadDir { path, .. } if path == profile_root
    ));

    let icons = paths.app_config_dir().join("icons");
    std::fs::create_dir(&icons).unwrap();
    let icon = icons.join("tun.png");
    std::fs::write(&icon, b"current icon").unwrap();
    device.ports.snapshots = Arc::new(crate::client::sync::FsSnapshotPort::new(
        paths,
        crate::client::test_support::test_machine(),
    ));
    let key = LogicalPath::parse("icons/tun.png").unwrap();
    let snapshot = device
        .ports
        .snapshots
        .capture(&BTreeMap::from([(key, b"snapshot icon".to_vec())]), None)
        .unwrap();

    super::engine::restore_snapshot(&device.ports, &snapshot)
        .await
        .unwrap();

    assert_eq!(std::fs::read(&icon).unwrap(), b"snapshot icon");
}

#[tokio::test]
async fn sync_keeps_an_unreadable_managed_files_baseline_and_pushes_application() {
    use nyanpasu_config::{application::ThemeMode, sync::ObjectId};

    let vault = store();
    let mut device = Device::new(&vault, "device");
    let observer = Device::new(&vault, "observer");
    let path = LogicalPath::parse("profiles/unreadable.yaml").unwrap();
    let files = Arc::new(FakeFiles::default());
    *device.portable.owned_files.lock().unwrap() = Some(files.clone());
    device.ports.files = files.clone();
    device.add_local_profile_with_content("unreadable.yaml", b"old\n");
    device.set_theme(ThemeMode::Light);
    device.sync(&vault).await;
    let baseline = device.state.load().unwrap().baseline[&path].clone();
    observer.set_theme(ThemeMode::Light);
    observer.add_local_profile_with_content("unreadable.yaml", b"old\n");
    observer.sync(&vault).await;
    observer.put_file("unreadable.yaml", b"new\n");
    observer.sync(&vault).await;

    *files.denied.lock().unwrap() = Some(path.clone());
    device.set_theme(ThemeMode::Dark);
    let report = device.sync(&vault).await;
    assert_eq!(report.outcome, Some(SyncOutcome::Degraded));
    assert!(report.blocked.iter().any(|item| {
        item.item == path.as_str()
            && matches!(&item.reason, SyncBlockedReason::RuntimeUnavailable { reason }
                if reason.contains(&std::io::ErrorKind::PermissionDenied.to_string()))
    }));
    assert_eq!(device.state.load().unwrap().baseline[&path], baseline);
    assert_eq!(
        head_commit(&vault).await.items[&path].sha256(),
        Some(&ObjectId::of(b"new\n"))
    );
    observer.sync(&vault).await;
    assert_eq!(observer.theme(), ThemeMode::Dark);

    *files.denied.lock().unwrap() = None;
    device.sync(&vault).await;
    assert_eq!(
        device.read_file("unreadable.yaml").as_deref(),
        Some(b"new\n".as_slice())
    );
}

/// A refused pull keeps the baseline and is not retried until the user asks.
#[tokio::test]
async fn a_refused_apply_is_blocked_and_not_retried_unchanged() {
    let vault = store();
    // The device establishes its baseline first, then the remote moves, so the
    // device's next cycle plans a pull.
    let mut device = Device::new(&vault, "device");
    device.sync(&vault).await;
    let snapshots = Arc::new(crate::client::sync::FsSnapshotPort::new(
        &device.ports.paths,
        crate::client::test_support::test_machine(),
    ));
    device.ports.snapshots = snapshots.clone();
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

    assert!(
        snapshots.list().is_empty(),
        "rejected and cached candidates must not evict snapshots"
    );

    // An explicit retry applies it.
    let retried = sync_with(&device, &vault, true).await;
    assert!(!retried.replan);
    assert_eq!(snapshots.list().len(), 1);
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
    let client = device.client(&vault).await;
    let report = client.sync_now(None, None).await.unwrap();
    assert_eq!(report.outcome, Some(SyncOutcome::Degraded));
    assert_eq!(client.status().await.unwrap().last_result, report.outcome);
    assert!(report.blocked.is_empty(), "{:?}", report.blocked);
    let loaded = device.state.load().unwrap();
    assert!(loaded.blocked.is_empty());
    let version = device.portable.documents.lock().unwrap().version;
    let next = client.sync_now(None, None).await.unwrap();
    assert_eq!(next.outcome, Some(SyncOutcome::UpToDate));
    assert_eq!(device.portable.documents.lock().unwrap().version, version);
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
    fn capture(
        &self,
        pre_images: &BTreeMap<LogicalPath, Vec<u8>>,
        _keep: Option<&str>,
    ) -> Result<String, ApplyError> {
        *self.captured.lock().unwrap() = Some(pre_images.clone());
        Ok("cycle-test".to_owned())
    }

    fn load(&self, _snapshot_id: &str) -> Result<BTreeMap<LogicalPath, Vec<u8>>, ApplyError> {
        Ok(BTreeMap::new())
    }
}

/// A file-port write after capture exercises the guarded pre-image independently of live bytes.
fn device_changed_after_capture(
    vault: &MemoryRemoteStore,
    captured: &[u8],
    live: &[u8],
) -> (Device, Arc<RecordingSnapshots>, LogicalPath) {
    let mut device = Device::new(vault, "mismatched");
    let snapshots = Arc::new(RecordingSnapshots::default());
    device.ports.snapshots = snapshots.clone();
    device.settings.conflict_policy = nyanpasu_config::sync::ConflictPolicy::RemoteWins;
    device.add_local_profile("local.yaml");
    let path = LogicalPath::parse("profiles/local.yaml").unwrap();
    device
        .portable
        .capture_file(path.clone(), captured.to_vec());
    device.ports.files.write_text(&path, live).unwrap();
    (device, snapshots, path)
}

/// The bytes a cycle uploads and snapshots are the ones the guarded capture
/// returned, even if the file changed after the guard was released.
#[tokio::test]
async fn a_cycle_uses_the_guarded_capture_not_a_second_read() {
    let vault = store();
    let captured = b"committed: 1\n";
    let (device, _, path) = device_changed_after_capture(&vault, captured, b"uncommitted: 2\n");

    device.sync(&vault).await;

    let head = head_commit(&vault).await;
    let hash = head.items[&path].sha256().unwrap();
    assert_eq!(hash, &nyanpasu_config::sync::ObjectId::of(captured));
    assert_eq!(&device.state.load().unwrap().baseline[&path].sha256, hash);
    let key = format!("objects/{}/{hash}", &hash.as_str()[..2]);
    assert_eq!(vault.get(&key).await.unwrap().as_ref(), captured);
}

/// A pull's pre-image is the bytes the guarded capture returned, not a later
/// read of the live file.
#[tokio::test]
async fn a_pull_snapshots_the_guarded_capture_not_a_second_read() {
    let vault = store();
    // The remote already holds a file the pulling device will overwrite.
    let publisher = Device::new(&vault, "publisher");
    publisher.add_local_profile_with_content("local.yaml", b"remote: 1\n");
    publisher.sync(&vault).await;

    let committed = b"committed: 1\n";
    let (device, snapshots, path) =
        device_changed_after_capture(&vault, committed, b"rewritten: 2\n");

    device.sync(&vault).await;

    let snapshot = snapshots.captured.lock().unwrap().take().unwrap();
    assert_eq!(
        snapshot[&path], committed,
        "the pre-image must come from the guarded capture"
    );
    assert_eq!(
        device.read_file("local.yaml").unwrap(),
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
async fn an_owner_rejection_never_publishes_the_merge() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    second.set_language(nyanpasu_config::application::I18nLanguage::Japanese);
    first.sync(&vault).await;
    let head = head_commit(&vault).await.id;
    let theme = second.theme();
    second.portable.script(ApplyOutcome::Refused {
        reason: "invalid candidate".into(),
    });
    let result = run_cycle(CycleInput {
        approval: None,
        ports: &second.ports,
        store: Arc::new(vault.connect()),
        settings: &second.settings,
        status: &mut SyncStatus::default(),
        retry_blocked: false,
    })
    .await;
    assert_eq!(head_commit(&vault).await.id, head);
    assert_eq!(second.theme(), theme);
    assert_eq!(result.unwrap().outcome, Some(SyncOutcome::Degraded));
    assert_eq!(second.state.load().unwrap().blocked.len(), 1);
    assert_eq!(
        second.sync(&vault).await.outcome,
        Some(SyncOutcome::Degraded)
    );
    assert_eq!(head_commit(&vault).await.id, head);
    assert!(sync_with(&second, &vault, true).await.blocked.is_empty());
    assert_ne!(head_commit(&vault).await.id, head);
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
async fn a_link_crosses_the_vault_as_metadata_only() {
    use crate::client::test_support::profiles::{external_item, external_path};
    use nyanpasu_config::profile::{ExternalMode, ProfileId};
    let vault = store();
    let home = Device::new(&vault, "home");
    let away = Device::new(&vault, "away");
    let target = external_path(&home._directory.path().join("private.yaml"));
    let uid = ProfileId("linked".into());
    home.portable.edit_documents(|state| {
        state
            .profiles
            .append_item(external_item("linked", ExternalMode::Mirror, target));
        let source = state
            .profiles
            .items
            .get_mut(&uid)
            .unwrap()
            .definition
            .source_mut()
            .unwrap();
        if let nyanpasu_config::profile::ProfileSource::Local {
            binding: nyanpasu_config::profile::LocalBinding::External { bound, .. },
        } = source
        {
            bound.machine_id = Some(crate::client::test_support::test_machine().id.clone());
        }
    });
    *home.portable.owned_files.lock().unwrap() = Some(home.ports.files.clone());
    home.put_file("linked.yaml", b"private mirror");
    home.sync(&vault).await;
    let head = head_commit(&vault).await;
    assert!(
        !head
            .items
            .contains_key(&LogicalPath::parse("profiles/linked.yaml").unwrap())
    );
    let report = away.sync(&vault).await;
    assert!(report.blocked.is_empty(), "{report:?}");
    assert!(away.read_file("linked.yaml").is_none());
    away.portable.edit_documents(|state| {
        let item = state.profiles.items.get_mut(&uid).unwrap();
        assert!(item.definition.source().unwrap().inactive());
        item.metadata.name = "Shared name".into();
    });
    away.sync(&vault).await;
    home.sync(&vault).await;
    let state = home.portable.documents.lock().unwrap();
    let item = &state.profiles.items[&uid];
    assert_eq!(item.metadata.name, "Shared name");
    assert!(item.definition.source().unwrap().external().is_some());
}

#[tokio::test]
async fn deleting_a_global_link_does_not_pin_the_inactive_copy_on_another_device() {
    use nyanpasu_config::profile::ProfileId;
    let vault = store();
    let home = Device::new(&vault, "home");
    let away = Device::new(&vault, "away");
    let uid = ProfileId("global".into());
    home.portable.edit_documents(|state| {
        state.profiles = serde_json::from_value(serde_json::json!({
            "global_transforms": ["global"],
            "items": [{"uid":"global","name":"Global","type":"transform",
                "transform":{"type":"script","runtime":"lua","source":{
                    "type":"local","binding":{"type":"external","mode":"mirror",
                        "file":"global.lua","machine_id":crate::client::test_support::test_machine().id,
                        "target":home._directory.path().join("global.lua")}}}}]
        })).unwrap();
    });
    home.sync(&vault).await;
    away.sync(&vault).await;
    {
        let state = away.portable.documents.lock().unwrap();
        assert_eq!(state.profiles.global_transforms, std::slice::from_ref(&uid));
        assert!(
            state.profiles.items[&uid]
                .definition
                .source()
                .unwrap()
                .inactive()
        );
    }
    home.portable.edit_documents(|state| {
        state.profiles.global_transforms.clear();
        state.profiles.items.shift_remove(&uid);
    });
    home.sync(&vault).await;
    let report = away.sync(&vault).await;
    assert!(
        report.conflicts.is_empty() && report.blocked.is_empty(),
        "{report:?}"
    );
    let state = away.portable.documents.lock().unwrap();
    assert!(state.profiles.global_transforms.is_empty());
    assert!(!state.profiles.items.contains_key(&uid));
}

#[tokio::test]
async fn legacy_snapshots_are_ignored_without_changing_local_files_or_creating_a_backup() {
    let vault = store();
    let (device, _files) = restoring_device(&vault);
    let snapshots =
        crate::client::sync::FsSnapshotPort::new(&device.ports.paths, device.ports.machine.clone());
    let current = snapshots.capture(&BTreeMap::new(), None).unwrap();
    for version in ["v1", "v2"] {
        let directory = device
            .ports
            .paths
            .app_data_dir()
            .join("sync/snapshots")
            .join(version);
        std::fs::create_dir_all(&directory).unwrap();
        let manifest = serde_json::json!({
            "version": version, "id": version, "created_at": "2026-10-21T00:00:00Z",
            "items": ["profiles/a.yaml"]
        });
        std::fs::write(directory.join("manifest.json"), manifest.to_string()).unwrap();
        let name = if version == "v1" {
            "profiles__a.yaml"
        } else {
            "item-0"
        };
        std::fs::write(directory.join(name), b"old\n").unwrap();
        let error = super::engine::restore_snapshot(&device.ports, version)
            .await
            .unwrap_err();
        assert!(error.to_string().contains("expected v3"), "{error}");
        assert_eq!(device.read_file("a.yaml").unwrap(), b"new\n");
    }
    let listed = snapshots.list();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, current);
}

#[tokio::test]
async fn a_profile_file_travels_between_devices() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    // The catalog must name the file for enumeration to select it.
    first.add_local_profile_with_content("local.yaml", b"proxies: []\n");
    first.sync(&vault).await;
    let report = second.sync(&vault).await;
    assert_eq!(
        second.read_file("local.yaml"),
        Some(b"proxies: []\n".to_vec()),
        "{report:?}"
    );
    let idle = second.sync(&vault).await;
    assert_eq!(idle.outcome, Some(SyncOutcome::UpToDate), "{idle:?}");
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
        machine: crate::client::test_support::test_machine(),
        state: Arc::new(Broken),
        settings: Arc::new(NoSettings),
        secrets: Arc::new(NoSecrets),
        backup: Arc::new(|| Ok(())),
        remote: Arc::new(FixedFactory(Arc::new(vault.connect()))),
        portable: Arc::new(FakePortable::new()),
        files: Arc::new(FakeFiles::default()),
        snapshots: Arc::new(NoSnapshots),
        status: Arc::new(NoStatus),
        paths: PathResolver::with_base_dirs(
            directory.path().join("config").try_into().unwrap(),
            directory.path().join("data").try_into().unwrap(),
        ),
        dirty: super::SyncDirty::default(),
        shutdown: tokio_util::sync::CancellationToken::new(),
    };
    let mut status = SyncStatus {
        phase: SyncPhase::Idle,
        ..SyncStatus::default()
    };
    let result = run_cycle(CycleInput {
        approval: None,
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
        approval: None,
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
            machine: self.ports.machine.clone(),
            state: self.state.clone(),
            settings: Arc::new(NoSettings),
            secrets: Arc::new(NoSecrets),
            backup: Arc::new(|| Ok(())),
            remote: Arc::new(FixedFactory(Arc::new(vault.connect()))),
            portable: self.portable.clone(),
            files: self.ports.files.clone(),
            snapshots: Arc::new(NoSnapshots),
            status: Arc::new(NoStatus),
            paths: self.ports.paths.clone(),
            dirty: super::SyncDirty::default(),
            shutdown: tokio_util::sync::CancellationToken::new(),
        }
    }

    /// Starts the owner over this device, configured for the vault.
    async fn client(&self, vault: &MemoryRemoteStore) -> super::SyncClient {
        client_with(self.actor_ports(vault), vault_settings(self)).await
    }
}

async fn client_with(ports: SyncPorts, settings: SyncSettings) -> super::SyncClient {
    let (settings_tx, _settings_rx) = tokio::sync::watch::channel(settings.clone());
    let adapters = ports.remote.clone();
    super::SyncClient::spawn(
        ports,
        settings,
        Some(adapters),
        settings_tx,
        tokio_util::sync::CancellationToken::new(),
        &tokio_util::task::TaskTracker::new(),
    )
    .await
    .unwrap()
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
async fn startup_runs_once_and_only_when_enabled() {
    let vault = store();
    let device = Device::new(&vault, "startup");
    let disabled = client_with(
        device.actor_ports(&vault),
        SyncSettings {
            enabled: false,
            ..vault_settings(&device)
        },
    )
    .await;
    disabled.startup().unwrap();
    assert!(disabled.status().await.unwrap().last_result.is_none());
    let enabled = device.client(&vault).await;
    enabled.startup().unwrap();
    let status = enabled.status().await.unwrap();
    assert_eq!(status.last_result, Some(SyncOutcome::Synced));
    enabled.startup().unwrap();
    assert_eq!(enabled.status().await.unwrap().revision, status.revision);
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

async fn head_commit(vault: &MemoryRemoteStore) -> super::commit::CommitManifest {
    super::engine::fetch_head(vault, &SyncMeta::default())
        .await
        .unwrap()
        .expect("the vault has a commit")
}

/// Another device commits on top of the head, after `edit` changes its items.
async fn commit_elsewhere(
    vault: &MemoryRemoteStore,
    edit: impl FnOnce(
        &super::commit::CommitManifest,
        &mut BTreeMap<LogicalPath, super::commit::CommitItem>,
    ),
) {
    let head = head_commit(vault).await;
    let mut items = head.items.clone();
    edit(&head, &mut items);
    commit_after(vault, &head, items).await;
}

async fn commit_after(
    vault: &MemoryRemoteStore,
    parent: &super::commit::CommitManifest,
    items: BTreeMap<LogicalPath, super::commit::CommitItem>,
) -> super::commit::CommitManifest {
    use super::commit::{CommitDevice, CommitManifest, DeviceId};
    use nyanpasu_contracts::sync::PutCondition;

    let manifest = CommitManifest::new(
        parent.next_generation(),
        Some(parent.id.clone()),
        parent.child_ancestors(),
        CommitDevice {
            machine_id: None,
            id: DeviceId::new("other"),
            name: "other".to_owned(),
        },
        "2026-12-26T00:00:00Z".to_owned(),
        None,
        items,
    )
    .unwrap();
    let key = format!("commits/{:012}.json", manifest.generation);
    let body = manifest.to_bytes().unwrap();
    vault
        .put(&key, body.into(), PutCondition::IfAbsent)
        .await
        .unwrap();
    manifest
}

#[tokio::test]
async fn a_long_history_is_read_from_the_newest_commit_down_to_the_limit() {
    use super::engine::{MAX_HISTORY, list_commits};
    let vault = store();
    Device::new(&vault, "only").sync(&vault).await;
    let mut head = head_commit(&vault).await;
    for _ in 0..MAX_HISTORY {
        head = commit_after(&vault, &head, head.items.clone()).await;
    }

    let commits = list_commits(&vault).await.unwrap();
    assert_eq!(commits.len(), MAX_HISTORY);
    assert_eq!(commits[0], head);
}

async fn assert_tombstone_keeps_document(key: &str) {
    use super::commit::{CommitItem, DeviceId, Tombstone, TombstoneBody};

    let vault = store();
    let device = resolver_device(&vault, "only");
    device.edit_all_documents();
    let original = device.portable.projection(key).await;
    let logical = LogicalPath::parse(key).unwrap();
    device.sync(&vault).await;
    let document = device.state.load().unwrap().baseline[&logical]
        .sha256
        .clone();

    commit_elsewhere(&vault, |head, items| {
        items.insert(
            logical.clone(),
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
    assert_eq!(device.portable.projection(key).await, original, "{key}");
    let settled = device.state.load().unwrap();
    assert_eq!(settled.baseline[&logical].sha256, document);
    assert!(settled.conflicts.is_empty());
    assert_eq!(
        head_commit(&vault).await.items[&logical].sha256(),
        Some(&document),
        "the head carries the document live again"
    );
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

    let report = client.sync_now(None, None).await.unwrap();

    assert_eq!(report.outcome, Some(SyncOutcome::UpToDate));
    let status = client.status().await.unwrap();
    assert_eq!(status.head, Some(head));
    assert!(status.last_success_at > Some(1), "{status:?}");
    let stored = device.state.load().unwrap();
    assert!(stored.meta.last_success_at > Some(1), "{:?}", stored.meta);
}

#[tokio::test]
async fn settings_that_cannot_be_saved_do_not_take_effect() {
    let vault = store();
    let device = Device::new(&vault, "only");
    let directory = tempfile::tempdir().unwrap();
    let parent = directory.path().join("local");
    let ports = SyncPorts {
        settings: Arc::new(super::settings::FileSyncSettingsStore::new(
            parent.join("sync.yaml"),
        )),
        ..device.actor_ports(&vault)
    };
    let settings = SyncSettings {
        enabled: false,
        ..vault_settings(&device)
    };
    let client = client_with(ports, settings).await;
    let enabled = || async { client.settings().await.unwrap().settings.enabled };
    // A file in the place of the directory stops every write below it.
    std::fs::write(&parent, b"").unwrap();

    let refused = client
        .enable(Default::default())
        .await
        .unwrap_err()
        .to_string();
    let step = "failed to write the sync settings: ";
    assert!(refused.contains(step), "{refused}");
    assert!(!enabled().await);
    assert_eq!(super::engine::list_commits(&vault).await.unwrap(), []);

    std::fs::remove_file(&parent).unwrap();
    client.enable(Default::default()).await.unwrap();
    std::fs::remove_dir_all(&parent).unwrap();
    std::fs::write(&parent, b"").unwrap();
    let revision = client.status().await.unwrap().revision;
    client.disable().await.unwrap_err();
    assert_eq!(client.status().await.unwrap().revision, revision);
    assert!(enabled().await);
}

#[tokio::test]
async fn a_cycle_reports_the_state_read_failure_until_a_successful_retry() {
    let vault = store();
    let device = Device::new(&vault, "only");
    let blocked_state_dir = tempfile::tempdir().unwrap();

    struct SwitchableState {
        broken: std::sync::atomic::AtomicBool,
        bad: Arc<dyn SyncStateStore>,
        good: Arc<RedbSyncStateStore>,
    }
    impl SyncStateStore for SwitchableState {
        fn load(&self) -> Result<LoadedState, StateError> {
            if self.broken.load(std::sync::atomic::Ordering::SeqCst) {
                self.bad.load()
            } else {
                self.good.load()
            }
        }
        fn save_baseline(
            &self,
            meta: &SyncMeta,
            baseline: &BTreeMap<LogicalPath, super::state::BaselineItem>,
            documents: &BTreeMap<LogicalPath, PortableDocument>,
        ) -> Result<(), StateError> {
            self.good.save_baseline(meta, baseline, documents)
        }
        fn save_conflicts(
            &self,
            conflicts: &[nyanpasu_runtime_values::sync::SyncConflict],
        ) -> Result<(), StateError> {
            self.good.save_conflicts(conflicts)
        }
        fn save_blocked(&self, blocked: &[super::state::BlockedRecord]) -> Result<(), StateError> {
            self.good.save_blocked(blocked)
        }
    }

    let switchable = Arc::new(SwitchableState {
        broken: std::sync::atomic::AtomicBool::new(true),
        bad: super::state::open_or_unavailable(blocked_state_dir.path()),
        good: device.state.clone(),
    });
    let cause = switchable.load().unwrap_err().to_string();
    let ports = SyncPorts {
        state: switchable.clone(),
        ..device.actor_ports(&vault)
    };
    let client = client_with(ports, vault_settings(&device)).await;

    let failure = client.sync_now(None, None).await.unwrap_err().to_string();
    assert!(failure.contains(&cause), "{failure}");
    assert!(client.status().await.unwrap().last_error.is_some());

    switchable
        .broken
        .store(false, std::sync::atomic::Ordering::SeqCst);
    let report = client.sync_now(None, None).await.unwrap();
    assert_eq!(report.outcome, Some(SyncOutcome::Synced));
    assert_eq!(client.status().await.unwrap().last_error, None);
}

#[tokio::test]
async fn unreadable_or_interrupted_credentials_allow_settings_repair() {
    use nyanpasu_contracts::{auth::SecretString, sync::SecretStore};
    use nyanpasu_sync_opendal::FileSecretStore;

    let vault = store();
    let device = Device::new(&vault, "only");
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("credentials.json");
    let settings_path = dir.path().join("settings.yaml");
    let secret_store = Arc::new(FileSecretStore::new(path.clone()));
    std::fs::write(&path, b"invalid JSON").unwrap();
    let ports = SyncPorts {
        secrets: secret_store.clone(),
        settings: Arc::new(super::FileSyncSettingsStore::new(&settings_path)),
        ..device.actor_ports(&vault)
    };
    let mut settings = SyncSettings {
        enabled: true,
        provider: Some(ProviderConfig::S3 {
            endpoint: Some(url::Url::parse("https://s3.example.com").unwrap()),
            region: "auto".to_owned(),
            bucket: "vault".to_owned(),
            root: "/".to_owned(),
            access_key_id: "ak".to_owned(),
            virtual_host_style: false,
        }),
        ..device.settings.clone()
    };
    let client = client_with(ports, settings.clone()).await;

    assert!(!client.settings().await.unwrap().credentials_present);
    assert_eq!(
        client
            .test_connection(settings.clone(), None)
            .await
            .unwrap_err(),
        super::SyncFailure::Failed {
            reason: "failed to read the sync credentials".to_owned()
        },
    );
    client.disable().await.unwrap();
    settings.enabled = false;
    settings.network = nyanpasu_contracts::sync::SyncNetwork::ThroughCore;
    client.configure(settings.clone(), None).await.unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"invalid JSON");
    assert!(!client.settings().await.unwrap().settings.enabled);

    assert!(matches!(
        client
            .configure(settings.clone(), Some(ProviderSecrets::default()))
            .await,
        Err(super::SyncFailure::Failed { reason }) if reason.starts_with("could not read")
    ));
    assert_eq!(std::fs::read(&path).unwrap(), b"invalid JSON");

    let new_credentials =
        ProviderSecrets::default().with("secret_access_key", SecretString::new("new-key"));
    std::fs::create_dir(settings_path.with_extension("yaml.partial")).unwrap();
    assert!(
        client
            .configure(settings.clone(), Some(new_credentials.clone()))
            .await
            .is_err()
    );
    assert_eq!(std::fs::read(&path).unwrap(), b"invalid JSON");
    std::fs::remove_dir(settings_path.with_extension("yaml.partial")).unwrap();

    client
        .configure(settings.clone(), Some(new_credentials.clone()))
        .await
        .unwrap();
    assert!(client.settings().await.unwrap().credentials_present);

    secret_store
        .save(&ProviderSecrets::default().with("__nyanpasu_sync_pending", SecretString::new("1")))
        .unwrap();
    assert!(!client.settings().await.unwrap().credentials_present);
    assert_eq!(
        client
            .test_connection(settings.clone(), None)
            .await
            .unwrap_err(),
        super::SyncFailure::Failed {
            reason: "sync setup was interrupted; save the sync credentials again".to_owned(),
        },
    );
    client
        .configure(settings.clone(), Some(new_credentials))
        .await
        .unwrap();
    assert!(client.settings().await.unwrap().credentials_present);

    let Some(ProviderConfig::S3 { access_key_id, .. }) = &mut settings.provider else {
        unreachable!();
    };
    *access_key_id = "another-key".to_owned();
    client.configure(settings, None).await.unwrap();
    assert!(!client.settings().await.unwrap().credentials_present);
    assert!(secret_store.load().unwrap().unwrap().is_empty());
}

#[tokio::test]
async fn remote_deletion_of_an_active_composition_member_raises_delete_active() {
    use nyanpasu_config::profile::{
        CompositionConfig, CompositionMember, ConfigDefinition, ProfileDefinition, ProfileId,
        ProfileItem,
    };
    use nyanpasu_runtime_values::sync::{ConflictChoice, SyncConflictKind};

    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");

    first.add_local_profile_with_content("base.yaml", b"proxies: []\n");
    let composition = ProfileItem {
        uid: ProfileId("c_comp".to_owned()),
        metadata: nyanpasu_profile_transform::test_support::metadata("Active Composition"),
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::Composition(CompositionConfig {
                base: Some(ProfileId("pbase".to_owned())),
                extend_proxies_from: Vec::<CompositionMember>::new(),
                duplicate_names: Default::default(),
                transforms: Vec::new(),
            }),
        },
    };
    first.portable.edit_documents(|state| {
        state
            .profiles
            .items
            .insert(composition.uid.clone(), composition.clone());
    });
    first.sync(&vault).await;
    second.sync(&vault).await;

    second.portable.edit_documents(|state| {
        state.profiles.current = Some(ProfileId("c_comp".to_owned()));
    });

    // Device 1 deletes both the composition and its base member.
    first.portable.edit_documents(|state| {
        state
            .profiles
            .items
            .shift_remove(&ProfileId("c_comp".to_owned()));
        state
            .profiles
            .items
            .shift_remove(&ProfileId("pbase".to_owned()));
    });
    let base_path = LogicalPath::parse("profiles/base.yaml").unwrap();
    first.portable.captured.lock().unwrap().remove(&base_path);
    first.ports.files.remove_text(&base_path).unwrap();
    first.sync(&vault).await;

    second.add_local_profile_with_content("unrelated.yaml", b"proxies: []\n");
    // Device 2 pins both the active composition and its base member instead of failing.
    let report = second.sync(&vault).await;
    assert!(
        report
            .conflicts
            .iter()
            .all(|conflict| conflict.kind == SyncConflictKind::DeleteActive),
        "{:?}",
        report.conflicts
    );
    assert_eq!(report.conflicts.len(), 2, "{:?}", report.conflicts);
    assert_eq!(
        second.read_file("base.yaml"),
        Some(b"proxies: []\n".to_vec())
    );

    let client = second.client(&vault).await;
    let resolutions = client
        .conflicts()
        .await
        .unwrap()
        .iter()
        .map(|conflict| resolution(conflict, ConflictChoice::Local))
        .collect();
    let resolved = client.resolve_conflicts(resolutions).await.unwrap();
    assert!(resolved.conflicts.is_empty(), "{:?}", resolved.conflicts);

    first.sync(&vault).await;
    assert_eq!(
        first.read_file("base.yaml"),
        Some(b"proxies: []\n".to_vec())
    );
}

struct CountingStore {
    inner: MemoryRemoteStore,
    edit_on_commit: Option<Arc<FakePortable>>,
    gets: Mutex<std::collections::HashMap<String, usize>>,
}
#[async_trait::async_trait]
impl RemoteStore for CountingStore {
    fn capabilities(&self) -> nyanpasu_contracts::sync::RemoteCapabilities {
        self.inner.capabilities()
    }
    async fn check(&self) -> Result<(), RemoteError> {
        self.inner.check().await
    }
    async fn list(
        &self,
        prefix: &str,
    ) -> Result<Vec<nyanpasu_contracts::sync::RemoteEntry>, RemoteError> {
        self.inner.list(prefix).await
    }
    async fn get(&self, key: &str) -> Result<bytes::Bytes, RemoteError> {
        *self.gets.lock().unwrap().entry(key.to_owned()).or_default() += 1;
        let bytes = self.inner.get(key).await?;
        if key == "format.json"
            && self.gets.lock().unwrap()[key] == 2
            && let Some(portable) = &self.edit_on_commit
        {
            portable.edit_documents(|state| {
                state.application.theme_mode = nyanpasu_config::application::ThemeMode::Light;
            });
        }
        Ok(bytes)
    }
    async fn put(
        &self,
        key: &str,
        body: bytes::Bytes,
        condition: nyanpasu_contracts::sync::PutCondition,
    ) -> Result<(), RemoteError> {
        self.inner.put(key, body, condition).await
    }
    async fn delete(&self, key: &str) -> Result<(), RemoteError> {
        self.inner.delete(key).await
    }
}

#[tokio::test]
async fn pulling_documents_does_not_fetch_their_objects_twice() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    first.sync(&vault).await;

    let counting = Arc::new(CountingStore {
        inner: vault.connect(),
        edit_on_commit: None,
        gets: Mutex::default(),
    });
    let mut status = SyncStatus::default();
    run_cycle(CycleInput {
        approval: None,
        ports: &second.ports,
        store: counting.clone(),
        settings: &second.settings,
        status: &mut status,
        retry_blocked: false,
    })
    .await
    .unwrap();

    for (key, count) in counting.gets.lock().unwrap().iter() {
        if key.starts_with("objects/") {
            assert_eq!(*count, 1, "object {key} fetched more than once");
        }
    }
}

#[tokio::test]
async fn preflight_real_owner_rejects_an_incomplete_inactive_profile_before_publication() {
    use nyanpasu_contracts::sync::PutCondition;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = resolver_device(&vault, "second");
    second.ports.portable = Arc::new(crate::client::sync::test_owners(&second._directory).await);
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.add_local_profile_with_content("broken.yaml", b"proxies: []\n");
    first.sync(&vault).await;
    let head = head_commit(&vault).await;
    let path = LogicalPath::parse("profiles/broken.yaml").unwrap();
    let hash = head.items[&path].sha256().unwrap();
    let key = format!("objects/{}/{hash}", &hash.as_str()[..2]);
    vault
        .put(&key, b"bad hash".to_vec().into(), PutCondition::Any)
        .await
        .unwrap();
    let icons = second.ports.paths.app_config_dir().join("icons");
    std::fs::create_dir_all(&icons).unwrap();
    std::fs::write(icons.join("tun.png"), b"new icon").unwrap();
    let report = second.sync(&vault).await;
    assert_eq!(head_commit(&vault).await.id, head.id);
    assert!(
        report
            .blocked
            .iter()
            .any(|blocked| blocked.item == super::PROFILES_ITEM),
        "{report:?}"
    );
}

#[tokio::test]
async fn preflight_replans_if_the_owner_moves_before_validation_or_publication() {
    struct EditAt(SyncPhase, Arc<FakePortable>);
    impl SyncStatusSink for EditAt {
        fn publish(&self, _: &SyncStatus) {}
        fn progress(&self, status: &SyncStatus) {
            if status.phase == self.0 {
                self.1.edit_documents(|state| {
                    state.application.theme_mode = nyanpasu_config::application::ThemeMode::Light
                });
            }
        }
    }
    for phase in [SyncPhase::Validating, SyncPhase::Uploading] {
        let vault = store();
        let first = Device::new(&vault, "first");
        let mut second = Device::new(&vault, "second");
        first.sync(&vault).await;
        second.sync(&vault).await;
        first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
        second.set_language(nyanpasu_config::application::I18nLanguage::Japanese);
        first.sync(&vault).await;
        let head = head_commit(&vault).await.id;
        second.ports.status = Arc::new(EditAt(phase, second.portable.clone()));
        assert!(second.sync(&vault).await.replan);
        assert_eq!(head_commit(&vault).await.id, head);
    }
}

#[tokio::test]
async fn preflight_keeps_conflicts_when_only_the_local_projection_is_refused() {
    use nyanpasu_config::application::{I18nLanguage, ThemeMode};
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(ThemeMode::Dark);
    first.set_language(I18nLanguage::Japanese);
    second.set_theme(ThemeMode::Light);
    second.add_local_profile_with_content("unsent.yaml", b"proxies: []\n");
    first.sync(&vault).await;
    let head = head_commit(&vault).await.id;
    second.portable.script(ApplyOutcome::Refused {
        reason: "refused".to_owned(),
    });
    let client = second.client(&vault).await;
    let report = client.sync_now(None, None).await.unwrap();
    assert_eq!(report.outcome, Some(SyncOutcome::Degraded));
    assert_eq!(client.status().await.unwrap().open_conflicts, 1);
    assert_eq!(
        client.conflicts().await.unwrap(),
        second.state.load().unwrap().conflicts
    );
    assert_eq!(head_commit(&vault).await.id, head);
}

#[tokio::test]
async fn preflight_keeps_unapplied_choices_across_restart_and_scheduled_retry() {
    use nyanpasu_runtime_values::sync::ConflictChoice;
    let vault = store();
    let (first, mut second) = two_open_conflicts(&vault).await;
    second.settings.conflict_policy = nyanpasu_config::sync::ConflictPolicy::LocalWins;
    let head = head_commit(&vault).await.id;
    let client = second.client(&vault).await;
    let mut chosen = client.conflicts().await.unwrap();
    let resolutions = chosen
        .iter()
        .map(|conflict| resolution(conflict, ConflictChoice::Remote))
        .collect();
    for conflict in &mut chosen {
        conflict.resolution = Some(ConflictChoice::Remote);
    }
    second.portable.script(ApplyOutcome::Refused {
        reason: "refused".to_owned(),
    });
    let report = client.resolve_conflicts(resolutions).await.unwrap();
    assert!(!report.blocked.is_empty());
    drop(client);
    let restarted = second.client(&vault).await;
    assert_eq!(restarted.conflicts().await.unwrap(), chosen);
    assert!(!restarted.sync_scheduled().await.unwrap().blocked.is_empty());
    assert_eq!(second.state.load().unwrap().conflicts, chosen);
    assert_eq!(head_commit(&vault).await.id, head);
    restarted.sync_now(None, None).await.unwrap();
    assert_eq!(second.theme(), first.theme());
    assert_eq!(second.language(), first.language());
    assert!(second.state.load().unwrap().conflicts.is_empty());
}

#[tokio::test]
async fn preflight_holds_an_existing_inactive_profile_with_a_corrupt_update() {
    use nyanpasu_contracts::sync::PutCondition;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = resolver_device(&vault, "second");
    first.add_local_profile_with_content("b.yaml", b"proxies: []\n");
    second.add_local_profile_with_content("b.yaml", b"proxies: []\n");
    first.sync(&vault).await;
    second.sync(&vault).await;

    // Start the real owner with the existing B and a new local A.
    second.add_local_profile("a.yaml");
    let root = second._directory.path();
    let profiles = second.portable.documents.lock().unwrap().profiles.clone();
    use nyanpasu_persistence::format::Format as _;
    let mut catalog = Vec::new();
    nyanpasu_migration::modules::profiles::ProfilesFormat::default()
        .serialize(&mut catalog, &profiles, None)
        .unwrap();
    std::fs::write(root.join("profiles.yaml"), catalog).unwrap();
    std::fs::create_dir_all(root.join("profiles")).unwrap();
    std::fs::write(root.join("profiles/a.yaml"), b"proxies: []\nmode: global\n").unwrap();
    std::fs::write(root.join("profiles/b.yaml"), b"proxies: []\n").unwrap();
    second.ports.portable = Arc::new(crate::client::sync::test_owners(&second._directory).await);
    let before = second
        .ports
        .portable
        .profiles(ProfileCapture::Sync)
        .await
        .unwrap();
    assert_eq!(before.files["b.yaml"].as_ref().unwrap(), b"proxies: []\n");
    first.portable.edit_documents(|state| {
        state
            .profiles
            .items
            .values_mut()
            .next()
            .unwrap()
            .metadata
            .name = "updated".to_owned();
    });
    first.put_file("b.yaml", b"proxies: []\nmode: rule\n");
    first.sync(&vault).await;
    let head = head_commit(&vault).await;
    let path = LogicalPath::parse("profiles/b.yaml").unwrap();
    let hash = head.items[&path].sha256().unwrap();
    let key = format!("objects/{}/{hash}", &hash.as_str()[..2]);
    vault
        .put(&key, b"bad hash".to_vec().into(), PutCondition::Any)
        .await
        .unwrap();
    let report = second.sync(&vault).await;
    assert_eq!(head_commit(&vault).await.id, head.id);
    assert!(
        report
            .blocked
            .iter()
            .any(|blocked| blocked.item == path.as_str()),
        "{report:?}"
    );
    let after = second
        .ports
        .portable
        .profiles(ProfileCapture::Sync)
        .await
        .unwrap();
    assert_eq!(before.version, after.version);
    assert_eq!(after.files["b.yaml"].as_ref().unwrap(), b"proxies: []\n");
}

#[tokio::test]
async fn preflight_rechecks_versions_after_reading_the_marker_at_commit() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(nyanpasu_config::application::ThemeMode::Dark);
    second.set_language(nyanpasu_config::application::I18nLanguage::Japanese);
    first.sync(&vault).await;
    let head = head_commit(&vault).await.id;
    let report = run_cycle(CycleInput {
        ports: &second.ports,
        approval: None,
        store: Arc::new(CountingStore {
            inner: vault.connect(),
            edit_on_commit: Some(second.portable.clone()),
            gets: Mutex::default(),
        }),
        settings: &second.settings,
        status: &mut SyncStatus::default(),
        retry_blocked: false,
    })
    .await
    .unwrap();
    assert!(report.replan);
    assert_eq!(head_commit(&vault).await.id, head);
}

#[tokio::test]
async fn protection_rejects_keep_both_without_mutating_any_conflict() {
    use nyanpasu_runtime_values::sync::ConflictChoice;
    let vault = store();
    let (_first, second) = two_open_conflicts(&vault).await;
    let client = second.client(&vault).await;
    let conflicts = client.conflicts().await.unwrap();
    let head = head_commit(&vault).await.id;
    let requests = vec![
        resolution(&conflicts[0], ConflictChoice::Local),
        resolution(&conflicts[1], ConflictChoice::KeepBoth),
    ];
    assert!(client.resolve_conflicts(requests).await.is_err());
    assert_eq!(client.conflicts().await.unwrap(), conflicts);
    assert_eq!(head_commit(&vault).await.id, head);
}

#[tokio::test]
async fn protection_requires_a_backup_before_enabling() {
    let vault = store();
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let head = head_commit(&vault).await.id;
    let second = Device::new(&vault, "second");
    let mut ports = second.actor_ports(&vault);
    ports.backup = Arc::new(|| {
        Err(ApplyError::File {
            path: "backup".to_owned(),
            reason: "disk full".to_owned(),
        })
    });
    let settings = SyncSettings {
        enabled: false,
        ..vault_settings(&second)
    };
    let client = client_with(ports, settings).await;
    assert!(
        client
            .configure(vault_settings(&second), None)
            .await
            .is_err()
    );
    assert!(
        client
            .enable(Default::default())
            .await
            .unwrap_err()
            .to_string()
            .contains("disk full")
    );
    assert!(!client.settings().await.unwrap().settings.enabled);
    assert_eq!(head_commit(&vault).await.id, head);
}

#[tokio::test]
async fn protection_detects_a_cleared_vault_before_recreating_it() {
    let vault = store();
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let second = Device::new(&vault, "second");
    second.sync(&vault).await;
    let before = second.state.load().unwrap();
    for entry in vault.list("").await.unwrap() {
        vault.delete(&entry.key).await.unwrap();
    }
    let client = second.client(&vault).await;
    assert!(client.sync_now(None, None).await.is_err());
    assert_eq!(second.state.load().unwrap(), before);
    assert!(vault.list("").await.unwrap().is_empty());
    let status = client.status().await.unwrap();
    assert_eq!(
        status.last_error,
        Some(nyanpasu_runtime_values::sync::SyncError::VaultCleared {
            head: None,
            shared: false
        })
    );
    client.sync_now(Some(status.revision), None).await.unwrap();
    assert_ne!(
        second.state.load().unwrap().meta.vault_id,
        before.meta.vault_id
    );
    assert!(vault.get("format.json").await.is_ok());
    assert!(client.sync_now(Some(status.revision), None).await.is_err());
}

#[tokio::test]
async fn protection_detects_a_replaced_vault_without_losing_the_baseline() {
    let vault = store();
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let before = first.state.load().unwrap();
    let other = store();
    let second = Device::new(&other, "second");
    second.sync(&other).await;
    let head = head_commit(&other).await.id;
    let client = first.client(&other).await;
    assert!(client.sync_now(None, None).await.is_err());
    assert_eq!(first.state.load().unwrap(), before);
    assert_eq!(head_commit(&other).await.id, head);
    let status = client.status().await.unwrap();
    assert!(matches!(
        status.last_error,
        Some(nyanpasu_runtime_values::sync::SyncError::VaultMismatch { .. })
    ));
    client.sync_now(Some(status.revision), None).await.unwrap();
    assert_eq!(
        first.state.load().unwrap().meta.vault_id,
        second.state.load().unwrap().meta.vault_id
    );
    assert!(client.sync_now(Some(status.revision), None).await.is_err());
}

fn remove_managed_fixture(device: &Device, name: &str) {
    let logical = LogicalPath::parse(&format!("profiles/{name}")).unwrap();
    let uid = nyanpasu_config::profile::ProfileId(format!("p{}", name.trim_end_matches(".yaml")));
    let mut documents = device.portable.documents.lock().unwrap();
    documents.profiles.items.shift_remove(&uid);
    documents.version += 1;
    drop(documents);
    device.portable.captured.lock().unwrap().remove(&logical);
    device.ports.files.remove_text(&logical).unwrap();
}

#[tokio::test]
async fn protection_pauses_mass_deletion_before_the_catalog_changes() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        for name in ["a.yaml", "b.yaml", "c.yaml"] {
            device.add_local_profile_with_content(name, b"proxies: []\n");
        }
        device.sync(&vault).await;
    }
    let before = second.state.load().unwrap();
    remove_managed_fixture(&first, "a.yaml");
    remove_managed_fixture(&first, "b.yaml");
    first.sync(&vault).await;
    let client = second.client(&vault).await;
    assert!(client.sync_now(None, None).await.is_err());
    let status = client.status().await.unwrap();
    assert!(
        matches!(status.last_error, Some(nyanpasu_runtime_values::sync::SyncError::MassDeletion { total_files: 3, ref items, .. }) if items.len() == 2)
    );
    assert_eq!(second.state.load().unwrap(), before);
    assert!(second.read_file("a.yaml").is_some());
    assert!(second.read_file("b.yaml").is_some());
    first.put_file("c.yaml", b"proxies: []\nmode: rule\n");
    first.sync(&vault).await;
    assert!(client.sync_now(Some(status.revision), None).await.is_err());
    let updated = client.status().await.unwrap();
    assert_ne!(updated.last_error, status.last_error);
    assert!(second.read_file("a.yaml").is_some());
    client.sync_now(Some(updated.revision), None).await.unwrap();
    assert!(second.read_file("a.yaml").is_none());
    assert!(second.read_file("b.yaml").is_none());
    assert!(second.read_file("c.yaml").is_some());
}

#[tokio::test]
async fn protection_preferring_local_keeps_custom_local_values() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_contracts::sync::JoinStrategy;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    second.settings.join_strategy = JoinStrategy::PreferLocal;
    first.sync(&vault).await;
    assert!(second.sync(&vault).await.conflicts.is_empty());
    first.sync(&vault).await;
    assert_eq!(first.theme(), ThemeMode::Light);
    assert_eq!(second.theme(), ThemeMode::Light);
}

#[tokio::test]
async fn protection_preferring_remote_applies_remote_custom_values() {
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
async fn protection_review_join_keeps_custom_values_on_both_sides() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_contracts::sync::JoinStrategy;
    let vault = store();
    let first = Device::new(&vault, "first");
    let mut second = Device::new(&vault, "second");
    first.set_theme(ThemeMode::Dark);
    second.set_theme(ThemeMode::Light);
    second.settings.join_strategy = JoinStrategy::Review;
    second.settings.conflict_policy = nyanpasu_config::sync::ConflictPolicy::LocalWins;
    first.sync(&vault).await;
    // Joining registers the device in history, but must preserve the remote content.
    let items = head_commit(&vault).await.items;
    for _ in 0..2 {
        assert_eq!(second.sync(&vault).await.conflicts.len(), 1);
        assert_eq!(second.theme(), ThemeMode::Light);
        assert_eq!(first.theme(), ThemeMode::Dark);
        assert_eq!(head_commit(&vault).await.items, items);
    }
}

#[tokio::test]
async fn protection_allows_deleting_exactly_half_the_files() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        for name in ["a.yaml", "b.yaml"] {
            device.add_local_profile_with_content(name, b"proxies: []\n");
        }
        device.sync(&vault).await;
    }
    remove_managed_fixture(&first, "a.yaml");
    first.sync(&vault).await;
    second.sync(&vault).await;
    assert!(second.read_file("a.yaml").is_none());
    assert!(second.read_file("b.yaml").is_some());
}

#[tokio::test]
async fn protection_rejoins_when_only_the_vault_marker_was_removed() {
    let vault = store();
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let second = Device::new(&vault, "second");
    second.sync(&vault).await;
    let previous = head_commit(&vault).await;
    vault.delete("format.json").await.unwrap();
    let client = second.client(&vault).await;
    assert!(client.sync_now(None, None).await.is_err());
    let review = client.status().await.unwrap();
    assert!(vault.get("format.json").await.is_err());
    client.sync_now(Some(review.revision), None).await.unwrap();
    assert!(vault.get("format.json").await.is_ok());
    assert_eq!(head_commit(&vault).await.id, previous.id);
    assert_eq!(
        second.state.load().unwrap().meta.baseline_commit,
        Some(previous.id)
    );
    client.sync_now(None, None).await.unwrap();
}

#[tokio::test]
async fn protection_enabling_backs_up_once_and_keeps_the_join_choice() {
    use nyanpasu_contracts::sync::JoinStrategy;
    let vault = store();
    let first = Device::new(&vault, "first");
    first.sync(&vault).await;
    let second = Device::new(&vault, "second");
    let mut ports = second.actor_ports(&vault);
    let backups = Arc::new(Mutex::new(0));
    let count = backups.clone();
    ports.backup = Arc::new(move || {
        *count.lock().unwrap() += 1;
        Ok(())
    });
    let settings = SyncSettings {
        enabled: false,
        ..vault_settings(&second)
    };
    let client = client_with(ports, settings).await;
    client.enable(JoinStrategy::Review).await.unwrap();
    client
        .configure(vault_settings(&second), None)
        .await
        .unwrap();
    client.sync_now(None, None).await.unwrap();
    assert_eq!(*backups.lock().unwrap(), 1);
    assert_eq!(
        client.settings().await.unwrap().settings.join_strategy,
        JoinStrategy::Review
    );
}

#[tokio::test]
async fn protection_reopens_legacy_keep_both_resolutions() {
    use nyanpasu_runtime_values::sync::ConflictChoice;
    let vault = store();
    let (_first, second) = two_open_conflicts(&vault).await;
    let mut conflicts = second.state.load().unwrap().conflicts;
    conflicts[0].resolution = Some(ConflictChoice::KeepBoth);
    second.state.save_conflicts(&conflicts).unwrap();
    let client = second.client(&vault).await;
    assert_eq!(client.status().await.unwrap().open_conflicts, 2);
    assert!(
        client
            .conflicts()
            .await
            .unwrap()
            .iter()
            .all(|conflict| conflict.resolution.is_none())
    );
    client.sync_now(None, None).await.unwrap();
    assert_eq!(client.status().await.unwrap().open_conflicts, 2);
}

#[tokio::test]
async fn protection_never_infers_icon_deletion_without_a_common_base() {
    use super::commit::{CommitId, CommitItem};
    for diverged in [false, true] {
        let vault = store();
        let first = resolver_device(&vault, "first");
        let second = resolver_device(&vault, "second");
        let key = LogicalPath::parse("icons/tun.png").unwrap();
        for device in [&first, &second] {
            let icons = device.ports.paths.app_config_dir().join("icons");
            std::fs::create_dir_all(&icons).unwrap();
            std::fs::write(icons.join("tun.png"), b"same icon").unwrap();
        }
        first.sync(&vault).await;
        if diverged {
            second.sync(&vault).await;
            // The last agreed commit has fallen out of the retained history.
            let mut stored = second.state.load().unwrap();
            stored.meta.baseline_commit =
                Some(CommitId::parse("00000000000000000000000000000000").unwrap());
            stored.meta.baseline_ancestors.clear();
            second
                .state
                .save_baseline(&stored.meta, &stored.baseline, &stored.baseline_documents)
                .unwrap();
        }
        std::fs::remove_file(first.ports.paths.app_config_dir().join("icons/tun.png")).unwrap();
        first.sync(&vault).await;
        assert!(matches!(
            head_commit(&vault).await.items[&key],
            CommitItem::Deleted(_)
        ));
        second.sync(&vault).await;
        assert_eq!(
            std::fs::read(second.ports.paths.app_config_dir().join("icons/tun.png")).unwrap(),
            b"same icon"
        );
    }
}

#[tokio::test]
async fn review_marker_loss_preserves_local_edits_and_requires_confirmation_on_other_devices() {
    use nyanpasu_config::application::ThemeMode;
    let vault = MemoryRemoteStore::new(ConditionalCreate::Ignored);
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    first.sync(&vault).await;
    second.sync(&vault).await;
    first.set_theme(ThemeMode::Light);
    vault.delete("format.json").await.unwrap();
    let client = first.client(&vault).await;
    assert!(client.sync_now(None, None).await.is_err());
    let revision = client.status().await.unwrap().revision;
    client.sync_now(Some(revision), None).await.unwrap();
    assert_eq!(first.theme(), ThemeMode::Light);
    let peer = second.client(&vault).await;
    assert!(peer.sync_now(None, None).await.is_err());
    assert!(matches!(
        peer.status().await.unwrap().last_error,
        Some(nyanpasu_runtime_values::sync::SyncError::VaultMismatch { .. })
    ));
}

#[tokio::test]
async fn review_rebuild_waits_for_the_deletion_guard_before_writing_a_marker() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        device.add_local_profile_with_content("a.yaml", b"proxies: []\n");
        device.sync(&vault).await;
    }
    remove_managed_fixture(&first, "a.yaml");
    first.sync(&vault).await;
    vault.delete("format.json").await.unwrap();
    let client = second.client(&vault).await;
    assert!(client.sync_now(None, None).await.is_err());
    let revision = client.status().await.unwrap().revision;
    assert!(client.sync_now(Some(revision), None).await.is_err());
    assert!(vault.get("format.json").await.is_err());
    assert!(second.read_file("a.yaml").is_some());
    let next = client.status().await.unwrap();
    assert!(matches!(
        next.last_error,
        Some(nyanpasu_runtime_values::sync::SyncError::MassDeletion { .. })
    ));
    // A local edit also invalidates the backup made for this deletion.
    second.set_theme(nyanpasu_config::application::ThemeMode::Light);
    assert!(client.sync_now(Some(next.revision), None).await.is_err());
    assert_eq!(
        client.status().await.unwrap().last_error,
        Some(nyanpasu_runtime_values::sync::SyncError::PlanChanged)
    );
    assert!(vault.get("format.json").await.is_err());
    assert!(second.read_file("a.yaml").is_some());
    assert!(client.sync_now(None, None).await.is_err());
    let marker = client.status().await.unwrap();
    assert!(client.sync_now(Some(marker.revision), None).await.is_err());
    let renewed = client.status().await.unwrap();
    client.sync_now(Some(renewed.revision), None).await.unwrap();
    assert!(vault.get("format.json").await.is_ok());
    assert!(second.read_file("a.yaml").is_none());
}

#[tokio::test]
async fn review_rejoin_and_single_file_rename_share_one_backup() {
    let original = store();
    let replacement = store();
    let first = Device::new(&original, "first");
    let peer = Device::new(&replacement, "peer");
    first.add_local_profile_with_content("a.yaml", b"proxies: []\n");
    first.sync(&original).await;
    peer.portable.edit_documents(|state| {
        let entry = nyanpasu_profile_transform::test_support::file_config("pa", "b.yaml", &[]);
        state.profiles.items.insert(entry.uid.clone(), entry);
    });
    peer.put_file("b.yaml", b"proxies: []\n");
    peer.sync(&replacement).await;
    let mut ports = first.actor_ports(&replacement);
    let backups = Arc::new(Mutex::new(0));
    let count = backups.clone();
    ports.backup = Arc::new(move || {
        *count.lock().unwrap() += 1;
        Ok(())
    });
    let client = client_with(ports, vault_settings(&first)).await;
    assert!(client.sync_now(None, None).await.is_err());
    let review = client.status().await.unwrap();
    assert!(client.sync_now(Some(review.revision), None).await.is_err());
    let deletion = client.status().await.unwrap();
    assert!(
        matches!(
            deletion.last_error,
            Some(nyanpasu_runtime_values::sync::SyncError::MassDeletion { total_files: 1, .. })
        ),
        "{deletion:?}"
    );
    assert!(first.read_file("a.yaml").is_some());
    assert!(client.sync_scheduled().await.is_err());
    assert_eq!(client.status().await.unwrap().revision, deletion.revision);
    client
        .sync_now(Some(deletion.revision), None)
        .await
        .unwrap();
    assert!(first.read_file("a.yaml").is_none());
    assert!(first.read_file("b.yaml").is_some());
    assert!(
        client
            .sync_now(Some(deletion.revision), None)
            .await
            .is_err()
    );
    assert_eq!(*backups.lock().unwrap(), 1);
}

#[tokio::test]
async fn review_changed_plan_under_half_cannot_use_the_old_approval() {
    let vault = store();
    let first = Device::new(&vault, "first");
    let second = Device::new(&vault, "second");
    for device in [&first, &second] {
        for name in ["a.yaml", "b.yaml", "c.yaml"] {
            device.add_local_profile_with_content(name, b"proxies: []\n");
        }
        device.sync(&vault).await;
    }
    remove_managed_fixture(&first, "a.yaml");
    remove_managed_fixture(&first, "b.yaml");
    first.sync(&vault).await;
    let client = second.client(&vault).await;
    assert!(client.sync_now(None, None).await.is_err());
    let review = client.status().await.unwrap();
    for name in ["a.yaml", "b.yaml"] {
        first.add_local_profile_with_content(name, b"proxies: []\n");
    }
    remove_managed_fixture(&first, "c.yaml");
    first.sync(&vault).await;
    assert!(client.sync_now(Some(review.revision), None).await.is_err());
    assert!(second.read_file("c.yaml").is_some());
    client.sync_now(None, None).await.unwrap();
    assert!(second.read_file("c.yaml").is_none());
}

#[tokio::test]
async fn review_rejoin_strategy_is_used_once_and_does_not_change_settings() {
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_contracts::sync::JoinStrategy;
    let original = store();
    let replacement = store();
    let first = Device::new(&original, "first");
    let peer = Device::new(&replacement, "peer");
    first.set_theme(ThemeMode::Light);
    peer.set_theme(ThemeMode::Dark);
    first.sync(&original).await;
    peer.sync(&replacement).await;
    let client = first.client(&replacement).await;
    assert!(client.sync_now(None, None).await.is_err());
    let revision = client.status().await.unwrap().revision;
    assert!(client.sync_scheduled().await.is_err());
    assert_eq!(client.status().await.unwrap().revision, revision);
    client
        .sync_now(Some(revision), Some(JoinStrategy::PreferLocal))
        .await
        .unwrap();
    assert_eq!(first.theme(), ThemeMode::Light);
    assert_eq!(
        client.settings().await.unwrap().settings.join_strategy,
        JoinStrategy::PreferRemote
    );
    peer.sync(&replacement).await;
    assert_eq!(peer.theme(), ThemeMode::Light);
}

#[tokio::test]
async fn rejoin_replaces_the_old_vault_records_only_after_success() {
    use super::engine::{CycleApproval, Rejoin};
    use nyanpasu_config::application::ThemeMode;
    use nyanpasu_contracts::sync::JoinStrategy;
    use nyanpasu_runtime_values::sync::SyncError;
    for refused in [true, false] {
        let original = store();
        let replacement = store();
        let (_, device) = two_open_conflicts(&original).await;
        device
            .state
            .save_blocked(&[super::state::BlockedRecord {
                logical: LogicalPath::parse(super::CLASH_ITEM).unwrap(),
                local: None,
                remote: None,
                reason: "old vault".to_owned(),
                at: super::clock::now_iso8601(),
            }])
            .unwrap();
        let before = device.state.load().unwrap();
        let peer = Device::new(&replacement, "peer");
        peer.set_theme(ThemeMode::Dark);
        peer.sync(&replacement).await;
        let id = peer.state.load().unwrap().meta.vault_id.unwrap();
        let approval = CycleApproval {
            rejoin: Some(Rejoin {
                target: SyncError::VaultMismatch {
                    found: id.as_str().to_owned(),
                },
                strategy: JoinStrategy::PreferRemote,
            }),
            deletion: None,
        };
        if refused {
            device.portable.script(ApplyOutcome::Refused {
                reason: "new vault".to_owned(),
            });
        }
        let report = run_cycle(CycleInput {
            ports: &device.ports,
            store: Arc::new(replacement.connect()),
            settings: &device.settings,
            status: &mut SyncStatus::default(),
            retry_blocked: true,
            approval: Some(&approval),
        })
        .await
        .unwrap();
        assert_eq!(!report.blocked.is_empty(), refused);
        let Device {
            _directory: directory,
            ports,
            state,
            ..
        } = device;
        drop(ports);
        drop(state);
        let reopened = RedbSyncStateStore::open(&directory.path().join("sync/state.redb")).unwrap();
        let after = reopened.load().unwrap();
        if refused {
            assert_eq!(after.meta, before.meta);
            assert_eq!(after.conflicts, before.conflicts);
            assert_eq!(after.blocked, before.blocked);
            assert_eq!(report.conflicts, before.conflicts);
        } else {
            assert_eq!(after.meta.vault_id, Some(id));
            assert!(after.conflicts.is_empty());
            assert!(after.blocked.is_empty());
        }
    }
}

#[tokio::test]
async fn upgrading_retains_the_vault_author_and_a_clone_rotates_only_once() {
    let vault = store();
    let mut device = Device::new(&vault, "home");
    device.sync(&vault).await;
    let mut state = device.state.load().unwrap();
    let original = state.meta.device_id.clone().unwrap();
    state.meta.machine_id = None;
    device
        .state
        .save_baseline(&state.meta, &state.baseline, &state.baseline_documents)
        .unwrap();
    device.sync(&vault).await;
    assert_eq!(
        device.state.load().unwrap().meta.device_id.as_ref(),
        Some(&original)
    );
    let old = device.ports.machine.id.clone();
    device.ports.machine = Arc::new(nyanpasu_contracts::sync::MachineIdentity::new(
        nyanpasu_config::machine::MachineId::try_from("m_clonedinstallation".to_owned()).unwrap(),
        Some(old),
        [1; 32].into(),
    ));
    device.sync(&vault).await;
    let forked = device.state.load().unwrap().meta.device_id.unwrap();
    assert_ne!(forked, original);
    device.sync(&vault).await;
    assert_eq!(device.state.load().unwrap().meta.device_id, Some(forked));
}
