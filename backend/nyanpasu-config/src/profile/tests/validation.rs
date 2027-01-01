//! Referential/semantic validation coverage (design doc §18 subset).
use crate::profile::*;
use url::Url;

fn id(s: &str) -> ProfileId {
    ProfileId(s.to_owned())
}

fn file_config(uid: &str, file: &str) -> ProfileItem {
    ProfileItem {
        uid: id(uid),
        metadata: ProfileMetadata {
            name: uid.into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::File(FileConfig {
                source: ProfileSource::Local {
                    binding: LocalBinding::Managed {
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new(file).unwrap(),
                            updated_at: None,
                        },
                    },
                },
                transforms: vec![],
            }),
        },
    }
}

fn overlay(uid: &str, file: &str) -> ProfileItem {
    ProfileItem {
        uid: id(uid),
        metadata: ProfileMetadata {
            name: uid.into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Transform {
            transform: TransformDefinition::Overlay(OverlayTransform {
                source: ProfileSource::Local {
                    binding: LocalBinding::Managed {
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new(file).unwrap(),
                            updated_at: None,
                        },
                    },
                },
            }),
        },
    }
}

fn profiles_with(items: Vec<ProfileItem>) -> Profiles {
    let mut profiles = Profiles::default();
    for item in items {
        assert!(profiles.append_item(item));
    }
    profiles
}

fn has_error(
    errors: &[ProfileValidationError],
    pred: impl Fn(&ProfileValidationError) -> bool,
) -> bool {
    errors.iter().any(pred)
}

#[test]
fn current_must_be_an_existing_config() {
    let mut profiles = profiles_with(vec![overlay("ov", "ov.yaml")]);
    profiles.current = Some(id("ov"));
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CurrentNotConfig(_)
    )));

    profiles.current = Some(id("ghost"));
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CurrentNotFound(_)
    )));
}

#[test]
fn transform_target_must_be_a_transform() {
    let mut cfg = file_config("c", "c.yaml");
    if let ProfileDefinition::Config {
        config: ConfigDefinition::File(f),
    } = &mut cfg.definition
    {
        f.transforms = vec![id("c")]; // points at a Config, not a Transform
    }
    let profiles = profiles_with(vec![cfg]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::TransformTargetNotTransform { .. }
    )));
}

#[test]
fn composition_member_must_be_direct_file_config() {
    let comp = ProfileItem {
        uid: id("comp"),
        metadata: ProfileMetadata {
            name: "comp".into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::Composition(CompositionConfig {
                base: Some(id("ov")),
                extend_proxies_from: vec![],
                duplicate_names: Default::default(),
                transforms: vec![],
            }),
        },
    };
    let profiles = profiles_with(vec![overlay("ov", "ov.yaml"), comp]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CompositionMemberNotDirectFileConfig { .. }
    )));
}

#[test]
fn empty_composition_is_rejected() {
    let comp = ProfileItem {
        uid: id("comp"),
        metadata: ProfileMetadata {
            name: "comp".into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::Composition(CompositionConfig {
                base: None,
                extend_proxies_from: vec![],
                duplicate_names: Default::default(),
                transforms: vec![],
            }),
        },
    };
    let profiles = profiles_with(vec![comp]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::EmptyCompositionConfig { .. }
    )));
}

#[test]
fn duplicate_materialized_file_is_rejected() {
    let profiles = profiles_with(vec![
        file_config("a", "same.yaml"),
        file_config("b", "same.yaml"),
    ]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::DuplicateMaterializedFile { .. }
    )));
}

#[test]
fn managed_path_rejects_absolute_traversal_and_url() {
    assert!(ManagedProfilePath::new("/abs.yaml").is_err());
    assert!(ManagedProfilePath::new("../escape.yaml").is_err());
    assert!(ManagedProfilePath::new("https://x/y.yaml").is_err());
    assert!(ManagedProfilePath::new("ok.yaml").is_ok());
}

#[test]
fn external_path_requires_absolute() {
    assert!(ExternalProfilePath::new("relative.yaml").is_err());
    assert!(ExternalProfilePath::new("/abs/target.yaml").is_ok());
}

#[test]
fn duplicate_uid_fails_to_deserialize() {
    let yaml = r#"items:
  - uid: dup
    name: first
    type: transform
    transform:
      type: overlay
      source:
        type: local
        binding:
          type: managed
          file: a.yaml
  - uid: dup
    name: second
    type: transform
    transform:
      type: overlay
      source:
        type: local
        binding:
          type: managed
          file: b.yaml
"#;
    assert!(yaml_serde::from_str::<Profiles>(yaml).is_err());
}

fn composition(uid: &str, base: Option<&str>, contributors: &[&str]) -> ProfileItem {
    ProfileItem {
        uid: id(uid),
        metadata: ProfileMetadata {
            name: uid.into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::Composition(CompositionConfig {
                base: base.map(id),
                extend_proxies_from: contributors
                    .iter()
                    .copied()
                    .map(|c| CompositionMember::new(id(c)))
                    .collect(),
                duplicate_names: Default::default(),
                transforms: vec![],
            }),
        },
    }
}

fn remote_file_config(uid: &str, file: &str, url: &str, interval_minutes: u64) -> ProfileItem {
    ProfileItem {
        uid: id(uid),
        metadata: ProfileMetadata {
            name: uid.into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::File(FileConfig {
                source: ProfileSource::Remote {
                    materialized: MaterializedFile {
                        file: ManagedProfilePath::new(file).unwrap(),
                        updated_at: None,
                    },
                    url: Url::parse(url).unwrap(),
                    option: RemoteProfileOptions {
                        update_interval_minutes: RemoteSyncInterval::from_minutes(interval_minutes),
                        ..Default::default()
                    },
                    subscription: SubscriptionInfo::default(),
                },
                transforms: vec![],
            }),
        },
    }
}

#[test]
fn composition_member_must_exist() {
    let profiles = profiles_with(vec![composition("comp", Some("ghost"), &[])]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CompositionMemberNotFound { .. }
    )));
}

#[test]
fn composition_cannot_reference_itself() {
    let profiles = profiles_with(vec![composition("comp", Some("comp"), &[])]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CompositionSelfReference { .. }
    )));
}

#[test]
fn composition_base_cannot_also_be_contributor() {
    let profiles = profiles_with(vec![
        file_config("a", "a.yaml"),
        composition("comp", Some("a"), &["a"]),
    ]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CompositionBaseAlsoContributor { .. }
    )));
}

#[test]
fn composition_rejects_duplicate_contributor() {
    let profiles = profiles_with(vec![
        file_config("a", "a.yaml"),
        composition("comp", None, &["a", "a"]),
    ]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CompositionDuplicateContributor { .. }
    )));
}

#[test]
fn transform_target_must_exist() {
    let mut cfg = file_config("c", "c.yaml");
    if let ProfileDefinition::Config {
        config: ConfigDefinition::File(f),
    } = &mut cfg.definition
    {
        f.transforms = vec![id("ghost")]; // dangling reference
    }
    let profiles = profiles_with(vec![cfg]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::TransformTargetNotFound { .. }
    )));
}

#[test]
fn remote_source_rejects_unsupported_scheme() {
    let profiles = profiles_with(vec![remote_file_config(
        "ftp",
        "ftp.yaml",
        "ftp://example.com/a.yaml",
        120,
    )]);
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::UnsupportedRemoteUrlScheme { .. }
    )));
}

#[test]
fn remote_source_accepts_zero_interval_as_auto_update_off() {
    let profiles = profiles_with(vec![remote_file_config(
        "manual",
        "manual.yaml",
        "https://example.com/a.yaml",
        0,
    )]);
    profiles.validate().unwrap();
}

#[test]
fn item_key_must_match_item_uid() {
    let mut profiles = Profiles::default();
    // `items` is public, so a mismatched insert key is reachable; validate catches it.
    profiles
        .items
        .insert(id("wrong-key"), file_config("real-uid", "real.yaml"));
    let errors = profiles.validate().unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::ItemKeyMismatch { .. }
    )));
}

/// T06A 回归钉:不可信文档面(磁盘 profiles.yaml)在反序列化时就必须拒绝
/// 穿越型 managed 路径。防御在 ManagedProfilePath::new(path.rs:30-40),
/// Deserialize 委托 new(path.rs:60-67);本测试锁死该委托关系。
#[test]
fn profiles_document_with_traversal_managed_path_fails_to_deserialize() {
    let yaml = r#"items:
  - uid: evil
    name: evil
    type: transform
    transform:
      type: overlay
      source:
        type: local
        binding:
          type: managed
          file: ../escape.yaml
"#;
    let error = yaml_serde::from_str::<Profiles>(yaml).unwrap_err();
    assert!(
        error.to_string().contains("parent"),
        "error must name the traversal rejection: {error}"
    );

    // 直接类型面同理(serde 字符串标量 → ManagedProfilePath)。
    assert!(yaml_serde::from_str::<ManagedProfilePath>("../escape.yaml").is_err());
}

fn composition_with_prefix(prefix: &str) -> Profiles {
    let mut comp = composition("comp", None, &["a"]);
    let ProfileDefinition::Config {
        config: ConfigDefinition::Composition(config),
    } = &mut comp.definition
    else {
        unreachable!("composition() builds a composition");
    };
    config.extend_proxies_from[0].prefix = Some(prefix.into());
    profiles_with(vec![file_config("a", "a.yaml"), comp])
}

#[test]
fn composition_prefix_with_a_control_character_is_rejected() {
    for prefix in ["HK\n", "a\tb", "\u{7f}"] {
        let errors = composition_with_prefix(prefix).validate().unwrap_err();
        assert!(
            has_error(&errors, |e| matches!(
                e,
                ProfileValidationError::CompositionPrefixControlCharacter { profile, .. }
                    if *profile == id("a")
            )),
            "{prefix:?}"
        );
    }
}

#[test]
fn composition_prefix_longer_than_32_characters_is_rejected() {
    let errors = composition_with_prefix(&"节".repeat(33))
        .validate()
        .unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::CompositionPrefixTooLong { max: 32, .. }
    )));

    composition_with_prefix(&"节".repeat(32))
        .validate()
        .expect("32 characters are allowed");
    composition_with_prefix("")
        .validate()
        .expect("an empty prefix is the same as none");
}

#[test]
fn external_profiles_in_graph_finds_composition_and_transform_dependencies() {
    use crate::profile::{
        CompositionConfig, ConfigDefinition, ExternalMode, ExternalProfilePath, FileConfig,
        LocalBinding, MaterializedFile, OverlayTransform, ProfileDefinition, ProfileItem,
        ProfileMetadata, ProfileSource, TransformDefinition,
    };

    let ext_config = ProfileItem {
        uid: id("ext-base"),
        metadata: ProfileMetadata {
            name: "ext-base".into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::File(FileConfig {
                source: ProfileSource::Local {
                    binding: LocalBinding::External {
                        bound: crate::profile::ExternalBinding::new(
                            ExternalProfilePath::new("/etc/passwd").unwrap(),
                            ExternalMode::Mirror,
                        ),
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new("ext-base.yaml").unwrap(),
                            updated_at: None,
                        },
                    },
                },
                transforms: vec![],
            }),
        },
    };
    let ext_transform = ProfileItem {
        uid: id("ext-tx"),
        metadata: ProfileMetadata {
            name: "ext-tx".into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Transform {
            transform: TransformDefinition::Overlay(OverlayTransform {
                source: ProfileSource::Local {
                    binding: LocalBinding::External {
                        bound: crate::profile::ExternalBinding::new(
                            ExternalProfilePath::new("/etc/shadow").unwrap(),
                            ExternalMode::Symlink,
                        ),
                        materialized: MaterializedFile {
                            file: ManagedProfilePath::new("ext-tx.yaml").unwrap(),
                            updated_at: None,
                        },
                    },
                },
            }),
        },
    };
    let composition = ProfileItem {
        uid: id("comp"),
        metadata: ProfileMetadata {
            name: "comp".into(),
            desc: None,
            custom_name: true,
        },
        definition: ProfileDefinition::Config {
            config: ConfigDefinition::Composition(CompositionConfig {
                base: Some(id("ext-base")),
                extend_proxies_from: vec![],
                duplicate_names: Default::default(),
                transforms: vec![],
            }),
        },
    };
    let mut profiles = profiles_with(vec![
        ext_config,
        ext_transform,
        composition,
        file_config("clean", "clean.yaml"),
    ]);
    profiles.current = Some(id("comp"));
    profiles.global_transforms = vec![id("ext-tx")];

    assert_eq!(
        profiles.external_profiles_in_graph(None),
        vec![id("ext-base"), id("ext-tx")]
    );
    assert_eq!(
        profiles.external_profiles_in_graph(Some(&id("clean"))),
        vec![id("ext-tx")]
    );

    let errors = profiles.validate_with_external_policy(false).unwrap_err();
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::ExternalProfileDisabled { profile } if profile == &id("ext-base")
    )));
    assert!(has_error(&errors, |e| matches!(
        e,
        ProfileValidationError::ExternalProfileDisabled { profile } if profile == &id("ext-tx")
    )));
}
