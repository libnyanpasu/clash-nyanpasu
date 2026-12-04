use std::cell::RefCell;

use camino::Utf8PathBuf;
use nyanpasu_migration::relocation::{DirMove, MoveMode, VolumeSpace};
use nyanpasu_paths::DirSource;

use super::*;

struct Fixture {
    _base: tempfile::TempDir,
    base: Utf8PathBuf,
    paths: PathResolver,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = Utf8PathBuf::from_path_buf(dir.path().to_owned()).unwrap();
        let paths = PathResolver::with_base_dirs(base.join("config"), base.join("data"));
        paths.create_base_dirs().unwrap();
        Self {
            _base: dir,
            base,
            paths,
        }
    }

    fn schedule(&self, roots: &[Root]) {
        let moves = roots
            .iter()
            .map(|root| DirMove {
                root: *root,
                from: self.paths.location(*root).path.clone(),
                from_source: DirSource::Default,
                to: self.base.join("moved").join(root.to_string()),
                mode: MoveMode::Move,
                existing_ancestor: self.base.clone(),
            })
            .collect();
        relocation::schedule(&self.paths, moves).unwrap();
    }
}

/// What the fake window received: the plan, then every event until the worker was done.
type Shown = RefCell<Option<(RelocationPlan, Vec<RelocationProgress>)>>;

/// A window that collects every event until the worker is done.
fn record_window(
    shown: &Shown,
) -> impl FnOnce(
    RelocationText,
    RelocationPlan,
    mpsc::Receiver<RelocationProgress>,
    mpsc::Sender<()>,
) -> Result<(), ReporterError>
+ '_ {
    move |_text, plan, events, _cancel| {
        *shown.borrow_mut() = Some((plan, events.iter().collect()));
        Ok(())
    }
}

/// A window that asks to cancel at once, then waits for the worker's answer like the real
/// one.
fn cancel_window(
    shown: &Shown,
) -> impl FnOnce(
    RelocationText,
    RelocationPlan,
    mpsc::Receiver<RelocationProgress>,
    mpsc::Sender<()>,
) -> Result<(), ReporterError>
+ '_ {
    move |_text, plan, events, cancel| {
        cancel.send(()).unwrap();
        *shown.borrow_mut() = Some((plan, events.iter().collect()));
        Ok(())
    }
}

fn shown(shown: Shown) -> (RelocationPlan, Vec<RelocationProgress>) {
    shown.into_inner().expect("the window was shown")
}

#[test]
fn nothing_pending_runs_nothing_and_opens_no_window() {
    let fixture = Fixture::new();
    let window = Shown::default();
    let result = run(&fixture.paths, None, record_window(&window), |_, _| {
        panic!("nothing is pending")
    });
    assert_eq!(result, ChildResult::Nothing);
    assert!(window.into_inner().is_none());
}

#[test]
fn the_window_lists_each_form_with_its_steps_and_closes_after_success() {
    let forms: [(&[Root], &[RelocationStep]); 3] = [
        (
            &[Root::Config],
            &[
                RelocationStep::CheckSpace,
                RelocationStep::CopyConfig,
                RelocationStep::Verify,
                RelocationStep::Switch,
                RelocationStep::Cleanup,
            ],
        ),
        (
            &[Root::Data],
            &[
                RelocationStep::CheckSpace,
                RelocationStep::CopyData,
                RelocationStep::Verify,
                RelocationStep::Switch,
                RelocationStep::Cleanup,
            ],
        ),
        (
            &[Root::Config, Root::Data],
            &[
                RelocationStep::CheckSpace,
                RelocationStep::CopyConfig,
                RelocationStep::CopyData,
                RelocationStep::Verify,
                RelocationStep::Switch,
                RelocationStep::Cleanup,
            ],
        ),
    ];
    for (roots, steps) in forms {
        let fixture = Fixture::new();
        fixture.schedule(roots);
        let from = fixture.paths.location(roots[0]).path.clone();
        let log = PathBuf::from("relocation.log");
        let window = Shown::default();

        let result = run(
            &fixture.paths,
            Some(log.clone()),
            record_window(&window),
            |_, progress| {
                progress(Event::Step(Step::CheckSpace));
                progress(Event::Bytes {
                    copied: 1,
                    total: 2,
                });
                progress(Event::File(from.join("profiles").join("a.yaml")));
                Ok(Outcome::Relocated {
                    cleanup: Default::default(),
                })
            },
        );

        assert_eq!(result, ChildResult::Relocated);
        let (plan, events) = shown(window);
        assert_eq!(plan.steps, steps);
        assert_eq!(plan.log, Some(log));
        let roots_shown: Vec<RelocationRoot> = plan.moves.iter().map(|m| m.root).collect();
        let roots_expected: Vec<RelocationRoot> = roots.iter().map(|r| window_root(*r)).collect();
        assert_eq!(roots_shown, roots_expected);
        assert_eq!(
            events,
            [
                RelocationProgress::Step(RelocationStep::CheckSpace),
                RelocationProgress::Bytes { done: 1, total: 2 },
                RelocationProgress::File(
                    Path::new("profiles").join("a.yaml").display().to_string()
                ),
                RelocationProgress::Finished,
            ]
        );
    }
}

#[test]
fn a_cancel_from_the_window_reaches_the_run_and_closes_the_window() {
    let fixture = Fixture::new();
    fixture.schedule(&[Root::Data]);

    let window = Shown::default();
    let result = run(&fixture.paths, None, cancel_window(&window), |cancel, _| {
        while !cancel.load(Ordering::Relaxed) {
            std::thread::yield_now();
        }
        Ok(Outcome::Cancelled)
    });

    assert_eq!(result, ChildResult::Cancelled);
    assert_eq!(shown(window).1, [RelocationProgress::Finished]);
}

#[test]
fn a_failure_is_shown_with_its_reason_and_what_was_undone() {
    let fixture = Fixture::new();
    fixture.schedule(&[Root::Data]);
    let target = fixture.base.join("moved");
    let window = Shown::default();

    let result = run(&fixture.paths, None, record_window(&window), |_, _| {
        Ok(Outcome::Failed(RelocationFailure::InsufficientSpace {
            volume: VolumeSpace {
                path: target.clone(),
                copied: 10,
                required: 2048,
                available: 1024,
            },
        }))
    });

    assert_eq!(result, ChildResult::Failed);
    let (_, events) = shown(window);
    let Some(RelocationProgress::Failed { reason, cleanup }) = events.last() else {
        panic!("expected a failure: {events:?}");
    };
    assert!(reason.contains(target.as_str()), "{reason}");
    assert!(
        reason.contains("2 KiB") && reason.contains("1 KiB"),
        "{reason}"
    );
    assert!(!cleanup.is_empty());
}

#[test]
fn a_window_that_closes_at_once_leaves_the_run_going() {
    /// Like a window that could not open: it drops both channels without a word.
    fn no_window(
        _: RelocationText,
        _: RelocationPlan,
        _: mpsc::Receiver<RelocationProgress>,
        _: mpsc::Sender<()>,
    ) -> Result<(), ReporterError> {
        Ok(())
    }
    let fixture = Fixture::new();
    fixture.schedule(&[Root::Data]);

    let result = run(&fixture.paths, None, no_window, |cancel, progress| {
        progress(Event::Step(Step::Switch));
        assert!(!cancel.load(Ordering::Relaxed));
        Ok(Outcome::Relocated {
            cleanup: Default::default(),
        })
    });

    assert_eq!(result, ChildResult::Relocated);
}

#[test]
fn the_result_round_trips_through_its_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("result.json");
    for result in [
        ChildResult::Nothing,
        ChildResult::Relocated,
        ChildResult::Cancelled,
        ChildResult::Failed,
    ] {
        result.write(&path).unwrap();
        assert_eq!(ChildResult::read(&path), Some(result));
    }
    assert_eq!(ChildResult::read(&dir.path().join("missing.json")), None);
}
