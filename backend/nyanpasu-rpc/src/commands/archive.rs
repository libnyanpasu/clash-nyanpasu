//! Archive-only log collection for HTTP downloads and native save dialogs.
//!
//! Archive text redaction (`nyanpasu_config::redact`) keeps opaque URL hosts/paths intact, so
//! `/bridge/logs/archive` is a sensitive diagnostic export.

use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_diagnose::{
    Action, Event, Step,
    archive::{Archive, LOG_CAP},
    report::Report,
};
use nyanpasu_observers::logs::CoreLogExport;
use nyanpasu_paths::PathResolver;

fn home() -> Option<String> {
    dirs::home_dir().map(|path| path.to_string_lossy().into_owned())
}

/// Add the already-redacted core log export to a shared diagnostics archive.
pub fn write_core(
    archive: &mut Option<Archive>,
    report: &mut Report,
    export: CoreLogExport,
    fraction: &mut dyn FnMut(f32),
) -> Result<(), String> {
    let archive = archive.as_mut().ok_or("Archive unavailable")?;
    // The export is already capped and redacted inside the store operation.
    archive.core_logs(&export.lines, fraction)?;
    fraction(1.);
    if export.truncated {
        report.notes.push(format!(
            "Core logs truncated to the newest content within {LOG_CAP} uncompressed bytes."
        ));
    }
    Ok(())
}

/// Process output remains useful when there was no controller connection.
/// Omit unstructured fragments and ancillary fields, which may carry credentials.
pub fn write_process(
    archive: &mut Option<Archive>,
    report: &mut Report,
    client: Option<&NyanpasuClient>,
    paths: &PathResolver,
) -> Result<(), String> {
    use nyanpasu_core::client::logs::ProcessSnapshot;
    let snapshot = if let Some(client) = client {
        tokio::runtime::Handle::current().block_on(client.export_process_logs(LOG_CAP))
    } else {
        ProcessSnapshot::local(paths, LOG_CAP)
    };
    let snapshot = match snapshot {
        Ok(Some(snapshot)) => snapshot,
        Ok(None) => return Ok(()),
        Err(error) => {
            report
                .notes
                .push(format!("Core process output unavailable ({error})."));
            return Ok(());
        }
    };
    let home = home();
    let mut output = Vec::new();
    let mut incomplete = snapshot.truncated;
    for line in snapshot.lines {
        let Some(line) = redacted_frame(&line, home.as_deref()) else {
            incomplete = true;
            continue;
        };
        if (output.len() + line.len() + 1) as u64 > LOG_CAP {
            incomplete = true;
            break;
        }
        output.extend_from_slice(line.as_bytes());
        output.push(b'\n');
    }
    if incomplete {
        report
            .notes
            .push("Core process output was truncated or contained incomplete records.".into());
    }
    archive
        .as_mut()
        .ok_or("Archive unavailable")?
        .write_entry(&format!("logs/core/{}", snapshot.name), &output)
}

fn redacted_frame(line: &str, home: Option<&str>) -> Option<String> {
    let mut frame = serde_json::from_str::<serde_json::Value>(line).ok()?;
    let object = frame.as_object_mut()?;
    object.retain(|key, _| {
        matches!(
            key.as_str(),
            "t" | "at"
                | "epoch"
                | "kind"
                | "stream"
                | "level"
                | "message"
                | "target"
                | "truncated"
                | "dropped"
        )
    });
    for value in object.values_mut() {
        if let Some(text) = value.as_str() {
            *value = serde_json::Value::String(
                nyanpasu_config::redact::redact_text(text, home).into_owned(),
            );
        } else if value.is_object() || value.is_array() {
            return None;
        }
    }
    Some(frame.to_string())
}

/// Archive-only collection shared by the save dialog and HTTP download.
pub async fn logs_archive(
    paths: PathResolver,
    client: NyanpasuClient,
) -> anyhow::Result<std::path::PathBuf> {
    nyanpasu_owner_support::blocking::join(
        tokio::task::spawn_blocking(move || {
            let runtime = tokio::runtime::Handle::current();
            let steps: Vec<(Step, Action<'_>)> = vec![
                (
                    Step::AppLogs,
                    Box::new(|archive, report, fraction| {
                        archive.as_mut().ok_or("Archive unavailable")?.app_logs(
                            paths.app_logs_dir().as_std_path(),
                            report,
                            fraction,
                        )
                    }),
                ),
                (
                    Step::CoreLogs,
                    Box::new(|archive, report, fraction| {
                        write_process(archive, report, Some(&client), &paths)?;
                        let export = runtime
                            .block_on(client.export_core_logs(home()))
                            .map_err(|e| e.to_string())?;
                        write_core(archive, report, export, fraction)
                    }),
                ),
            ];
            let mut result = None;
            nyanpasu_diagnose::run(
                steps,
                Report::default(),
                Some(Archive::new(paths.app_logs_dir().as_std_path(), home())),
                |event| {
                    if let Event::Finished { archive, .. } = event {
                        result = archive;
                    }
                },
            );
            result.ok_or_else(|| anyhow::anyhow!("Could not create diagnostics archive"))
        })
        .await,
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn process_export_preserves_json_and_omits_raw_credentials() {
        let input = serde_json::json!({
            "t": "log",
            "stream": "stderr",
            "message": "/home/test token=private\nnext",
            "fields": [{"key": "secret", "value": "hidden"}],
            "raw": "private",
        });
        let line = super::redacted_frame(&input.to_string(), Some("/home/test")).unwrap();
        let frame: serde_json::Value = serde_json::from_str(&line).unwrap();
        assert_eq!(frame["stream"], "stderr");
        assert_eq!(frame["message"], "~ token=<redacted>\nnext");
        assert!(frame.get("raw").is_none() && frame.get("fields").is_none());
        assert!(super::redacted_frame("{", None).is_none());
    }
}
