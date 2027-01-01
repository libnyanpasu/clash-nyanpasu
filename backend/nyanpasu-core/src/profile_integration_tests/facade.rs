//! Facade integration with real profile, log, backup and runtime files.

use super::test_support::{test_client_args_with_endpoint, test_client_with_fetcher};
use crate::{
    client::{
        NyanpasuClient, test_support,
        test_support::{
            TestCheckAnswer, TestControlEndpoint,
            facade::{local_config_request, test_client},
            minimal_file_profile_request, test_runtime_paths,
        },
    },
    utils::test_support::test_paths,
};
use nyanpasu_contracts::profiles::ports::MockSubscriptionFetcher;
#[cfg(unix)]
use nyanpasu_contracts::profiles::ports::{
    CleanupOutcome, MaterializationReconcileReport, MockProfileMaterializationPort,
    PreparedCleanup, PreparedMaterialization,
};
#[cfg(unix)]
use std::path::PathBuf;
use std::sync::Arc;
use tempfile::tempdir;
/// Restores a directory's unix mode on drop so tempdir cleanup stays reliable
/// after permission-poison tests.
#[cfg(unix)]
struct RestoreDirMode {
    path: PathBuf,
    mode: u32,
}
#[cfg(unix)]
impl Drop for RestoreDirMode {
    fn drop(&mut self) {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&self.path, std::fs::Permissions::from_mode(self.mode));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn process_logs_are_bounded_and_independent_of_the_controller() {
    use nyanpasu_contracts::logs::LogSource;
    use nyanpasu_logging::{Direction, Filter, Level, LogError, OpenLogs, QueryLogs};
    let dir = tempdir().unwrap();
    let client = test_client(&dir).await;
    let logs = client.local_process_log_dir().unwrap();
    std::fs::create_dir_all(&logs).unwrap();
    std::fs::write(logs.join("other.jsonl"), "ignored").unwrap();
    std::fs::write(logs.join("core-000001.jsonl"), "{}\n").unwrap();
    let line = r#"{"t":"log","at":101,"kind":"mihomo","stream":"stderr","epoch":4,"level":"fatal","message":"invalid YAML\nline 8","truncated":true}"#;
    std::fs::write(
        logs.join("core-000002.jsonl"),
        format!("{line}\n{{\"t\":\"gap\",\"at\":102,\"dropped\":2}}\n{{"),
    )
    .unwrap();
    let info = client.process_log_info().await.unwrap();
    assert!(!info.service && info.supported);
    assert_eq!(info.files.len(), 2);
    assert_eq!(info.files[0].name, "core-000002.jsonl");
    let source = LogSource::CoreProcess;
    let open = |file| {
        client.open_log_session(
            source,
            "viewer".into(),
            OpenLogs {
                request_id: "test".into(),
                file,
            },
        )
    };
    assert_eq!(
        open(Some("../core-000001.jsonl".into())).await.unwrap_err(),
        LogError::FileGone
    );
    let session = open(None).await.unwrap();
    let request = QueryLogs {
        session: session.id.clone(),
        direction: Direction::Latest,
        filter: Filter {
            from_ms: Some(100),
            to_ms: Some(102),
            text: Some("yaml".into()),
            ..Filter::default()
        },
        cursor: None,
        limit: 20,
    };
    assert_eq!(
        client
            .query_logs(source, "other".into(), request.clone())
            .await
            .unwrap_err(),
        LogError::SessionExpired
    );
    let page = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let page = client
                .query_logs(source, "viewer".into(), request.clone())
                .await
                .unwrap();
            if !page.building {
                break page;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert_eq!(page.rows.len(), 1);
    assert_eq!(page.rows[0].timestamp.as_deref(), Some("101"));
    assert_eq!(page.rows[0].message, "invalid YAML\nline 8");
    assert_eq!(page.rows[0].level, Level::Fatal);
    assert!(page.rows[0].truncated);
    let mut before = request;
    before.filter.to_ms = Some(101);
    let excluded = client
        .query_logs(source, "viewer".into(), before)
        .await
        .unwrap();
    assert!(excluded.rows.is_empty());
    client
        .close_log_session(source, "viewer".into(), session.id)
        .await
        .unwrap();
    let snapshot = client.export_process_logs(1024).await.unwrap().unwrap();
    assert_eq!(snapshot.name, "core-000002.jsonl");
    assert_eq!(snapshot.lines.len(), 2);
    assert!(snapshot.truncated);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn logs_facade_reads_app_files_and_degrades_service_independently() {
    use nyanpasu_contracts::logs::LogSource;
    use nyanpasu_logging::{Direction, Filter, LogError, OpenLogs, QueryLogs};
    let dir = tempdir().unwrap();
    let paths = test_paths(dir.path(), dir.path().join("data"));
    std::fs::create_dir_all(paths.app_logs_dir()).unwrap();
    std::fs::write(
        paths
            .app_logs_dir()
            .join("clash-nyanpasu.2026-09-11.app.log"),
        b"{\"level\":\"INFO\",\"fields\":{\"message\":\"app own log\"}}\n",
    )
    .unwrap();
    let client = test_client(&dir).await;
    (async {
        assert_eq!(
            client.list_log_files(LogSource::App).await.unwrap().len(),
            1
        );
        assert_eq!(
            client.list_log_files(LogSource::Service).await.unwrap_err(),
            LogError::Unsupported
        );
        let session = client
            .open_log_session(
                LogSource::App,
                "window".into(),
                OpenLogs {
                    request_id: "first".into(),
                    file: None,
                },
            )
            .await
            .unwrap();
        let page = tokio::time::timeout(std::time::Duration::from_secs(3), async {
            loop {
                let page = client
                    .query_logs(
                        LogSource::App,
                        "window".into(),
                        QueryLogs {
                            session: session.id.clone(),
                            filter: Filter::default(),
                            direction: Direction::Latest,
                            cursor: None,
                            limit: 200,
                        },
                    )
                    .await
                    .unwrap();
                if !page.building {
                    break page;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert_eq!(page.rows[0].message, "app own log");
        client
            .close_log_session(LogSource::App, "window".into(), session.id)
            .await
            .unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn manual_backups_keep_the_newest_three_and_leave_migration_backups() {
    let dir = tempdir().expect("tempdir should be created");
    let backups = dir.path().join("data").join("backups");
    let migration = backups.join("migration-20250101T000000Z-1.0.0-to-2.0.0");
    std::fs::create_dir_all(&migration).unwrap();

    let names = (async {
        let client = test_client(&dir).await;
        let mut names = Vec::new();
        for _ in 0..4 {
            names.push(client.create_config_backup().await.unwrap().name);
        }
        assert_eq!(client.backups_dir().unwrap(), backups);
        names
    })
    .await;

    let mut kept: Vec<_> = std::fs::read_dir(&backups)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("manual-"))
        .collect();
    kept.sort();
    let mut expected = names[1..].to_vec();
    expected.sort();
    assert_eq!(kept, expected);
    assert!(migration.exists());
}

#[tokio::test]
async fn reconcile_publishes_the_runtime_product_read_model() {
    let dir = tempdir().unwrap();
    let client = test_client(&dir).await;
    client.reconcile_core().await.unwrap();
    assert!(client.promoted_runtime().await.is_some());
    assert!(test_runtime_paths(&dir).product().exists());
}

#[tokio::test]
async fn reconcile_product_matches_the_published_snapshot() {
    let dir = tempdir().unwrap();
    let client = test_client(&dir).await;
    client.reconcile_core().await.unwrap();
    let snapshot = client.promoted_runtime().await.unwrap();
    assert_eq!(
        tokio::fs::read(test_runtime_paths(&dir).product())
            .await
            .unwrap(),
        snapshot.product_bytes()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn read_profile_file_returns_config_content_verbatim() {
    let dir = tempdir().unwrap();
    let client = test_client_with_fetcher(&dir, Arc::new(MockSubscriptionFetcher::new())).await;
    let content =
        "# upstream nodes\nproxies: []\n\nbase: &base { type: select }\nmode: rule # keep\n";
    let uid = client
        .add_profile(minimal_file_profile_request(), Some(content.into()))
        .await
        .unwrap()
        .into_value();

    assert_eq!(client.read_profile_file(uid).await.unwrap(), content);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn facade_add_activate_rebuilds_via_control_endpoint() {
    let dir = tempdir().unwrap();
    let client = test_client_with_fetcher(&dir, Arc::new(MockSubscriptionFetcher::new())).await;

    (async {
        let uid = client
            .add_profile(
                minimal_file_profile_request(),
                Some("proxies: []\nmode: rule\n".into()),
            )
            .await
            .expect("add")
            .into_value();
        client
            .activate_profile(Some(uid.clone()))
            .await
            .expect("activate");
        client.reconcile_core().await.expect("reconcile");
        let promoted = client
            .promoted_runtime()
            .await
            .expect("promoted runtime stored after rebuild");
        assert!(promoted.config().get("mixed-port").is_some());
        assert!(
            !promoted.exists_keys.is_empty(),
            "guard overrides must register applied fields"
        );
        let _ = promoted.postprocessing_output.clone();

        let lifecycle = test_support::workflow(&client).runtime();
        assert!(
            lifecycle
                .promoted
                .as_ref()
                .is_some_and(|current| current.identity_eq(promoted.as_ref()))
        );
        let path = client
            .get_profile_materialized_path(uid.clone())
            .await
            .unwrap();
        let expected_file = format!("{}.yaml", uid.0);
        assert_eq!(
            path.file_name().and_then(|name| name.to_str()),
            Some(expected_file.as_str())
        );
        let content = client.read_profile_file(uid.clone()).await.unwrap();
        assert!(content.contains("proxies"));
        client
            .save_profile_file(uid.clone(), "proxies: []\nmode: direct\n".into())
            .await
            .unwrap();
    })
    .await;
}

/// H2 E2E (Unix): Add commits, then post-commit `set_current_if_none` state
/// persistence fails via the production materialization `complete` seam
/// permission-poisoning the profiles parent. create_profile must return
/// `Ok(CommittedDegraded)` with the real ProfileId and keep current empty.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn facade_create_auto_activation_persist_failure_is_committed_degraded() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempdir().unwrap();
    let parent = dir.path().to_path_buf();
    let restore = RestoreDirMode {
        path: parent.clone(),
        mode: 0o755,
    };

    let mut materialization = MockProfileMaterializationPort::new();
    materialization
        .expect_reconcile()
        .returning(|_| Ok(MaterializationReconcileReport::default()));
    materialization
        .expect_prepare_file_first()
        .returning(|_, _, _| Ok(PreparedMaterialization::new("file".into())));
    materialization.expect_promote().returning(|_| Ok(()));
    let parent_for_complete = parent.clone();
    materialization.expect_complete().returning(move |_| {
        // After durable Add commit, block the subsequent profiles.yaml rewrite
        // that set_current_if_none needs for auto-activation.
        std::fs::set_permissions(&parent_for_complete, std::fs::Permissions::from_mode(0o555))
            .expect("poison profiles parent after Add complete");
        Ok(())
    });
    materialization.expect_compensate().returning(|_| Ok(()));
    materialization
        .expect_prepare_cleanup()
        .returning(|_, _| Ok(PreparedCleanup::new("cleanup".into())));
    materialization
        .expect_activate_cleanup()
        .returning(|_| Ok(()));
    materialization
        .expect_cancel_cleanup()
        .returning(|_| Ok(()));
    materialization
        .expect_retry_cleanup()
        .returning(|_, _| Ok(CleanupOutcome::Removed));

    (async {
        let client =
            test_support::facade::test_client_with_materialization(&dir, Arc::new(materialization))
                .await;

        let outcome = client
            .create_profile(local_config_request("local"), Some("proxies: []\n".into()))
            .await
            .expect("create must keep the committed ProfileId as Ok");
        // Restore before further assertions that may touch the temp dir.
        drop(restore);

        assert!(
            matches!(
                outcome,
                nyanpasu_runtime_values::runtime::MutationOutcome::CommittedDegraded { .. }
            ),
            "auto-activation hard failure after commit must be CommittedDegraded"
        );
        let uid = outcome.value().clone();
        assert!(
            outcome.degradations().iter().any(|item| matches!(
                item.reason,
                nyanpasu_runtime_values::runtime::DegradationReason::ProfileAutoActivationFailed { .. }
            )),
            "expected ProfileAutoActivationFailed, got {:?}",
            outcome.degradations()
        );
        assert!(
            outcome.degradations().iter().any(|item| {
                item.phase == nyanpasu_runtime_values::runtime::DegradationPhase::SystemEffect
                    && item.retryable
            }),
            "H2 degradation must be retryable SystemEffect"
        );

        let snapshot = client.get_profiles().await.unwrap();
        assert!(
            snapshot.items.contains_key(&uid),
            "committed item must remain after auto-activation failure"
        );
        assert!(
            snapshot.current.is_none(),
            "failed set_current_if_none must leave current unset"
        );
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn managed_edit_uses_candidate_bytes_and_rejects_invalid_runtime_without_overwriting_source()
{
    let dir = tempdir().unwrap();
    let endpoint = TestControlEndpoint::succeeding();
    endpoint.set_status(
        Some(nyanpasu_ipc::api::status::CoreStateDetail::Running { epoch: 1, pid: 7 }),
        Some(nyanpasu_core_manager::CoreKind::Mihomo),
    );
    let client =
        NyanpasuClient::try_new(test_client_args_with_endpoint(&dir, endpoint.clone()).await)
            .await
            .unwrap();
    (async {
        client.reconcile_core().await.unwrap();
        let uid = client
            .add_profile(
                minimal_file_profile_request(),
                Some("proxies: []\nmode: rule\n".into()),
            )
            .await
            .unwrap()
            .into_value();
        client.activate_profile(Some(uid.clone())).await.unwrap();
        let path = client
            .get_profile_materialized_path(uid.clone())
            .await
            .unwrap();
        let before = std::fs::read(&path).unwrap();
        let revision = client.get_profiles().await.unwrap().revision();
        endpoint.set_check_answer(TestCheckAnswer::Reject(
            nyanpasu_core_manager::CoreError::new(
                nyanpasu_core_manager::CoreErrorKind::InvalidConfig,
                "candidate rejected",
                false,
            ),
        ));
        assert!(
            client
                .save_profile_file(
                    uid.clone(),
                    "proxies: [{name: t6-fresh, type: direct}]\n".into()
                )
                .await
                .is_err()
        );
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert_eq!(client.get_profiles().await.unwrap().revision(), revision);
        endpoint.set_check_answer(TestCheckAnswer::Pass);
        client
            .save_profile_file(
                uid.clone(),
                "proxies: [{name: t6-fresh, type: direct}]\n".into(),
            )
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "proxies: [{name: t6-fresh, type: direct}]\n"
        );
        let runtime = client.promoted_runtime().await.unwrap();
        assert_eq!(
            runtime
                .config()
                .get("proxies")
                .and_then(yaml_serde::Value::as_sequence)
                .and_then(|items| items.first())
                .and_then(|item| item.get("name"))
                .and_then(yaml_serde::Value::as_str),
            Some("t6-fresh")
        );
        client.request_shutdown();
        client.wait_shutdown().await;
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn delete_profile_cascades_script_and_profile_scoped_storage_cleanup() {
    use nyanpasu_config::{
        profile::{
            LocalBinding, ManagedProfilePath, MaterializedFile, NewProfileRequest,
            ProfileDefinition, ProfileMetadata, ProfileSource, ScriptRuntime, ScriptTransform,
            TransformDefinition,
        },
        script_storage::{ScriptStoragePort as _, ScriptStorageScope},
    };
    use serde_json::json;

    fn script_transform_request(name: &str) -> NewProfileRequest {
        NewProfileRequest {
            metadata: ProfileMetadata {
                name: name.into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Transform {
                transform: TransformDefinition::Script(ScriptTransform {
                    source: ProfileSource::Local {
                        binding: LocalBinding::Managed {
                            materialized: MaterializedFile {
                                file: ManagedProfilePath::new("pending.js").unwrap(),
                                updated_at: None,
                            },
                        },
                    },
                    runtime: ScriptRuntime::JavaScript,
                    options: Default::default(),
                }),
            },
            folder: None,
        }
    }

    let dir = tempdir().unwrap();
    let client = test_client(&dir).await;

    let cfg_active = client
        .create_profile(
            local_config_request("active-cfg"),
            Some("proxies: [{name: a, type: direct}]\n".into()),
        )
        .await
        .unwrap()
        .value()
        .clone();
    let cfg_delete = client
        .create_profile(
            local_config_request("delete-cfg"),
            Some("proxies: [{name: b, type: direct}]\n".into()),
        )
        .await
        .unwrap()
        .value()
        .clone();
    let tx_one = client
        .create_profile(
            script_transform_request("tx-one"),
            Some("function main(c) { return c; }\n".into()),
        )
        .await
        .unwrap()
        .value()
        .clone();
    let tx_two = client
        .create_profile(
            script_transform_request("tx-two"),
            Some("function main(c) { return c; }\n".into()),
        )
        .await
        .unwrap()
        .value()
        .clone();

    // Seed script-scoped and profile-scoped entries across both transforms and configs.
    client
        .set_script_storage_item(&tx_one, "s1", &json!("tx1-script"), None)
        .await
        .unwrap();
    client
        .set_script_storage_item(
            &tx_one,
            "p_del",
            &json!("tx1-del"),
            Some(ScriptStorageScope::Profile {
                target_profile_id: cfg_delete.clone(),
            }),
        )
        .await
        .unwrap();
    client
        .set_script_storage_item(
            &tx_one,
            "p_act",
            &json!("tx1-act"),
            Some(ScriptStorageScope::Profile {
                target_profile_id: cfg_active.clone(),
            }),
        )
        .await
        .unwrap();
    client
        .set_script_storage_item(&tx_two, "s2", &json!("tx2-script"), None)
        .await
        .unwrap();
    client
        .set_script_storage_item(
            &tx_two,
            "p_del",
            &json!("tx2-del"),
            Some(ScriptStorageScope::Profile {
                target_profile_id: cfg_delete.clone(),
            }),
        )
        .await
        .unwrap();

    let store = client.script_storage().unwrap().clone();

    // Attempting to delete a referenced transform (global_transforms) is rejected
    // and must leave its script storage untouched.
    client
        .set_global_transforms(vec![tx_two.clone()])
        .await
        .unwrap();
    assert!(client.delete_profile(tx_two.clone()).await.is_err());
    assert!(
        store
            .has(&tx_two, &ScriptStorageScope::Script, "s2")
            .unwrap()
    );
    client.set_global_transforms(vec![]).await.unwrap();

    // Deleting Config Profile `cfg_delete` cascades cleanup across BOTH transforms
    // for `p:*:<cfg_delete>:*`, leaving script-scoped keys and `cfg_active` intact.
    client.delete_profile(cfg_delete.clone()).await.unwrap();
    assert!(
        !store
            .has(
                &tx_one,
                &ScriptStorageScope::Profile {
                    target_profile_id: cfg_delete.clone(),
                },
                "p_del",
            )
            .unwrap()
    );
    assert!(
        !store
            .has(
                &tx_two,
                &ScriptStorageScope::Profile {
                    target_profile_id: cfg_delete,
                },
                "p_del",
            )
            .unwrap()
    );
    assert!(
        store
            .has(&tx_one, &ScriptStorageScope::Script, "s1")
            .unwrap()
    );
    assert!(
        store
            .has(
                &tx_one,
                &ScriptStorageScope::Profile {
                    target_profile_id: cfg_active.clone(),
                },
                "p_act",
            )
            .unwrap()
    );
    assert!(
        store
            .has(&tx_two, &ScriptStorageScope::Script, "s2")
            .unwrap()
    );

    // Deleting the active Config Profile `cfg_active` succeeds, clears `current`,
    // and cleans up its profile-scoped storage while leaving script-scoped keys intact.
    client.delete_profile(cfg_active.clone()).await.unwrap();
    assert!(client.get_profiles().await.unwrap().current.is_none());
    assert!(
        !store
            .has(
                &tx_one,
                &ScriptStorageScope::Profile {
                    target_profile_id: cfg_active.clone(),
                },
                "p_act",
            )
            .unwrap()
    );
    assert!(
        store
            .has(&tx_one, &ScriptStorageScope::Script, "s1")
            .unwrap()
    );

    // Deleting Transform Profile `tx_one` clears its `s:<tx_one>:*`, leaving `tx_two` intact.
    client.delete_profile(tx_one.clone()).await.unwrap();
    assert!(
        !store
            .has(&tx_one, &ScriptStorageScope::Script, "s1")
            .unwrap()
    );
    assert!(
        store
            .has(&tx_two, &ScriptStorageScope::Script, "s2")
            .unwrap()
    );

    client.request_shutdown();
    client.wait_shutdown().await;
}

#[tokio::test]
async fn script_storage_mutations_invalidate_reconciler_target_and_enforce_readonly_transforms() {
    use crate::client::{
        host_adapters::ClientHostAdapters,
        runtime,
        runtime_build::RuntimeBuildService,
        test_support::{
            TestControlEndpoint, profile_test_adapters, test_client_args_with_endpoint,
        },
    };
    use nyanpasu_config::{
        profile::{
            LocalBinding, ManagedProfilePath, MaterializedFile, NewProfileRequest,
            ProfileDefinition, ProfileMetadata, ProfileSource, ScriptRuntime, ScriptTransform,
            TransformDefinition,
        },
        runtime::{
            executor::{
                PortError, ProfileContentSource, ScriptExecutionContext, ScriptRunner, StepLogEntry,
            },
            value::ConfigValue,
        },
        script_storage::{
            ScopedScriptStorage, ScriptScopeSelector, ScriptStoragePort, ScriptStorageScope,
        },
    };
    use serde_json::json;

    fn script_transform_request(name: &str) -> NewProfileRequest {
        NewProfileRequest {
            metadata: ProfileMetadata {
                name: name.into(),
                desc: None,
                custom_name: true,
            },
            definition: ProfileDefinition::Transform {
                transform: TransformDefinition::Script(ScriptTransform {
                    source: ProfileSource::Local {
                        binding: LocalBinding::Managed {
                            materialized: MaterializedFile {
                                file: ManagedProfilePath::new("pending.js").unwrap(),
                                updated_at: None,
                            },
                        },
                    },
                    runtime: ScriptRuntime::JavaScript,
                    options: Default::default(),
                }),
            },
            folder: None,
        }
    }

    struct FsPortContent(Arc<dyn nyanpasu_contracts::profiles::ports::ProfileFsPort>);
    impl ProfileContentSource for FsPortContent {
        fn read(&self, path: &ManagedProfilePath) -> std::result::Result<String, PortError> {
            self.0.read(path).map_err(|err| err.to_string().into())
        }
    }

    struct StorageBackedTestRunner {
        store: Arc<dyn ScriptStoragePort>,
    }

    impl ScriptRunner for StorageBackedTestRunner {
        fn run(
            &self,
            _runtime: ScriptRuntime,
            source: &str,
            config: &ConfigValue,
            context: &ScriptExecutionContext,
            _logs: &mut Vec<StepLogEntry>,
        ) -> std::result::Result<ConfigValue, PortError> {
            if context.transform_id.is_none() {
                return Ok(config.clone());
            }
            let scoped = ScopedScriptStorage::new(Arc::clone(&self.store), context.clone());
            if source.contains("ATTEMPT_DIRTY_WRITE") {
                scoped
                    .set(
                        "dirty-key",
                        &json!("dirty-value"),
                        ScriptScopeSelector::Script,
                    )
                    .map_err(|err| -> PortError { err.to_string().into() })?;
                return Ok(config.clone());
            }
            let suffix = scoped
                .get("proxy-suffix", ScriptScopeSelector::Script)
                .map_err(|err| -> PortError { err.to_string().into() })?
                .and_then(|v| v.as_str().map(str::to_owned))
                .unwrap_or_else(|| "unset".to_owned());
            let mut next = config.clone();
            if let ConfigValue::Object(obj) = &mut next {
                let mut hosts = nyanpasu_config::runtime::value::ConfigObject::new();
                hosts.insert(
                    "storage.nyanpasu.local".into(),
                    ConfigValue::String(suffix.into()),
                );
                Arc::make_mut(obj).insert("hosts".into(), ConfigValue::Object(Arc::new(hosts)));
            }
            Ok(next)
        }

        fn eval_item_predicate(
            &self,
            _expr: &str,
            _item: &ConfigValue,
        ) -> std::result::Result<bool, PortError> {
            Ok(true)
        }

        fn eval_item_expr(
            &self,
            _expr: &str,
            item: &ConfigValue,
        ) -> std::result::Result<ConfigValue, PortError> {
            Ok(item.clone())
        }
    }

    let dir = tempdir().unwrap();
    let endpoint = TestControlEndpoint::succeeding();
    let base_adapters = profile_test_adapters(&dir);
    let mut args = test_client_args_with_endpoint(&dir, endpoint.clone(), base_adapters).await;
    let store_port: Arc<dyn ScriptStoragePort> = args
        .script_storage
        .as_ref()
        .expect("test args configure script storage")
        .clone();
    let shared_files =
        (args.host_adapters.profile_files)(Arc::new(crate::client::SessionPortResolver::default()));
    let shared_fs = shared_files.fs.clone();
    let runtime_paths = runtime::RuntimePaths::from_resolver(&args.paths);
    args.host_adapters = ClientHostAdapters {
        profile_files: Arc::new(move |_| crate::client::host_adapters::ProfileFilePorts {
            fs: shared_files.fs.clone(),
            fetcher: shared_files.fetcher.clone(),
            materialization: shared_files.materialization.clone(),
        }),
        runtime_build: Arc::new(RuntimeBuildService::new(
            Arc::new(FsPortContent(shared_fs)),
            Arc::new(|core| crate::client::test_support::runtime_core_spec(core)),
            runtime_paths,
            Arc::new(move || {
                Ok(Box::new(StorageBackedTestRunner {
                    store: Arc::clone(&store_port),
                }))
            }),
        )),
        ..args.host_adapters
    };

    let client = crate::client::NyanpasuClient::try_new(args).await.unwrap();
    endpoint.prime(&client).await;

    let _cfg_id = client
        .create_profile(
            local_config_request("Main Config"),
            Some("proxies: [{name: a, type: direct}]\n".into()),
        )
        .await
        .unwrap()
        .value()
        .clone();

    let tx_id = client
        .create_profile(
            script_transform_request("Storage Reader"),
            Some("// reads proxy-suffix\n".into()),
        )
        .await
        .unwrap()
        .value()
        .clone();

    client
        .set_global_transforms(vec![tx_id.clone()])
        .await
        .unwrap();

    let initial_snapshot = client.promoted_runtime().await.expect("promoted runtime");
    assert!(
        initial_snapshot
            .config_text
            .contains("storage.nyanpasu.local: unset"),
        "unexpected initial config_text:\n{}",
        initial_snapshot.config_text
    );

    client
        .set_script_storage_item(&tx_id, "proxy-suffix", &json!("tokyo-v2"), None)
        .await
        .unwrap();

    let updated_snapshot = client.promoted_runtime().await.expect("updated runtime");
    assert_ne!(updated_snapshot.revision, initial_snapshot.revision);
    assert!(
        updated_snapshot
            .config_text
            .contains("storage.nyanpasu.local: tokyo-v2"),
        "expected updated stored value in config_text:\n{}",
        updated_snapshot.config_text
    );

    let err = client
        .save_profile_file(tx_id.clone(), "// ATTEMPT_DIRTY_WRITE\n".into())
        .await
        .expect_err("transform attempting storage write during CandidateCheck must be rejected");
    assert!(
        format!("{err:?}")
            .contains("script storage is read-only during profile transform execution"),
        "unexpected error: {err:?}"
    );
    let listed = client
        .list_script_storage_items(&tx_id, Some(&ScriptStorageScope::Script))
        .unwrap();
    assert_eq!(listed.items.len(), 1);
    assert_eq!(listed.items[0].key, "proxy-suffix");
    assert!(
        !listed.items.iter().any(|item| item.key == "dirty-key"),
        "CandidateCheck failure must leave zero dirty writes in redb"
    );

    client.clear_script_storage(&tx_id, None).await.unwrap();
    let cleared_snapshot = client.promoted_runtime().await.expect("cleared runtime");
    assert!(
        cleared_snapshot
            .config_text
            .contains("storage.nyanpasu.local: unset"),
        "expected cleared value in config_text:\n{}",
        cleared_snapshot.config_text
    );

    client.request_shutdown();
    client.wait_shutdown().await;
}
