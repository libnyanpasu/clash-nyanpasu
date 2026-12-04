use std::sync::Arc;

use clap::Args;

use colored::Colorize;
use nyanpasu_core::storage::RedbHotkeyStoreOpener;
use nyanpasu_migration::{
    MigrationAdvice, Runner,
    child_result::{Failure, FailureStage},
    current_version, registry,
};
use nyanpasu_paths::PathResolver;

#[derive(Debug, Args)]
pub struct MigrateOpts {
    /// Force migration execution without advice
    #[arg(long, default_value_t = false)]
    force: bool,
    /// Run specific migration
    #[arg(long)]
    migration: Option<String>,
    /// Run migration up to specific version
    #[arg(long)]
    version: Option<String>,
    /// List all migrations
    #[arg(long)]
    list: bool,
    /// Write a structured failure report for the startup parent.
    #[arg(long, hide = true)]
    result_file: Option<std::path::PathBuf>,
}

/// A fresh install instance should have a empty config dir,
///
/// The `app_config_dir` would create a new dir while access it.
fn is_fresh_install_instance(paths: &PathResolver) -> bool {
    nyanpasu_paths::create_dir_all(paths.app_config_dir())
        .ok()
        .and_then(|()| std::fs::read_dir(paths.app_config_dir()).ok())
        .is_some_and(|entry| {
            let dirs = entry.collect::<Vec<Result<_, _>>>();
            dirs.is_empty()
        })
}

#[derive(Debug, snafu::Snafu)]
pub(crate) enum Error {
    #[snafu(display("specify only one migration or version"))]
    SelectTarget,
    #[snafu(display("failed to resolve host build metadata"))]
    ResolveBundleMetadata { source: crate::bundle::Error },
    #[snafu(display("invalid migration target version"))]
    ParseVersion { source: semver::Error },
    #[snafu(display("failed to resolve current migration version"))]
    ResolveVersion {
        source: nyanpasu_migration::VersionError,
    },
    #[snafu(display("failed to create migration directories"))]
    CreateDirectories {
        source: nyanpasu_paths::CreateDirError,
    },
    #[snafu(display("failed to initialize migration runner"))]
    ConstructRunner {
        source: nyanpasu_migration::runner::Error,
    },
    #[snafu(display("migration not found: {id}"))]
    FindMigration { id: String },
    #[snafu(display("migration failed"))]
    RunMigration {
        source: nyanpasu_migration::runner::Error,
    },
}

pub fn parse(args: &MigrateOpts, paths: &PathResolver) {
    if let Err(failure) = execute(args, paths) {
        if let Some(path) = &args.result_file
            && let Err(error) = failure.write(path)
        {
            eprintln!(
                "Failed to write migration result: {}",
                snafu::Report::from_error(&error)
            );
        }
        eprintln!("{}", snafu::Report::from_error(&failure));
        std::process::exit(1);
    }
}

fn execute(args: &MigrateOpts, paths: &PathResolver) -> Result<(), Box<Failure>> {
    use snafu::ResultExt as _;
    let construction = (|| -> Result<_, Error> {
        snafu::ensure!(
            !(args.migration.is_some() && args.version.is_some()),
            SelectTargetSnafu
        );
        let bundle_metadata =
            crate::bundle::compiled_metadata().context(ResolveBundleMetadataSnafu)?;
        let fresh_install = is_fresh_install_instance(paths);
        let target = match args.version.as_deref() {
            Some(version) => semver::Version::parse(version).context(ParseVersionSnafu)?,
            None => current_version(&bundle_metadata).context(ResolveVersionSnafu)?,
        };
        paths.create_base_dirs().context(CreateDirectoriesSnafu)?;
        let runner = Runner::with_target(
            target,
            paths.clone(),
            bundle_metadata,
            args.force,
            Arc::new(RedbHotkeyStoreOpener),
        )
        .context(ConstructRunnerSnafu)?;
        Ok((fresh_install, runner))
    })();
    let (fresh_install, mut runner) = construction.map_err(|error| {
        Box::new(Failure::from_error(
            &error,
            FailureStage::RunnerConstruction,
            paths,
            false,
            nyanpasu_core::corrupt::error_io(&error),
        ))
    })?;

    if args.list {
        println!("Available migrations:\n");
        for module in registry::modules() {
            println!("{}:", module.module());
            for migration in module.steps() {
                let advice = runner.advice_step(*migration);
                println!(
                    "  [{}] {} rev{} introduced_in={} - {}",
                    match &advice {
                        MigrationAdvice::Pending => format!("{advice}").yellow(),
                        MigrationAdvice::Ignored => format!("{advice}").cyan(),
                        MigrationAdvice::Done => format!("{advice}").green(),
                    },
                    migration.id(),
                    migration.revision(),
                    migration.introduced_in(),
                    migration.name()
                );
            }
        }
        std::process::exit(0);
    }

    let result = if let Some(id) = args.migration.as_ref() {
        match registry::find_migration(id) {
            Some(migration) => runner.run_migration(migration).context(RunMigrationSnafu),
            None => FindMigrationSnafu { id: id.clone() }.fail(),
        }
    } else {
        if fresh_install {
            println!("Fresh install detected; recording migration baselines.");
        } else if args.version.is_none() {
            println!(
                "No migration or version specified. Running migrations up to current version."
            );
        }
        runner.run_pending().context(RunMigrationSnafu)
    };
    result.map_err(|error| {
        let stage = if matches!(
            &error,
            Error::RunMigration {
                source: nyanpasu_migration::runner::Error::CreateBackup { .. }
            }
        ) {
            FailureStage::Backup
        } else {
            FailureStage::Migration
        };
        Box::new(Failure::from_error(
            &error,
            stage,
            paths,
            runner.backup_available(),
            nyanpasu_core::corrupt::error_io(&error),
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_child_fixture() {
        let Some(config) = std::env::var_os("NYANPASU_TEST_MIGRATION_CONFIG") else {
            return;
        };
        let data = std::env::var_os("NYANPASU_TEST_MIGRATION_DATA").unwrap();
        let result_file = std::env::var_os("NYANPASU_TEST_MIGRATION_RESULT").unwrap();
        let paths =
            nyanpasu_core::utils::test_support::test_paths(config, std::path::PathBuf::from(data));
        parse(
            &MigrateOpts {
                force: false,
                migration: None,
                version: None,
                list: false,
                result_file: Some(result_file.into()),
            },
            &paths,
        );
    }
}
