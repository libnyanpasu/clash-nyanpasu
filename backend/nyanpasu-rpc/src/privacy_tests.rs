//! Dispatched error and transport-parse privacy canary tests across every resource and transport
//! boundary.
//!
//! Until the redaction layer has its own rules, a caller sees the unredacted response only when it
//! holds `write` on the resource it called (permission namespace spec, C-2). A command that
//! requires `write` therefore answers every admitted caller in full; its redacted projection is
//! reached by callers that only read, which the canary commands below allow.

use std::{io, sync::Arc};

use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use nyanpasu_config::application::{HttpAccessConfig, RemoteAccessConfig};
use nyanpasu_contracts::auth::{Access, Grant, Permissions, Resource};
use nyanpasu_core_manager::{CoreError, CoreErrorKind, OperationId};
use nyanpasu_observers::logs::CoreLogError;
use nyanpasu_rpc_protocol::{AuthContext, Principal, ResponseVisibility, RpcError, RpcOwner};
use nyanpasu_runtime_values::{
    mutation::CommitAborted,
    profiles::ProfilesError,
    runtime_error::{CoreFailure, RuntimeError},
};
use serde_json::json;
use tower::ServiceExt as _;

use crate::{
    audit::RpcTransport,
    error::{CoreLogCommandError, IpcError},
    privacy::application_error_for,
    registry::RpcCaller,
    test_support::{Fixture, rpc_for_test_call_with_auth, with_http_auth},
};

fn holding(resource: Resource, access: Access) -> Grant {
    Grant::Custom(Permissions::NONE.with(resource, access))
}

/// A token that reads `resource`: it sees redacted responses from it.
fn reader(resource: Resource) -> AuthContext {
    token(holding(resource, Access::Read))
}

/// A token that writes `resource`: it sees unredacted responses from it.
fn writer(resource: Resource) -> AuthContext {
    token(holding(resource, Access::Write))
}

fn token(grant: Grant) -> AuthContext {
    AuthContext::new(
        Principal::Token {
            id: "tok_privacy_01".to_owned(),
            name: "custom-token".to_owned(),
        },
        grant,
    )
}

fn desktop_caller(grant: Grant) -> RpcCaller {
    RpcCaller::new(
        AuthContext::new(
            Principal::Desktop {
                window: "main".to_owned(),
            },
            grant,
        ),
        RpcOwner::desktop("main"),
    )
}

/// A kept candidate's ID: only a caller with `Full` visibility may learn it.
const CANDIDATE_CANARY: &str = "candidatecanary000001";

fn candidate_canary() -> nyanpasu_runtime_values::candidate::CandidateSnapshotId {
    nyanpasu_runtime_values::candidate::CandidateSnapshotId::parse(CANDIDATE_CANARY).unwrap()
}

fn assert_no_canary(wire: &serde_json::Value, secrets: &[&str]) {
    let serialized = serde_json::to_string(wire).unwrap();
    for secret in secrets {
        assert!(
            !serialized.contains(secret),
            "public wire must never leak `{secret}`: {serialized}"
        );
    }
    assert!(
        wire.pointer("/domain_error/detail").is_none(),
        "public wire must omit domain_error.detail: {serialized}"
    );
}

#[tokio::test]
async fn dispatched_command_errors_project_by_the_transitional_rule() {
    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();

    // 1. `profile:read` (`get_profile_sync_status_summary` with secret canary UID): a reader is
    //    redacted, a writer is not.
    let read_secret = "https://user:pass@secret-read-canary.invalid/uid";
    for (auth, is_full) in [
        (reader(Resource::Profile), false),
        (writer(Resource::Profile), true),
    ] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            "get_profile_sync_status_summary",
            json!({ "uid": read_secret }),
            None,
            Some(auth),
        )
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        assert_eq!(body["kind"], "application_error", "{body}");
        if is_full {
            assert_eq!(body["domain_error"]["kind"]["domain"], "profile_sync_read");
            assert_eq!(
                body["domain_error"]["kind"]["error"]["kind"],
                "unknown_profile"
            );
            assert!(body["domain_error"]["detail"].is_string());
        } else {
            assert_no_canary(&body, &[read_secret, "secret-read-canary", "user:pass"]);
            assert_eq!(body["domain_error"]["kind"]["domain"], "public");
            assert_eq!(
                body["domain_error"]["kind"]["error"]["domain"],
                "profile_sync_read"
            );
            assert_eq!(
                body["domain_error"]["kind"]["error"]["error"]["kind"],
                "unknown_profile"
            );
        }
    }

    // 2. `proxy:write` (`clash_api_get_proxy_delay` with secret URL/proxy name): every admitted
    //    caller writes `proxy`, so the error is unredacted.
    let proxy_secret_url = "https://user:pass@secret-proxy-canary.invalid/delay?token=proxyleak";
    let proxy_secret_name = "secret-node-canary";
    for (auth, is_full) in [(writer(Resource::Proxy), true)] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            "clash_api_get_proxy_delay",
            json!({ "name": proxy_secret_name, "url": proxy_secret_url }),
            None,
            Some(auth),
        )
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        assert_eq!(body["kind"], "application_error", "{body}");
        if is_full {
            assert!(body["domain_error"]["detail"].is_string());
        } else {
            assert_no_canary(
                &body,
                &[
                    proxy_secret_url,
                    "secret-proxy-canary",
                    proxy_secret_name,
                    "proxyleak",
                    "user:pass",
                ],
            );
            assert_eq!(body["domain_error"]["kind"]["domain"], "public");
        }
    }

    // 3. `profile:write` (`import_profile` with malformed secret URL).
    let profile_secret_url = "not a url https://user:pass@secret-profile-canary.invalid/sub?tok=1";
    for (auth, is_full) in [(writer(Resource::Profile), true)] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            "import_profile",
            json!({ "url": profile_secret_url }),
            None,
            Some(auth),
        )
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        if is_full {
            assert_eq!(body["domain_error"]["kind"]["domain"], "profiles");
            assert!(
                serde_json::to_string(&body)
                    .unwrap()
                    .contains("secret-profile-canary")
            );
            assert!(body["domain_error"]["detail"].is_string());
        } else {
            assert_no_canary(
                &body,
                &[
                    profile_secret_url,
                    "secret-profile-canary",
                    "user:pass",
                    "tok=1",
                ],
            );
            assert_eq!(body["domain_error"]["kind"]["domain"], "public");
            assert_eq!(body["domain_error"]["kind"]["error"]["domain"], "profiles");
            assert_eq!(
                body["domain_error"]["kind"]["error"]["error"]["kind"],
                "invalid_subscription_url"
            );
        }
    }

    // 4. `settings:write` (`audit_echo` unclassified IO failure with canary text).
    let settings_secret = "disk-secret-canary-/home/user/.config/secret";
    for (auth, is_full) in [(writer(Resource::Settings), true)] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            "audit_echo",
            json!({ "value": settings_secret, "fail": true }),
            None,
            Some(auth),
        )
        .await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR, "{body}");
        if is_full {
            assert_eq!(body["message"], settings_secret);
        } else {
            assert_no_canary(&body, &[settings_secret, "disk-secret-canary"]);
            assert_eq!(body["message"], "internal error");
            assert_eq!(body["domain_error"]["kind"]["domain"], "unknown");
            assert_eq!(body["domain_error"]["message"], "internal error");
        }
    }

    // 5. `system:write` (`set_hotkeys` on Desktop dispatch with invalid canary hotkey string).
    let hotkey_secret = "Ctrl+Alt+secret-hotkey-canary";
    for (grant, is_full) in [(holding(Resource::System, Access::Write), true)] {
        let error = fixture
            .rpc
            .call(
                RpcTransport::TauriIpc,
                "set_hotkeys",
                desktop_caller(grant),
                json!({ "hotkeys": [hotkey_secret] }),
            )
            .await
            .unwrap_err();
        let body = serde_json::to_value(&error).unwrap();
        if is_full {
            assert_eq!(body["domain_error"]["kind"]["domain"], "config");
            assert!(
                serde_json::to_string(&body)
                    .unwrap()
                    .contains("secret-hotkey-canary")
            );
            assert!(body["domain_error"]["detail"].is_string());
        } else {
            assert_no_canary(&body, &[hotkey_secret, "secret-hotkey-canary"]);
            assert_eq!(body["domain_error"]["kind"]["domain"], "public");
            assert_eq!(body["domain_error"]["kind"]["error"]["domain"], "config");
            assert_eq!(
                body["domain_error"]["kind"]["error"]["error"]["kind"],
                "validate_hotkeys"
            );
        }
    }

    // 6. `remote:write` (`set_remote_access` on Desktop dispatch with port 0).
    let mut remote_config = RemoteAccessConfig::default();
    remote_config.http = HttpAccessConfig {
        port: Some(0),
        ..remote_config.http
    };
    for (grant, is_full) in [(holding(Resource::Remote, Access::Write), true)] {
        let error = fixture
            .rpc
            .call(
                RpcTransport::TauriIpc,
                "set_remote_access",
                desktop_caller(grant),
                json!({ "config": remote_config }),
            )
            .await
            .unwrap_err();
        let body = serde_json::to_value(&error).unwrap();
        if is_full {
            assert_eq!(body["domain_error"]["kind"]["domain"], "config");
            assert_eq!(
                body["domain_error"]["kind"]["error"]["kind"],
                "invalid_remote_access"
            );
            assert!(body["domain_error"]["detail"].is_string());
        } else {
            assert_no_canary(&body, &[]);
            assert_eq!(body["domain_error"]["kind"]["domain"], "public");
            assert_eq!(body["domain_error"]["kind"]["error"]["domain"], "config");
            assert_eq!(
                body["domain_error"]["kind"]["error"]["error"]["kind"],
                "invalid_remote_access"
            );
            assert_eq!(
                body["domain_error"]["kind"]["error"]["error"]["reason"],
                "port_zero"
            );
        }
    }

    // 7. Typed `CoreLogCommandError` projection (used by `clear_core_logs` on `logs:write`)
    //    emits public `CoreLogRead` `IpcError` on `Public` visibility and rich `CoreLogError` on `Full`.
    let core_log_secret =
        CoreLogError::Unavailable("sqlite path /home/secret/core-logs.db failed".to_owned());
    let settings_cmd_error: CoreLogCommandError = core_log_secret.clone().into();
    let public_envelope = application_error_for(ResponseVisibility::Public, &settings_cmd_error);
    let public_json = serde_json::to_value(&public_envelope).unwrap();
    assert_no_canary(&public_json, &["/home/secret/core-logs.db", "sqlite path"]);
    assert_eq!(public_json["domain_error"]["kind"]["domain"], "public");
    assert_eq!(
        public_json["domain_error"]["kind"]["error"]["domain"],
        "core_log_read"
    );
    assert_eq!(
        public_json["domain_error"]["kind"]["error"]["error"]["kind"],
        "unavailable"
    );
    let full_envelope = application_error_for(ResponseVisibility::Full, &settings_cmd_error);
    let full_json = serde_json::to_value(&full_envelope).unwrap();
    assert_eq!(full_json["domain_error"]["kind"], "unavailable");
    assert_eq!(
        full_json["domain_error"]["message"],
        "sqlite path /home/secret/core-logs.db failed"
    );
    fixture.shutdown().await;
}

#[tokio::test]
async fn transport_parse_route_and_admission_ordering_enforce_public_privacy() {
    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();
    // `list_log_files` requires `logs:read`.
    let read_only = reader(Resource::Logs);
    let full_auth = writer(Resource::Logs);

    // 1. Admission ordering: missing HTTP auth (401) precedes malformed body / unknown method / errors.
    let unauth = router
        .clone()
        .oneshot(
            Request::post("/bridge/rpc")
                .header("content-type", "application/json")
                .body(Body::from("{secret-unauth-body"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

    // 2. A malformed HTTP JSON body has no admitted resource, so the snippet is hidden from every
    //    caller.
    for (auth, is_full) in [(&read_only, false), (&full_auth, false)] {
        let response = with_http_auth(router.clone(), auth.clone())
            .oneshot(
                Request::post("/bridge/rpc")
                    .header("content-type", "application/json")
                    .body(Body::from("{secret-malformed-json-canary"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body: serde_json::Value =
            serde_json::from_slice(&to_bytes(response.into_body(), usize::MAX).await.unwrap())
                .unwrap();
        assert_eq!(body["kind"], "invalid_params");
        if is_full {
            assert!(
                body["message"]
                    .as_str()
                    .unwrap()
                    .contains("key must be a string")
                    || body["message"].as_str().unwrap().contains("EOF")
                    || body["message"].as_str().unwrap().len() > 20
            );
        } else {
            assert_no_canary(&body, &["secret-malformed-json-canary"]);
            assert_eq!(body["message"], "invalid parameters");
        }
    }

    // 3. Valid JSON envelope with offending parameter key/value hides value on Public.
    for (auth, is_full) in [(&read_only, false), (&full_auth, true)] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            "list_log_files",
            json!({ "source": { "secret_param_canary": 1 } }),
            None,
            Some(auth.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["kind"], "invalid_params");
        if is_full {
            assert!(
                body["message"]
                    .as_str()
                    .unwrap()
                    .contains("secret_param_canary")
            );
        } else {
            assert_no_canary(&body, &["secret_param_canary"]);
            assert_eq!(body["message"], "invalid parameters");
        }
    }

    // 4. An unknown method has no admitted resource, so its name is hidden from every caller.
    let secret_method = "secret_method_canary_fn";
    for (auth, is_full) in [(&read_only, false), (&full_auth, false)] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            secret_method,
            json!({}),
            None,
            Some(auth.clone()),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        assert_eq!(body["kind"], "unknown_method");
        if is_full {
            assert!(body["message"].as_str().unwrap().contains(secret_method));
        } else {
            assert_no_canary(&body, &[secret_method]);
        }
    }

    // 5. `/bridge/events` rejects invalid query / unknown event without echoing secret canary on Public.
    let secret_event = "secret_event_canary";
    let unknown_event = with_http_auth(router.clone(), read_only.clone())
        .oneshot(
            Request::get(format!("/bridge/events?name={secret_event}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unknown_event.status(), StatusCode::NOT_FOUND);
    let unknown_event_body: serde_json::Value = serde_json::from_slice(
        &to_bytes(unknown_event.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(unknown_event_body["kind"], "unknown_method");
    assert_no_canary(&unknown_event_body, &[secret_event]);

    let bad_query = with_http_auth(router, read_only)
        .oneshot(
            Request::get("/bridge/events?name=first_secret&name=secret_query_canary")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_query.status(), StatusCode::BAD_REQUEST);
    let bad_query_body: serde_json::Value =
        serde_json::from_slice(&to_bytes(bad_query.into_body(), usize::MAX).await.unwrap())
            .unwrap();
    assert_eq!(bad_query_body["kind"], "invalid_params");
    assert_no_canary(&bad_query_body, &["first_secret", "secret_query_canary"]);

    fixture.shutdown().await;
}

#[test]
fn nested_commit_aborted_projection_scrubs_paths_and_urls_but_keeps_core_metadata() {
    #[derive(Debug)]
    struct WrappedCoreCommit {
        core: CoreError,
        ipc: IpcError,
    }

    impl std::fmt::Display for WrappedCoreCommit {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            write!(f, "{}: {}", self.core, self.ipc)
        }
    }

    impl std::error::Error for WrappedCoreCommit {
        fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
            Some(&self.core)
        }
    }

    let secret_path = "/home/alice/.config/nyanpasu/profiles/secret.yaml";
    let secret_url = "https://alice:hunter2@sub.secret.invalid/clash?tok=999";
    let op_id = OperationId::generate();
    let core_failure = CoreFailure {
        kind: Some(CoreErrorKind::InvalidConfig),
        message: format!("failed loading {secret_path} from {secret_url}"),
        retryable: true,
        operation_id: Some(op_id.to_string()),
    };
    let commit_err = ProfilesError::Commit {
        uid: Some(serde_json::from_value(json!("secret-uid")).unwrap()),
        path: Some(serde_json::from_value(json!("secret/managed-profile.yaml")).unwrap()),
        source: CommitAborted::RuntimeFailed {
            errors: vec![
                Arc::new(RuntimeError::ApplyRuntime {
                    failure: core_failure,
                    candidate_snapshot_id: Some(candidate_canary()),
                }),
                Arc::new(RuntimeError::ConfigurationNotInEffect {
                    reason: format!("waiting on {secret_url}"),
                    candidate_snapshot_id: Some(candidate_canary()),
                }),
            ],
            source: Box::new(io::Error::other(format!("raw cause {secret_url}"))),
        },
        cleanup_failures: vec![ProfilesError::ShuttingDown],
    };
    let ipc = IpcError::from(commit_err);

    let public_rpc: RpcError = application_error_for(ResponseVisibility::Public, &ipc);
    let wire = serde_json::to_value(&public_rpc).unwrap();
    assert_no_canary(
        &wire,
        &[
            secret_path,
            secret_url,
            "alice",
            "hunter2",
            "sub.secret.invalid",
            "secret-uid",
            CANDIDATE_CANARY,
        ],
    );
    assert_eq!(wire["domain_error"]["kind"]["domain"], "public");
    assert_eq!(wire["domain_error"]["kind"]["error"]["domain"], "profiles");
    assert_eq!(
        wire["domain_error"]["kind"]["error"]["error"]["kind"],
        "commit"
    );
    assert_eq!(
        wire["domain_error"]["kind"]["error"]["error"]["source"]["kind"],
        "runtime_failed"
    );
    assert!(
        wire["domain_error"]["kind"]["error"]["error"]["source"]
            .get("runtime")
            .is_none(),
        "{wire}"
    );
    assert_eq!(
        wire["domain_error"]["kind"]["error"]["error"]["source"]["runtime_causes"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        wire["domain_error"]["kind"]["error"]["error"]["source"]["runtime_causes"][1]["kind"],
        "configuration_not_in_effect"
    );

    // Rich caller still receives full diagnostics and `detail`.
    let full_rpc = application_error_for(ResponseVisibility::Full, &ipc);
    let full_wire = serde_json::to_value(&full_rpc).unwrap();
    assert!(
        serde_json::to_string(&full_wire)
            .unwrap()
            .contains("hunter2")
    );
    assert!(full_wire["domain_error"]["detail"].is_string());

    // Source chain carrying `CoreError` preserves code, retryable, and operation_id on Public.
    let wrapped = WrappedCoreCommit {
        core: CoreError {
            kind: Some(CoreErrorKind::InvalidConfig),
            message: format!("secret core message {secret_url}"),
            retryable: true,
            operation_id: Some(op_id),
        },
        ipc,
    };
    let core_only_public = application_error_for(ResponseVisibility::Public, &wrapped);
    let core_wire = serde_json::to_value(&core_only_public).unwrap();
    assert_no_canary(&core_wire, &[secret_url, "hunter2"]);
    assert_eq!(core_only_public.code.as_deref(), Some("invalid_config"));
    assert_eq!(core_only_public.retryable, Some(true));
    assert_eq!(core_only_public.operation_id, Some(op_id.to_string()));
    assert_eq!(core_wire["domain_error"]["kind"]["domain"], "public");
    assert_eq!(core_wire["domain_error"]["kind"]["error"]["domain"], "core");

    // Unclassified source without CoreError emits `unknown` + fixed message.
    let plain = io::Error::other(format!("raw io error on {secret_path}"));
    let public_plain = application_error_for(ResponseVisibility::Public, &plain);
    let plain_wire = serde_json::to_value(&public_plain).unwrap();
    assert_no_canary(&plain_wire, &[secret_path]);
    assert_eq!(plain_wire["message"], "internal error");
    assert_eq!(plain_wire["domain_error"]["kind"]["domain"], "unknown");
}

fn canary_degraded_outcome(
    value: &str,
    secret_path: &str,
    secret_url: &str,
    secret_diag: &str,
) -> nyanpasu_runtime_values::runtime::MutationOutcome<String> {
    use nyanpasu_config::profile::ProfileId;
    use nyanpasu_contracts::profiles::error::ProfileFileError;
    use nyanpasu_runtime_values::{
        profiles::ProfilesError,
        runtime::{
            CommitReceipt, Degradation, DegradationPhase, DegradationReason, MutationOutcome,
            RuntimeCommitStatus,
        },
        runtime_error::RuntimeError,
    };

    let secret_profile: ProfileId = "secret-profile-uid".parse().unwrap();
    MutationOutcome::CommittedDegraded {
        value: value.to_owned(),
        commits: vec![CommitReceipt {
            operation_id: Some("op_layer10_canary".to_owned()),
            domain: "profiles".to_owned(),
            source_version: 42,
            runtime: RuntimeCommitStatus::Deferred,
        }],
        notifications_pending: true,
        degradations: vec![
            Degradation {
                phase: DegradationPhase::RuntimeApply,
                reason: DegradationReason::RuntimeDeferred {
                    cause: Arc::new(RuntimeError::CoreRejectedConfig {
                        core_kind: None,
                        message: format!("failed inspecting {secret_path} at {secret_url}"),
                        candidate_snapshot_id: Some(candidate_canary()),
                    }),
                },
                message: format!("recovery failed: {secret_diag}"),
                retryable: true,
            },
            Degradation {
                phase: DegradationPhase::SystemEffect,
                reason: DegradationReason::ProfileAutoActivationFailed {
                    profile: secret_profile.clone(),
                    cause: Arc::new(ProfilesError::ReadProfileFile {
                        uid: secret_profile,
                        source: ProfileFileError::InspectPath {
                            path: std::path::Path::new(secret_path).into(),
                            source: std::io::Error::other(secret_diag),
                        },
                    }),
                },
                message: format!("activation failed: {secret_url}"),
                retryable: false,
            },
        ],
    }
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_read_mutation(
    secret_path: String,
    secret_url: String,
    secret_diag: String,
) -> nyanpasu_rpc_protocol::types::RpcMutationOutcome<String> {
    canary_degraded_outcome("read-committed-ok", &secret_path, &secret_url, &secret_diag).into()
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_proxy_mutation(
    secret_path: String,
    secret_url: String,
    secret_diag: String,
) -> nyanpasu_rpc_protocol::types::RpcMutationOutcome<String> {
    canary_degraded_outcome(
        "proxy-committed-ok",
        &secret_path,
        &secret_url,
        &secret_diag,
    )
    .into()
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_profile_mutation(
    secret_path: String,
    secret_url: String,
    secret_diag: String,
) -> nyanpasu_rpc_protocol::types::RpcMutationOutcome<String> {
    canary_degraded_outcome(
        "profile-committed-ok",
        &secret_path,
        &secret_url,
        &secret_diag,
    )
    .into()
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_settings_mutation(
    secret_path: String,
    secret_url: String,
    secret_diag: String,
) -> nyanpasu_rpc_protocol::types::RpcMutationOutcome<String> {
    canary_degraded_outcome(
        "settings-committed-ok",
        &secret_path,
        &secret_url,
        &secret_diag,
    )
    .into()
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_system_mutation(
    secret_path: String,
    secret_url: String,
    secret_diag: String,
) -> nyanpasu_rpc_protocol::types::RpcMutationOutcome<String> {
    canary_degraded_outcome(
        "system-committed-ok",
        &secret_path,
        &secret_url,
        &secret_diag,
    )
    .into()
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_remote_admin_mutation(
    secret_path: String,
    secret_url: String,
    secret_diag: String,
) -> nyanpasu_rpc_protocol::types::RpcMutationOutcome<String> {
    canary_degraded_outcome(
        "remote-admin-committed-ok",
        &secret_path,
        &secret_url,
        &secret_diag,
    )
    .into()
}

#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_app_update_mutation(
    secret_err: String,
    secret_endpoint: String,
    secret_body: String,
) -> nyanpasu_rpc_protocol::types::RpcAppUpdateOutcome {
    use nyanpasu_config::application::UpdateSource;
    use nyanpasu_runtime_values::app_update::{
        AppUpdatePhase, AppUpdateRelease, AppUpdateSnapshot,
    };

    AppUpdateSnapshot {
        core_compatibility: None,
        revision: 9,
        phase: AppUpdatePhase::Failed,
        release: Some(AppUpdateRelease {
            version: "2.3.4".to_owned(),
            date: Some("2026-11-14T00:00:00Z".to_owned()),
            body: Some(secret_body),
        }),
        downloaded: 512,
        total: Some(2048),
        speed: 64.5,
        source: Some(UpdateSource::Github),
        error: Some(secret_err),
        last_checked_at: Some("2026-11-14T00:00:00Z".to_owned()),
        supported: true,
        endpoints: vec![secret_endpoint],
    }
    .into()
}

/// The live network reading of the host and the rule that matched it, with a refusal text that
/// echoes both: everything `NetworkAutomationStatus` can hold that names the user's network.
#[nyanpasu_rpc::rpc(privacy, expose = [http])]
fn privacy_canary_network_status(
    secret_ssid: String,
    secret_mac: String,
    secret_rule: String,
) -> nyanpasu_rpc_protocol::types::RpcNetworkAutomationStatus {
    use nyanpasu_config::application::{
        InterfaceKind, NetworkMatch, NetworkObservation, NetworkState, WifiName,
    };
    use nyanpasu_runtime_values::network_automation::{
        MechanismOutcome, MechanismOutcomes, NetworkAutomationApplication, NetworkAutomationStatus,
    };

    NetworkAutomationStatus {
        supported: true,
        network: Some(NetworkState::Online {
            network: NetworkObservation {
                interface_kind: InterfaceKind::Wifi,
                wifi: WifiName::Known {
                    ssid: secret_ssid.clone(),
                },
                gateway_mac: Some(secret_mac.clone()),
            },
        }),
        applied: Some(NetworkAutomationApplication {
            matched: NetworkMatch::Rule { id: secret_rule },
            outcomes: MechanismOutcomes {
                system_proxy: MechanismOutcome::Enabled,
                tun: MechanismOutcome::Failed {
                    message: format!("refused on {secret_ssid} behind {secret_mac}"),
                },
                transparent_proxy: MechanismOutcome::Unchanged,
            },
        }),
    }
    .into()
}

#[tokio::test]
async fn network_automation_status_reply_drops_the_network_for_readers() {
    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();
    let params = json!({
        "secretSsid": "ssid-canary",
        "secretMac": "aa:bb:cc:dd:ee:ff",
        "secretRule": "rule-canary",
    });

    // A `system` reader learns what the switches did, not which network it was on.
    let (status, public) = rpc_for_test_call_with_auth(
        &router,
        "privacy_canary_network_status",
        params.clone(),
        None,
        Some(reader(Resource::System)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{public}");
    assert_no_canary(
        &public,
        &["ssid-canary", "aa:bb:cc", "rule-canary", "refused on"],
    );
    assert_eq!(
        public,
        json!({
            "supported": true,
            "applied": {
                "matched_rule": true,
                "outcomes": {
                    "system_proxy": "enabled",
                    "tun": "failed",
                    "transparent_proxy": "unchanged",
                },
            },
        })
    );

    // A `system` writer keeps the full reading.
    let (status, full) = rpc_for_test_call_with_auth(
        &router,
        "privacy_canary_network_status",
        params,
        None,
        Some(writer(Resource::System)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{full}");
    assert_eq!(full["network"]["network"]["wifi"]["ssid"], "ssid-canary");
    assert_eq!(
        full["network"]["network"]["gateway_mac"],
        "aa:bb:cc:dd:ee:ff"
    );
    assert_eq!(full["applied"]["matched"]["id"], "rule-canary");
    fixture.shutdown().await;
}

/// A refused policy names its rule, Wi-Fi name and gateway address in the full diagnostic, which
/// the `system` writer that sent it receives. A redacted reply says only that the policy was
/// invalid.
#[tokio::test]
async fn refused_network_rules_name_nothing_when_redacted() {
    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();
    let patch = json!({"patch": {"network_automation": {
        "enabled": false,
        "rules": [{
            "id": "rule-id-canary",
            "name": "rule-name-canary",
            "conditions": {"gateway_mac": "mac-canary", "wifi_ssid": "ssid-canary"},
        }],
    }}});

    let (status, full) = rpc_for_test_call_with_auth(
        &router,
        "patch_system_settings",
        patch,
        None,
        Some(writer(Resource::System)),
    )
    .await;
    assert_ne!(status, StatusCode::OK, "{full}");
    assert!(
        full.to_string().contains("rule-name-canary"),
        "the editor's caller keeps the reason: {full}"
    );

    let refused = IpcError::from(
        nyanpasu_core::state::config_error::ConfigError::InvalidNetworkAutomation {
            reason: "rule rule-name-canary on ssid-canary via mac-canary".to_owned(),
        },
    );
    let public =
        serde_json::to_value(application_error_for(ResponseVisibility::Public, &refused)).unwrap();
    assert_no_canary(&public, &["rule-name-canary", "mac-canary", "ssid-canary"]);
    assert_eq!(public["domain_error"]["kind"]["domain"], "public");
    assert_eq!(public["domain_error"]["kind"]["error"]["domain"], "config");
    assert_eq!(
        public["domain_error"]["kind"]["error"]["error"]["kind"],
        "invalid_network_automation"
    );
    fixture.shutdown().await;
}

#[tokio::test]
async fn dispatched_committed_degraded_outcome_projects_safely_for_every_resource() {
    use nyanpasu_rpc_protocol::types::ReceivedMutationOutcome;

    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();

    let secret_path = "/Users/alice/.config/clash-nyanpasu/secret.yaml";
    let secret_url = "https://user:hunter2@secret-canary.invalid/sub";
    let secret_diag = "raw-host-diagnostic-token";

    let cases = [
        (
            Resource::Proxy,
            "privacy_canary_read_mutation",
            "read-committed-ok",
        ),
        (
            Resource::Proxy,
            "privacy_canary_proxy_mutation",
            "proxy-committed-ok",
        ),
        (
            Resource::Profile,
            "privacy_canary_profile_mutation",
            "profile-committed-ok",
        ),
        (
            Resource::Settings,
            "privacy_canary_settings_mutation",
            "settings-committed-ok",
        ),
        (
            Resource::System,
            "privacy_canary_system_mutation",
            "system-committed-ok",
        ),
        (
            Resource::Remote,
            "privacy_canary_remote_admin_mutation",
            "remote-admin-committed-ok",
        ),
    ];

    for (resource, method, expected_value) in cases {
        let expected_full = serde_json::to_value(canary_degraded_outcome(
            expected_value,
            secret_path,
            secret_url,
            secret_diag,
        ))
        .unwrap();

        let (public_status, public_body) = rpc_for_test_call_with_auth(
            &router,
            method,
            json!({
                "secretPath": secret_path,
                "secretUrl": secret_url,
                "secretDiag": secret_diag,
            }),
            None,
            Some(reader(resource)),
        )
        .await;
        assert_eq!(public_status, StatusCode::OK, "{method}: {public_body}");
        assert_no_canary(
            &public_body,
            &[
                secret_path,
                secret_url,
                secret_diag,
                "hunter2",
                "secret-profile-uid",
                CANDIDATE_CANARY,
            ],
        );
        assert_eq!(public_body["status"], "committed_degraded");
        assert_eq!(public_body["value"], expected_value);
        assert_eq!(public_body["notifications_pending"], true);
        assert!(
            public_body["commits"][0]["operation_id"]
                .as_str()
                .is_some_and(|id| !id.is_empty()),
            "missing commit operation_id: {public_body}"
        );
        assert_eq!(public_body["commits"][0]["domain"], "profiles");
        assert_eq!(public_body["commits"][0]["source_version"], 42);
        assert_eq!(public_body["commits"][0]["runtime"], "deferred");
        assert_eq!(public_body["degradations"][0]["phase"], "runtime_apply");
        assert_eq!(public_body["degradations"][0]["retryable"], true);
        assert!(public_body["degradations"][0].get("message").is_none());
        assert_eq!(
            public_body["degradations"][0]["reason"]["code"],
            "runtime_deferred"
        );
        assert_eq!(
            public_body["degradations"][0]["reason"]["cause"]["kind"],
            "core_rejected_config"
        );
        assert_eq!(
            public_body["degradations"][1]["reason"]["code"],
            "profile_auto_activation_failed"
        );
        assert_eq!(public_body["degradations"][1]["retryable"], false);
        assert!(public_body["degradations"][1].get("message").is_none());
        let decoded_public: ReceivedMutationOutcome<String> =
            serde_json::from_value(public_body.clone()).unwrap();
        assert!(matches!(decoded_public, ReceivedMutationOutcome::Public(_)));

        let (full_status, full_body) = rpc_for_test_call_with_auth(
            &router,
            method,
            json!({
                "secretPath": secret_path,
                "secretUrl": secret_url,
                "secretDiag": secret_diag,
            }),
            None,
            Some(writer(resource)),
        )
        .await;
        assert_eq!(full_status, StatusCode::OK, "{method} full: {full_body}");
        assert_eq!(full_body, expected_full);
        assert_eq!(
            full_body["degradations"][0]["reason"]["cause"]["candidate_snapshot_id"],
            CANDIDATE_CANARY
        );
        let decoded_full: ReceivedMutationOutcome<String> =
            serde_json::from_value(full_body).unwrap();
        assert!(matches!(decoded_full, ReceivedMutationOutcome::Full(_)));
    }

    fixture.shutdown().await;
}

#[tokio::test]
async fn app_update_outcome_and_event_project_safely_for_readers() {
    use futures::StreamExt as _;
    use nyanpasu_core::client::app_update::AppUpdateEventSink as _;
    use nyanpasu_runtime_values::app_update::{
        AppUpdatePhase, AppUpdateRelease, AppUpdateSnapshot,
    };

    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();

    let secret_err = "raw updater failure at /var/lib/secret-installer";
    let secret_endpoint = "https://token:pw@internal-mirror.invalid/release.json";
    let secret_body = "private changelog notes";

    // System-only caller sees safe AppUpdateSummary (no error/endpoints/release.body)
    // while retaining the bounded non-sensitive UpdateSource enum variant.
    let (status, public_body) = rpc_for_test_call_with_auth(
        &router,
        "privacy_canary_app_update_mutation",
        json!({
            "secretErr": secret_err,
            "secretEndpoint": secret_endpoint,
            "secretBody": secret_body,
        }),
        None,
        Some(reader(Resource::System)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{public_body}");
    assert_no_canary(&public_body, &[secret_err, secret_endpoint, secret_body]);
    assert_eq!(public_body["phase"], "failed");
    assert_eq!(public_body["has_error"], true);
    assert_eq!(public_body["source"], "github");
    assert_eq!(public_body["downloaded"], 512);
    assert_eq!(public_body["total"], 2048);
    assert_eq!(public_body["release"]["version"], "2.3.4");
    assert!(public_body["release"].get("body").is_none());
    assert!(public_body.get("endpoints").is_none());
    assert!(public_body.get("error").is_none());

    // A `system` writer receives the full AppUpdateSnapshot.
    let (full_status, full_body) = rpc_for_test_call_with_auth(
        &router,
        "privacy_canary_app_update_mutation",
        json!({
            "secretErr": secret_err,
            "secretEndpoint": secret_endpoint,
            "secretBody": secret_body,
        }),
        None,
        Some(writer(Resource::System)),
    )
    .await;
    assert_eq!(full_status, StatusCode::OK, "{full_body}");
    assert_eq!(full_body["error"], secret_err);
    assert_eq!(full_body["endpoints"], json!([secret_endpoint]));
    assert_eq!(full_body["release"]["body"], secret_body);
    assert_eq!(full_body["source"], "github");

    // BusAppUpdateEventSink emits AppUpdateSummaryChanged beside AppUpdateStateChanged. Both
    // require `system:read`; the state is sensitive and events are not redacted, so a client that
    // must not see it subscribes to the summary alone, which carries no secret.
    let revocation = tokio_util::sync::CancellationToken::new();
    let mut sse_req = Request::get("/bridge/events?name=app-update-summary-changed")
        .body(Body::empty())
        .unwrap();
    sse_req
        .extensions_mut()
        .insert(token(Grant::Role(nyanpasu_contracts::auth::Role::Viewer)));
    sse_req
        .extensions_mut()
        .insert(crate::http::HttpSessionRevocation(
            revocation.clone(),
            Arc::new(None),
        ));
    let response = router.clone().oneshot(sse_req).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let mut stream = response.into_body().into_data_stream();
    let _ready = stream.next().await.unwrap().unwrap();

    let sink = crate::events::BusAppUpdateEventSink::new(fixture.rpc.dependencies.events.clone());
    sink.publish(AppUpdateSnapshot {
        core_compatibility: None,
        revision: 11,
        phase: AppUpdatePhase::Failed,
        release: Some(AppUpdateRelease {
            version: "2.3.4".to_owned(),
            date: None,
            body: Some(secret_body.to_owned()),
        }),
        downloaded: 100,
        total: Some(1000),
        speed: 12.0,
        source: Some(nyanpasu_config::application::UpdateSource::Github),
        error: Some(secret_err.to_owned()),
        last_checked_at: None,
        supported: true,
        endpoints: vec![secret_endpoint.to_owned()],
    });
    let chunk = stream.next().await.unwrap().unwrap();
    revocation.cancel();

    let sse_text = std::str::from_utf8(&chunk).unwrap().to_owned();
    assert!(
        sse_text.contains("\"phase\":\"failed\""),
        "expected safe summary SSE event: {sse_text}"
    );
    assert!(
        sse_text.contains("\"source\":\"github\""),
        "safe summary SSE event must carry bounded source variant: {sse_text}"
    );
    assert!(!sse_text.contains(secret_err));
    assert!(!sse_text.contains(secret_endpoint));
    assert!(!sse_text.contains(secret_body));

    fixture.shutdown().await;
}

#[tokio::test]
async fn sensitive_getters_need_their_domain_while_safe_summaries_stay_useful() {
    use nyanpasu_updater::{
        DownloadProgressState, DownloadStatus, DownloaderState, UpdaterProgressState,
        UpdaterProgressSummary, UpdaterState, UpdaterSummary,
    };

    let fixture = Fixture::new(false).await;
    let router = fixture.rpc.clone().router();

    // Sensitive getters require their domain's read, never another domain's.
    for (method, params) in [
        ("get_core_dir", json!({})),
        ("get_service_install_prompt", json!({})),
        ("get_core_agent_skills", json!({ "coreType": "mihomo" })),
        ("inspect_updater", json!({ "updaterId": 0 })),
    ] {
        let (status, body) = rpc_for_test_call_with_auth(
            &router,
            method,
            params,
            None,
            Some(reader(Resource::Profile)),
        )
        .await;
        assert_eq!(
            body["message"], "missing permission system:read",
            "{method} should require system:read"
        );
        assert_eq!(status, StatusCode::FORBIDDEN, "{method}");
    }

    // Writing another resource grants nothing here.
    for (method, params) in [
        ("get_core_agent_skills", json!({ "coreType": "mihomo" })),
        (
            "get_core_agent_skills_summary",
            json!({ "coreType": "mihomo" }),
        ),
        ("inspect_updater", json!({ "updaterId": 0 })),
        ("inspect_updater_summary", json!({ "updaterId": 0 })),
    ] {
        let (status, _) = rpc_for_test_call_with_auth(
            &router,
            method,
            params,
            None,
            Some(writer(Resource::Proxy)),
        )
        .await;
        assert_eq!(
            status,
            StatusCode::FORBIDDEN,
            "{method} must reject a proxy writer"
        );
    }

    // Safe CoreAgentSkillSummary remains readable by a `system` reader and exposes no `dir`.
    let (summary_status, summary_body) = rpc_for_test_call_with_auth(
        &router,
        "get_core_agent_skills_summary",
        json!({ "coreType": "mihomo" }),
        None,
        Some(reader(Resource::System)),
    )
    .await;
    assert_eq!(summary_status, StatusCode::OK, "{summary_body}");
    let summary_json = serde_json::to_string(&summary_body).unwrap();
    assert!(!summary_json.contains("\"dir\""), "{summary_json}");

    // Failed updater and downloader states stay failed without raw diagnostic text.
    let secret_updater_err = "failed replacing /usr/local/bin/mihomo-secret";
    let secret_dl_err = "TLS error on https://user:pw@mirror.invalid/core.gz";
    let failed_updater = UpdaterSummary {
        id: 7,
        state: UpdaterState::Failed(secret_updater_err.to_owned()),
        downloader: DownloadStatus {
            state: DownloaderState::Failed(secret_dl_err.to_owned()),
            downloaded: 256,
            total: 1024,
            speed: 0.0,
        },
    };
    let safe_updater = UpdaterProgressSummary::from(&failed_updater);
    assert_eq!(safe_updater.id, 7);
    assert_eq!(safe_updater.state, UpdaterProgressState::Failed);
    assert_eq!(safe_updater.downloader.state, DownloadProgressState::Failed);
    let safe_wire = serde_json::to_value(&safe_updater).unwrap();
    assert_no_canary(
        &safe_wire,
        &[secret_updater_err, secret_dl_err, "mirror.invalid"],
    );
    assert_eq!(safe_wire["state"], "failed");
    assert_eq!(safe_wire["downloader"]["state"], "failed");
    assert_eq!(safe_wire["downloader"]["downloaded"], 256);
    assert_eq!(safe_wire["downloader"]["total"], 1024);

    fixture.shutdown().await;
}
