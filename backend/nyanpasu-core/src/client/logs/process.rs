//! Process logs follow the effective execution host. Open sessions keep their
//! original route so a host handoff cannot leak a lease or mix two archives.

use std::path::PathBuf;

use nyanpasu_ipc::{api::contract::IpcOperation, client::ClientError};
use nyanpasu_logging::{
    Direction, Filter, FsLogFiles, LogError, LogFileInfo, LogFiles, LogPage, LogResult, MAX_BATCH,
    MAX_PAGE, OpenLogs, QueryLogs,
};
use nyanpasu_paths::PathResolver;
use nyanpasu_runtime_values::execution_host::ExecutionHost;
use serde::Serialize;
use specta::Type;

use super::{IpcServiceLogs, NyanpasuClient};

/// Catalog for the active host, including the service path when available.
#[derive(Serialize, Type)]
pub struct ProcessLogInfo {
    pub service: bool,
    pub directory: Option<PathBuf>,
    pub supported: bool,
    pub files: Vec<LogFileInfo>,
}

pub(in crate::client) fn process_log_dir(paths: &PathResolver) -> PathBuf {
    paths.runtime_dir().join("control/logs").into_std_path_buf()
}

impl IpcServiceLogs {
    pub(super) async fn process_call<Op, T>(&self, request: Option<&Op::Req<'_>>) -> LogResult<T>
    where
        Op: IpcOperation<Data = LogResult<T>>,
        T: Serialize + serde::de::DeserializeOwned + std::fmt::Debug,
    {
        let response = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            self.client.call::<Op>(request),
        )
        .await
        .map_err(|_| LogError::Unavailable)?
        .map_err(|e| match e {
            ClientError::HttpStatus {
                status: http::StatusCode::NOT_FOUND,
                ..
            } => LogError::Unsupported,
            ClientError::Server { msg, .. } if msg == "not found" => LogError::Unsupported,
            _ => LogError::Unavailable,
        })?;
        response.data.ok_or(LogError::Unavailable)?
    }
}

impl NyanpasuClient {
    /// Return the local output directory only while this host owns the core.
    pub fn local_process_log_dir(&self) -> LogResult<PathBuf> {
        if self.core_status().host != ExecutionHost::Local {
            return Err(LogError::Unsupported);
        }
        Ok(process_log_dir(&self.inner.paths))
    }

    /// List process output on the effective host independently of live logs.
    pub async fn process_log_info(&self) -> LogResult<ProcessLogInfo> {
        if self.core_status().host == ExecutionHost::Service {
            return self.inner.service_logs.process_info().await;
        }
        Ok(ProcessLogInfo {
            service: false,
            directory: None,
            supported: true,
            files: self.inner.process_logs.catalog().await?,
        })
    }

    pub(super) async fn query_process(
        &self,
        owner: String,
        mut request: QueryLogs,
    ) -> LogResult<LogPage> {
        if let Some(id) = request.session.strip_prefix("service/") {
            request.session = id.to_owned();
            return self.inner.service_logs.query_process(owner, request).await;
        }
        self.inner.process_logs.query(owner, request).await
    }
}

/// Bounded snapshot for diagnostics, in physical order. The filename is
/// validated even for the remote catalog, since it becomes a ZIP entry.
pub struct ProcessSnapshot {
    pub name: String,
    pub lines: Vec<String>,
    pub truncated: bool,
}

impl ProcessSnapshot {
    /// The crash collector may run after the application client exited.
    pub fn local(paths: &PathResolver, cap: u64) -> LogResult<Option<Self>> {
        let files = FsLogFiles::core_process(process_log_dir(paths));
        let Some(file) = files.catalog()?.into_iter().next() else {
            return Ok(None);
        };
        let size = file
            .bytes
            .parse::<u64>()
            .map_err(|_| LogError::Unavailable)?;
        let start = size.saturating_sub(cap);
        let mut bytes = Vec::new();
        let mut identity = None;
        while start + (bytes.len() as u64) < size {
            let offset = start + bytes.len() as u64;
            let chunk = files.read(
                &file.name,
                offset,
                (size - offset).min(MAX_BATCH as u64) as usize,
            )?;
            if chunk.bytes.is_empty() || identity.as_ref().is_some_and(|id| id != &chunk.identity) {
                return Err(LogError::CursorReset);
            }
            identity = Some(chunk.identity);
            bytes.extend(chunk.bytes);
        }
        let lines = bytes
            .split_inclusive(|b| *b == b'\n')
            .skip(usize::from(start > 0))
            .filter(|line| line.ends_with(b"\n"))
            .map(|line| String::from_utf8_lossy(line).trim_end().to_owned())
            .collect();
        Ok(Some(Self {
            name: file.name,
            lines,
            truncated: start > 0 || (!bytes.is_empty() && !bytes.ends_with(b"\n")),
        }))
    }
}

impl NyanpasuClient {
    /// Read at most `cap` bytes of complete records from the newest process log.
    pub async fn export_process_logs(&self, cap: u64) -> LogResult<Option<ProcessSnapshot>> {
        if self.core_status().host == ExecutionHost::Local {
            let paths = self.inner.paths.clone();
            return nyanpasu_owner_support::blocking::join(
                tokio::task::spawn_blocking(move || ProcessSnapshot::local(&paths, cap)).await,
            );
        }
        let service = &self.inner.service_logs;
        let info = service.process_info().await?;
        if !info.supported {
            return Err(LogError::Unsupported);
        }
        let Some(file) = info.files.into_iter().next() else {
            return Ok(None);
        };
        if !file
            .id
            .strip_prefix("core-")
            .and_then(|s| s.strip_suffix(".jsonl"))
            .and_then(|s| s.parse::<u64>().ok())
            .is_some_and(|seq| file.id == format!("core-{seq:06}.jsonl"))
        {
            return Err(LogError::InvalidRequest);
        }
        let owner = uuid::Uuid::new_v4().to_string();
        let session = service
            .open_process(
                owner.clone(),
                OpenLogs {
                    request_id: owner.clone(),
                    file: Some(file.id.clone()),
                },
            )
            .await?;
        let result = async {
            let mut query = QueryLogs {
                session: session.id.clone(),
                direction: Direction::Latest,
                filter: Filter::default(),
                cursor: None,
                limit: MAX_PAGE as u32,
            };
            let mut lines = Vec::new();
            let mut size = 0;
            let mut truncated = false;
            'pages: loop {
                let page = service.query_process(owner.clone(), query.clone()).await?;
                if page.building {
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                    continue;
                }
                for row in page.rows.into_iter().rev() {
                    size += row.raw.len() as u64 + 1;
                    if size > cap {
                        truncated = true;
                        break 'pages;
                    }
                    lines.push(row.raw);
                }
                if !page.more {
                    break;
                }
                query.direction = Direction::Before;
                query.cursor = Some(page.cursor);
            }
            lines.reverse();
            Ok(Some(ProcessSnapshot {
                name: file.id,
                lines,
                truncated,
            }))
        }
        .await;
        service.close_process(owner, session.id).await?;
        result
    }
}
