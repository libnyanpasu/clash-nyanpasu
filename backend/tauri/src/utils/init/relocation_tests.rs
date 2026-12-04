use std::{cell::RefCell, rc::Rc};

use super::*;

const FIXTURE_ENV: &str = "NYANPASU_RELOCATION_PROCESS_TEST";
const RESULT_ENV: &str = "NYANPASU_RELOCATION_PROCESS_RESULT";
const FIXTURE_TEST: &str = "utils::init::relocation::tests::relocation_process_fixture";

/// Stands in for `relocate-storage` when the test binary runs itself.
#[test]
fn relocation_process_fixture() {
    let Ok(case) = std::env::var(FIXTURE_ENV) else {
        return;
    };
    eprintln!("relocation fixture {case}");
    match case.as_str() {
        "relocated" => {
            let path = std::env::var_os(RESULT_ENV).unwrap();
            std::fs::write(path, br#""relocated""#).unwrap();
        }
        "crashed" => std::process::exit(3),
        other => panic!("unknown case {other}"),
    }
}

fn run_fixture(case: &str) -> (Relocation, String) {
    let dir = tempfile::tempdir().unwrap();
    let result_path = dir.path().join("result.json");
    let log_path = dir.path().join("relocation.log");
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", FIXTURE_TEST, "--nocapture", "--test-threads=1"])
        .env(FIXTURE_ENV, case)
        .env(RESULT_ENV, &result_path);
    let relocation =
        run_relocation_command(command, File::create(&log_path).unwrap(), &result_path).unwrap();
    (relocation, std::fs::read_to_string(log_path).unwrap())
}

#[test]
fn the_child_result_is_read_and_its_output_logged() {
    let (relocation, log) = run_fixture("relocated");
    assert_eq!(relocation, Relocation::Finished(ChildResult::Relocated));
    assert!(log.contains("relocation fixture relocated"), "{log}");
}

#[test]
fn a_child_without_a_result_reports_its_exit_status() {
    let (relocation, log) = run_fixture("crashed");
    let Relocation::NoResult(status) = relocation else {
        panic!("expected no result: {relocation:?}");
    };
    assert_eq!(status.code(), Some(3));
    assert!(log.contains("relocation fixture crashed"), "{log}");
}

#[test]
fn nothing_pending_runs_no_child() {
    let dir = tempfile::tempdir().unwrap();
    let base = camino::Utf8Path::from_path(dir.path()).unwrap();
    let paths = PathResolver::with_base_dirs(base.join("config"), base.join("data"));
    paths.create_base_dirs().unwrap();
    assert_eq!(
        run_pending_relocation(&paths).unwrap(),
        Relocation::NotPending
    );
}

/// An instance that records when it is released.
#[derive(Debug, PartialEq, Eq)]
struct Instance {
    name: &'static str,
    events: Rc<RefCell<Vec<String>>>,
}

impl Drop for Instance {
    fn drop(&mut self) {
        self.events
            .borrow_mut()
            .push(format!("release {}", self.name));
    }
}

fn instance(name: &'static str, events: &Rc<RefCell<Vec<String>>>) -> Instance {
    Instance {
        name,
        events: events.clone(),
    }
}

#[test]
fn an_unchanged_config_dir_keeps_its_instance_without_claiming() {
    let events = Rc::default();
    let resume = hand_over(
        Some(instance("old", &events)),
        Utf8Path::new("config"),
        Utf8Path::new("config"),
        || panic!("the config dir did not move"),
        |_, _| panic!("nothing to take over"),
    );
    let Resume::Continue(Some(held)) = &resume else {
        panic!("expected to keep the instance: {resume:?}");
    };
    assert_eq!(held.name, "old");
    assert!(events.borrow().is_empty());
}

#[test]
fn a_moved_config_dir_is_claimed_before_the_old_one_is_released() {
    let events: Rc<RefCell<Vec<String>>> = Rc::default();
    let resume = hand_over(
        Some(instance("old", &events)),
        Utf8Path::new("old"),
        Utf8Path::new("new"),
        || {
            events.borrow_mut().push("claim new".to_owned());
            Claimed::Primary(instance("new", &events))
        },
        |new, old| {
            events
                .borrow_mut()
                .push(format!("{} takes over {}", new.name, old.name));
        },
    );
    let Resume::Continue(Some(held)) = &resume else {
        panic!("expected the new instance: {resume:?}");
    };
    assert_eq!(held.name, "new");
    assert_eq!(
        *events.borrow(),
        ["claim new", "new takes over old", "release old"]
    );
}

#[test]
fn a_new_config_dir_in_use_hands_the_launch_off_and_a_failed_claim_goes_on_unprotected() {
    let events: Rc<RefCell<Vec<String>>> = Rc::default();
    let resume = hand_over(
        Some(instance("old", &events)),
        Utf8Path::new("old"),
        Utf8Path::new("new"),
        || Claimed::HandedOff,
        |_, _| panic!("no new instance"),
    );
    assert_eq!(resume, Resume::HandedOff);
    assert_eq!(*events.borrow(), ["release old"]);

    let resume = hand_over(
        Some(instance("old", &events)),
        Utf8Path::new("old"),
        Utf8Path::new("new"),
        || Claimed::Unchecked,
        |_, _| panic!("no new instance"),
    );
    assert_eq!(resume, Resume::Continue(None));

    let resume = hand_over(
        Some(instance("old", &events)),
        Utf8Path::new("old"),
        Utf8Path::new("new"),
        || Claimed::Failed,
        |_, _| panic!("no new instance"),
    );
    assert_eq!(resume, Resume::Failed);
}
