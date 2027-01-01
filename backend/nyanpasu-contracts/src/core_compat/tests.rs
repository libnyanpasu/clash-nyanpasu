use nyanpasu_config::application::ClashCore;
use serde_json::json;
use strum::VariantArray as _;

use super::{
    BinarySha256, BlockReason, CoreIdentity, CorePolicy, CoreProvenance, IdentityError,
    InstalledCoreRecord, POLICY_BYTES,
};

#[test]
fn windows_banners_require_the_correct_product_and_the_whole_build() {
    let cases = [
        (
            ClashCore::Mihomo,
            "Mihomo Meta v1.19.33 windows amd64",
            "v1.19.33",
        ),
        (
            ClashCore::MihomoAlpha,
            "Mihomo Meta alpha-3f27ef3 windows",
            "alpha-3f27ef3",
        ),
        (ClashCore::ClashRs, "clash-rs 0.10.10", "v0.10.10"),
        (
            ClashCore::ClashRsAlpha,
            "clash-rs 0.10.10-alpha+sha.02b7ee8",
            "0.10.10-alpha+sha.02b7ee8",
        ),
        (ClashCore::Meow, "Meow Meta 0.26.1", "v0.26.1"),
        (
            ClashCore::MeowAlpha,
            "Meow Meta 0.26.1-alpha+33EC533",
            "alpha-33ec533",
        ),
    ];
    assert_eq!(cases.len(), ClashCore::VARIANTS.len());
    for (slot, banner, tag) in cases {
        let digest = BinarySha256::from([7; 32]);
        let id = CoreIdentity::from_banner(slot, digest, banner, Some(tag)).unwrap();
        assert_eq!(id.version(), tag.trim_start_matches('v'));
        assert_eq!(
            CoreIdentity::from_banner(slot, digest, &format!("unknown {banner}"), Some(tag)),
            Err(IdentityError::InvalidVersion { slot })
        );
        let wrong = format!("{tag}0");
        assert_eq!(
            CoreIdentity::from_banner(slot, digest, banner, Some(&wrong)),
            Err(IdentityError::VersionMismatch { slot })
        );
        let record = InstalledCoreRecord {
            identity: id,
            provenance: CoreProvenance::Manifest {
                tags: [slot.channel_tag().to_owned()].into(),
                anchored: !slot.is_alpha(),
            },
        };
        let mut stored = serde_json::to_value(&record).unwrap();
        let decoded: InstalledCoreRecord = serde_json::from_value(stored.clone()).unwrap();
        assert_eq!(decoded.verify(slot, digest), Ok(()));
        assert_eq!(
            decoded.verify(slot, [8; 32].into()),
            Err(BlockReason::InvalidRecord)
        );
        stored["identity"]["version"] = json!("2023-09-05-gdcc8d87");
        assert!(serde_json::from_value::<InstalledCoreRecord>(stored).is_err());
    }
}

#[test]
fn same_commit_does_not_override_a_different_clash_rs_alpha_base() {
    let slot = ClashCore::ClashRsAlpha;
    assert_eq!(
        CoreIdentity::from_banner(
            slot,
            [7; 32].into(),
            "clash-rs 0.14.0-alpha+sha.155d236",
            Some("0.14.1-alpha+sha.155d236"),
        ),
        Err(IdentityError::VersionMismatch { slot })
    );
}

#[test]
fn malformed_digest_never_becomes_a_directory_component() {
    for invalid in [
        "a".repeat(63),
        "A".repeat(64),
        "z".repeat(64),
        "../".repeat(22),
    ] {
        assert_eq!(
            invalid.parse::<BinarySha256>(),
            Err(IdentityError::InvalidDigest)
        );
        assert!(serde_json::from_value::<BinarySha256>(json!(invalid)).is_err());
    }
}

#[test]
fn policy_validates_every_slot_and_compares_in_the_right_domain() {
    let released: CorePolicy = serde_json::from_slice(POLICY_BYTES).unwrap();
    let mut document: serde_json::Value = serde_json::from_slice(POLICY_BYTES).unwrap();
    let stable = ClashCore::ClashRs;
    let alpha = ClashCore::MeowAlpha;
    assert_eq!(released.check_tag(stable, "v0.13.0"), Ok(()));
    document["slots"]["clash-rs"] =
        json!({"kind":"stable","min":"0.10.10","max_exclusive":"0.11.0"});
    document["slots"]["meow-alpha"] = json!({"kind": "exact", "builds": ["alpha-33ec533"]});
    let policy: CorePolicy = serde_json::from_value(document.clone()).unwrap();
    assert_eq!(policy.check_tag(stable, "0.10.9"), Err(BlockReason::TooOld));
    assert_eq!(policy.check_tag(stable, "0.10.10+build"), Ok(()));
    assert_eq!(
        policy.check_tag(stable, "0.11.0+build"),
        Err(BlockReason::TooNew)
    );
    assert_eq!(
        policy.check_tag(stable, "0.10.11-alpha"),
        Err(BlockReason::InvalidRecord)
    );
    assert_eq!(policy.check_tag(alpha, "alpha-33ec533"), Ok(()));
    assert_eq!(
        policy.check_tag(alpha, "alpha-33ec5330"),
        Err(BlockReason::UnknownBuild)
    );
    for invalid in [
        json!({"kind":"stable","min":"0.11.0","max_exclusive":"0.11.0"}),
        json!({"kind":"exact","builds":[]}),
        json!(null),
    ] {
        document["slots"]["clash-rs"] = invalid;
        assert!(serde_json::from_value::<CorePolicy>(document.clone()).is_err());
    }
    document["slots"]
        .as_object_mut()
        .unwrap()
        .remove("clash-rs");
    assert!(serde_json::from_value::<CorePolicy>(document).is_err());
}

#[test]
fn rolling_alpha_requires_explicit_opt_in_and_a_valid_build() {
    let slot = ClashCore::MeowAlpha;
    let mut doc: serde_json::Value = serde_json::from_slice(POLICY_BYTES).unwrap();
    let current: CorePolicy = serde_json::from_value(doc.clone()).unwrap();
    assert_eq!(current.check_rolling_slot(slot), Ok(()));
    assert_eq!(current.check_tag(slot, "alpha-33ec533"), Ok(()));
    assert_eq!(
        current.check_tag(slot, "0.33.0"),
        Err(BlockReason::InvalidRecord)
    );

    doc["slots"]["meow-alpha"]["builds"] = json!(["alpha-33ec533"]);
    assert!(serde_json::from_value::<CorePolicy>(doc.clone()).is_err());

    doc["slots"]["meow-alpha"] = json!({"kind": "exact", "builds": []});
    let previous: CorePolicy = serde_json::from_value(doc).unwrap();
    assert_eq!(
        previous.check_rolling_slot(slot),
        Err(BlockReason::UnknownBuild)
    );
    assert_eq!(
        previous.check_tag(slot, "alpha-33ec533"),
        Err(BlockReason::UnknownBuild)
    );
}

#[test]
fn stable_builds_keep_their_identity_and_alpha_commits_stop_at_forty_digits() {
    let id = CoreIdentity::from_banner(
        ClashCore::Mihomo,
        [1; 32].into(),
        "Mihomo Meta v1.19.36+linux",
        None,
    )
    .unwrap();
    assert_eq!(id.version(), "1.19.36+linux");
    assert!(!id.allows_replacement(ClashCore::Mihomo, "v1.19.35"));
    assert!(id.allows_replacement(ClashCore::Mihomo, "1.19.36+amd64"));
    assert!(id.allows_replacement(ClashCore::Mihomo, "v1.19.37"));
    let policy: CorePolicy = serde_json::from_slice(POLICY_BYTES).unwrap();
    for (len, expected) in [
        (6, Err(BlockReason::InvalidRecord)),
        (7, Ok(())),
        (40, Ok(())),
        (41, Err(BlockReason::InvalidRecord)),
    ] {
        let hash = "a".repeat(len);
        assert_eq!(
            policy.check_tag(ClashCore::MihomoAlpha, &format!("alpha-{hash}")),
            expected
        );
        assert_eq!(
            policy.check_tag(ClashCore::ClashRsAlpha, &format!("0.14.0-alpha+sha.{hash}")),
            expected
        );
    }
}
