use super::{
    Ctx, DocumentSpec, MigrationAdvice, MigrationCheckError, MigrationState, MigrationStep,
    ModuleKind, ModuleMigrator, StepCheck, current_version, fs,
    modules::storage::HotkeyStoreOpener,
    registry,
    store::{MigrationStore, ModuleState, STORE_FILE_NAME},
};
use crate::{
    backup,
    backup::{
        BackupInfo, BackupKind, BackupRequest, BackupStore, KEEP_MIGRATION_BACKUPS,
        MIGRATION_PREFIX, StorageSource,
    },
};
use jiff::Timestamp;
use nyanpasu_contracts::bundle_metadata::BundleMetadata;
use nyanpasu_paths::PathResolver;
use nyanpasu_persistence::write;
use semver::Version;
use snafu::ResultExt as _;
use std::{path::PathBuf, sync::Arc};

#[derive(Debug, snafu::Snafu)]
pub enum Error {
    #[snafu(display("failed to resolve current version"))]
    ResolveVersion { source: super::VersionError },
    #[snafu(display("failed to load migration state"))]
    LoadState { source: super::store::Error },
    #[snafu(display("failed to persist migration state"))]
    PersistState { source: super::store::Error },
    #[snafu(display("failed to back up the config before migrating"))]
    CreateBackup { source: backup::BackupError },
    #[snafu(display("failed to read {}", path.display()))]
    ReadConfigDirectory {
        path: PathBuf,
        source: std::io::Error,
    },
    #[snafu(display("failed to inspect {module} files"))]
    InspectDocument {
        module: String,
        #[snafu(source(from(MigrationCheckError, Box::new)))]
        source: Box<MigrationCheckError>,
    },
    #[snafu(display("failed to stamp {module} files"))]
    StampDocument {
        module: String,
        source: write::Error,
    },
    #[snafu(display(
        "document was written by a newer version (revision {read}, supported {supported})"
    ))]
    NewerDocument {
        path: PathBuf,
        read: u64,
        supported: u64,
    },
    #[snafu(display(
        "migration state was written by a newer version (revision {read}, supported {supported})"
    ))]
    NewerAppliedRevision {
        path: PathBuf,
        module: String,
        read: u64,
        supported: u64,
    },
    #[snafu(display("{} is stamped at revision {read}, although {} records {module} as migrated to revision {applied}", path.display(), state_path.display()))]
    DocumentBehindState {
        path: PathBuf,
        state_path: PathBuf,
        module: String,
        read: u64,
        applied: u64,
    },
    #[snafu(display("{} has lost the `_nyanpasu` stamp; restore it or remove {}", path.display(), state_path.display()))]
    MissingDocumentStamp { path: PathBuf, state_path: PathBuf },
    #[snafu(display("{reason}, although {} records {module} as migrated to revision {applied}. The files may have been moved, restored from a backup or rewritten by an older version. Restore them, or delete {} so the files on disk are detected and migrated again.", state_path.display(), state_path.display()))]
    FilesBehindState {
        state_path: PathBuf,
        module: String,
        applied: u64,
        reason: String,
    },
    #[snafu(display("failed to detect {module} baseline"))]
    DetectBaseline {
        module: String,
        #[snafu(source(from(super::OperationError, Box::new)))]
        source: Box<super::OperationError>,
    },
    #[snafu(display("failed to inspect {module} files"))]
    InspectModule {
        module: String,
        #[snafu(source(from(super::OperationError, Box::new)))]
        source: Box<super::OperationError>,
    },
    #[snafu(display("failed to check migration {step}"))]
    CheckStep {
        step: String,
        #[snafu(source(from(MigrationCheckError, Box::new)))]
        source: Box<MigrationCheckError>,
    },
    #[snafu(display("failed to run migration {step}"))]
    RunStep {
        step: String,
        #[snafu(source(from(super::OperationError, Box::new)))]
        source: Box<super::OperationError>,
    },
    #[snafu(display(
        "migration {step} ran without leaving its document stamped; this is a bug in the migration"
    ))]
    VerifyDocumentStamp { step: String },
    #[snafu(display(
        "migration {step} ran but its check still reports it as needed; this is a bug in the migration"
    ))]
    VerifyStep { step: String },
    #[snafu(display("failed to persist failed migration {step} ({persistence})"))]
    RecordFailure {
        step: String,
        source: Box<Error>,
        persistence: super::store::Error,
    },
}

#[derive(Debug)]
pub struct Runner {
    target: Version,
    force: bool,
    ctx: Ctx,
    store: MigrationStore,
    /// The backup taken before the first step ran; one per runner.
    backup: Option<BackupInfo>,
}

impl Runner {
    pub fn backup_available(&self) -> bool {
        self.backup.is_some()
    }

    pub fn with_target(
        target: Version,
        paths: PathResolver,
        bundle_metadata: BundleMetadata,
        force: bool,
        hotkey_store_opener: Arc<dyn HotkeyStoreOpener>,
    ) -> Result<Self, Error> {
        Self::with_context(
            target,
            force,
            Ctx::from_paths(paths, bundle_metadata, hotkey_store_opener),
        )
    }

    pub fn with_paths(
        paths: PathResolver,
        bundle_metadata: BundleMetadata,
        force: bool,
        hotkey_store_opener: Arc<dyn HotkeyStoreOpener>,
    ) -> Result<Self, Error> {
        Self::with_context(
            current_version(&bundle_metadata).context(ResolveVersionSnafu)?,
            force,
            Ctx::from_paths(paths, bundle_metadata, hotkey_store_opener),
        )
    }

    pub fn advice_step(&self, step: &dyn MigrationStep) -> MigrationAdvice {
        if self.force {
            return MigrationAdvice::Pending;
        }

        match self.store.task_state(step.id()) {
            Some(MigrationState::Completed | MigrationState::Skipped) => {
                return MigrationAdvice::Done;
            }
            Some(
                MigrationState::Failed | MigrationState::InProgress | MigrationState::NotStarted,
            ) => {
                return MigrationAdvice::Pending;
            }
            None => {}
        }

        let module_state = self.store.module_state(step.module());
        if step.revision() > module_state.applied_revision
            && introduced_in_reached(step.introduced_in(), &self.target)
        {
            MigrationAdvice::Pending
        } else {
            MigrationAdvice::Ignored
        }
    }

    pub fn run_migration(&mut self, step: &dyn MigrationStep) -> Result<(), Error> {
        println!("Running migration: {} ({})", step.id(), step.name());
        self.ensure_known_revisions()?;
        let advice = self.advice_step(step);
        println!("Advice: {advice:?}");
        if matches!(advice, MigrationAdvice::Ignored | MigrationAdvice::Done) {
            return Ok(());
        }
        self.ensure_backup()?;
        self.run_step(step)
    }

    pub fn run_pending(&mut self) -> Result<(), Error> {
        println!("Running migrations up to version: {}", self.target);
        self.ensure_known_revisions()?;
        let has_pending = registry::modules()
            .flat_map(|module| module.steps())
            .any(|step| self.advice_step(*step) == MigrationAdvice::Pending);
        if has_pending {
            self.ensure_backup()?;
        }
        let mut first_error = None;

        for module in registry::modules() {
            for step in module.steps() {
                let advice = self.advice_step(*step);
                println!(
                    "[{advice}] {} rev{} {}",
                    step.module(),
                    step.revision(),
                    step.id()
                );
                if advice != MigrationAdvice::Pending {
                    continue;
                }

                if let Err(error) = self.run_step(*step) {
                    eprintln!(
                        "Migration {} failed; stopping module {} and continuing",
                        step.id(),
                        step.module()
                    );
                    if first_error.is_none() {
                        first_error = Some(error);
                    }
                    break;
                }
            }
        }

        if let Some(error) = first_error {
            return Err(error);
        }
        self.verify_applied_revisions()?;
        self.stamp_adopted_documents()?;

        self.store.set_last_succeeded(self.target.clone());
        self.store
            .flush_atomic(&self.ctx.state_path())
            .context(PersistStateSnafu)?;

        let backups = BackupStore::new(self.ctx.paths().backups_dir().into_std_path_buf());
        if let Err(error) = backups.prune(MIGRATION_PREFIX, KEEP_MIGRATION_BACKUPS) {
            eprintln!("Failed to prune old migration backups: {error:#}");
        }
        Ok(())
    }

    /// Snapshots the files the steps may rewrite before the first one runs.
    /// A failed backup aborts: nothing is migrated without a way back. A fresh
    /// install has nothing to snapshot, so it takes no backup.
    fn ensure_backup(&mut self) -> Result<(), Error> {
        if self.backup.is_some() {
            return Ok(());
        }
        if self.has_nothing_to_protect()? {
            println!("Nothing to back up; skipping the backup.");
            return Ok(());
        }
        let storage_path = self.ctx.storage_path();
        let info = backup::create_backup(&BackupRequest {
            paths: self.ctx.paths(),
            bundle_metadata: self.ctx.bundle_metadata,
            storage: StorageSource::File(&storage_path),
            kind: BackupKind::Migration {
                from: self.store.app.last_succeeded.as_ref(),
                target: &self.target,
            },
            now: Timestamp::now(),
        })
        .context(CreateBackupSnafu)?;
        println!("Backup created at {}", info.path.display());
        self.backup = Some(info);
        Ok(())
    }

    /// Whether the config dir holds nothing but the migration state file and
    /// there is no `storage.db`, as on a fresh install.
    fn has_nothing_to_protect(&self) -> Result<bool, Error> {
        let config_dir = self.ctx.paths().app_config_dir();
        let entries = match std::fs::read_dir(config_dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(true),
            Err(error) => {
                return Err(Error::ReadConfigDirectory {
                    path: config_dir.as_std_path().to_owned(),
                    source: error,
                });
            }
        };
        for entry in entries {
            let entry = entry.context(ReadConfigDirectorySnafu {
                path: config_dir.as_std_path(),
            })?;
            if entry.file_name() != STORE_FILE_NAME {
                return Ok(false);
            }
        }
        Ok(!self.ctx.storage_path().exists())
    }

    fn with_context(target: Version, force: bool, ctx: Ctx) -> Result<Self, Error> {
        let state_path = ctx.state_path();
        let store = MigrationStore::load(&state_path).context(LoadStateSnafu)?;
        let mut runner = Self {
            target,
            force,
            ctx,
            store,
            backup: None,
        };
        runner.ensure_baselines()?;
        Ok(runner)
    }

    fn ensure_baselines(&mut self) -> Result<(), Error> {
        let mut changed = self.reconcile_documents()?;
        for module in registry::modules() {
            changed |=
                self.store
                    .ensure_module(module, &self.ctx)
                    .context(DetectBaselineSnafu {
                        module: module.module(),
                    })?;
        }

        if changed {
            self.store
                .flush_atomic(&self.ctx.state_path())
                .context(PersistStateSnafu)?;
        }
        Ok(())
    }

    /// Settles each document module against the stamp in its file, before
    /// the baselines are written. A stamp is the file's own record of its
    /// revision, so it replaces `detect_baseline` when the state has no entry,
    /// and it refuses a state that the file contradicts. A state already ahead
    /// of this build is left to `ensure_known_revisions`, which runs after the
    /// baselines are written. Returns whether the state changed.
    fn reconcile_documents(&mut self) -> Result<bool, Error> {
        let state_path = self.ctx.state_path();
        let mut changed = false;
        for module in registry::modules() {
            let ModuleKind::Document(spec) = module.kind() else {
                continue;
            };
            let head = head_revision(module);
            let entry = self.store.modules.get(module.module()).copied();
            // Left to `ensure_known_revisions`, which explains it better.
            if entry.is_some_and(|state| state.applied_revision > head) {
                continue;
            }
            let path = (spec.path)(&self.ctx);
            let file = fs::read_document(&path, spec.document).context(InspectDocumentSnafu {
                module: module.module(),
            })?;
            let Some(file) = file else {
                if entry.is_none() {
                    // Nothing to migrate: the file will be created at head.
                    self.store
                        .modules
                        .insert(module.module().to_string(), at_revision(head, false));
                    changed = true;
                }
                continue;
            };

            match (file.schema_revision, entry) {
                (Some(stamped), _) if stamped > head => {
                    return NewerDocumentSnafu {
                        path,
                        read: stamped,
                        supported: head,
                    }
                    .fail();
                }
                (Some(stamped), None) => {
                    self.store
                        .modules
                        .insert(module.module().to_string(), at_revision(stamped, true));
                    changed = true;
                }
                (Some(stamped), Some(state)) if stamped < state.applied_revision => {
                    return DocumentBehindStateSnafu {
                        path,
                        state_path,
                        module: module.module(),
                        read: stamped,
                        applied: state.applied_revision,
                    }
                    .fail();
                }
                (Some(_), Some(state)) => {
                    if !state.stamped {
                        self.set_stamped(module.module());
                        changed = true;
                    }
                }
                (None, Some(state))
                    if state.stamped || state.applied_revision > spec.unstamped_ceiling =>
                {
                    return MissingDocumentStampSnafu { path, state_path }.fail();
                }
                // Written before stamps: `detect_baseline` and `files_behind`
                // still judge it, and `stamp_adopted_documents` stamps it once
                // it is verified at head.
                (None, _) => {}
            }
        }
        Ok(changed)
    }

    /// Stamps document files that predate stamps once they are verified at
    /// their module's head, and records every stamped file, so that later
    /// starts judge them by their stamp alone.
    fn stamp_adopted_documents(&mut self) -> Result<(), Error> {
        for module in registry::modules() {
            let ModuleKind::Document(spec) = module.kind() else {
                continue;
            };
            let path = (spec.path)(&self.ctx);
            let Some(file) =
                fs::read_document(&path, spec.document).context(InspectDocumentSnafu {
                    module: module.module(),
                })?
            else {
                continue;
            };
            if file.schema_revision.is_none() {
                let head = head_revision(module);
                if self.store.module_state(module.module()).applied_revision != head {
                    continue;
                }
                write::write_document(&path, spec.document, head, file.payload, None).context(
                    StampDocumentSnafu {
                        module: module.module(),
                    },
                )?;
            }
            self.set_stamped(module.module());
        }
        Ok(())
    }

    fn set_stamped(&mut self, module: &str) {
        self.store
            .modules
            .entry(module.to_string())
            .or_default()
            .stamped = true;
    }

    /// Refuses data migrated by a newer build: this build cannot know which
    /// files those unknown revisions moved or rewrote, so it would start on
    /// stale locations.
    fn ensure_known_revisions(&self) -> Result<(), Error> {
        for module in registry::modules() {
            let applied = self.store.module_state(module.module()).applied_revision;
            let head = head_revision(module);
            if applied > head {
                return NewerAppliedRevisionSnafu {
                    path: self.ctx.state_path(),
                    module: module.module(),
                    read: applied,
                    supported: head,
                }
                .fail();
            }
        }
        Ok(())
    }

    /// Refuses a state file that is ahead of the files on disk, which would
    /// otherwise skip the migrations those files still need.
    fn verify_applied_revisions(&self) -> Result<(), Error> {
        let state_path = self.ctx.state_path();
        for module in registry::modules() {
            let applied = self.store.module_state(module.module()).applied_revision;
            let behind = module
                .files_behind(&self.ctx, applied)
                .context(InspectModuleSnafu {
                    module: module.module(),
                })?;
            if let Some(reason) = behind {
                return FilesBehindStateSnafu {
                    state_path,
                    module: module.module(),
                    applied,
                    reason,
                }
                .fail();
            }
        }
        Ok(())
    }

    fn run_step(&mut self, step: &dyn MigrationStep) -> Result<(), Error> {
        match check_step(step, &self.ctx) {
            Ok(Some(StepCheck::Satisfied)) => {
                println!("Migration {} is already satisfied, skipping.", step.id());
                return self.finish_step(step, true);
            }
            Ok(Some(StepCheck::Needed) | None) => {}
            Err(error) => {
                let error = Error::CheckStep {
                    step: step.id().to_owned(),
                    source: Box::new(error),
                };
                eprintln!("Migration {} failed: {error:#}", step.id());
                return Err(self.record_failure(step, error));
            }
        }

        self.store.mark_in_progress(step);
        self.store
            .flush_atomic(&self.ctx.state_path())
            .context(PersistStateSnafu)?;

        match step
            .run(&mut self.ctx)
            .context(RunStepSnafu { step: step.id() })
            .and_then(|()| ensure_satisfied(step, &self.ctx))
        {
            Ok(()) => {
                println!("Migration {} completed.", step.id());
                self.finish_step(step, false)
            }
            Err(error) => {
                eprintln!("Migration {} failed: {error:#}", step.id());
                if let Err(rollback_error) = step.rollback(&mut self.ctx) {
                    eprintln!(
                        "Migration {} rollback failed: {rollback_error:#}",
                        step.id()
                    );
                }
                Err(self.record_failure(step, error))
            }
        }
    }

    fn finish_step(&mut self, step: &dyn MigrationStep, skipped: bool) -> Result<(), Error> {
        // Recorded in the same flush, so a stamp lost later is recognised as
        // lost even if the rest of the run never finishes.
        if let Some(spec) = document_spec(step.module())
            && fs::read_document(&(spec.path)(&self.ctx), spec.document)
                .context(InspectDocumentSnafu {
                    module: step.module(),
                })?
                .is_some_and(|file| file.schema_revision.is_some())
        {
            self.set_stamped(step.module());
        }
        if skipped {
            self.store.mark_skipped(step);
        } else {
            self.store.mark_completed(step);
        }
        self.store.bump_module(step.module());
        self.store
            .flush_atomic(&self.ctx.state_path())
            .context(PersistStateSnafu)
    }

    fn record_failure(&mut self, step: &dyn MigrationStep, error: Error) -> Error {
        self.store.mark_failed(step, &error);
        match self.store.flush_atomic(&self.ctx.state_path()) {
            Ok(()) => error,
            Err(persistence) => Error::RecordFailure {
                step: step.id().to_owned(),
                source: Box::new(error),
                persistence,
            },
        }
    }
}

/// Asks a step's check again right after its run. Still `Needed` means the
/// check or the run is defective, which must not be recorded as completed.
/// A document step must also leave its file in place and stamped, which a
/// fallback check cannot tell.
fn ensure_satisfied(step: &dyn MigrationStep, ctx: &Ctx) -> Result<(), Error> {
    if let Some(spec) = document_spec(step.module()) {
        let file = fs::read_document(&(spec.path)(ctx), spec.document)
            .context(CheckStepSnafu { step: step.id() })?;
        if file.is_none_or(|file| file.schema_revision.is_none()) {
            return VerifyDocumentStampSnafu { step: step.id() }.fail();
        }
    }
    match check_step(step, ctx) {
        Ok(Some(StepCheck::Needed)) => VerifyStepSnafu { step: step.id() }.fail(),
        Ok(Some(StepCheck::Satisfied) | None) => Ok(()),
        Err(source) => Err(Error::CheckStep {
            step: step.id().to_owned(),
            source: Box::new(source),
        }),
    }
}

/// Whether `step` is needed. A document module's file answers for every step
/// of the module, so document steps need no check of their own: a missing
/// file has nothing to migrate and is created at head, and a stamped one
/// needs the steps above its stamp. A step that runs without stamping its
/// revision is caught by [`ensure_satisfied`]. Unstamped files fall back to
/// the step's check.
fn check_step(
    step: &dyn MigrationStep,
    ctx: &Ctx,
) -> Result<Option<StepCheck>, MigrationCheckError> {
    if let Some(spec) = document_spec(step.module()) {
        match fs::read_document(&(spec.path)(ctx), spec.document)? {
            None => return Ok(Some(StepCheck::Satisfied)),
            Some(file) => {
                if let Some(stamped) = file.schema_revision {
                    return Ok(Some(StepCheck::from_needed(stamped < step.revision())));
                }
            }
        }
    }
    step.check(ctx)
}

fn document_spec(module: &str) -> Option<DocumentSpec> {
    registry::modules()
        .find(|candidate| candidate.module() == module)
        .and_then(|candidate| match candidate.kind() {
            ModuleKind::Document(spec) => Some(spec),
            ModuleKind::Heuristic => None,
        })
}

fn head_revision(module: &dyn ModuleMigrator) -> u64 {
    module.steps().last().map_or(0, |step| step.revision())
}

fn at_revision(revision: u64, stamped: bool) -> ModuleState {
    ModuleState {
        applied_revision: revision,
        baseline_revision: revision,
        stamped,
    }
}

/// Whether a migration introduced in `introduced_in` should run when upgrading
/// to `target`. Only the `(major, minor, patch)` triple is compared, so a
/// prerelease/nightly build (e.g. `2.0.0-rc.1`) still runs migrations introduced
/// in the matching release (`2.0.0`) instead of skipping them due to semver
/// prerelease ordering (`2.0.0-rc.1 < 2.0.0`).
fn introduced_in_reached(introduced_in: &Version, target: &Version) -> bool {
    (
        introduced_in.major,
        introduced_in.minor,
        introduced_in.patch,
    ) <= (target.major, target.minor, target.patch)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        MigrationCheckError,
        fake_hotkey_store::FakeHotkeyStoreOpener,
        store::{ModuleState, STORE_FILE_NAME},
    };
    use once_cell::sync::Lazy;

    static TEST_VERSION: Lazy<Version> = Lazy::new(|| Version::parse("2.0.0").unwrap());

    struct TestStep {
        id: &'static str,
        module: &'static str,
        revision: u64,
        fail: bool,
    }

    impl MigrationStep for TestStep {
        fn id(&self) -> &'static str {
            self.id
        }

        fn module(&self) -> &'static str {
            self.module
        }

        fn revision(&self) -> u64 {
            self.revision
        }

        fn introduced_in(&self) -> &'static Version {
            &TEST_VERSION
        }

        fn name(&self) -> &'static str {
            self.id
        }

        fn run(&self, _: &mut Ctx) -> Result<(), super::super::OperationError> {
            if self.fail {
                return Err(super::super::OperationError::Application {
                    source: Box::new(super::super::modules::application::Error::FindDocument {
                        path: "test-application.yaml".into(),
                    }),
                });
            }
            Ok(())
        }
    }

    fn runner_with_store(store: MigrationStore, force: bool) -> Runner {
        let temp = tempfile::tempdir().unwrap().keep();
        let config_dir = temp.join("config");
        let data_dir = temp.join("data");
        std::fs::create_dir_all(&config_dir).unwrap();
        std::fs::create_dir_all(&data_dir).unwrap();
        Runner {
            target: TEST_VERSION.clone(),
            force,
            ctx: Ctx::new(
                config_dir,
                data_dir,
                Arc::new(FakeHotkeyStoreOpener::default()),
            ),
            store,
            backup: None,
        }
    }

    #[test]
    fn runner_preserves_newer_and_older_store_schema_errors() {
        for read in [
            super::super::store::STORE_SCHEMA_VERSION + 1,
            super::super::store::STORE_SCHEMA_VERSION - 1,
        ] {
            let root = tempfile::tempdir().unwrap();
            let paths = PathResolver::with_base_dirs(
                root.path().join("config").try_into().unwrap(),
                root.path().join("data").try_into().unwrap(),
            );
            paths.create_base_dirs().unwrap();
            let path = paths.app_config_dir().join(STORE_FILE_NAME);
            std::fs::write(&path, format!("store_schema_version: {read}\n")).unwrap();
            let error = Runner::with_paths(
                paths,
                nyanpasu_contracts::bundle_metadata::TEST_BUNDLE_METADATA,
                false,
                Arc::new(FakeHotkeyStoreOpener::default()),
            )
            .unwrap_err();
            match error {
                Error::LoadState {
                    source:
                        super::super::store::Error::NewerSchema {
                            read: found,
                            supported: 2,
                            ..
                        },
                } if read > 2 => assert_eq!(found, read),
                Error::LoadState {
                    source:
                        super::super::store::Error::OlderSchema {
                            read: found,
                            supported: 2,
                            ..
                        },
                } if read < 2 => assert_eq!(found, read),
                error => panic!("unexpected schema error: {error:?}"),
            }
        }
    }

    #[test]
    fn advice_uses_state_before_revision() {
        let step = TestStep {
            id: "profiles/example",
            module: "profiles",
            revision: 1,
            fail: false,
        };
        let mut store = MigrationStore::default();
        store.modules.insert(
            "profiles".to_string(),
            ModuleState {
                applied_revision: 1,
                baseline_revision: 0,
                stamped: false,
            },
        );

        store.mark_completed(&step);
        let runner = runner_with_store(store.clone(), false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Done);

        store.mark_failed(
            &step,
            &Error::VerifyStep {
                step: step.id().into(),
            },
        );
        let runner = runner_with_store(store.clone(), false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);

        store.mark_in_progress(&step);
        let runner = runner_with_store(store.clone(), false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);

        let mut task = store.tasks.get_mut(step.id()).unwrap().clone();
        task.state = MigrationState::NotStarted;
        store.tasks.insert(step.id().to_string(), task);
        let runner = runner_with_store(store.clone(), false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);
    }

    #[test]
    fn advice_uses_revision_when_state_is_missing() {
        let step = TestStep {
            id: "profiles/example",
            module: "profiles",
            revision: 2,
            fail: false,
        };
        let mut store = MigrationStore::default();
        store.modules.insert(
            "profiles".to_string(),
            ModuleState {
                applied_revision: 1,
                baseline_revision: 0,
                stamped: false,
            },
        );
        let runner = runner_with_store(store.clone(), false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);

        store.modules.insert(
            "profiles".to_string(),
            ModuleState {
                applied_revision: 2,
                baseline_revision: 0,
                stamped: false,
            },
        );
        let runner = runner_with_store(store.clone(), false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Ignored);

        let runner = runner_with_store(store, true);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);
    }

    #[test]
    fn advice_runs_on_prerelease_target() {
        // A migration introduced in 2.0.0 must still run on a 2.0.0-rc.1 build,
        // even though semver orders the prerelease below the release.
        let step = TestStep {
            id: "profiles/example",
            module: "profiles",
            revision: 1,
            fail: false,
        };
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("profiles".to_string(), ModuleState::default());
        let mut runner = runner_with_store(store, false);
        runner.target = Version::parse("2.0.0-rc.1").unwrap();
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);
    }

    #[test]
    fn in_progress_is_pending_on_reentry() {
        let step = TestStep {
            id: "profiles/example",
            module: "profiles",
            revision: 1,
            fail: false,
        };
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("profiles".to_string(), ModuleState::default());
        store.mark_in_progress(&step);
        let runner = runner_with_store(store, false);
        assert_eq!(runner.advice_step(&step), MigrationAdvice::Pending);
    }

    #[test]
    fn existing_store_without_typed_config_accepts_legacy_runtime_clash_baseline() {
        let temp = tempfile::tempdir().unwrap();
        let config_dir = temp.path().join("config");
        let data_dir = temp.path().join("data");
        std::fs::create_dir_all(&config_dir).unwrap();
        std::fs::create_dir_all(&data_dir).unwrap();

        let mut store = MigrationStore::default();
        store.modules.insert(
            "profiles".to_string(),
            ModuleState {
                applied_revision: 2,
                baseline_revision: 2,
                stamped: false,
            },
        );
        store.modules.insert(
            "app_config".to_string(),
            ModuleState {
                applied_revision: 3,
                baseline_revision: 3,
                stamped: false,
            },
        );
        store.modules.insert(
            "storage".to_string(),
            ModuleState {
                applied_revision: 1,
                baseline_revision: 1,
                stamped: false,
            },
        );
        store
            .flush_atomic(&config_dir.join(STORE_FILE_NAME))
            .unwrap();
        std::fs::write(
            config_dir.join("clash-config.yaml"),
            "mixed-port: 7890\nproxies: []\nproxy-groups: []\nrules: []\n",
        )
        .unwrap();

        let ctx = Ctx::new(
            config_dir.clone(),
            data_dir,
            Arc::new(FakeHotkeyStoreOpener::default()),
        );
        let mut runner =
            Runner::with_context(Version::parse("2.0.0").unwrap(), false, ctx).unwrap();

        assert_eq!(
            runner.store.module_state("typed_config").applied_revision,
            0
        );
        assert_eq!(
            runner.store.module_state("typed_config").baseline_revision,
            0
        );

        runner.run_pending().unwrap();

        assert_eq!(
            runner.store.module_state("typed_config").applied_revision,
            2
        );
        let _: nyanpasu_config::application::NyanpasuAppConfig = yaml_serde::from_str(
            &std::fs::read_to_string(config_dir.join("application.yaml")).unwrap(),
        )
        .unwrap();
        let _: nyanpasu_config::state::PersistentState = yaml_serde::from_str(
            &std::fs::read_to_string(config_dir.join("session-state.yaml")).unwrap(),
        )
        .unwrap();
        let _: nyanpasu_config::clash::config::ClashConfig = yaml_serde::from_str(
            &std::fs::read_to_string(config_dir.join("clash-config.yaml")).unwrap(),
        )
        .unwrap();
    }

    /// Every module recorded at the head this build knows, as a finished
    /// migration leaves it.
    fn store_at_head() -> MigrationStore {
        let mut store = MigrationStore::default();
        for module in registry::modules() {
            let head = head_revision(module);
            store.modules.insert(
                module.module().to_string(),
                ModuleState {
                    applied_revision: head,
                    baseline_revision: head,
                    stamped: false,
                },
            );
        }
        store
    }

    fn run_pending_with_store(
        store: MigrationStore,
        prepare: impl FnOnce(&std::path::Path),
    ) -> (Result<(), Error>, MigrationStore) {
        let temp = tempfile::tempdir().unwrap();
        let config_dir = temp.path().join("config");
        let data_dir = temp.path().join("data");
        std::fs::create_dir_all(&config_dir).unwrap();
        std::fs::create_dir_all(&data_dir).unwrap();
        let state_path = config_dir.join(STORE_FILE_NAME);
        store.flush_atomic(&state_path).unwrap();
        prepare(&config_dir);

        let ctx = Ctx::new(
            config_dir,
            data_dir,
            Arc::new(FakeHotkeyStoreOpener::default()),
        );
        let result = Runner::with_context(TEST_VERSION.clone(), false, ctx)
            .and_then(|mut runner| runner.run_pending());
        (result, MigrationStore::load(&state_path).unwrap())
    }

    #[test]
    fn refuses_revisions_newer_than_this_build() {
        let mut store = store_at_head();
        store
            .modules
            .get_mut("typed_config")
            .unwrap()
            .applied_revision += 1;

        let (result, persisted) = run_pending_with_store(store, |_| {});

        assert!(
            matches!(result, Err(Error::NewerAppliedRevision { module, read: 3, supported: 2, .. }) if module == "typed_config")
        );
        assert_eq!(persisted.app.last_succeeded, None);
    }

    #[test]
    fn refuses_typed_config_files_missing_behind_applied_revision() {
        // The split files were moved away while the state still says the split
        // happened; starting would silently fall back to defaults.
        let (result, persisted) = run_pending_with_store(store_at_head(), |_| {});

        assert!(
            matches!(result, Err(Error::FilesBehindState { module, applied: 2, state_path, .. }) if module == "typed_config" && state_path.file_name().unwrap() == STORE_FILE_NAME)
        );
        assert_eq!(persisted.app.last_succeeded, None);
    }

    #[test]
    fn refuses_legacy_profiles_behind_applied_revision() {
        let (result, persisted) = run_pending_with_store(store_at_head(), |config_dir| {
            std::fs::write(
                config_dir.join("profiles.yaml"),
                include_str!("fixtures/v1_6_1/profiles.yaml"),
            )
            .unwrap();
        });

        let error = format!("{:#}", result.unwrap_err());
        assert!(error.contains("legacy profile schema"), "{error}");
        assert_eq!(persisted.app.last_succeeded, None);
    }

    /// A step whose check answers with `check` and whose run always fails, so
    /// a test can tell whether the runner reached it.
    struct CheckedStep {
        check: fn() -> Result<Option<StepCheck>, MigrationCheckError>,
    }

    impl MigrationStep for CheckedStep {
        fn id(&self) -> &'static str {
            "example/checked"
        }

        fn module(&self) -> &'static str {
            "example"
        }

        fn revision(&self) -> u64 {
            1
        }

        fn introduced_in(&self) -> &'static Version {
            &TEST_VERSION
        }

        fn name(&self) -> &'static str {
            "CheckedStep"
        }

        fn check(&self, _: &Ctx) -> Result<Option<StepCheck>, MigrationCheckError> {
            (self.check)()
        }

        fn run(&self, _: &mut Ctx) -> Result<(), super::super::OperationError> {
            panic!("run must not be reached")
        }
    }

    fn runner_with_example_at_zero() -> Runner {
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("example".to_string(), ModuleState::default());
        runner_with_store(store, false)
    }

    #[test]
    fn satisfied_check_persists_skipped_without_running() {
        let step = CheckedStep {
            check: || Ok(Some(StepCheck::Satisfied)),
        };
        let mut runner = runner_with_example_at_zero();

        runner.run_step(&step).unwrap();

        let loaded = MigrationStore::load(&runner.ctx.state_path()).unwrap();
        assert_eq!(loaded.task_state(step.id()), Some(MigrationState::Skipped));
        assert_eq!(loaded.module_state("example").applied_revision, 1);
        let task = &loaded.tasks[step.id()];
        assert!(task.started_at.is_none());
        assert!(task.finished_at.is_some());
        assert!(task.error.is_none());

        let mut restarted = runner_with_store(loaded, false);
        assert_eq!(restarted.advice_step(&step), MigrationAdvice::Done);
        restarted.force = true;
        assert_eq!(restarted.advice_step(&step), MigrationAdvice::Pending);
        restarted.run_migration(&step).unwrap();
        assert_eq!(
            restarted.store.task_state(step.id()),
            Some(MigrationState::Skipped)
        );
    }

    #[test]
    fn satisfied_retry_replaces_the_previous_failure() {
        let step = CheckedStep {
            check: || Ok(Some(StepCheck::Satisfied)),
        };
        let mut runner = runner_with_example_at_zero();
        runner.store.mark_failed(
            &step,
            &Error::VerifyStep {
                step: step.id().into(),
            },
        );

        runner.run_step(&step).unwrap();

        let loaded = MigrationStore::load(&runner.ctx.state_path()).unwrap();
        let task = &loaded.tasks[step.id()];
        assert_eq!(task.state, MigrationState::Skipped);
        assert!(task.started_at.is_none());
        assert!(task.error.is_none());
        assert_eq!(loaded.module_state("example").applied_revision, 1);
    }

    #[test]
    fn check_error_fails_without_running() {
        let step = CheckedStep {
            check: || Err(MigrationCheckError::Unrecognized("odd shape".to_string())),
        };
        let mut runner = runner_with_example_at_zero();

        let error = snafu::Report::from_error(runner.run_step(&step).unwrap_err()).to_string();

        assert!(error.contains("odd shape"), "{error}");
        assert!(!error.contains("run must not be reached"), "{error}");
        assert_eq!(
            runner.store.task_state(step.id()),
            Some(MigrationState::Failed)
        );
        assert_eq!(runner.store.module_state("example").applied_revision, 0);
    }

    struct NeverSatisfiedStep;

    impl MigrationStep for NeverSatisfiedStep {
        fn id(&self) -> &'static str {
            "example/never_satisfied"
        }

        fn module(&self) -> &'static str {
            "example"
        }

        fn revision(&self) -> u64 {
            1
        }

        fn introduced_in(&self) -> &'static Version {
            &TEST_VERSION
        }

        fn name(&self) -> &'static str {
            "NeverSatisfiedStep"
        }

        fn check(&self, _: &Ctx) -> Result<Option<StepCheck>, MigrationCheckError> {
            Ok(Some(StepCheck::Needed))
        }

        fn run(&self, _: &mut Ctx) -> Result<(), super::super::OperationError> {
            Ok(())
        }
    }

    #[test]
    fn check_still_needed_after_run_is_reported_as_a_defect() {
        let mut runner = runner_with_example_at_zero();

        let error = format!("{:#}", runner.run_step(&NeverSatisfiedStep).unwrap_err());

        assert!(error.contains("still reports it as needed"), "{error}");
        assert_eq!(
            runner.store.task_state(NeverSatisfiedStep.id()),
            Some(MigrationState::Failed)
        );
        assert_eq!(runner.store.module_state("example").applied_revision, 0);
    }

    #[test]
    fn unreadable_files_are_not_reported_as_behind() {
        let (result, persisted) = run_pending_with_store(store_at_head(), |config_dir| {
            std::fs::write(config_dir.join("profiles.yaml"), "items: [unclosed\n").unwrap();
        });

        assert!(
            matches!(result, Err(Error::InspectDocument { module, source }) if module == "profiles" && matches!(source.as_ref(), MigrationCheckError::Stamp { .. }))
        );
        assert_eq!(persisted.app.last_succeeded, None);
    }

    #[test]
    fn single_migration_refuses_revisions_newer_than_this_build() {
        let temp = tempfile::tempdir().unwrap();
        let config_dir = temp.path().join("config");
        let data_dir = temp.path().join("data");
        std::fs::create_dir_all(&config_dir).unwrap();
        std::fs::create_dir_all(&data_dir).unwrap();
        let mut store = store_at_head();
        store.modules.get_mut("profiles").unwrap().applied_revision += 1;
        store
            .flush_atomic(&config_dir.join(STORE_FILE_NAME))
            .unwrap();

        let ctx = Ctx::new(
            config_dir,
            data_dir,
            Arc::new(FakeHotkeyStoreOpener::default()),
        );
        let mut runner = Runner::with_context(TEST_VERSION.clone(), true, ctx).unwrap();
        let step = registry::find_migration("profiles/null_value").unwrap();

        assert!(
            matches!(runner.run_migration(step), Err(Error::NewerAppliedRevision { module, read: 5, supported: 4, .. }) if module == "profiles")
        );
        assert_eq!(runner.store.task_state(step.id()), None);
    }

    #[test]
    fn failed_step_does_not_advance_module_revision() {
        let step = TestStep {
            id: "example/example",
            module: "example",
            revision: 1,
            fail: true,
        };
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("example".to_string(), ModuleState::default());
        let mut runner = runner_with_store(store, false);

        assert!(runner.run_step(&step).is_err());
        assert_eq!(
            runner.store.module_state("example"),
            ModuleState {
                applied_revision: 0,
                baseline_revision: 0,
                stamped: false,
            }
        );
        assert_eq!(
            runner.store.task_state(step.id()),
            Some(MigrationState::Failed)
        );
    }

    const CLEAN_PROFILES: &str = "items:\n- uid: a\n  name: A\n  type: config\n  config:\n    \
                                  type: file\n    source:\n      type: local\n      binding:\n        \
                                  type: managed\n        file: a.yaml\n";

    fn stamped_profiles(revision: u64, body: &str) -> String {
        format!("_nyanpasu:\n  document: profiles\n  schema_revision: {revision}\n{body}")
    }

    fn profiles_at(applied: u64, stamped: bool) -> MigrationStore {
        let mut store = MigrationStore::default();
        store.modules.insert(
            "profiles".to_string(),
            ModuleState {
                applied_revision: applied,
                baseline_revision: applied,
                stamped,
            },
        );
        store
    }

    struct DocumentCase {
        _temp: tempfile::TempDir,
        ctx: Ctx,
    }

    impl DocumentCase {
        fn new(store: Option<MigrationStore>, profiles: &str) -> Self {
            let temp = tempfile::tempdir().unwrap();
            let config_dir = temp.path().join("config");
            let data_dir = temp.path().join("data");
            std::fs::create_dir_all(&config_dir).unwrap();
            std::fs::create_dir_all(&data_dir).unwrap();
            if let Some(store) = store {
                store
                    .flush_atomic(&config_dir.join(STORE_FILE_NAME))
                    .unwrap();
            }
            std::fs::write(config_dir.join("profiles.yaml"), profiles).unwrap();
            Self {
                _temp: temp,
                ctx: Ctx::new(
                    config_dir,
                    data_dir,
                    Arc::new(FakeHotkeyStoreOpener::default()),
                ),
            }
        }

        fn runner(&self) -> Result<Runner, Error> {
            Runner::with_context(TEST_VERSION.clone(), false, self.ctx.clone())
        }

        fn profiles(&self) -> String {
            std::fs::read_to_string(self.ctx.profiles_path()).unwrap()
        }

        fn state(&self) -> Option<String> {
            std::fs::read_to_string(self.ctx.state_path()).ok()
        }

        fn stamp(&self) -> Option<u64> {
            nyanpasu_persistence::format::inspect(&self.profiles())
                .unwrap()
                .stamp()
                .map(|stamp| stamp.schema_revision)
        }
    }

    #[test]
    fn stamp_replaces_detection_when_the_state_is_lost() {
        // Shape detection would put this legacy file at revision 0.
        let case = DocumentCase::new(
            None,
            &stamped_profiles(4, include_str!("fixtures/v1_6_1/profiles.yaml")),
        );

        let runner = case.runner().unwrap();

        assert_eq!(
            runner.store.module_state("profiles"),
            ModuleState {
                applied_revision: 4,
                baseline_revision: 4,
                stamped: true,
            }
        );
    }

    #[test]
    fn unstamped_profiles_are_detected_then_stamped_once_migrated() {
        let case = DocumentCase::new(None, include_str!("fixtures/v1_6_1/profiles.yaml"));

        let mut runner = case.runner().unwrap();
        assert_eq!(runner.store.module_state("profiles").baseline_revision, 0);
        runner.run_pending().unwrap();

        assert_eq!(case.stamp(), Some(4));
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(state.module_state("profiles").applied_revision, 4);
        assert!(state.module_state("profiles").stamped);
    }

    #[test]
    fn refuses_a_lost_stamp() {
        let case = DocumentCase::new(Some(profiles_at(4, true)), CLEAN_PROFILES);
        let state = case.state();

        let error = format!("{:#}", case.runner().unwrap_err());

        assert!(error.contains("lost the `_nyanpasu` stamp"), "{error}");
        assert!(error.contains(STORE_FILE_NAME), "{error}");
        assert_eq!(case.state(), state);
        assert_eq!(case.profiles(), CLEAN_PROFILES);
    }

    #[test]
    fn refuses_a_stamp_behind_the_state() {
        let profiles = stamped_profiles(2, CLEAN_PROFILES);
        let case = DocumentCase::new(Some(profiles_at(4, true)), &profiles);
        let state = case.state();

        let error = format!("{:#}", case.runner().unwrap_err());

        assert!(error.contains("stamped at revision 2"), "{error}");
        assert!(error.contains("revision 4"), "{error}");
        assert_eq!(case.state(), state);
        assert_eq!(case.profiles(), profiles);
    }

    #[test]
    fn refuses_a_stamp_newer_than_this_build() {
        let profiles = stamped_profiles(5, CLEAN_PROFILES);
        let case = DocumentCase::new(None, &profiles);

        assert!(matches!(
            case.runner(),
            Err(Error::NewerDocument {
                read: 5,
                supported: 4,
                ..
            })
        ));
        // `--migration <id>` builds the same runner, forced or not.
        let forced = Runner::with_context(TEST_VERSION.clone(), true, case.ctx.clone());
        assert!(matches!(
            forced,
            Err(Error::NewerDocument {
                read: 5,
                supported: 4,
                ..
            })
        ));

        assert_eq!(case.state(), None);
        assert_eq!(case.profiles(), profiles);
    }

    #[test]
    fn refuses_malformed_or_foreign_stamps_before_any_write() {
        for profiles in [
            "_nyanpasu: 4\nitems: []\n".to_string(),
            "_nyanpasu:\n  document: application\n  schema_revision: 4\nitems: []\n".to_string(),
        ] {
            let case = DocumentCase::new(None, &profiles);

            assert!(
                matches!(case.runner(), Err(Error::InspectDocument { module, source }) if module == "profiles" && matches!(source.as_ref(), MigrationCheckError::Stamp { .. }))
            );
            assert_eq!(case.state(), None);
            assert_eq!(case.profiles(), profiles);
        }
    }

    #[test]
    fn stamp_ahead_of_the_state_skips_the_recorded_steps_without_rewriting() {
        // The file reached revision 4 but the state was not updated after.
        let profiles = stamped_profiles(4, CLEAN_PROFILES);
        let case = DocumentCase::new(Some(profiles_at(2, true)), &profiles);

        let mut runner = case.runner().unwrap();
        runner.run_pending().unwrap();

        assert_eq!(runner.store.module_state("profiles").applied_revision, 4);
        assert_eq!(
            runner.store.task_state("profiles/repair_schema"),
            Some(MigrationState::Skipped)
        );
        assert_eq!(case.profiles(), profiles);
    }

    #[test]
    fn document_step_that_does_not_stamp_is_a_defect() {
        let case = DocumentCase::new(Some(profiles_at(0, false)), CLEAN_PROFILES);
        let step = TestStep {
            id: "profiles/example",
            module: "profiles",
            revision: 1,
            fail: false,
        };
        let mut runner = case.runner().unwrap();

        let error = snafu::Report::from_error(runner.run_step(&step).unwrap_err()).to_string();

        assert!(
            error.contains("without leaving its document stamped"),
            "{error}"
        );
        assert_eq!(
            runner.store.task_state(step.id()),
            Some(MigrationState::Failed)
        );
    }

    struct RemovesProfiles;

    impl MigrationStep for RemovesProfiles {
        fn id(&self) -> &'static str {
            "profiles/removes"
        }

        fn module(&self) -> &'static str {
            "profiles"
        }

        fn revision(&self) -> u64 {
            1
        }

        fn introduced_in(&self) -> &'static Version {
            &TEST_VERSION
        }

        fn name(&self) -> &'static str {
            "RemovesProfiles"
        }

        fn run(&self, ctx: &mut Ctx) -> Result<(), super::super::OperationError> {
            std::fs::remove_file(ctx.profiles_path()).unwrap();
            Ok(())
        }
    }

    #[test]
    fn document_step_that_removes_its_document_is_a_defect() {
        let case = DocumentCase::new(Some(profiles_at(0, false)), CLEAN_PROFILES);
        let mut runner = case.runner().unwrap();

        let error = format!("{:#}", runner.run_step(&RemovesProfiles).unwrap_err());

        assert!(
            error.contains("without leaving its document stamped"),
            "{error}"
        );
        assert_eq!(runner.store.module_state("profiles").applied_revision, 0);
    }

    #[test]
    fn document_steps_do_not_run_without_their_document() {
        let mut runner = runner_with_store(profiles_at(0, false), false);
        let step = TestStep {
            id: "profiles/example",
            module: "profiles",
            revision: 1,
            fail: true,
        };

        runner.run_step(&step).unwrap();

        assert_eq!(
            runner.store.task_state(step.id()),
            Some(MigrationState::Skipped)
        );
    }

    #[test]
    fn a_completed_step_records_the_stamp_it_wrote() {
        let legacy = "current: [a]\nitems:\n- {uid: a, type: local, name: A, file: a.yaml}\n";
        let case = DocumentCase::new(Some(profiles_at(3, false)), legacy);
        let mut runner = case.runner().unwrap();
        let step = registry::find_migration("profiles/repair_schema").unwrap();

        runner.run_migration(step).unwrap();

        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert!(state.module_state("profiles").stamped);
        assert_eq!(state.task_state(step.id()), Some(MigrationState::Completed));
        assert!(state.tasks[step.id()].started_at.is_some());
        // So losing the stamp afterwards is refused rather than taken for a
        // file that never had one.
        let payload = nyanpasu_persistence::format::inspect(&case.profiles())
            .unwrap()
            .into_payload();
        std::fs::write(
            case.ctx.profiles_path(),
            yaml_serde::to_string(&payload).unwrap(),
        )
        .unwrap();
        let error = format!("{:#}", case.runner().unwrap_err());
        assert!(error.contains("lost the `_nyanpasu` stamp"), "{error}");
    }

    #[test]
    fn a_stamp_found_at_startup_is_recorded() {
        let case = DocumentCase::new(
            Some(profiles_at(4, false)),
            &stamped_profiles(4, CLEAN_PROFILES),
        );

        case.runner().unwrap();

        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert!(state.module_state("profiles").stamped);
    }

    #[test]
    fn profiles_at_head_adopt_a_stamp_without_changing_content() {
        let case = DocumentCase::new(Some(profiles_at(4, false)), CLEAN_PROFILES);

        let mut runner = case.runner().unwrap();
        runner.run_pending().unwrap();

        assert_eq!(case.stamp(), Some(4));
        let before: yaml_serde::Mapping = yaml_serde::from_str(CLEAN_PROFILES).unwrap();
        let after = nyanpasu_persistence::format::inspect(&case.profiles())
            .unwrap()
            .into_payload();
        assert_eq!(after, before);
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert!(state.module_state("profiles").stamped);
    }

    fn application_config_payload(case: &LegacyCase) -> yaml_serde::Mapping {
        nyanpasu_persistence::format::inspect(
            &std::fs::read_to_string(case.ctx.application_config_path()).unwrap(),
        )
        .unwrap()
        .into_payload()
    }

    fn application_stamp(case: &LegacyCase) -> Option<u64> {
        nyanpasu_persistence::format::inspect(
            &std::fs::read_to_string(case.ctx.application_config_path()).unwrap(),
        )
        .unwrap()
        .stamp()
        .map(|stamp| stamp.schema_revision)
    }

    /// The typed files of a 2.0.x install. `settings` are set on top of the
    /// default application config, which is written with the stamp it had, if
    /// any.
    fn seed_typed_files(case: &LegacyCase, stamp: Option<u64>, settings: &str) {
        let mut config = yaml_serde::Mapping::new();
        if let Some(revision) = stamp {
            config.insert(
                "_nyanpasu".into(),
                yaml_serde::from_str(&format!(
                    "document: application
schema_revision: {revision}
"
                ))
                .unwrap(),
            );
        }
        // A 2.0.x file predates the setting this build added.
        let mut defaults: yaml_serde::Mapping = yaml_serde::from_str(
            &yaml_serde::to_string(&nyanpasu_config::application::NyanpasuAppConfig::default())
                .unwrap(),
        )
        .unwrap();
        defaults.remove("window_close");
        config.extend(defaults);
        config.extend(yaml_serde::from_str::<yaml_serde::Mapping>(settings).unwrap());
        let application = yaml_serde::to_string(&config).unwrap();
        std::fs::write(case.ctx.application_config_path(), application).unwrap();
        std::fs::write(
            case.ctx.session_state_path(),
            yaml_serde::to_string(&nyanpasu_config::state::PersistentState::default()).unwrap(),
        )
        .unwrap();
        std::fs::write(
            case.ctx.clash_config_path(),
            yaml_serde::to_string(&clash_config_2_0()).unwrap(),
        )
        .unwrap();
    }

    /// The default clash config as 2.0.x wrote it, with boolean guard fields
    /// and neither `tun` overrides nor mips options.
    fn clash_config_2_0() -> yaml_serde::Mapping {
        let mut config: yaml_serde::Mapping = yaml_serde::from_str(
            &yaml_serde::to_string(&nyanpasu_config::clash::config::ClashConfig::default())
                .unwrap(),
        )
        .unwrap();
        let overrides = config
            .get_mut("overrides")
            .and_then(yaml_serde::Value::as_mapping_mut)
            .unwrap();
        overrides.insert("unified-delay".into(), true.into());
        overrides.insert("tcp-concurrent".into(), false.into());
        overrides.insert("ipv6".into(), false.into());
        for key in [
            "tun",
            "tun_mips",
            "dns_control",
            "dns",
            "hosts_control",
            "hosts",
        ] {
            config.remove(key);
        }
        config
    }

    fn application_state(runner: &Runner) -> ModuleState {
        runner.store.module_state("application")
    }

    fn assert_application_loads(case: &LegacyCase) {
        use nyanpasu_persistence::format::Format as _;

        let _: nyanpasu_config::application::NyanpasuAppConfig =
            crate::modules::application::ApplicationFormat::default()
                .deserialize(std::fs::File::open(case.ctx.application_config_path()).unwrap())
                .unwrap();
    }

    #[test]
    fn a_fresh_install_gets_a_stamped_application_config() {
        let case = LegacyCase::empty();

        let mut runner = case.runner();
        // No file yet, so the module starts at head: no step may run on a file
        // that `typed_config` is about to create at head.
        assert_eq!(application_state(&runner), at_revision(6, false));
        runner.run_pending().unwrap();

        assert_eq!(application_stamp(&case), Some(6));
        assert_eq!(
            runner.store.task_state("application/window_close"),
            None,
            "nothing to convert in a file created at head"
        );
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(state.module_state("application"), at_revision(6, true));
        assert_application_loads(&case);
    }

    #[test]
    fn a_1_6_1_install_converts_into_a_stamped_application_config() {
        let case = LegacyCase::new();

        case.runner().run_pending().unwrap();

        assert_eq!(application_stamp(&case), Some(6));
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(state.module_state("application"), at_revision(6, true));
        assert_application_loads(&case);
    }

    #[test]
    fn a_legacy_tray_menu_choice_is_carried_into_the_converted_config() {
        let case = LegacyCase::empty();
        std::fs::write(
            case.ctx.nyanpasu_config_path(),
            "tray_menu_close_behavior: close
",
        )
        .unwrap();

        case.runner().run_pending().unwrap();

        let window_close = application_config_payload(&case)
            .get("window_close")
            .cloned()
            .unwrap();
        assert_eq!(
            window_close["tray_menu"],
            yaml_serde::Value::from("destroy")
        );
        assert_application_loads(&case);
    }

    #[test]
    fn an_application_config_from_2_0_is_converted_and_stamped() {
        let case = LegacyCase::empty();
        seed_typed_files(
            &case,
            None,
            "language: en
tray_menu_close_behavior: hide
",
        );

        let mut runner = case.runner();
        assert_eq!(application_state(&runner), at_revision(0, false));
        runner.run_pending().unwrap();

        assert_eq!(application_stamp(&case), Some(6));
        let payload = application_config_payload(&case);
        assert!(!payload.contains_key("tray_menu_close_behavior"));
        assert_eq!(payload["window_close"]["tray_menu"], "hide");
        assert_eq!(payload["language"], "en");
        assert_application_loads(&case);
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(
            state.task_state("application/window_close"),
            Some(MigrationState::Completed)
        );
        assert_eq!(
            state.module_state("application"),
            ModuleState {
                applied_revision: 6,
                baseline_revision: 0,
                stamped: true,
            }
        );
    }

    #[test]
    fn a_config_written_at_stamp_0_is_migrated_from_its_stamp() {
        let case = LegacyCase::empty();
        seed_typed_files(
            &case,
            Some(0),
            "tray_menu_close_behavior: close
",
        );

        let mut runner = case.runner();
        assert_eq!(application_state(&runner), at_revision(0, true));
        runner.run_pending().unwrap();

        assert_eq!(application_stamp(&case), Some(6));
        assert_eq!(
            application_config_payload(&case)["window_close"]["tray_menu"],
            "destroy"
        );
    }

    #[test]
    fn the_application_stamp_replaces_detection_when_the_state_is_lost() {
        let case = LegacyCase::empty();
        seed_typed_files(
            &case,
            Some(6),
            "language: en
",
        );
        let before = std::fs::read_to_string(case.ctx.application_config_path()).unwrap();

        let mut runner = case.runner();
        assert_eq!(application_state(&runner), at_revision(6, true));
        runner.run_pending().unwrap();

        assert_eq!(
            std::fs::read_to_string(case.ctx.application_config_path()).unwrap(),
            before
        );
    }

    #[test]
    fn an_application_config_that_lost_its_stamp_is_refused() {
        let case = LegacyCase::empty();
        seed_typed_files(
            &case,
            None,
            "language: en
",
        );
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("application".to_string(), at_revision(2, true));
        store.flush_atomic(&case.ctx.state_path()).unwrap();

        let error = format!(
            "{:#}",
            Runner::with_context(TEST_VERSION.clone(), false, case.ctx.clone()).unwrap_err()
        );

        assert!(error.contains("lost the `_nyanpasu` stamp"), "{error}");
    }

    /// A 2.0.0 install: stamped at revision 2, which this build reads only
    /// after the mips, Script mode and DNS control steps have run.
    #[test]
    fn a_clash_config_at_revision_2_gains_empty_mips_options() {
        let case = LegacyCase::empty();
        seed_typed_files(&case, Some(1), "");
        let mut payload = clash_config_2_0();
        let overrides = payload
            .get_mut("overrides")
            .and_then(yaml_serde::Value::as_mapping_mut)
            .unwrap();
        overrides.insert("unified-delay".into(), managed(true));
        overrides.insert("tcp-concurrent".into(), managed(false));
        payload.insert("tun".into(), managed_auto_route());
        payload.insert("tun_stack".into(), "mixed".into());
        write::write_document(
            &case.ctx.clash_config_path(),
            "clash_config",
            2,
            payload.clone(),
            None,
        )
        .unwrap();
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("clash_config".to_string(), at_revision(2, true));
        store.flush_atomic(&case.ctx.state_path()).unwrap();

        let mut runner = Runner::with_context(TEST_VERSION.clone(), false, case.ctx.clone())
            .expect("a stamped revision 2 is behind this build, not lost");
        runner.run_pending().unwrap();

        assert_eq!(clash_config_stamp(&case), Some(6));
        let mut expected = payload;
        expected.insert("tun_mips".into(), yaml_serde::Mapping::new().into());
        insert_dns_control(&mut expected);
        insert_managed_ipv6(&mut expected);
        assert_eq!(clash_config_file(&case).into_payload(), expected);
        assert_clash_config_loads(&case);
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        for step in [
            "clash_config/tun_mips",
            "clash_config/script_mode",
            "clash_config/dns_control",
        ] {
            assert_eq!(
                state.task_state(step),
                Some(MigrationState::Completed),
                "{step}"
            );
        }
        for step in [
            "clash_config/manageable_guard_fields",
            "clash_config/tun_overrides",
        ] {
            assert_eq!(state.task_state(step), None, "{step} is already applied");
        }
        assert_eq!(state.module_state("clash_config").applied_revision, 6);
    }

    /// Stamped at revision 4, before the DNS settings. The profiles keep
    /// controlling DNS, and the runtime config stays what it was.
    #[test]
    fn a_clash_config_at_revision_4_keeps_dns_with_the_profiles() {
        let case = LegacyCase::empty();
        seed_typed_files(&case, Some(1), "");
        let mut payload = clash_config_2_0();
        let overrides = payload
            .get_mut("overrides")
            .and_then(yaml_serde::Value::as_mapping_mut)
            .unwrap();
        overrides.insert("unified-delay".into(), managed(true));
        overrides.insert("tcp-concurrent".into(), managed(false));
        payload.insert("tun".into(), managed_auto_route());
        payload.insert("tun_mips".into(), yaml_serde::Mapping::new().into());
        write::write_document(
            &case.ctx.clash_config_path(),
            "clash_config",
            4,
            payload.clone(),
            None,
        )
        .unwrap();
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("clash_config".to_string(), at_revision(4, true));
        store.flush_atomic(&case.ctx.state_path()).unwrap();

        let mut runner = Runner::with_context(TEST_VERSION.clone(), false, case.ctx.clone())
            .expect("a stamped revision 4 is behind this build, not lost");
        runner.run_pending().unwrap();

        assert_eq!(clash_config_stamp(&case), Some(6));
        let mut expected = payload;
        insert_dns_control(&mut expected);
        insert_managed_ipv6(&mut expected);
        assert_eq!(clash_config_file(&case).into_payload(), expected);
        let config: nyanpasu_config::clash::config::ClashConfig =
            crate::modules::clash_config::read_typed(&case.ctx.clash_config_path()).unwrap();
        assert_eq!(config.managed_dns(), None);
        assert_eq!(config.managed_hosts(), None);
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(
            state.task_state("clash_config/dns_control"),
            Some(MigrationState::Completed)
        );
        assert_eq!(state.module_state("clash_config").applied_revision, 6);
    }

    /// The `ipv6` of [`clash_config_2_0`] as `clash_config/manageable_ipv6` writes it.
    fn insert_managed_ipv6(payload: &mut yaml_serde::Mapping) {
        payload
            .get_mut("overrides")
            .and_then(yaml_serde::Value::as_mapping_mut)
            .unwrap()
            .insert("ipv6".into(), managed(false));
    }

    fn insert_dns_control(payload: &mut yaml_serde::Mapping) {
        for key in ["dns_control", "hosts_control"] {
            payload.insert(key.into(), "profile".into());
        }
    }

    fn clash_config_file(case: &LegacyCase) -> nyanpasu_persistence::format::Inspected {
        nyanpasu_persistence::format::inspect(
            &std::fs::read_to_string(case.ctx.clash_config_path()).unwrap(),
        )
        .unwrap()
    }

    fn clash_config_stamp(case: &LegacyCase) -> Option<u64> {
        clash_config_file(case)
            .stamp()
            .map(|stamp| stamp.schema_revision)
    }

    fn assert_clash_config_loads(case: &LegacyCase) {
        use nyanpasu_persistence::format::Format as _;

        let _: nyanpasu_config::clash::config::ClashConfig =
            crate::modules::clash_config::ClashConfigFormat::default()
                .deserialize(std::fs::File::open(case.ctx.clash_config_path()).unwrap())
                .unwrap();
    }

    fn clash_guard_field(case: &LegacyCase, key: &str) -> yaml_serde::Value {
        clash_config_file(case).into_payload()["overrides"][key].clone()
    }

    fn managed(value: bool) -> yaml_serde::Value {
        yaml_serde::from_str(&format!("{{kind: managed, value: {value}}}")).unwrap()
    }

    fn managed_auto_route() -> yaml_serde::Value {
        yaml_serde::from_str("{auto-route: {kind: managed, value: true}}").unwrap()
    }

    #[test]
    fn a_fresh_install_gets_a_stamped_clash_config() {
        let case = LegacyCase::empty();

        let mut runner = case.runner();
        // No file yet, so the module starts at head: no step may run on a file
        // that `typed_config` is about to create at head.
        assert_eq!(
            runner.store.module_state("clash_config"),
            at_revision(6, false)
        );
        runner.run_pending().unwrap();

        assert_eq!(clash_config_stamp(&case), Some(6));
        for step in [
            "clash_config/manageable_guard_fields",
            "clash_config/tun_overrides",
            "clash_config/tun_mips",
            "clash_config/dns_control",
        ] {
            assert_eq!(
                runner.store.task_state(step),
                None,
                "nothing to convert in a file created at head"
            );
        }
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(state.module_state("clash_config"), at_revision(6, true));
        assert_clash_config_loads(&case);
    }

    #[test]
    fn a_1_6_1_install_converts_into_a_stamped_clash_config() {
        let case = LegacyCase::new();

        case.runner().run_pending().unwrap();

        assert_eq!(clash_config_stamp(&case), Some(6));
        assert_eq!(clash_guard_field(&case, "tcp-concurrent"), managed(true));
        assert_eq!(
            clash_config_file(&case).into_payload()["tun"],
            managed_auto_route()
        );
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(state.module_state("clash_config").applied_revision, 6);
        assert!(state.module_state("clash_config").stamped);
        assert_clash_config_loads(&case);
    }

    /// Also covers the lost state: `typed_config` detects its baseline from a
    /// clash config still in the 2.0.x shape.
    #[test]
    fn a_clash_config_from_2_0_keeps_its_guard_values_as_managed_fields() {
        let case = LegacyCase::empty();
        seed_typed_files(&case, Some(1), "");
        let mut expected = clash_config_file(&case).into_payload();
        let overrides = expected
            .get_mut("overrides")
            .and_then(yaml_serde::Value::as_mapping_mut)
            .unwrap();
        overrides.insert("unified-delay".into(), managed(true));
        overrides.insert("tcp-concurrent".into(), managed(false));
        expected.insert("tun".into(), managed_auto_route());
        expected.insert("tun_mips".into(), yaml_serde::Mapping::new().into());
        insert_dns_control(&mut expected);
        insert_managed_ipv6(&mut expected);

        let mut runner = case.runner();
        assert_eq!(
            runner.store.module_state("clash_config"),
            at_revision(0, false)
        );
        runner.run_pending().unwrap();

        assert_eq!(clash_config_stamp(&case), Some(6));
        assert_eq!(clash_config_file(&case).into_payload(), expected);
        assert_clash_config_loads(&case);
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        for step in [
            "clash_config/manageable_guard_fields",
            "clash_config/tun_overrides",
            "clash_config/tun_mips",
            "clash_config/dns_control",
            "clash_config/manageable_ipv6",
        ] {
            assert_eq!(state.task_state(step), Some(MigrationState::Completed));
        }
        assert_eq!(
            state.module_state("clash_config"),
            ModuleState {
                applied_revision: 6,
                baseline_revision: 0,
                stamped: true,
            }
        );
    }

    #[test]
    fn a_clash_config_that_lost_its_stamp_is_refused() {
        let case = LegacyCase::empty();
        seed_typed_files(&case, Some(1), "");
        let mut store = MigrationStore::default();
        store
            .modules
            .insert("clash_config".to_string(), at_revision(1, true));
        store.flush_atomic(&case.ctx.state_path()).unwrap();

        let error = format!(
            "{:#}",
            Runner::with_context(TEST_VERSION.clone(), false, case.ctx.clone()).unwrap_err()
        );

        assert!(error.contains("lost the `_nyanpasu` stamp"), "{error}");
    }

    fn old_core_selections() -> impl Iterator<Item = &'static str> {
        use nyanpasu_config::application::ClashCore;
        use strum::VariantArray as _;

        ClashCore::VARIANTS
            .iter()
            .map(ClashCore::binary_name)
            .chain(["clash", "clash-premium", "clash-meta"])
    }

    #[test]
    fn the_bundle_migration_preserves_preferences_and_later_core_choices() {
        for core in old_core_selections() {
            let case = LegacyCase::empty();
            let settings = format!(
                "core: {core}\nlanguage: en\ncore_variants:\n  meow-alpha: ['channel:alpha']\n"
            );
            seed_typed_files(&case, Some(5), &settings);
            case.runner().run_pending().unwrap();

            let payload = application_config_payload(&case);
            assert_eq!(payload["core"], "mihomo", "{core}");
            assert_eq!(payload["language"], "en");
            assert_eq!(payload["core_variants"]["meow-alpha"][0], "channel:alpha");
            assert_eq!(application_stamp(&case), Some(6));
            assert_application_loads(&case);

            case.runner().run_pending().unwrap();
            assert_eq!(application_config_payload(&case), payload);
        }

        let case = LegacyCase::empty();
        seed_typed_files(&case, Some(6), "core: meow-alpha\n");
        case.runner().run_pending().unwrap();
        assert_eq!(application_config_payload(&case)["core"], "meow-alpha");
    }

    #[test]
    fn legacy_core_selections_start_with_the_bundled_core() {
        for core in old_core_selections() {
            let case = LegacyCase::empty();
            std::fs::write(
                case.ctx.nyanpasu_config_path(),
                format!("clash_core: {core}\n"),
            )
            .unwrap();

            case.runner().run_pending().unwrap();

            assert_eq!(application_config_payload(&case)["core"], "mihomo");
            assert_eq!(application_stamp(&case), Some(6));
            assert_application_loads(&case);
            case.runner().run_pending().unwrap();
            assert_eq!(application_config_payload(&case)["core"], "mihomo");
        }
    }

    #[test]
    fn typed_premium_selections_at_old_revisions_are_migrated() {
        for core in ["clash", "clash-premium"] {
            let case = LegacyCase::empty();
            seed_typed_files(&case, Some(3), &format!("core: {core}\nlanguage: en\n"));

            let mut runner = case.runner();
            assert_eq!(application_state(&runner), at_revision(3, true));
            runner.run_pending().unwrap();

            let payload = application_config_payload(&case);
            assert_eq!(payload["core"], "mihomo");
            assert_eq!(payload["language"], "en");
            assert_eq!(application_stamp(&case), Some(6));
            assert_eq!(
                runner.store.task_state("application/premium_core"),
                Some(MigrationState::Completed)
            );
            assert_application_loads(&case);
            case.runner().run_pending().unwrap();
            assert_eq!(application_config_payload(&case), payload);
        }
    }

    #[test]
    fn legacy_script_mode_and_hotkeys_are_normalized_before_typed_creation() {
        let case = LegacyCase::empty();
        std::fs::write(
            case.ctx.nyanpasu_config_path(),
            "hotkeys: ['clash_mode_script,Ctrl+S', 'clash_mode_rule,Ctrl+R']\n",
        )
        .unwrap();
        std::fs::write(case.ctx.clash_guard_overrides_path(), "mode: script\n").unwrap();

        case.runner().run_pending().unwrap();

        assert_eq!(clash_guard_field(&case, "mode"), "rule");
        assert_eq!(
            application_config_payload(&case)["hotkeys"],
            yaml_serde::to_value(vec!["clash_mode_rule,Ctrl+R"]).unwrap()
        );
        assert_eq!(application_stamp(&case), Some(6));
        assert_eq!(clash_config_stamp(&case), Some(6));
        assert_application_loads(&case);
        assert_clash_config_loads(&case);
        case.runner().run_pending().unwrap();
        assert_eq!(clash_guard_field(&case, "mode"), "rule");
    }

    #[test]
    fn kv_script_hotkeys_are_dropped_when_typed_files_are_created_at_head() {
        let case = LegacyCase::empty();
        let storage = case
            .ctx
            .hotkey_store_opener
            .open(&case.ctx.storage_path())
            .unwrap();
        storage
            .write(&[
                "clash_mode_script,Ctrl+S".into(),
                "clash_mode_direct,Ctrl+D".into(),
            ])
            .unwrap();

        case.runner().run_pending().unwrap();

        assert_eq!(
            application_config_payload(&case)["hotkeys"],
            yaml_serde::to_value(vec!["clash_mode_direct,Ctrl+D"]).unwrap()
        );
        assert_eq!(storage.read().unwrap(), None);
        assert_eq!(application_stamp(&case), Some(6));
        assert_application_loads(&case);
        case.runner().run_pending().unwrap();
        assert_eq!(
            application_config_payload(&case)["hotkeys"],
            yaml_serde::to_value(vec!["clash_mode_direct,Ctrl+D"]).unwrap()
        );
    }

    #[test]
    fn typed_script_mode_and_hotkeys_at_old_revisions_are_migrated() {
        let case = LegacyCase::empty();
        seed_typed_files(
            &case,
            Some(2),
            "hotkeys: ['clash_mode_script,Ctrl+S', 'clash_mode_global,Ctrl+G']\n",
        );
        let mut config: yaml_serde::Mapping = yaml_serde::from_str(
            &yaml_serde::to_string(&nyanpasu_config::clash::config::ClashConfig::default())
                .unwrap(),
        )
        .unwrap();
        config
            .get_mut("overrides")
            .unwrap()
            .as_mapping_mut()
            .unwrap()
            .insert("mode".into(), "script".into());
        write::write_document(
            &case.ctx.clash_config_path(),
            "clash_config",
            3,
            config,
            None,
        )
        .unwrap();

        let mut runner = case.runner();
        runner.run_pending().unwrap();

        assert_eq!(clash_guard_field(&case, "mode"), "rule");
        assert_eq!(
            application_config_payload(&case)["hotkeys"],
            yaml_serde::to_value(vec!["clash_mode_global,Ctrl+G"]).unwrap()
        );
        assert_eq!(application_stamp(&case), Some(6));
        assert_eq!(clash_config_stamp(&case), Some(6));
        for step in ["application/script_hotkeys", "clash_config/script_mode"] {
            assert_eq!(
                runner.store.task_state(step),
                Some(MigrationState::Completed)
            );
        }
        assert_application_loads(&case);
        assert_clash_config_loads(&case);
        case.runner().run_pending().unwrap();
        assert_eq!(clash_guard_field(&case, "mode"), "rule");
    }

    /// A config dir holding a real 1.6.1 install, which every module still has
    /// to migrate.
    struct LegacyCase {
        _temp: tempfile::TempDir,
        ctx: Ctx,
    }

    impl LegacyCase {
        fn new() -> Self {
            let case = Self::empty();
            std::fs::write(
                case.ctx.nyanpasu_config_path(),
                include_str!("fixtures/v1_6_1/nyanpasu-config.yaml"),
            )
            .unwrap();
            std::fs::write(
                case.ctx.profiles_path(),
                include_str!("fixtures/v1_6_1/profiles.yaml"),
            )
            .unwrap();
            case
        }

        fn empty() -> Self {
            let temp = tempfile::tempdir().unwrap();
            let config_dir = temp.path().join("config");
            let data_dir = temp.path().join("data");
            std::fs::create_dir_all(&config_dir).unwrap();
            std::fs::create_dir_all(&data_dir).unwrap();
            Self {
                ctx: Ctx::new(
                    config_dir,
                    data_dir,
                    Arc::new(FakeHotkeyStoreOpener::default()),
                ),
                _temp: temp,
            }
        }

        fn runner(&self) -> Runner {
            Runner::with_context(TEST_VERSION.clone(), false, self.ctx.clone()).unwrap()
        }

        fn backups_dir(&self) -> std::path::PathBuf {
            self.ctx.paths().backups_dir().into_std_path_buf()
        }

        fn backups(&self, prefix: &str) -> Vec<String> {
            let mut names: Vec<_> = std::fs::read_dir(self.backups_dir())
                .map(|entries| {
                    entries
                        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                        .filter(|name| name.starts_with(prefix))
                        .collect()
                })
                .unwrap_or_default();
            names.sort();
            names
        }

        fn seed_backups(&self, names: &[&str]) {
            for name in names {
                std::fs::create_dir_all(self.backups_dir().join(name)).unwrap();
            }
        }
    }

    #[test]
    fn a_run_with_nothing_pending_takes_no_backup() {
        let case = LegacyCase::new();
        case.runner().run_pending().unwrap();
        assert_eq!(case.backups("migration-").len(), 1);

        let mut runner = case.runner();
        runner.run_pending().unwrap();

        assert!(runner.backup.is_none());
        assert_eq!(case.backups("migration-").len(), 1);
    }

    #[test]
    fn a_fresh_install_runs_its_pending_steps_without_a_backup() {
        let case = LegacyCase::empty();

        let mut runner = case.runner();
        runner.run_pending().unwrap();

        // typed_config baselines at revision 0 on an empty dir, so its steps
        // are pending, but there is nothing to protect.
        assert!(runner.backup.is_none());
        assert!(!case.backups_dir().exists());
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert_eq!(
            state.task_state("typed_config/split_legacy_config"),
            Some(MigrationState::Completed)
        );
    }

    #[test]
    fn pending_steps_are_preceded_by_exactly_one_backup_of_the_old_files() {
        let case = LegacyCase::new();

        let mut runner = case.runner();
        runner.run_pending().unwrap();

        let backups = case.backups("migration-");
        assert_eq!(backups.len(), 1, "{backups:?}");
        assert!(backups[0].ends_with("-unknown-to-2.0.0"), "{backups:?}");
        assert_eq!(runner.backup.as_ref().unwrap().name, backups[0]);
        let config = case.backups_dir().join(&backups[0]).join("config");
        assert_eq!(
            std::fs::read_to_string(config.join("nyanpasu-config.yaml")).unwrap(),
            include_str!("fixtures/v1_6_1/nyanpasu-config.yaml")
        );
        assert_eq!(
            std::fs::read_to_string(config.join("profiles.yaml")).unwrap(),
            include_str!("fixtures/v1_6_1/profiles.yaml")
        );

        // The migrated files differ, so the backup is not a view of them.
        assert_ne!(
            std::fs::read_to_string(case.ctx.profiles_path()).unwrap(),
            include_str!("fixtures/v1_6_1/profiles.yaml")
        );
    }

    #[test]
    fn a_failed_step_keeps_the_backup_and_prunes_nothing() {
        let case = LegacyCase::new();
        case.seed_backups(&[
            "migration-20250101T000000Z-1.0.0-to-1.1.0",
            "migration-20250201T000000Z-1.1.0-to-1.2.0",
            "migration-20250301T000000Z-1.2.0-to-1.3.0",
        ]);
        let mut runner = case.runner();
        let step = TestStep {
            id: "example/failing",
            module: "example",
            revision: 1,
            fail: true,
        };

        assert!(runner.run_migration(&step).is_err());
        // The backup is taken once per runner.
        assert!(runner.run_migration(&step).is_err());

        assert_eq!(case.backups("migration-").len(), 4);
        assert!(runner.backup.is_some());
    }

    #[test]
    fn a_successful_run_keeps_the_newest_three_migration_backups_only() {
        let case = LegacyCase::new();
        case.seed_backups(&[
            "migration-20250101T000000Z-1.0.0-to-1.1.0",
            "migration-20250201T000000Z-1.1.0-to-1.2.0",
            "migration-20250301T000000Z-1.2.0-to-1.3.0",
            "manual-20240101T000000Z",
            "manual-20240201T000000Z",
        ]);

        let mut runner = case.runner();
        runner.run_pending().unwrap();

        let migration = case.backups("migration-");
        assert_eq!(migration.len(), 3, "{migration:?}");
        assert_eq!(migration[0], "migration-20250201T000000Z-1.1.0-to-1.2.0");
        assert!(migration.contains(&runner.backup.as_ref().unwrap().name));
        assert_eq!(case.backups("manual-").len(), 2);
    }

    #[test]
    fn a_failed_backup_runs_no_step() {
        let case = LegacyCase::new();
        // A file where the backups dir belongs, so none can be created.
        std::fs::write(case.backups_dir(), "").unwrap();
        let mut runner = case.runner();

        let error = runner.run_pending().unwrap_err();

        assert!(matches!(error, Error::CreateBackup { .. }), "{error:#}");
        assert_eq!(
            std::fs::read_to_string(case.ctx.nyanpasu_config_path()).unwrap(),
            include_str!("fixtures/v1_6_1/nyanpasu-config.yaml")
        );
        assert_eq!(
            std::fs::read_to_string(case.ctx.profiles_path()).unwrap(),
            include_str!("fixtures/v1_6_1/profiles.yaml")
        );
        let state = MigrationStore::load(&case.ctx.state_path()).unwrap();
        assert!(
            registry::modules()
                .flat_map(|module| module.steps())
                .all(|step| state.task_state(step.id()).is_none())
        );
        assert_eq!(state.app.last_succeeded, None);
    }
}
