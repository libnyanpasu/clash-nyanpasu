use std::{collections::BTreeMap, sync::Arc};

use nyanpasu_config::{
    profile::{
        ConfigDefinition, FileConfig, LocalBinding, ManagedProfilePath, MaterializedFile,
        NewProfileRequest, OverlayTransform, ProfileDefinition, ProfileId, ProfileMetadata,
        ProfileSource, ScriptRuntime, ScriptTransform, TransformDefinition,
    },
    runtime::{
        executor::{
            PortError, ProfileContentSource, ScriptExecutionContext, ScriptRunner, StepLogEntry,
        },
        value::ConfigValue,
    },
    script_transform::{
        REDACTED_SECRET_PLACEHOLDER, ScriptManifest, ScriptOptionsValidationError,
        redact_secret_options, resolve_script_options,
    },
};
use nyanpasu_runtime_values::{profiles::ProfilesError, runtime::MutationOutcome};
use serde_json::json;
use tempfile::TempDir;

use crate::{
    client::{
        ClientError, NyanpasuClient, RuntimePaths, ScriptOptionsError,
        runtime_build::RuntimeBuildService,
        test_support::{
            facade::test_client_with_profile_ports, profile_test_adapters, runtime_core_spec,
        },
    },
    utils::test_support::test_paths,
};

struct FsPortContentSource {
    fs: Arc<dyn nyanpasu_contracts::profiles::ports::ProfileFsPort>,
}

impl ProfileContentSource for FsPortContentSource {
    fn read(&self, path: &ManagedProfilePath) -> Result<String, PortError> {
        self.fs.read(path).map_err(|err| err.to_string().into())
    }
}

struct DeclarativeMockRunner;

impl DeclarativeMockRunner {
    fn sample_manifest() -> ScriptManifest {
        serde_json::from_value(json!({
            "meta": {
                "name": "DNS Injector",
                "version": "1.0.0",
                "description": "Declarative test transform"
            },
            "schema": {
                "type": "object",
                "required": ["dns_server"],
                "properties": {
                    "dns_server": {
                        "type": "string",
                        "title": "DNS Server",
                        "default": "1.1.1.1",
                        "minLength": 3,
                        "maxLength": 64
                    },
                    "retries": {
                        "type": "integer",
                        "title": "Retries",
                        "default": 2,
                        "minimum": 1,
                        "maximum": 5,
                        "multipleOf": 1
                    },
                    "api_token": {
                        "type": "string",
                        "title": "API Token",
                        "format": "password",
                        "maxLength": 128
                    }
                }
            }
        }))
        .expect("valid sample JSON Schema manifest")
    }
}

impl ScriptRunner for DeclarativeMockRunner {
    fn run(
        &self,
        runtime: ScriptRuntime,
        source: &str,
        config: &ConfigValue,
        context: &ScriptExecutionContext,
        _logs: &mut Vec<StepLogEntry>,
    ) -> Result<ConfigValue, PortError> {
        let mut json_doc = config.to_json();
        if let Ok(Some(manifest)) = self.extract_manifest(runtime, source) {
            let resolved = resolve_script_options(&manifest, &context.options);
            if let Some(map) = json_doc.as_object_mut() {
                let dns = resolved
                    .get("dns_server")
                    .and_then(|v| v.as_str())
                    .unwrap_or("none");
                let retries = resolved
                    .get("retries")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0);
                map.insert(
                    "rules".to_owned(),
                    json!([
                        format!("IP-CIDR,{dns}/32,DIRECT"),
                        format!("DST-PORT,{retries},DIRECT"),
                    ]),
                );
            }
        }
        ConfigValue::try_from(json_doc).map_err(|err| err.to_string().into())
    }

    fn extract_manifest(
        &self,
        runtime: ScriptRuntime,
        source: &str,
    ) -> Result<Option<ScriptManifest>, PortError> {
        if runtime == ScriptRuntime::Lua {
            return Ok(None);
        }
        if source.contains("// @declarative-broken") {
            return Err("options[0].pattern: invalid regex '('".into());
        }
        if source.contains("// @declarative-v1") {
            let manifest = Self::sample_manifest();
            manifest.validate().map_err(|err| err.to_string())?;
            return Ok(Some(manifest));
        }
        Ok(None)
    }

    fn eval_item_predicate(&self, _expr: &str, _item: &ConfigValue) -> Result<bool, PortError> {
        Ok(true)
    }

    fn eval_item_expr(&self, _expr: &str, item: &ConfigValue) -> Result<ConfigValue, PortError> {
        Ok(item.clone())
    }
}

fn outcome_value<T>(outcome: MutationOutcome<T>) -> T {
    match outcome {
        MutationOutcome::Committed { value, .. }
        | MutationOutcome::CommittedDegraded { value, .. } => value,
    }
}

fn metadata(name: &str) -> ProfileMetadata {
    ProfileMetadata {
        name: name.to_owned(),
        desc: None,
        custom_name: true,
    }
}

async fn setup_client(dir: &TempDir) -> (NyanpasuClient, RuntimePaths) {
    let paths = test_paths(dir.path(), dir.path().join("data"));
    let runtime_paths = RuntimePaths::from_resolver(&paths);
    let mut adapters = profile_test_adapters(dir);
    let fs = (adapters.profile_files)(Arc::new(crate::client::SessionPortResolver::default())).fs;
    adapters.runtime_build = Arc::new(RuntimeBuildService::new(
        Arc::new(FsPortContentSource { fs }),
        Arc::new(runtime_core_spec),
        runtime_paths.clone(),
        Arc::new(|| Ok(Box::new(DeclarativeMockRunner))),
    ));
    let client = test_client_with_profile_ports(dir, adapters).await;
    (client, runtime_paths)
}

fn managed_source(file: &str) -> ProfileSource {
    ProfileSource::Local {
        binding: LocalBinding::Managed {
            materialized: MaterializedFile {
                file: ManagedProfilePath::new(file).expect("valid managed path"),
                updated_at: None,
            },
        },
    }
}

async fn create_script_transform(
    client: &NyanpasuClient,
    name: &str,
    runtime: ScriptRuntime,
    code: &str,
) -> ProfileId {
    let ext = match runtime {
        ScriptRuntime::JavaScript => "js",
        ScriptRuntime::Lua => "lua",
    };
    let outcome = client
        .create_profile(
            NewProfileRequest {
                metadata: metadata(name),
                definition: ProfileDefinition::Transform {
                    transform: TransformDefinition::Script(ScriptTransform {
                        source: managed_source(&format!("seed.{ext}")),
                        runtime,
                        options: BTreeMap::new(),
                    }),
                },
                folder: None,
            },
            Some(code.to_owned()),
        )
        .await
        .expect("create script transform");
    outcome_value(outcome)
}

#[tokio::test]
async fn inspect_distinguishes_declarative_legacy_lua_broken_and_non_script_profiles() {
    let dir = TempDir::new().expect("tempdir");
    let (client, _runtime_paths) = setup_client(&dir).await;

    let missing = client
        .get_script_transform_options(&ProfileId("t_missing".to_owned()))
        .await
        .expect_err("missing profile should fail");
    assert!(matches!(
        missing,
        ClientError::Profiles(ProfilesError::ProfileNotFound { .. })
    ));

    let overlay_id = outcome_value(
        client
            .create_profile(
                NewProfileRequest {
                    metadata: metadata("Overlay"),
                    definition: ProfileDefinition::Transform {
                        transform: TransformDefinition::Overlay(OverlayTransform {
                            source: managed_source("overlay.yaml"),
                        }),
                    },
                    folder: None,
                },
                Some("proxies: []\n".to_owned()),
            )
            .await
            .expect("create overlay"),
    );
    let not_script = client
        .get_script_transform_options(&overlay_id)
        .await
        .expect_err("overlay is not a script transform");
    assert!(matches!(
        not_script,
        ClientError::ScriptOptions(ScriptOptionsError::NotScriptTransform { .. })
    ));

    let legacy_js = create_script_transform(
        &client,
        "Legacy JS",
        ScriptRuntime::JavaScript,
        "function main(config) { return config; }",
    )
    .await;
    let legacy_snap = client
        .get_script_transform_options(&legacy_js)
        .await
        .expect("inspect legacy js");
    assert!(legacy_snap.manifest.is_none());
    assert!(legacy_snap.schema_error.is_none());

    let lua_id =
        create_script_transform(&client, "Lua Script", ScriptRuntime::Lua, "return config").await;
    let lua_snap = client
        .get_script_transform_options(&lua_id)
        .await
        .expect("inspect lua");
    assert!(lua_snap.manifest.is_none());
    assert!(lua_snap.schema_error.is_none());

    let declarative_id = create_script_transform(
        &client,
        "Declarative JS",
        ScriptRuntime::JavaScript,
        "// @declarative-v1\nexport default {};",
    )
    .await;
    let decl_snap = client
        .get_script_transform_options(&declarative_id)
        .await
        .expect("inspect declarative js");
    assert!(decl_snap.manifest.is_some());
    assert!(decl_snap.schema_error.is_none());
    assert!(decl_snap.saved_values.is_empty());
    assert_eq!(
        decl_snap.effective_values.get("dns_server"),
        Some(&json!("1.1.1.1"))
    );
    assert_eq!(decl_snap.effective_values.get("retries"), Some(&json!(2)));

    client
        .save_profile_file(
            declarative_id.clone(),
            "// @declarative-broken\nexport default {};".to_owned(),
        )
        .await
        .expect("save broken script");
    let broken_snap = client
        .get_script_transform_options(&declarative_id)
        .await
        .expect("inspect broken schema returns schema_error snapshot");
    assert!(broken_snap.manifest.is_none());
    assert!(
        broken_snap
            .schema_error
            .as_deref()
            .is_some_and(|msg| msg.contains("invalid regex"))
    );
}

#[tokio::test]
async fn script_options_cannot_be_saved_or_reset_after_sync_revokes_the_read_binding() {
    let dir = TempDir::new().unwrap();
    let (client, _) = setup_client(&dir).await;
    let uid = create_script_transform(
        &client,
        "DNS",
        ScriptRuntime::JavaScript,
        "// @declarative-v1\nexport default {};",
    )
    .await;
    let (read_version, ..) = client.read_script_transform_entry(&uid).await.unwrap();
    let owner = &client.inner.profiles;
    let mut next = (*owner.snapshot()).clone();
    let ProfileDefinition::Transform {
        transform: TransformDefinition::Script(script),
    } = &mut next.items[&uid].definition
    else {
        panic!()
    };
    let saved = BTreeMap::from([("retries".to_owned(), json!(3))]);
    script.options = saved.clone();
    script.source = serde_json::from_value(json!({
        "type":"local","binding":{"type":"external","file":script.source.reserved_file(),
        "mode":"mirror","machine_id":"m_anotherinstallation"}
    }))
    .unwrap();
    owner.replace(next).await.unwrap();
    let inactive = owner.version();
    for options in [
        BTreeMap::new(),
        BTreeMap::from([("retries".into(), json!(5))]),
    ] {
        assert!(matches!(
            owner
                .set_script_options(uid.clone(), read_version, options.clone())
                .await,
            Err(ProfilesError::VersionConflict { .. })
        ));
        assert!(matches!(
            owner
                .set_script_options(uid.clone(), inactive, options)
                .await,
            Err(ProfilesError::ProfileHasNoFile { .. })
        ));
    }
    assert_eq!(owner.version(), inactive);
    let snapshot = owner.snapshot();
    let ProfileDefinition::Transform {
        transform: TransformDefinition::Script(script),
    } = &snapshot.items[&uid].definition
    else {
        panic!()
    };
    assert_eq!(script.options, saved);
}

#[tokio::test]
async fn set_and_reset_script_options_validate_persist_and_reconcile_runtime_product() {
    let dir = TempDir::new().expect("tempdir");
    let (client, runtime_paths) = setup_client(&dir).await;

    let transform_id = create_script_transform(
        &client,
        "Declarative DNS",
        ScriptRuntime::JavaScript,
        "// @declarative-v1\nexport default {};",
    )
    .await;

    let config_id = outcome_value(
        client
            .create_profile(
                NewProfileRequest {
                    metadata: metadata("Main Config"),
                    definition: ProfileDefinition::Config {
                        config: ConfigDefinition::File(FileConfig {
                            source: managed_source("base.yaml"),
                            transforms: vec![transform_id.clone()],
                        }),
                    },
                    folder: None,
                },
                Some("proxies: []\nproxy-groups: []\nrules: []\n".to_owned()),
            )
            .await
            .expect("create active config"),
    );
    client
        .activate_profile(Some(config_id))
        .await
        .expect("activate config");

    let initial_product =
        std::fs::read_to_string(runtime_paths.product().as_std_path()).expect("initial product");
    assert!(
        initial_product.contains("IP-CIDR,1.1.1.1/32,DIRECT"),
        "unexpected initial product:\n{initial_product}"
    );
    assert!(initial_product.contains("DST-PORT,2,DIRECT"));

    // Invalid option value is rejected before persistence or runtime rebuild.
    let invalid = client
        .set_script_transform_options(
            &transform_id,
            BTreeMap::from([("retries".to_owned(), json!(99))]),
        )
        .await
        .expect_err("out-of-range option must be rejected");
    assert!(matches!(
        invalid,
        ClientError::ScriptOptions(ScriptOptionsError::ValidationFailed(
            ScriptOptionsValidationError::NumberOutOfRange { .. }
        ))
    ));
    let still_default =
        std::fs::read_to_string(runtime_paths.product().as_std_path()).expect("unchanged product");
    assert!(still_default.contains("DST-PORT,2,DIRECT"));

    // Valid options persist, redact secret values on diagnostic helpers, and trigger reconciler.
    let updated_options = BTreeMap::from([
        ("dns_server".to_owned(), json!("8.8.8.8")),
        ("retries".to_owned(), json!(4)),
        ("api_token".to_owned(), json!("super-secret-token")),
    ]);
    let saved_snap = client
        .set_script_transform_options(&transform_id, updated_options.clone())
        .await
        .expect("set valid script options");
    assert_eq!(saved_snap.saved_values, updated_options);
    assert_eq!(
        saved_snap.effective_values.get("dns_server"),
        Some(&json!("8.8.8.8"))
    );
    assert_eq!(saved_snap.effective_values.get("retries"), Some(&json!(4)));

    let redacted = redact_secret_options(
        saved_snap.manifest.as_ref().expect("manifest"),
        &saved_snap.saved_values,
    );
    assert_eq!(
        redacted.get("api_token"),
        Some(&json!(REDACTED_SECRET_PLACEHOLDER))
    );

    let updated_product =
        std::fs::read_to_string(runtime_paths.product().as_std_path()).expect("rebuilt product");
    assert!(updated_product.contains("IP-CIDR,8.8.8.8/32,DIRECT"));
    assert!(updated_product.contains("DST-PORT,4,DIRECT"));

    // Reset clears saved options and reconciles runtime back to declared defaults.
    let reset_snap = client
        .reset_script_transform_options(&transform_id)
        .await
        .expect("reset script options");
    assert!(reset_snap.saved_values.is_empty());
    assert_eq!(
        reset_snap.effective_values.get("dns_server"),
        Some(&json!("1.1.1.1"))
    );
    assert_eq!(reset_snap.effective_values.get("retries"), Some(&json!(2)));

    let reset_product =
        std::fs::read_to_string(runtime_paths.product().as_std_path()).expect("reset product");
    assert!(reset_product.contains("IP-CIDR,1.1.1.1/32,DIRECT"));
    assert!(reset_product.contains("DST-PORT,2,DIRECT"));
}
