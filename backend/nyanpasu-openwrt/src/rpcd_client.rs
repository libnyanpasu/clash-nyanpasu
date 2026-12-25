//! Synchronous blocking Unix-socket client for `nyanpasu-rpcd`.
//!
//! Speaks the `nyanpasu-rpc-wire` framed protocol (`Hello` -> `Accept` -> `Request` -> `Response`)
//! directly over `std::os::unix::net::UnixStream` without instantiating a Tokio runtime, avoiding
//! per-invocation epoll startup overhead and keeping the stripped `nyanpasu-rpcd` binary lean.

use std::{path::Path, time::Duration};

use serde_json::Value;
use snafu::Snafu;

/// Default maximum time waiting for the daemon's response frame (strictly below ubus's 30s limit).
pub const DEFAULT_READ_TIMEOUT: Duration = Duration::from_secs(25);

/// Default maximum time waiting for socket writes to complete.
pub const DEFAULT_WRITE_TIMEOUT: Duration = Duration::from_secs(10);

/// Outcome error of a single synchronous local-socket RPC call.
#[derive(Debug, Snafu)]
pub enum LocalRpcError {
    /// The daemon returned a structured `RpcError` envelope in `Frame::Response`.
    #[snafu(display("rpc error returned by daemon"))]
    Rpc { error: Value },
    /// Reading or writing on the Unix socket exceeded its deadline (outcome unknown).
    #[snafu(display("local RPC `{method}` timed out after {timeout_secs}s"))]
    Timeout { method: String, timeout_secs: u64 },
    /// The socket could not be reached, closed prematurely, or failed an IO operation.
    #[snafu(display("local RPC transport failed: {reason}"))]
    Transport { reason: String },
    /// The peer violated the `nyanpasu-rpc-wire` framing or handshake contract.
    #[snafu(display("local RPC protocol error: {reason}"))]
    Protocol { reason: String },
    /// The daemon does not offer the ubus target: the process of an older package still runs.
    #[snafu(display(
        "the running service does not match the installed package; restart the nyanpasu service"
    ))]
    ServiceVersionMismatch,
    /// Non-Unix hosts cannot open Unix domain sockets.
    #[snafu(display("local Unix socket RPC is only supported on Unix hosts"))]
    UnsupportedPlatform,
}

/// Narrow synchronous transport port for invoking `nyanpasu-server` over its local Unix socket.
pub trait LocalRpcTransport {
    /// Sends one RPC request to `socket_path` and returns the JSON result value.
    ///
    /// # Errors
    /// Returns [`LocalRpcError::Rpc`] for application/admission errors from the server,
    /// [`LocalRpcError::Timeout`] when the deadline expires, or [`LocalRpcError::Transport`] /
    /// [`LocalRpcError::Protocol`] for connection and framing failures.
    fn call(&self, socket_path: &Path, method: &str, params: Value)
    -> Result<Value, LocalRpcError>;
}

/// Production synchronous blocking Unix-socket client (zero Tokio runtime).
#[derive(Debug, Clone, Copy)]
pub struct UnixSocketLocalRpcClient {
    pub read_timeout: Duration,
    pub write_timeout: Duration,
}

impl Default for UnixSocketLocalRpcClient {
    fn default() -> Self {
        Self {
            read_timeout: DEFAULT_READ_TIMEOUT,
            write_timeout: DEFAULT_WRITE_TIMEOUT,
        }
    }
}

#[cfg(unix)]
mod unix_impl {
    use std::{
        io::{self, Read as _, Write as _},
        os::unix::net::UnixStream,
        path::Path,
        time::{Duration, Instant},
    };

    use nyanpasu_rpc_wire::frame::{
        self, Codec, Feature, Frame, PROTOCOL_VERSION, Reply, RequestId,
    };
    use serde_json::Value;

    use super::{LocalRpcError, UnixSocketLocalRpcClient};

    fn is_timeout_io(error: &io::Error) -> bool {
        matches!(
            error.kind(),
            io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
        )
    }

    fn write_frame(
        stream: &mut UnixStream,
        frame: &Frame,
        method: &str,
        write_timeout: Duration,
    ) -> Result<(), LocalRpcError> {
        let encoded = frame::encode(frame).map_err(|error| LocalRpcError::Protocol {
            reason: error.to_string(),
        })?;
        let mut written = 0;
        while written < encoded.len() {
            match stream.write(&encoded[written..]) {
                Ok(0) => {
                    return Err(LocalRpcError::Transport {
                        reason: "peer closed connection during write".to_owned(),
                    });
                }
                Ok(n) => written += n,
                Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                Err(err) if is_timeout_io(&err) => {
                    return Err(LocalRpcError::Timeout {
                        method: method.to_owned(),
                        timeout_secs: write_timeout.as_secs().max(1),
                    });
                }
                Err(err) => {
                    return Err(LocalRpcError::Transport {
                        reason: err.to_string(),
                    });
                }
            }
        }
        if let Err(err) = stream.flush() {
            if is_timeout_io(&err) {
                return Err(LocalRpcError::Timeout {
                    method: method.to_owned(),
                    timeout_secs: write_timeout.as_secs().max(1),
                });
            }
            return Err(LocalRpcError::Transport {
                reason: err.to_string(),
            });
        }
        Ok(())
    }

    fn read_frame(
        stream: &mut UnixStream,
        method: &str,
        deadline: Instant,
        read_timeout: Duration,
    ) -> Result<Frame, LocalRpcError> {
        let mut codec = Codec::new();
        let mut buf = [0u8; 8192];
        loop {
            let now = Instant::now();
            let Some(remaining) = deadline.checked_duration_since(now) else {
                return Err(LocalRpcError::Timeout {
                    method: method.to_owned(),
                    timeout_secs: read_timeout.as_secs().max(1),
                });
            };
            if remaining.is_zero() {
                return Err(LocalRpcError::Timeout {
                    method: method.to_owned(),
                    timeout_secs: read_timeout.as_secs().max(1),
                });
            }
            stream
                .set_read_timeout(Some(remaining))
                .map_err(|err| LocalRpcError::Transport {
                    reason: format!("failed to set read timeout: {err}"),
                })?;

            let read = match stream.read(&mut buf) {
                Ok(0) => {
                    codec.finish().map_err(|err| LocalRpcError::Protocol {
                        reason: err.to_string(),
                    })?;
                    return Err(LocalRpcError::Transport {
                        reason: "daemon closed local RPC socket before replying".to_owned(),
                    });
                }
                Ok(n) => n,
                Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                Err(err) if is_timeout_io(&err) => {
                    return Err(LocalRpcError::Timeout {
                        method: method.to_owned(),
                        timeout_secs: read_timeout.as_secs().max(1),
                    });
                }
                Err(err) => {
                    return Err(LocalRpcError::Transport {
                        reason: err.to_string(),
                    });
                }
            };

            let mut offset = 0;
            while offset < read {
                let (consumed, maybe_frame) =
                    codec
                        .feed(&buf[offset..read])
                        .map_err(|err| LocalRpcError::Protocol {
                            reason: err.to_string(),
                        })?;
                offset += consumed;
                if let Some(frame) = maybe_frame {
                    return Ok(frame);
                }
                if consumed == 0 {
                    break;
                }
            }
        }
    }

    pub(super) fn call_unix(
        client: &UnixSocketLocalRpcClient,
        socket_path: &Path,
        method: &str,
        params: Value,
    ) -> Result<Value, LocalRpcError> {
        let mut stream =
            UnixStream::connect(socket_path).map_err(|err| LocalRpcError::Transport {
                reason: format!("failed to connect to {}: {err}", socket_path.display()),
            })?;
        stream
            .set_write_timeout(Some(client.write_timeout))
            .map_err(|err| LocalRpcError::Transport {
                reason: format!("failed to set write timeout: {err}"),
            })?;

        let deadline = Instant::now() + client.read_timeout;

        write_frame(
            &mut stream,
            &Frame::Hello {
                versions: vec![PROTOCOL_VERSION],
                required_features: vec![Feature::Rpc.as_str().to_owned()],
                optional_features: vec![Feature::Ubus.as_str().to_owned()],
            },
            method,
            client.write_timeout,
        )?;

        match read_frame(&mut stream, method, deadline, client.read_timeout)? {
            Frame::Accept {
                version: PROTOCOL_VERSION,
                features,
            } if features.contains(&Feature::Rpc) => {
                if !features.contains(&Feature::Ubus) {
                    return Err(LocalRpcError::ServiceVersionMismatch);
                }
            }
            Frame::Reject { code } => {
                return Err(LocalRpcError::Protocol {
                    reason: format!("daemon rejected handshake: {code:?}"),
                });
            }
            other => {
                return Err(LocalRpcError::Protocol {
                    reason: format!("unexpected handshake frame: {other:?}"),
                });
            }
        }

        let request_id = RequestId::new(1).expect("1 is non-zero");
        write_frame(
            &mut stream,
            &Frame::Request {
                id: request_id,
                method: method.to_owned(),
                params,
            },
            method,
            client.write_timeout,
        )?;

        match read_frame(&mut stream, method, deadline, client.read_timeout)? {
            Frame::Response { id, reply } if id == request_id => match reply {
                Reply::Result(value) => Ok(value),
                Reply::Error(error) => Err(LocalRpcError::Rpc { error }),
            },
            Frame::Reject { code } => Err(LocalRpcError::Protocol {
                reason: format!("daemon rejected request: {code:?}"),
            }),
            other => Err(LocalRpcError::Protocol {
                reason: format!("unexpected response frame: {other:?}"),
            }),
        }
    }
}

impl LocalRpcTransport for UnixSocketLocalRpcClient {
    #[cfg(unix)]
    fn call(
        &self,
        socket_path: &Path,
        method: &str,
        params: Value,
    ) -> Result<Value, LocalRpcError> {
        unix_impl::call_unix(self, socket_path, method, params)
    }

    #[cfg(not(unix))]
    fn call(
        &self,
        _socket_path: &Path,
        _method: &str,
        _params: Value,
    ) -> Result<Value, LocalRpcError> {
        Err(LocalRpcError::UnsupportedPlatform)
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::{
        io::{Read as _, Write as _},
        os::unix::net::UnixListener,
        thread,
        time::Duration,
    };

    use nyanpasu_rpc_wire::frame::{
        self, Codec, Feature, Frame, PROTOCOL_VERSION, Reply, RequestId,
    };
    use serde_json::json;

    use super::*;

    fn read_one_frame(stream: &mut std::os::unix::net::UnixStream) -> Frame {
        let mut codec = Codec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = stream.read(&mut buf).unwrap();
            assert!(n > 0, "unexpected EOF in mock server");
            let mut off = 0;
            while off < n {
                let (consumed, frame) = codec.feed(&buf[off..n]).unwrap();
                off += consumed;
                if let Some(frame) = frame {
                    return frame;
                }
            }
        }
    }

    #[test]
    fn round_trips_hello_accept_request_response_and_structured_rpc_error() {
        let dir = tempfile::tempdir().unwrap();
        let sock = dir.path().join("rpc.sock");
        let listener = UnixListener::bind(&sock).unwrap();

        let server = thread::spawn(move || {
            // Connection 1: success result
            let (mut stream, _) = listener.accept().unwrap();
            let hello = read_one_frame(&mut stream);
            assert!(matches!(hello, Frame::Hello { .. }));
            stream
                .write_all(
                    &frame::encode(&Frame::Accept {
                        version: PROTOCOL_VERSION,
                        features: vec![Feature::Rpc, Feature::Ubus],
                    })
                    .unwrap(),
                )
                .unwrap();
            let req = read_one_frame(&mut stream);
            assert_eq!(
                req,
                Frame::Request {
                    id: RequestId::new(1).unwrap(),
                    method: "get_core_status".to_owned(),
                    params: json!({}),
                }
            );
            stream
                .write_all(
                    &frame::encode(&Frame::Response {
                        id: RequestId::new(1).unwrap(),
                        reply: Reply::Result(json!({ "running": true })),
                    })
                    .unwrap(),
                )
                .unwrap();

            // Connection 2: structured RpcError
            let (mut stream, _) = listener.accept().unwrap();
            let _hello = read_one_frame(&mut stream);
            stream
                .write_all(
                    &frame::encode(&Frame::Accept {
                        version: PROTOCOL_VERSION,
                        features: vec![Feature::Rpc, Feature::Ubus],
                    })
                    .unwrap(),
                )
                .unwrap();
            let _req = read_one_frame(&mut stream);
            stream
                .write_all(
                    &frame::encode(&Frame::Response {
                        id: RequestId::new(1).unwrap(),
                        reply: Reply::Error(json!({
                            "kind": "application_error",
                            "message": "core not ready",
                            "code": "core_unavailable",
                            "retryable": true,
                            "operation_id": null,
                            "domain_error": { "domain": "runtime" }
                        })),
                    })
                    .unwrap(),
                )
                .unwrap();
        });

        let client = UnixSocketLocalRpcClient::default();
        let result = client.call(&sock, "get_core_status", json!({})).unwrap();
        assert_eq!(result, json!({ "running": true }));

        let err = client
            .call(&sock, "restart_sidecar", json!({}))
            .unwrap_err();
        match err {
            LocalRpcError::Rpc { error } => {
                assert_eq!(error["kind"], "application_error");
                assert_eq!(error["code"], "core_unavailable");
                assert_eq!(error["retryable"], true);
                assert_eq!(error["domain_error"]["domain"], "runtime");
            }
            other => panic!("expected Rpc error, got {other:?}"),
        }

        server.join().unwrap();
    }

    #[test]
    fn reports_timeout_distinctly_when_server_stalls() {
        let dir = tempfile::tempdir().unwrap();
        let sock = dir.path().join("stall.sock");
        let listener = UnixListener::bind(&sock).unwrap();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _hello = read_one_frame(&mut stream);
            stream
                .write_all(
                    &frame::encode(&Frame::Accept {
                        version: PROTOCOL_VERSION,
                        features: vec![Feature::Rpc, Feature::Ubus],
                    })
                    .unwrap(),
                )
                .unwrap();
            let _req = read_one_frame(&mut stream);
            // Hold stream open past the client's short read timeout.
            thread::sleep(Duration::from_millis(350));
        });

        let client = UnixSocketLocalRpcClient {
            read_timeout: Duration::from_millis(80),
            write_timeout: Duration::from_secs(2),
        };
        let err = client
            .call(&sock, "update_profile", json!({ "uid": "p1" }))
            .unwrap_err();
        assert!(
            matches!(err, LocalRpcError::Timeout { ref method, .. } if method == "update_profile"),
            "expected Timeout error, got {err:?}"
        );
        server.join().unwrap();
    }
}
