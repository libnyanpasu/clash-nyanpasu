use std::{cell::RefCell, io, sync::atomic::AtomicBool};

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_paths::{
    DirSource, LOCATION_FILE, LocationFile, PathResolver, Root, StorageEnvironment, location,
    test_support::{self, Sources},
};
use pretty_assertions::assert_eq;

use super::{
    CleanupOutcome, DirMove, LegacyConfigDirStore, MoveMode, RelocationCheck, RelocationIntent,
    RelocationRequest, Target,
    check::{
        DirBlocker, Probes, RelocationBlocker, RootBytes, TargetProbe, evaluate, probe_target,
    },
    cleanup::{self, LEDGER_FILE, dismiss_cleanup, retry_cleanup},
    commit::committed_location_file,
    execute::{self, Event, Outcome, Pending, Ports, Stage, Step},
    intent::{self, INTENT_FILE, IntentState, RelocationFailure, dismiss, schedule},
    plan,
    space::{VolumeKey, Volumes, required_bytes},
};

const GIB: u64 = 1024 * 1024 * 1024;

/// A registry value the test controls.
#[derive(Default)]
struct FakeRegistry(RefCell<Option<Utf8PathBuf>>);

impl LegacyConfigDirStore for FakeRegistry {
    fn read(&self) -> Option<Utf8PathBuf> {
        self.0.borrow().clone()
    }

    fn clear(&self) -> io::Result<()> {
        self.0.borrow_mut().take();
        Ok(())
    }
}

/// Every directory on one volume with a fixed amount of free space.
struct FakeVolumes(u64);

impl Volumes for FakeVolumes {
    fn volume(&self, _dir: &Utf8Path) -> VolumeKey {
        VolumeKey::Known(1)
    }

    fn available(&self, _dir: &Utf8Path) -> io::Result<u64> {
        Ok(self.0)
    }
}

struct Fixture {
    _temp: tempfile::TempDir,
    base: Utf8PathBuf,
    registry: FakeRegistry,
    volumes: FakeVolumes,
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = Utf8PathBuf::from_path_buf(temp.path().to_owned()).unwrap();
        let fixture = Self {
            _temp: temp,
            base,
            registry: FakeRegistry::default(),
            volumes: FakeVolumes(100 * GIB),
        };
        fixture.populate_config(&fixture.default_config());
        fixture.populate_data(&fixture.default_data());
        fixture
    }

    fn default_config(&self) -> Utf8PathBuf {
        self.base.join("Clash Nyanpasu").join("config")
    }

    fn default_data(&self) -> Utf8PathBuf {
        self.base.join("local").join("Clash Nyanpasu").join("data")
    }

    fn populate_config(&self, dir: &Utf8Path) {
        write(&dir.join("application.yaml"), "app: 1");
        write(&dir.join("profiles.yaml"), "profiles: []");
        write(&dir.join("profiles/a.yaml"), "a");
        write(&dir.join("local/sync.yaml"), "sync");
        write(&dir.join("runtime/clash.yaml"), "derived");
    }

    fn populate_data(&self, dir: &Utf8Path) {
        write(&dir.join("storage.db"), "store bytes");
        write(&dir.join("jobs.redb"), "jobs");
        write(&dir.join("logs/app.log"), "log line");
        write(&dir.join("clash.pid"), "42");
        write(&dir.join("backups/.manual-1.partial/x"), "partial");
        write(&dir.join("backups/manual-1/manifest.json"), "{}");
    }

    /// The directories a launch would resolve now.
    fn launch(&self) -> PathResolver {
        test_support::resolve(&Sources {
            app_name: "clash-nyanpasu".into(),
            default_config: self.default_config(),
            default_data: self.default_data(),
            environment: StorageEnvironment::default(),
            legacy_config: self.registry.read(),
            portable: None,
            install_dir: Some(self.base.join("install")),
        })
        .unwrap()
    }

    fn ports(&self) -> Ports<'_> {
        Ports {
            legacy: &self.registry,
            volumes: &self.volumes,
        }
    }

    fn check(&self, paths: &PathResolver, request: &RelocationRequest) -> RelocationCheck {
        let probe = |root: Root| {
            request.target(root).map(|target| {
                let path = match target {
                    Target::Folder(path) => path.clone(),
                    Target::Default => paths.location(root).default.clone(),
                };
                probe_target(&path)
            })
        };
        let probes = Probes {
            config: probe(Root::Config),
            data: probe(Root::Data),
        };
        evaluate(
            paths,
            request,
            &probes,
            RootBytes {
                config: 1000,
                data: 1000,
            },
        )
    }

    /// Schedules `request` as the running application would.
    fn schedule(&self, request: RelocationRequest) {
        let paths = self.launch();
        let check = self.check(&paths, &request);
        let moves = check
            .moves()
            .unwrap_or_else(|| panic!("blocked: {check:#?}"));
        schedule(&paths, moves).unwrap();
    }

    fn execute(&self, cancel: bool) -> (Outcome, Vec<Event>) {
        let mut events = Vec::new();
        let outcome = execute::execute(
            &self.launch(),
            self.ports(),
            &mut |event| events.push(event),
            &AtomicBool::new(cancel),
        )
        .unwrap();
        (outcome, events)
    }
}

fn write(path: &Utf8Path, body: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, body).unwrap();
}

fn folder(path: &Utf8Path) -> Option<Target> {
    Some(Target::Folder(path.to_owned()))
}

fn probe(entries: &[&str]) -> TargetProbe {
    TargetProbe {
        exists: !entries.is_empty(),
        is_volume_root: false,
        entries: entries.iter().map(|name| (*name).to_owned()).collect(),
        writable: true,
        existing_ancestor: Utf8PathBuf::from("/"),
        volume: VolumeKey::Known(1),
        available: 100 * GIB,
    }
}

fn blockers(check: &RelocationCheck, root: Root) -> Vec<DirBlocker> {
    check
        .dirs
        .iter()
        .find(|dir| dir.root == root)
        .unwrap()
        .blockers
        .clone()
}

/// The names that remain under `dir`, recursively, with forward slashes.
fn tree(dir: &Utf8Path) -> Vec<String> {
    fn walk(root: &Utf8Path, dir: &Utf8Path, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = Utf8PathBuf::from_path_buf(entry.path()).unwrap();
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                out.push(path.strip_prefix(root).unwrap().as_str().replace('\\', "/"));
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

// ----- evaluate -----

#[test]
fn an_empty_or_missing_target_is_moved_and_one_with_app_files_is_adopted() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let request = RelocationRequest {
        config: folder(&fixture.base.join("c")),
        data: folder(&fixture.base.join("d")),
    };
    let probes = Probes {
        config: Some(probe(&[])),
        data: Some(probe(&["storage.db", "logs"])),
    };

    let check = evaluate(
        &paths,
        &request,
        &probes,
        RootBytes {
            config: 10,
            data: 20,
        },
    );

    assert!(check.is_allowed(), "{check:#?}");
    assert_eq!(check.dirs[0].mode, Some(MoveMode::Move));
    assert_eq!(check.dirs[0].bytes, 10);
    assert_eq!(check.dirs[1].mode, Some(MoveMode::Adopt));
    assert_eq!(check.dirs[1].bytes, 0);
    assert_eq!(check.volumes.len(), 1);
    assert_eq!(check.volumes[0].copied, 10);
}

#[test]
fn a_foreign_non_empty_target_or_volume_root_is_blocked_with_a_suggestion() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let target = fixture.base.join("Documents");
    let request = RelocationRequest {
        config: None,
        data: folder(&target),
    };

    let check = evaluate(
        &paths,
        &request,
        &Probes {
            config: None,
            data: Some(probe(&["notes.txt"])),
        },
        RootBytes::default(),
    );

    assert_eq!(blockers(&check, Root::Data), vec![DirBlocker::NotEmpty]);
    assert_eq!(
        check.dirs[0].suggestion,
        Some(target.join("Clash Nyanpasu").join("data"))
    );
    assert!(check.moves().is_none());

    let mut root = probe(&[]);
    root.is_volume_root = true;
    let check = evaluate(
        &paths,
        &request,
        &Probes {
            config: None,
            data: Some(root),
        },
        RootBytes::default(),
    );
    assert_eq!(blockers(&check, Root::Data), vec![DirBlocker::VolumeRoot]);
}

#[test]
fn targets_that_overlap_the_current_or_other_directory_or_the_program_are_blocked() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let data = paths.app_data_dir().to_owned();
    let config = paths.app_config_dir().to_owned();
    let cases = [
        (data.clone(), DirBlocker::Unchanged),
        (data.join("inner"), DirBlocker::InsideCurrent),
        (
            data.parent().unwrap().to_owned(),
            DirBlocker::ContainsCurrent,
        ),
        (
            config.join("data"),
            DirBlocker::OverlapsOther {
                other: Root::Config,
            },
        ),
        (
            fixture.base.join("install").join("data"),
            DirBlocker::InsideInstallDir,
        ),
        ("relative".into(), DirBlocker::NotAbsolute),
    ];
    for (target, expected) in cases {
        let request = RelocationRequest {
            config: None,
            data: folder(&target),
        };
        let check = evaluate(
            &paths,
            &request,
            &Probes {
                config: None,
                data: Some(probe(&[])),
            },
            RootBytes::default(),
        );
        assert!(
            blockers(&check, Root::Data).contains(&expected),
            "{target}: {check:#?}"
        );
    }
}

#[test]
fn a_directory_already_at_its_target_stays_and_does_not_hold_up_the_other() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let data = fixture.base.join("d");
    let both = RelocationRequest {
        config: folder(&fixture.default_config()),
        data: folder(&data),
    };

    let check = fixture.check(&paths, &both);

    assert_eq!(blockers(&check, Root::Config), [DirBlocker::Unchanged]);
    assert!(check.is_allowed(), "{check:#?}");
    let moves = check.moves().unwrap();
    assert_eq!(moves.len(), 1);
    assert_eq!(moves[0].root, Root::Data);
    assert_eq!(check.volumes[0].copied, 1000, "only the data dir is copied");

    let alone = RelocationRequest {
        config: folder(&fixture.default_config()),
        data: None,
    };
    let check = fixture.check(&paths, &alone);
    assert!(!check.is_allowed());
    assert!(check.moves().is_none());
}

#[cfg(any(windows, target_os = "macos"))]
#[test]
fn a_target_differing_only_in_case_is_where_the_directory_already_is() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let upper = Utf8PathBuf::from(fixture.default_data().as_str().to_uppercase());
    let inside = upper.join("nested");
    let check = fixture.check(
        &paths,
        &RelocationRequest {
            config: None,
            data: folder(&upper),
        },
    );
    assert_eq!(blockers(&check, Root::Data), [DirBlocker::Unchanged]);

    let check = fixture.check(
        &paths,
        &RelocationRequest {
            config: None,
            data: folder(&inside),
        },
    );
    assert!(blockers(&check, Root::Data).contains(&DirBlocker::InsideCurrent));
}

#[test]
fn moving_both_into_the_same_folder_is_blocked() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let target = fixture.base.join("same");
    let request = RelocationRequest {
        config: folder(&target),
        data: folder(&target),
    };

    let check = evaluate(
        &paths,
        &request,
        &Probes {
            config: Some(probe(&[])),
            data: Some(probe(&[])),
        },
        RootBytes::default(),
    );

    assert!(
        blockers(&check, Root::Config).contains(&DirBlocker::OverlapsOther { other: Root::Data })
    );
    assert!(
        blockers(&check, Root::Data).contains(&DirBlocker::OverlapsOther {
            other: Root::Config
        })
    );
}

#[test]
fn a_directory_from_the_environment_or_portable_layout_cannot_change() {
    let fixture = Fixture::new();
    let env_data = fixture.base.join("env-data");
    let paths = test_support::resolve(&Sources {
        app_name: "clash-nyanpasu".into(),
        default_config: fixture.default_config(),
        default_data: fixture.default_data(),
        environment: StorageEnvironment {
            config: None,
            data: Some(env_data.as_str().into()),
        },
        ..Default::default()
    })
    .unwrap();
    let request = RelocationRequest {
        config: None,
        data: folder(&fixture.base.join("d")),
    };

    let check = evaluate(
        &paths,
        &request,
        &Probes {
            config: None,
            data: Some(probe(&[])),
        },
        RootBytes::default(),
    );

    assert_eq!(
        blockers(&check, Root::Data),
        vec![DirBlocker::NotChangeable {
            source: DirSource::Environment {
                variable: "CLASH_NYANPASU_DATA_DIR".into()
            }
        }]
    );
}

#[test]
fn space_is_checked_per_volume_and_summed_on_a_shared_one() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let request = RelocationRequest {
        config: folder(&fixture.base.join("c")),
        data: folder(&fixture.base.join("d")),
    };
    let bytes = RootBytes {
        config: GIB,
        data: GIB,
    };
    let with = |config_volume: u64, data_volume: u64, available: u64| {
        let mut config = probe(&[]);
        config.volume = VolumeKey::Known(config_volume);
        config.available = available;
        let mut data = probe(&[]);
        data.volume = VolumeKey::Known(data_volume);
        data.available = available;
        evaluate(
            &paths,
            &request,
            &Probes {
                config: Some(config),
                data: Some(data),
            },
            bytes,
        )
    };

    // Each copy fits alone, but not both on one volume.
    let shared = with(1, 1, required_bytes(GIB) + 1);
    assert_eq!(shared.blockers, vec![RelocationBlocker::InsufficientSpace]);
    assert_eq!(shared.volumes.len(), 1);
    assert_eq!(shared.volumes[0].required, required_bytes(2 * GIB));

    let apart = with(1, 2, required_bytes(GIB) + 1);
    assert!(apart.is_allowed(), "{apart:#?}");
    assert_eq!(apart.volumes.len(), 2);
}

#[test]
fn restoring_the_default_config_dir_ignores_the_location_file_there() {
    let fixture = Fixture::new();
    let moved = fixture.base.join("moved-config");
    fixture.schedule(RelocationRequest {
        config: folder(&moved),
        data: None,
    });
    fixture.execute(false);
    let paths = fixture.launch();
    assert_eq!(paths.app_config_dir(), moved);
    assert_eq!(tree(&fixture.default_config()), vec![LOCATION_FILE]);

    let check = fixture.check(
        &paths,
        &RelocationRequest {
            config: Some(Target::Default),
            data: None,
        },
    );

    assert_eq!(check.dirs[0].to, fixture.default_config());
    assert_eq!(check.dirs[0].mode, Some(MoveMode::Move));
    assert!(check.is_allowed(), "{check:#?}");
}

// ----- execute -----

fn config_files() -> Vec<String> {
    [
        "application.yaml",
        "local/sync.yaml",
        "profiles.yaml",
        "profiles/a.yaml",
    ]
    .map(String::from)
    .to_vec()
}

fn data_files() -> Vec<String> {
    [
        "backups/manual-1/manifest.json",
        "jobs.redb",
        "logs/app.log",
        "storage.db",
    ]
    .map(String::from)
    .to_vec()
}

#[test]
fn moving_only_the_data_dir_copies_switches_and_deletes_the_original() {
    let fixture = Fixture::new();
    let target = fixture.base.join("E").join("NyanpasuData");
    fixture.schedule(RelocationRequest {
        config: None,
        data: folder(&target),
    });
    assert!(matches!(
        execute::pending(&fixture.launch()).unwrap(),
        Some(Pending::Relocation(_))
    ));

    let (outcome, events) = fixture.execute(false);

    assert_eq!(
        outcome,
        Outcome::Relocated {
            cleanup: CleanupOutcome {
                removed: 5,
                leftovers: vec![]
            }
        }
    );
    let paths = fixture.launch();
    assert_eq!(paths.app_data_dir(), target);
    assert_eq!(paths.app_config_dir(), fixture.default_config());
    assert_eq!(tree(&target), data_files());
    assert!(!fixture.default_data().exists());
    assert!(!fixture.default_config().join(INTENT_FILE).exists());
    assert!(execute::pending(&paths).unwrap().is_none());
    let steps: Vec<Step> = events
        .iter()
        .filter_map(|event| match event {
            Event::Step(step) => Some(*step),
            _ => None,
        })
        .collect();
    assert_eq!(
        steps,
        vec![
            Step::CheckSpace,
            Step::CopyData,
            Step::Verify,
            Step::Switch,
            Step::Cleanup
        ]
    );
}

#[test]
fn moving_only_the_config_dir_leaves_the_location_file_behind() {
    let fixture = Fixture::new();
    let target = fixture.base.join("D").join("config");
    fixture.schedule(RelocationRequest {
        config: folder(&target),
        data: None,
    });

    let (outcome, _) = fixture.execute(false);

    assert!(matches!(outcome, Outcome::Relocated { .. }), "{outcome:?}");
    let paths = fixture.launch();
    assert_eq!(paths.app_config_dir(), target);
    assert_eq!(paths.app_data_dir(), fixture.default_data());
    assert_eq!(tree(&target), config_files());
    assert_eq!(tree(&fixture.default_config()), vec![LOCATION_FILE]);
    assert!(!target.join(LEDGER_FILE).exists());
}

#[test]
fn moving_both_switches_them_in_one_commit() {
    let fixture = Fixture::new();
    let parent = fixture.base.join("P");
    fixture.schedule(RelocationRequest {
        config: folder(&parent.join("config")),
        data: folder(&parent.join("data")),
    });

    let (outcome, _) = fixture.execute(false);

    assert!(matches!(outcome, Outcome::Relocated { .. }), "{outcome:?}");
    let paths = fixture.launch();
    assert_eq!(paths.app_config_dir(), parent.join("config"));
    assert_eq!(paths.app_data_dir(), parent.join("data"));
    assert_eq!(tree(&parent.join("config")), config_files());
    assert_eq!(tree(&parent.join("data")), data_files());
    assert!(!fixture.default_data().exists());
    assert_eq!(
        location::read(paths.location_file()).unwrap(),
        Some(LocationFile {
            config: Some(parent.join("config")),
            data: Some(parent.join("data")),
        })
    );
}

#[test]
fn adopting_a_directory_switches_without_copying_or_deleting() {
    let fixture = Fixture::new();
    let existing = fixture.base.join("existing-data");
    write(&existing.join("storage.db"), "other store");
    fixture.schedule(RelocationRequest {
        config: None,
        data: folder(&existing),
    });

    let (outcome, events) = fixture.execute(false);

    assert_eq!(
        outcome,
        Outcome::Relocated {
            cleanup: CleanupOutcome::default()
        }
    );
    assert_eq!(fixture.launch().app_data_dir(), existing);
    assert_eq!(tree(&existing), vec!["storage.db"]);
    assert!(fixture.default_data().join("storage.db").exists());
    assert!(!events.contains(&Event::Step(Step::CopyData)));
}

#[test]
fn a_move_onto_the_same_directory_copies_and_deletes_nothing() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let data = fixture.default_data();
    // Not something a check schedules; the run must still never delete what it keeps.
    schedule(
        &paths,
        vec![DirMove {
            root: Root::Data,
            from: data.clone(),
            from_source: DirSource::Default,
            to: data.clone(),
            mode: MoveMode::Move,
            existing_ancestor: data.clone(),
        }],
    )
    .unwrap();

    let (outcome, events) = fixture.execute(false);

    assert_eq!(
        outcome,
        Outcome::Relocated {
            cleanup: CleanupOutcome::default()
        }
    );
    assert_eq!(fixture.launch().app_data_dir(), data);
    assert_eq!(
        tree(&data),
        [
            "backups/.manual-1.partial/x",
            "backups/manual-1/manifest.json",
            "clash.pid",
            "jobs.redb",
            "logs/app.log",
            "storage.db",
        ]
    );
    assert!(!events.contains(&Event::Step(Step::CopyData)));
}

#[test]
fn cancelling_leaves_both_directories_and_empty_targets_unchanged() {
    let fixture = Fixture::new();
    let parent = fixture.base.join("P");
    fixture.schedule(RelocationRequest {
        config: folder(&parent.join("config")),
        data: folder(&parent.join("data")),
    });

    let (outcome, _) = fixture.execute(true);

    assert_eq!(outcome, Outcome::Cancelled);
    let paths = fixture.launch();
    assert_eq!(paths.app_config_dir(), fixture.default_config());
    assert_eq!(paths.app_data_dir(), fixture.default_data());
    assert!(!parent.exists());
    assert!(
        intent::read_intent(paths.app_config_dir())
            .unwrap()
            .is_none()
    );
    assert!(!paths.location_file().exists());
}

#[test]
fn too_little_space_at_the_second_check_copies_nothing_and_records_the_failure() {
    let mut fixture = Fixture::new();
    let target = fixture.base.join("d");
    fixture.schedule(RelocationRequest {
        config: None,
        data: folder(&target),
    });
    fixture.volumes = FakeVolumes(required_bytes(0));

    let (outcome, _) = fixture.execute(false);

    assert!(
        matches!(
            &outcome,
            Outcome::Failed(RelocationFailure::InsufficientSpace { volume }) if volume.path == target
        ),
        "{outcome:?}"
    );
    let paths = fixture.launch();
    assert_eq!(paths.app_data_dir(), fixture.default_data());
    assert!(!target.exists());
    let intent = intent::read_intent(paths.app_config_dir())
        .unwrap()
        .unwrap();
    assert!(matches!(intent.state, IntentState::Failed { .. }));
    // A failed relocation is shown, not run again, until the user dismisses it.
    assert!(execute::pending(&paths).unwrap().is_none());
    dismiss(&paths).unwrap();
    assert!(
        intent::read_intent(paths.app_config_dir())
            .unwrap()
            .is_none()
    );
}

/// Puts part of a copy into the targets, as a run killed in the middle leaves it.
fn interrupt_during_copy(fixture: &Fixture, attempts: u32, ledger: bool) {
    let paths = fixture.launch();
    let mut intent = intent::read_intent(paths.app_config_dir())
        .unwrap()
        .unwrap();
    for dir_move in &intent.moves {
        match dir_move.root {
            Root::Config => write(&dir_move.to.join("profiles/a.yaml"), "a"),
            Root::Data => write(&dir_move.to.join("storage.db"), "store"),
        }
    }
    if ledger {
        let config = intent.committed_dir(Root::Config, paths.app_config_dir());
        write(&config.join(LEDGER_FILE), "{}");
    }
    intent.state = IntentState::Interrupted { attempts };
    intent::write_intent(paths.app_config_dir(), &intent).unwrap();
}

fn three_forms(fixture: &Fixture) -> [RelocationRequest; 3] {
    let parent = fixture.base.join("P");
    [
        RelocationRequest {
            config: folder(&parent.join("config")),
            data: None,
        },
        RelocationRequest {
            config: None,
            data: folder(&parent.join("data")),
        },
        RelocationRequest {
            config: folder(&parent.join("config")),
            data: folder(&parent.join("data")),
        },
    ]
}

#[test]
fn an_interrupted_copy_is_rolled_back_and_retried_once() {
    for index in 0..3 {
        for ledger in [false, true] {
            let fixture = Fixture::new();
            let request = three_forms(&fixture)[index].clone();
            fixture.schedule(request.clone());
            interrupt_during_copy(&fixture, 1, ledger);

            let (outcome, _) = fixture.execute(false);

            assert!(matches!(outcome, Outcome::Relocated { .. }), "{outcome:?}");
            let paths = fixture.launch();
            for root in request.roots() {
                let Some(Target::Folder(to)) = request.target(root) else {
                    unreachable!()
                };
                assert_eq!(paths.location(root).path, *to);
                let expected = match root {
                    Root::Config => config_files(),
                    Root::Data => data_files(),
                };
                assert_eq!(tree(to), expected, "{request:?}");
            }
        }
    }
}

#[test]
fn a_second_interruption_fails_with_both_directories_in_place() {
    for index in 0..3 {
        let fixture = Fixture::new();
        fixture.schedule(three_forms(&fixture)[index].clone());
        interrupt_during_copy(&fixture, 2, true);

        let (outcome, _) = fixture.execute(false);

        assert_eq!(outcome, Outcome::Failed(RelocationFailure::Interrupted));
        let paths = fixture.launch();
        assert_eq!(paths.app_config_dir(), fixture.default_config());
        assert_eq!(paths.app_data_dir(), fixture.default_data());
        assert!(!fixture.base.join("P").exists());
        assert_eq!(tree(&fixture.default_data()).len(), 6);
    }
}

#[test]
fn a_launch_after_the_commit_only_deletes_the_originals() {
    for index in 0..3 {
        let fixture = Fixture::new();
        let request = three_forms(&fixture)[index].clone();
        fixture.schedule(request.clone());
        // Commit without the steps after it, as a run killed right after the switch.
        let paths = fixture.launch();
        let intent = intent::read_intent(paths.app_config_dir())
            .unwrap()
            .unwrap();
        execute::run(
            &paths,
            &intent,
            fixture.ports(),
            &mut |_| {},
            &AtomicBool::new(false),
        )
        .unwrap();
        // Part of the deletion happened as well.
        let _ = std::fs::remove_file(fixture.default_data().join("jobs.redb"));
        let after = fixture.launch();
        assert!(matches!(
            execute::pending(&after).unwrap(),
            Some(Pending::Relocation(_) | Pending::Cleanup(_))
        ));

        let (outcome, events) = fixture.execute(false);

        assert!(matches!(outcome, Outcome::Relocated { .. }), "{outcome:?}");
        assert!(!events.contains(&Event::Step(Step::CopyConfig)));
        let paths = fixture.launch();
        for root in request.roots() {
            let section_source = match root {
                Root::Config => fixture.default_config(),
                Root::Data => fixture.default_data(),
            };
            let left = tree(&section_source);
            assert!(
                left.is_empty() || left == vec![LOCATION_FILE.to_owned()],
                "{root}: {left:?}"
            );
        }
        assert!(!paths.app_config_dir().join(LEDGER_FILE).exists());
        assert!(execute::pending(&paths).unwrap().is_none());
    }
}

#[test]
fn a_relocation_overtaken_by_another_change_is_stale() {
    let fixture = Fixture::new();
    fixture.schedule(RelocationRequest {
        config: None,
        data: folder(&fixture.base.join("d")),
    });
    let elsewhere = fixture.base.join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    location::write(
        &fixture.default_config().join(LOCATION_FILE),
        &LocationFile {
            config: None,
            data: Some(elsewhere.clone()),
        },
    )
    .unwrap();
    // The intent sits in the config dir, which did not move.
    let paths = fixture.launch();
    let intent = intent::read_intent(paths.app_config_dir())
        .unwrap()
        .unwrap();
    assert_eq!(execute::stage(&intent, &paths), Stage::Stale);

    let (outcome, _) = fixture.execute(false);

    assert_eq!(outcome, Outcome::Failed(RelocationFailure::Stale));
    assert_eq!(fixture.launch().app_data_dir(), elsewhere);
}

#[test]
fn a_locked_original_stays_listed_and_waits_for_a_retry() {
    let fixture = Fixture::new();
    let target = fixture.base.join("d");
    fixture.schedule(RelocationRequest {
        config: None,
        data: folder(&target),
    });
    let paths = fixture.launch();
    let intent = intent::read_intent(paths.app_config_dir())
        .unwrap()
        .unwrap();
    execute::run(
        &paths,
        &intent,
        fixture.ports(),
        &mut |_| {},
        &AtomicBool::new(false),
    )
    .unwrap();
    // An entry that is no longer inside its source is refused like a locked one.
    let ledger_path = fixture.default_config().join(LEDGER_FILE);
    let mut ledger = cleanup::read_ledger(&fixture.default_config())
        .unwrap()
        .unwrap();
    ledger.sections[0].entries.push("../outside".into());
    cleanup::write_ledger(&fixture.default_config(), &ledger).unwrap();

    let (outcome, _) = fixture.execute(false);

    let Outcome::Relocated { cleanup } = outcome else {
        panic!("{outcome:?}")
    };
    assert_eq!(
        cleanup.leftovers,
        vec![fixture.default_data().join("../outside")]
    );
    let after = fixture.launch();
    assert!(ledger_path.exists());
    assert!(
        execute::pending(&after).unwrap().is_none(),
        "a retry waits for the user"
    );
    assert_eq!(retry_cleanup(&after).unwrap().leftovers.len(), 1);
    dismiss_cleanup(&after).unwrap();
    assert!(!ledger_path.exists());
}

// ----- plan -----

#[test]
fn the_plan_leaves_derived_files_bookkeeping_and_a_nested_root_behind() {
    let fixture = Fixture::new();
    let config = fixture.base.join("c");
    let data = config.join("nested-data");
    fixture.populate_config(&config);
    fixture.populate_data(&data);
    write(&config.join(INTENT_FILE), "{}");
    write(&config.join(LEDGER_FILE), "{}");
    let dir_move = DirMove {
        root: Root::Config,
        from: config.clone(),
        from_source: DirSource::Default,
        to: fixture.base.join("to"),
        mode: MoveMode::Move,
        existing_ancestor: fixture.base.clone(),
    };
    let exclusions = plan::Exclusions::new(Root::Config, &data, &config.join(LOCATION_FILE));
    write(&config.join(LOCATION_FILE), "version: 1");

    let copy = plan::plan(&dir_move, &exclusions).unwrap();
    assert_eq!(planned_files(&copy), config_files());

    let cleanup = plan::cleanup_entries(&config, &exclusions).unwrap();
    let cleanup: Vec<String> = cleanup
        .iter()
        .map(|entry| entry.as_str().replace('\\', "/"))
        .collect();
    assert_eq!(
        cleanup,
        [
            "application.yaml",
            "local",
            "profiles",
            "profiles.yaml",
            "runtime"
        ]
    );

    let data_move = DirMove {
        root: Root::Data,
        from: data.clone(),
        ..dir_move
    };
    let data_exclusions = plan::Exclusions::new(Root::Data, &config, &config.join(LOCATION_FILE));
    let data_plan = plan::plan(&data_move, &data_exclusions).unwrap();
    assert_eq!(planned_files(&data_plan), data_files());
}

fn planned_files(plan: &plan::CopyPlan) -> Vec<String> {
    let mut files: Vec<String> = plan
        .files
        .iter()
        .map(|file| file.relative.as_str().replace('\\', "/"))
        .collect();
    files.sort();
    files
}

#[test]
fn a_directory_above_a_nested_root_is_cleaned_entry_by_entry() {
    let fixture = Fixture::new();
    let config = fixture.base.join("c");
    let data = config.join("a").join("data");
    write(&config.join("a/keep-me-not.txt"), "x");
    write(&data.join("storage.db"), "x");
    let exclusions = plan::Exclusions::new(Root::Config, &data, &fixture.base.join("none"));

    let entries = plan::cleanup_entries(&config, &exclusions).unwrap();

    assert_eq!(
        entries,
        vec![Utf8PathBuf::from("a").join("keep-me-not.txt")]
    );
}

#[cfg(unix)]
#[test]
fn links_are_neither_copied_nor_deleted() {
    let fixture = Fixture::new();
    let outside = fixture.base.join("outside");
    write(&outside.join("secret"), "x");
    std::os::unix::fs::symlink(&outside, fixture.default_data().join("link")).unwrap();
    let target = fixture.base.join("d");
    fixture.schedule(RelocationRequest {
        config: None,
        data: folder(&target),
    });

    fixture.execute(false);

    assert!(!target.join("link").exists());
    assert!(fixture.default_data().join("link").exists());
    assert!(outside.join("secret").exists());
}

// ----- commit -----

#[test]
fn the_committed_location_file_follows_the_field_rules() {
    let fixture = Fixture::new();
    let paths = fixture.launch();
    let elsewhere = fixture.base.join("x");
    let to_move = |root: Root, to: Utf8PathBuf| DirMove {
        root,
        from: paths.location(root).path.clone(),
        from_source: DirSource::Default,
        to,
        mode: MoveMode::Move,
        existing_ancestor: fixture.base.clone(),
    };
    let intent_of = |moves| RelocationIntent::new(moves);
    let file = |config: Option<&Utf8Path>, data: Option<&Utf8Path>| LocationFile {
        config: config.map(Utf8Path::to_owned),
        data: data.map(Utf8Path::to_owned),
    };
    let legacy = fixture.base.join("legacy");
    let kept_data = fixture.base.join("kept-data");
    let cases = [
        // A move elsewhere is written; a move to the default is not.
        (
            intent_of(vec![to_move(Root::Data, elsewhere.clone())]),
            file(None, None),
            None,
            file(None, Some(&elsewhere)),
        ),
        (
            intent_of(vec![to_move(Root::Data, fixture.default_data())]),
            file(None, Some(&kept_data)),
            None,
            file(None, None),
        ),
        // A directory that stays keeps its field.
        (
            intent_of(vec![to_move(Root::Config, elsewhere.clone())]),
            file(None, Some(&kept_data)),
            None,
            file(Some(&elsewhere), Some(&kept_data)),
        ),
        // The registry's value is taken over when the config dir stays...
        (
            intent_of(vec![to_move(Root::Data, elsewhere.clone())]),
            file(None, None),
            Some(legacy.as_path()),
            file(Some(&legacy), Some(&elsewhere)),
        ),
        // ...and a config dir restored to the default is written while the registry is set.
        (
            intent_of(vec![to_move(Root::Config, fixture.default_config())]),
            file(None, None),
            Some(legacy.as_path()),
            file(Some(&fixture.default_config()), None),
        ),
    ];
    for (intent, current, legacy, expected) in cases {
        assert_eq!(
            committed_location_file(&paths, &intent, &current, legacy),
            expected,
            "{:?}",
            intent.moves
        );
    }
}

#[test]
fn a_legacy_registry_dir_is_taken_over_and_cleared_on_restore() {
    let fixture = Fixture::new();
    let legacy = fixture.base.join("legacy-config");
    fixture.populate_config(&legacy);
    *fixture.registry.0.borrow_mut() = Some(legacy.clone());
    let paths = fixture.launch();
    assert_eq!(paths.config_location().source, DirSource::LegacyRegistry);
    // The default holds other files from before the registry was set.
    std::fs::remove_dir_all(fixture.default_config()).unwrap();

    fixture.schedule(RelocationRequest {
        config: Some(Target::Default),
        data: None,
    });
    let (outcome, _) = fixture.execute(false);

    assert!(matches!(outcome, Outcome::Relocated { .. }), "{outcome:?}");
    assert_eq!(fixture.registry.read(), None);
    let paths = fixture.launch();
    assert_eq!(paths.app_config_dir(), fixture.default_config());
    assert_eq!(paths.config_location().source, DirSource::Default);
    assert!(!paths.location_file().exists());
    assert!(!legacy.exists());
}

#[test]
fn pending_steps_follow_the_form() {
    let fixture = Fixture::new();
    let [config_only, data_only, both] = three_forms(&fixture);
    let steps = |request: RelocationRequest| {
        let paths = fixture.launch();
        let check = fixture.check(&paths, &request);
        Pending::Relocation(RelocationIntent::new(check.moves().unwrap())).steps()
    };

    assert_eq!(
        steps(config_only),
        vec![
            Step::CheckSpace,
            Step::CopyConfig,
            Step::Verify,
            Step::Switch,
            Step::Cleanup
        ]
    );
    assert!(!steps(data_only).contains(&Step::CopyConfig));
    assert_eq!(steps(both).len(), 6);
}
