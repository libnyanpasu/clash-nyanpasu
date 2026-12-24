//! Presentation of a storage relocation in progress; the host runs the relocation.
//!
//! The window only renders what the host reports. It owns no file operation and
//! decides nothing: it shows the planned steps, byte progress and the current
//! file, forwards a cancel request while cancelling is still possible, and on a
//! failure shows the result the host reports.
use std::{
    cell::Cell,
    path::PathBuf,
    rc::Rc,
    sync::{
        Arc,
        mpsc::{Receiver, Sender},
    },
};

use nyanpasu_material::{WindowTheme, apply_theme};
use slint::{CloseRequestResponse, ComponentHandle as _, ModelRc, VecModel};
use snafu::ResultExt as _;

use crate::{
    CreateWindowSnafu, ReporterError, RunEventLoopSnafu, SelectBackendSnafu, platform, ui,
};

/// A directory the relocation moves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelocationRoot {
    Config,
    Data,
}

/// One step the host runs, in the order the host lists them in [`RelocationPlan::steps`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelocationStep {
    CheckSpace,
    CopyConfig,
    CopyData,
    Verify,
    /// The commit point. From here on the relocation cannot be cancelled.
    Switch,
    /// Removes the files left at the old location, after the switch.
    Cleanup,
}

impl RelocationStep {
    /// Whether the host may still roll back once this step has started.
    fn can_cancel(self) -> bool {
        !matches!(self, Self::Switch | Self::Cleanup)
    }
}

/// One directory's move, shown as "from → to".
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelocationMove {
    pub root: RelocationRoot,
    pub from: PathBuf,
    pub to: PathBuf,
}

/// What the window shows before the first event: the moves and the steps the host will run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelocationPlan {
    /// One or two moves, at most one per root.
    pub moves: Vec<RelocationMove>,
    /// The steps in the order they run. A directory the host adopts in place has no copy
    /// step; a resumed cleanup lists only [`RelocationStep::Cleanup`].
    pub steps: Vec<RelocationStep>,
    /// The log "View log" opens on failure; without one the button is hidden.
    pub log: Option<PathBuf>,
}

/// An update from the host's worker thread.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelocationProgress {
    /// A step of [`RelocationPlan::steps`] started; every earlier step is done.
    Step(RelocationStep),
    /// Bytes processed by the running step out of its total.
    Bytes { done: u64, total: u64 },
    /// The file the running step is working on, relative to its directory.
    File(String),
    /// Every step finished: the window closes.
    Finished,
    /// The relocation stopped. `reason` says why; `cleanup` says what the host undid.
    Failed { reason: String, cleanup: String },
}

/// Localized strings supplied by the host, independently of the OS language.
#[derive(Debug, Clone)]
pub struct RelocationText {
    /// The language tag of the text, which chooses the form of Han characters.
    pub language: String,
    pub heading_config: String,
    pub heading_data: String,
    pub heading_both: String,
    pub config: String,
    pub data: String,
    pub check_space: String,
    pub copy_config: String,
    pub copy_data: String,
    pub verify: String,
    pub switch: String,
    pub cleanup: String,
    pub cancel: String,
    pub cancelling: String,
    /// Shown once cancelling is no longer possible, saying the window must stay open.
    pub no_cancel: String,
    /// The failure result, first: the storage location did not change.
    pub failed_heading: String,
    pub reason: String,
    pub cleanup_done: String,
    /// The reason shown when the host's worker ends without a result.
    pub interrupted: String,
    pub view_log: String,
    pub continue_startup: String,
    pub open_failed: String,
}

impl RelocationText {
    fn step(&self, step: RelocationStep) -> &str {
        match step {
            RelocationStep::CheckSpace => &self.check_space,
            RelocationStep::CopyConfig => &self.copy_config,
            RelocationStep::CopyData => &self.copy_data,
            RelocationStep::Verify => &self.verify,
            RelocationStep::Switch => &self.switch,
            RelocationStep::Cleanup => &self.cleanup,
        }
    }

    fn root(&self, root: RelocationRoot) -> &str {
        match root {
            RelocationRoot::Config => &self.config,
            RelocationRoot::Data => &self.data,
        }
    }

    fn heading(&self, moves: &[RelocationMove]) -> &str {
        let has = |root| moves.iter().any(|value| value.root == root);
        match (has(RelocationRoot::Config), has(RelocationRoot::Data)) {
            (true, true) => &self.heading_both,
            (true, false) => &self.heading_config,
            _ => &self.heading_data,
        }
    }
}

/// Shows the progress until the host reports [`RelocationProgress::Finished`] or, after a
/// failure, until the user continues. Call once per process on its main thread; the host's
/// worker sends `events` from another thread.
///
/// Cancel, or closing the window before [`RelocationStep::Switch`], sends one `()` on
/// `cancel`; the host then rolls back and reports [`RelocationProgress::Failed`]. From the
/// switch on the window refuses to close. Events after `Finished` or `Failed` are ignored;
/// a disconnected `events` before either is shown as a failure with the interrupted text.
///
/// # Errors
/// Returns backend, window construction or event loop failures to the host fallback.
pub fn show_relocation(
    text: RelocationText,
    plan: RelocationPlan,
    events: Receiver<RelocationProgress>,
    cancel: Sender<()>,
) -> Result<(), ReporterError> {
    let opening = Rc::new(Cell::new(None::<slint::Weak<ui::RelocationWindow>>));
    platform::select_backend({
        let opening = opening.clone();
        move |event_loop| {
            if let Some(window) = opening.take().and_then(|weak| weak.upgrade()) {
                nyanpasu_slint::centre(
                    window.window(),
                    slint::LogicalSize::new(
                        window.get_opening_width(),
                        window.get_opening_height(),
                    ),
                    event_loop,
                );
            }
        }
    })
    .context(SelectBackendSnafu)?;
    platform::configure_fonts(&text.language);
    let window = ui::RelocationWindow::new().context(CreateWindowSnafu)?;
    opening.set(Some(window.as_weak()));
    fill_window(&window, &text, &plan);
    bind_actions(
        &window,
        &text,
        plan.log.clone(),
        move || {
            let _ = cancel.send(());
        },
        |path| open::that(path).is_ok(),
        || {
            let _ = slint::quit_event_loop();
        },
    );

    let weak = window.as_weak();
    // Shared with every forwarded event instead of copied into each.
    let (text, steps): (Arc<RelocationText>, Arc<[RelocationStep]>) =
        (Arc::new(text), plan.steps.into());
    // Forwards the worker's events to the UI thread, where they are applied in order.
    std::thread::Builder::new()
        .name("relocation-progress".into())
        .spawn(move || {
            let mut ended = false;
            while let Ok(event) = events.recv() {
                ended = matches!(
                    event,
                    RelocationProgress::Finished | RelocationProgress::Failed { .. }
                );
                let (weak, text, steps) = (weak.clone(), text.clone(), steps.clone());
                let delivered = slint::invoke_from_event_loop(move || {
                    if let Some(window) = weak.upgrade()
                        && apply_event(&window, &text, &steps, event) == Applied::Close
                    {
                        let _ = slint::quit_event_loop();
                    }
                });
                if delivered.is_err() || ended {
                    return;
                }
            }
            if !ended {
                let _ = slint::invoke_from_event_loop(move || {
                    if let Some(window) = weak.upgrade() {
                        let interrupted = RelocationProgress::Failed {
                            reason: text.interrupted.clone(),
                            cleanup: String::new(),
                        };
                        apply_event(&window, &text, &steps, interrupted);
                    }
                });
            }
        })
        .expect("spawning a thread only fails when the OS is out of resources");
    window.run().context(RunEventLoopSnafu)
}

/// A path as the platform writes it: a forward slash from a variable or a file shows as a
/// backslash on Windows.
fn native(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\")
    } else {
        path.to_owned()
    }
}

pub(crate) fn fill_window(
    window: &ui::RelocationWindow,
    text: &RelocationText,
    plan: &RelocationPlan,
) {
    apply_theme!(window, ui, &WindowTheme::default());
    window.set_heading(text.heading(&plan.moves).into());
    let rows: Vec<_> = plan
        .moves
        .iter()
        .map(|value| ui::RelocationRow {
            label: text.root(value.root).into(),
            source: native(&value.from.to_string_lossy()).into(),
            target: native(&value.to.to_string_lossy()).into(),
        })
        .collect();
    window.set_rows(ModelRc::new(VecModel::from(rows)));
    let steps: Vec<_> = plan
        .steps
        .iter()
        .map(|step| ui::RelocationStepRow {
            label: text.step(*step).into(),
            state: ui::StepState::Waiting,
        })
        .collect();
    window.set_steps(ModelRc::new(VecModel::from(steps)));
    window.set_monospace_font(nyanpasu_slint::monospace_font().into());
    window.set_progress(-1.);
    window.set_progress_label("".into());
    window.set_current_file("".into());
    window.set_can_cancel(plan.steps.first().is_none_or(|step| step.can_cancel()));
    window.set_cancelling(false);
    window.set_failed(false);
    window.set_has_log(plan.log.is_some());
    window.set_cancel_label(text.cancel.as_str().into());
    window.set_cancelling_label(text.cancelling.as_str().into());
    window.set_no_cancel_note(text.no_cancel.as_str().into());
    window.set_failed_heading(text.failed_heading.as_str().into());
    window.set_reason_label(text.reason.as_str().into());
    window.set_cleanup_label(text.cleanup_done.as_str().into());
    window.set_view_log_label(text.view_log.as_str().into());
    window.set_continue_label(text.continue_startup.as_str().into());
}

/// Wires the buttons and the window's close request. Closing is a cancel before the
/// switch, refused from the switch on, and continues startup after a failure.
pub(crate) fn bind_actions(
    window: &ui::RelocationWindow,
    text: &RelocationText,
    log: Option<PathBuf>,
    cancel: impl Fn() + 'static,
    open: impl Fn(&std::path::Path) -> bool + 'static,
    finish: impl Fn() + 'static,
) {
    let cancel = Rc::new(cancel);
    let finish = Rc::new(finish);
    let request_cancel = {
        let weak = window.as_weak();
        let cancel = cancel.clone();
        move || {
            if let Some(window) = weak.upgrade()
                && window.get_can_cancel()
                && !window.get_cancelling()
                && !window.get_failed()
            {
                window.set_cancelling(true);
                cancel();
            }
        }
    };
    window.on_cancel(request_cancel.clone());
    let weak = window.as_weak();
    let finish_ = finish.clone();
    window.window().on_close_requested(move || {
        if let Some(window) = weak.upgrade()
            && window.get_failed()
        {
            finish_();
            return CloseRequestResponse::HideWindow;
        }
        request_cancel();
        CloseRequestResponse::KeepWindowShown
    });
    window.on_continue_startup(move || finish());
    let weak = window.as_weak();
    let open_failed = text.open_failed.clone();
    window.on_view_log(move || {
        if let Some(path) = &log
            && let Some(window) = weak.upgrade()
        {
            let opened = open(path);
            window.set_status(if opened { "" } else { open_failed.as_str() }.into());
        }
    });
}

/// What the event loop does after an event.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Applied {
    Stay,
    Close,
}

pub(crate) fn apply_event(
    window: &ui::RelocationWindow,
    text: &RelocationText,
    steps: &[RelocationStep],
    event: RelocationProgress,
) -> Applied {
    if window.get_failed() {
        return Applied::Stay;
    }
    match event {
        RelocationProgress::Step(step) => {
            let running = steps.iter().position(|value| *value == step);
            let rows: Vec<_> = steps
                .iter()
                .enumerate()
                .map(|(index, value)| ui::RelocationStepRow {
                    label: text.step(*value).into(),
                    state: match running {
                        Some(running) if index < running => ui::StepState::Done,
                        Some(running) if index == running => ui::StepState::Running,
                        _ => ui::StepState::Waiting,
                    },
                })
                .collect();
            window.set_steps(ModelRc::new(VecModel::from(rows)));
            window.set_progress(-1.);
            window.set_progress_label("".into());
            window.set_current_file("".into());
            if !step.can_cancel() {
                window.set_can_cancel(false);
            }
        }
        RelocationProgress::Bytes { done, total } => {
            if total > 0 {
                window.set_progress((done.min(total) as f64 / total as f64) as f32);
            }
            window.set_progress_label(
                format!(
                    "{} / {}",
                    nyanpasu_diagnose::report::format_bytes(done),
                    nyanpasu_diagnose::report::format_bytes(total)
                )
                .into(),
            );
        }
        RelocationProgress::File(file) => window.set_current_file(native(&file).into()),
        RelocationProgress::Finished => return Applied::Close,
        RelocationProgress::Failed { reason, cleanup } => {
            window.set_failed(true);
            window.set_cancelling(false);
            window.set_reason(reason.into());
            window.set_cleanup(cleanup.into());
        }
    }
    Applied::Stay
}
