//! Shares the reporter's headless platform and UI thread.
use std::{
    cell::{Cell, RefCell},
    path::PathBuf,
    rc::Rc,
    time::Duration,
};

use slint::{ComponentHandle as _, Model as _, PhysicalSize, platform::WindowEvent};

use crate::{
    RelocationMove, RelocationPlan, RelocationProgress, RelocationRoot, RelocationStep,
    RelocationText,
    relocation::{self, Applied},
    ui,
};

/// The host owns the translations; these stand in for its English and Chinese strings.
fn text(locale: &str) -> RelocationText {
    let pick = |en: &str, zh: &str| if locale == "en" { en } else { zh }.to_owned();
    RelocationText {
        language: locale.into(),
        heading_config: pick("Moving the config directory", "正在移动配置目录"),
        heading_data: pick("Moving the data directory", "正在移动数据目录"),
        heading_both: pick(
            "Moving the config and data directories",
            "正在移动配置和数据目录",
        ),
        config: pick("Config", "配置"),
        data: pick("Data", "数据"),
        check_space: pick("Check free space", "检查空间"),
        copy_config: pick("Copy the config files", "复制配置"),
        copy_data: pick("Copy the data files", "复制数据"),
        verify: pick("Verify the copies", "校验"),
        switch: pick("Switch to the new location", "切换"),
        cleanup: pick("Clean up the old location", "清理原位置"),
        cancel: pick("Cancel", "取消"),
        cancelling: pick("Cancelling…", "正在取消…"),
        no_cancel: pick(
            "This step can't be cancelled. Keep this window open.",
            "此步骤不能取消，请勿关闭此窗口。",
        ),
        failed_heading: pick("Storage location was not changed", "存储位置没有更改"),
        reason: pick("Reason", "原因"),
        cleanup_done: pick("Cleanup", "已做的清理"),
        interrupted: pick(
            "The relocation stopped without a result.",
            "迁移进程意外结束，没有给出结果。",
        ),
        view_log: pick("View log", "查看日志"),
        continue_startup: pick("Continue startup", "继续启动"),
        open_failed: pick("Could not open the log.", "无法打开日志。"),
    }
}

fn config_move() -> RelocationMove {
    RelocationMove {
        root: RelocationRoot::Config,
        from: "C:/Users/用户/AppData/Roaming/Clash Nyanpasu/config".into(),
        to: "D:/Nyanpasu/配置/config".into(),
    }
}

fn data_move() -> RelocationMove {
    RelocationMove {
        root: RelocationRoot::Data,
        from: "C:/Users/用户/AppData/Local/Clash Nyanpasu/data".into(),
        to: "E:/存储/Clash Nyanpasu/data".into(),
    }
}

/// The plan for one or both moves, with the copy steps the host would list.
fn plan(moves: Vec<RelocationMove>) -> RelocationPlan {
    let mut steps = vec![RelocationStep::CheckSpace];
    for value in &moves {
        steps.push(match value.root {
            RelocationRoot::Config => RelocationStep::CopyConfig,
            RelocationRoot::Data => RelocationStep::CopyData,
        });
    }
    steps.extend([
        RelocationStep::Verify,
        RelocationStep::Switch,
        RelocationStep::Cleanup,
    ]);
    RelocationPlan {
        moves,
        steps,
        log: Some("logs/relocation.log".into()),
    }
}

/// The events that bring a window to a named state.
fn events(state: &str, plan: &RelocationPlan) -> Vec<RelocationProgress> {
    let copy = plan.steps[plan.steps.len() - 4];
    let mut events = vec![
        RelocationProgress::Step(RelocationStep::CheckSpace),
        RelocationProgress::Step(copy),
        RelocationProgress::Bytes {
            done: 180 * 1024 * 1024,
            total: 430 * 1024 * 1024,
        },
        RelocationProgress::File("profiles/订阅 Subscription.yaml".into()),
    ];
    match state {
        "copying" => {}
        "verifying" => events.push(RelocationProgress::Step(RelocationStep::Verify)),
        "switching" => events.extend([
            RelocationProgress::Step(RelocationStep::Verify),
            RelocationProgress::Step(RelocationStep::Switch),
        ]),
        "cleanup" => events.extend([
            RelocationProgress::Step(RelocationStep::Verify),
            RelocationProgress::Step(RelocationStep::Switch),
            RelocationProgress::Step(RelocationStep::Cleanup),
            RelocationProgress::Bytes {
                done: 120 * 1024 * 1024,
                total: 344 * 1024 * 1024,
            },
        ]),
        "failed" => events.push(RelocationProgress::Failed {
            reason: "E: 没有足够的可用空间：需要 430 MB，可用 120 MB".into(),
            cleanup: "已删除新位置中已复制的 214 个文件".into(),
        }),
        other => unreachable!("unknown state {other}"),
    }
    events
}

fn step_states(window: &ui::RelocationWindow) -> Vec<i32> {
    window
        .get_steps()
        .iter()
        .map(|row| row.state as i32)
        .collect()
}

/// Whether every pixel within `margin` of the right and bottom edges is background,
/// so no content was pushed out of the window's 24px padding.
fn fits_inside_padding(pixels: &slint::SharedPixelBuffer<slint::Rgba8Pixel>) -> bool {
    let margin = 23;
    let width = pixels.width() as usize;
    let background = pixels.as_slice()[0];
    let rows: Vec<_> = pixels.as_slice().chunks(width).collect();
    rows.iter().all(|row| {
        row[width - margin..]
            .iter()
            .all(|pixel| *pixel == background)
    }) && rows[rows.len() - margin..]
        .iter()
        .all(|row| row.iter().all(|pixel| *pixel == background))
}

pub(crate) fn render_relocation_states(clock: &Cell<Duration>) {
    let preview = std::env::var_os("NYANPASU_RELOCATION_PREVIEW_DIR").map(PathBuf::from);
    if let Some(path) = &preview {
        std::fs::create_dir_all(path).unwrap();
    }
    let forms = [
        ("config", vec![config_move()]),
        ("data", vec![data_move()]),
        ("both", vec![config_move(), data_move()]),
    ];
    for locale in ["en", "zh-cn"] {
        let labels = text(locale);
        for (form, moves) in &forms {
            let plan = plan(moves.clone());
            for state in ["copying", "verifying", "switching", "cleanup", "failed"] {
                for dark in [false, true] {
                    let window = ui::RelocationWindow::new().unwrap();
                    relocation::fill_window(&window, &labels, &plan);
                    let expected_heading = match *form {
                        "config" => &labels.heading_config,
                        "data" => &labels.heading_data,
                        _ => &labels.heading_both,
                    };
                    assert_eq!(window.get_heading(), expected_heading.as_str());
                    assert_eq!(window.get_rows().row_count(), moves.len());
                    if cfg!(windows) {
                        // The fixture writes forward slashes, as a variable may.
                        let row = window.get_rows().row_data(0).unwrap();
                        assert!(!row.source.contains('/') && !row.target.contains('/'));
                    }
                    assert_eq!(window.get_steps().row_count(), plan.steps.len());
                    for event in events(state, &plan) {
                        assert_eq!(
                            relocation::apply_event(&window, &labels, &plan.steps, event),
                            Applied::Stay
                        );
                    }
                    let states = step_states(&window);
                    match state {
                        "copying" => {
                            let copy = states.len() - 4;
                            assert!(states[..copy].iter().all(|state| *state == 2));
                            assert_eq!(states[copy..], [1, 0, 0, 0]);
                            assert!(window.get_can_cancel());
                            assert!((window.get_progress() - 180. / 430.).abs() < 1e-6);
                            assert_eq!(window.get_progress_label(), "180 MiB / 430 MiB");
                        }
                        "verifying" => {
                            assert_eq!(states[states.len() - 3..], [1, 0, 0]);
                            assert!(window.get_can_cancel());
                            assert!(window.get_progress() < 0., "verifying has no byte total");
                        }
                        "switching" => {
                            assert_eq!(states[states.len() - 2..], [1, 0]);
                            assert!(!window.get_can_cancel());
                            assert!(window.get_progress() < 0., "switching has no byte total");
                        }
                        "cleanup" => {
                            assert_eq!(states[states.len() - 1], 1);
                            assert!(!window.get_can_cancel());
                        }
                        _ => {
                            assert!(window.get_failed());
                            assert!(window.get_has_log());
                        }
                    }
                    window.global::<ui::Palette>().set_color_scheme(if dark {
                        slint::language::ColorScheme::Dark
                    } else {
                        slint::language::ColorScheme::Light
                    });
                    for (width, height, scale) in
                        [(600, 520, 1.0), (600, 520, 2.0), (520, 500, 1.0)]
                    {
                        window
                            .window()
                            .dispatch_event(WindowEvent::ScaleFactorChanged {
                                scale_factor: scale,
                            });
                        window.window().set_size(PhysicalSize::new(
                            (width as f32 * scale) as u32,
                            (height as f32 * scale) as u32,
                        ));
                        window.window().take_snapshot().unwrap();
                        clock.set(clock.get() + Duration::from_secs(1));
                        slint::platform::update_timers_and_animations();
                        let pixels = window.window().take_snapshot().unwrap();
                        assert!(
                            pixels.as_slice().windows(2).any(|p| p[0] != p[1]),
                            "window must paint content"
                        );
                        if scale == 1.0 {
                            assert!(
                                fits_inside_padding(&pixels),
                                "{locale} {form} {state} must fit {width}x{height} (dark={dark})"
                            );
                        }
                        if let Some(path) = &preview
                            && scale == 1.0
                            && width == 600
                        {
                            let path = path.join(format!(
                                "{locale}-{}-{form}-{state}.png",
                                if dark { "dark" } else { "light" },
                            ));
                            let file = std::fs::File::create(path).unwrap();
                            let mut encoder =
                                png::Encoder::new(file, pixels.width(), pixels.height());
                            encoder.set_color(png::ColorType::Rgba);
                            encoder.set_depth(png::BitDepth::Eight);
                            encoder
                                .write_header()
                                .unwrap()
                                .write_image_data(pixels.as_bytes())
                                .unwrap();
                        }
                    }
                }
            }
        }
    }
    exercise_actions();
}

/// Cancel, close and failure actions reach the host exactly as documented.
fn exercise_actions() {
    let labels = text("en");
    let plan = plan(vec![config_move(), data_move()]);
    let bound = || {
        let window = ui::RelocationWindow::new().unwrap();
        relocation::fill_window(&window, &labels, &plan);
        let cancels = Rc::new(Cell::new(0));
        let finishes = Rc::new(Cell::new(0));
        let opened = Rc::new(RefCell::new(Vec::new()));
        let open_ok = Rc::new(Cell::new(true));
        relocation::bind_actions(
            &window,
            &labels,
            plan.log.clone(),
            {
                let cancels = cancels.clone();
                move || cancels.set(cancels.get() + 1)
            },
            {
                let (opened, open_ok) = (opened.clone(), open_ok.clone());
                move |path| {
                    opened.borrow_mut().push(path.to_owned());
                    open_ok.get()
                }
            },
            {
                let finishes = finishes.clone();
                move || finishes.set(finishes.get() + 1)
            },
        );
        window.show().unwrap();
        (window, cancels, finishes, opened, open_ok)
    };
    let apply = |window: &ui::RelocationWindow, event| {
        relocation::apply_event(window, &labels, &plan.steps, event)
    };

    // Cancel before the switch: forwarded once, then the button waits for the host.
    let (window, cancels, ..) = bound();
    apply(&window, RelocationProgress::Step(RelocationStep::CopyData));
    window.invoke_cancel();
    window.invoke_cancel();
    assert_eq!(cancels.get(), 1, "a cancel is forwarded once");
    assert!(window.get_cancelling());
    window.hide().unwrap();

    // Closing before the switch cancels instead of closing.
    let (window, cancels, finishes, ..) = bound();
    window.window().dispatch_event(WindowEvent::CloseRequested);
    assert_eq!(cancels.get(), 1, "closing before the switch cancels");
    assert!(
        window.window().is_visible(),
        "the window waits for the rollback"
    );
    assert_eq!(finishes.get(), 0);
    window.hide().unwrap();

    // From the switch on, neither the button nor closing reaches the host.
    let (window, cancels, finishes, ..) = bound();
    apply(&window, RelocationProgress::Step(RelocationStep::Switch));
    window.invoke_cancel();
    window.window().dispatch_event(WindowEvent::CloseRequested);
    assert_eq!(cancels.get(), 0, "the switch cannot be cancelled");
    assert!(window.window().is_visible(), "the switch cannot be closed");
    assert_eq!(finishes.get(), 0);
    assert_eq!(apply(&window, RelocationProgress::Finished), Applied::Close);
    window.hide().unwrap();

    // After a failure: the log opens, a failed open says so, and closing continues startup.
    let (window, cancels, finishes, opened, open_ok) = bound();
    apply(
        &window,
        RelocationProgress::Step(RelocationStep::CopyConfig),
    );
    window.invoke_cancel();
    apply(
        &window,
        RelocationProgress::Failed {
            reason: "cancelled".into(),
            cleanup: "removed copies".into(),
        },
    );
    assert!(window.get_failed() && !window.get_cancelling());
    assert_eq!(
        apply(&window, RelocationProgress::Finished),
        Applied::Stay,
        "events after a failure are ignored"
    );
    window.invoke_view_log();
    assert_eq!(*opened.borrow(), [PathBuf::from("logs/relocation.log")]);
    assert_eq!(window.get_status(), "");
    open_ok.set(false);
    window.invoke_view_log();
    assert_eq!(window.get_status(), labels.open_failed.as_str());
    window.invoke_cancel();
    assert_eq!(
        cancels.get(),
        1,
        "a failed relocation cannot be cancelled again"
    );
    window.invoke_continue_startup();
    assert_eq!(finishes.get(), 1);
    window.window().dispatch_event(WindowEvent::CloseRequested);
    assert_eq!(
        finishes.get(),
        2,
        "closing after a failure continues startup"
    );
    assert!(!window.window().is_visible());

    // A cleanup-only plan, resumed after a committed relocation, cannot be cancelled.
    let window = ui::RelocationWindow::new().unwrap();
    relocation::fill_window(
        &window,
        &labels,
        &RelocationPlan {
            moves: vec![data_move()],
            steps: vec![RelocationStep::Cleanup],
            log: None,
        },
    );
    assert!(!window.get_can_cancel());
    assert!(!window.get_has_log());
}
