//! Asks a question in a process of its own, which `run` dispatches before it
//! looks for the application's directories: the question may be about them.
use std::{
    ffi::{OsStr, OsString},
    io::{Read, Write},
    process::{Command, ExitCode, ExitStatus, Stdio},
};

use nyanpasu_crash_reporter::{DialogAnswer, DialogText, ReporterError, show_dialog};
use snafu::{ResultExt as _, Snafu, ensure};

const SUBCOMMAND: &str = "native-dialog";

#[derive(Debug, Snafu)]
pub(crate) enum Error {
    #[snafu(display("failed to encode the question"))]
    EncodeQuestion { source: serde_json::Error },
    #[snafu(display("failed to locate this executable"))]
    LocateExecutable { source: std::io::Error },
    #[snafu(display("failed to spawn the dialog"))]
    SpawnDialog { source: std::io::Error },
    #[snafu(display("failed to send the question"))]
    SendQuestion { source: std::io::Error },
    #[snafu(display("failed to wait for the dialog"))]
    WaitDialog { source: std::io::Error },
    #[snafu(display("the dialog exited with {status}"))]
    DialogExited { status: ExitStatus },
    #[snafu(display("failed to read the question"))]
    ReadQuestion { source: std::io::Error },
    #[snafu(display("failed to decode the question"))]
    DecodeQuestion { source: serde_json::Error },
    #[snafu(display("failed to show the dialog"))]
    ShowDialog { source: ReporterError },
    #[snafu(display("failed to encode the answer"))]
    EncodeAnswer { source: serde_json::Error },
    #[snafu(display("failed to send the answer"))]
    SendAnswer { source: std::io::Error },
    #[snafu(display("failed to decode the answer"))]
    DecodeAnswer { source: serde_json::Error },
}

/// Shows `text` in another process and waits for the answer.
pub(crate) fn ask(text: &DialogText) -> Result<DialogAnswer, Error> {
    let executable = tauri::utils::platform::current_exe().context(LocateExecutableSnafu)?;
    let mut command = Command::new(executable);
    command.arg(SUBCOMMAND);
    ask_with(command, text)
}

fn ask_with(mut command: Command, text: &DialogText) -> Result<DialogAnswer, Error> {
    let question = serde_json::to_vec(text).context(EncodeQuestionSnafu)?;
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .context(SpawnDialogSnafu)?;
    let mut stdin = child.stdin.take().expect("the dialog's stdin is piped");
    let sent = stdin.write_all(&question).context(SendQuestionSnafu);
    // The dialog reads until the end of the input.
    drop(stdin);
    let output = child.wait_with_output().context(WaitDialogSnafu)?;
    sent?;
    ensure!(
        output.status.success(),
        DialogExitedSnafu {
            status: output.status
        }
    );
    serde_json::from_slice(&output.stdout).context(DecodeAnswerSnafu)
}

/// Runs the dialog if `args`, those of the process, ask for it.
pub(crate) fn run_if_asked(mut args: impl Iterator<Item = OsString>) -> Option<ExitCode> {
    if args.nth(1).as_deref() != Some(OsStr::new(SUBCOMMAND)) {
        return None;
    }
    Some(
        match answer(
            std::io::stdin().lock(),
            std::io::stdout().lock(),
            show_dialog,
        ) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{}", snafu::Report::from_error(&error));
                ExitCode::FAILURE
            }
        },
    )
}

fn answer(
    mut input: impl Read,
    mut output: impl Write,
    show: impl FnOnce(&DialogText) -> Result<DialogAnswer, ReporterError>,
) -> Result<(), Error> {
    let mut question = Vec::new();
    input
        .read_to_end(&mut question)
        .context(ReadQuestionSnafu)?;
    let text = serde_json::from_slice(&question).context(DecodeQuestionSnafu)?;
    let answer = show(&text).context(ShowDialogSnafu)?;
    let answer = serde_json::to_vec(&answer).context(EncodeAnswerSnafu)?;
    output
        .write_all(&answer)
        .and_then(|()| output.flush())
        .context(SendAnswerSnafu)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text() -> DialogText {
        DialogText {
            language: "en".into(),
            heading: "heading".into(),
            message: "message\n第二行".into(),
            confirm: "Retry".into(),
            dismiss: "Exit".into(),
        }
    }

    #[test]
    fn the_dialog_answers_the_question_it_was_sent() {
        for given in [DialogAnswer::Confirmed, DialogAnswer::Dismissed] {
            let question = serde_json::to_vec(&text()).unwrap();
            let mut output = Vec::new();
            answer(question.as_slice(), &mut output, |asked| {
                assert_eq!(*asked, text());
                Ok(given)
            })
            .unwrap();
            assert_eq!(
                serde_json::from_slice::<DialogAnswer>(&output).unwrap(),
                given
            );
        }
    }

    #[test]
    fn other_launches_are_not_a_dialog() {
        for args in [
            vec!["app"],
            vec!["app", "shell-ui"],
            vec!["app", "--", "native-dialog"],
        ] {
            assert!(run_if_asked(args.into_iter().map(OsString::from)).is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn only_a_clean_exit_with_an_answer_counts() {
        let ask = |script: &str| {
            let mut command = Command::new("sh");
            command.args(["-c", script]);
            ask_with(command, &text())
        };
        assert_eq!(
            ask(r#"grep -q heading && printf '"confirmed"'"#).unwrap(),
            DialogAnswer::Confirmed
        );
        assert!(matches!(
            ask(r#"cat >/dev/null; printf '"confirmed"'; exit 1"#),
            Err(Error::DialogExited { .. })
        ));
        assert!(matches!(
            ask("cat >/dev/null"),
            Err(Error::DecodeAnswer { .. })
        ));
    }
}
