use std::{
    collections::BTreeSet,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

use axum::{Router, routing};
use chrono::{DateTime, TimeDelta, Utc};
use manifest_metadata::SupportedPlatform;
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::core_compat::{CorePolicy, POLICY_BYTES};
use reqwest::Client;
use strum::VariantArray as _;

use super::{CatalogError, CoreCatalog, SignedCatalog, SlotUnavailable};

const RAW: &str = include_str!("../../tests/fixtures/manifest/resources.json");
const SIGNATURE: &str = include_str!("../../tests/fixtures/manifest/resources.json.minisig");
const PLATFORM: SupportedPlatform = SupportedPlatform::WindowsX86_64;

fn now() -> DateTime<Utc> {
    "2026-12-26T00:00:00Z".parse().unwrap()
}

fn fixture() -> SignedCatalog {
    SignedCatalog {
        manifest: RAW.to_owned(),
        signature: SIGNATURE.to_owned(),
    }
}

#[test]
fn every_slot_has_one_base_per_platform_and_never_falls_back_from_an_explicit_choice() {
    for &platform in SupportedPlatform::VARIANTS {
        let catalog = CoreCatalog::open(fixture(), platform, now()).unwrap();
        for &slot in ClashCore::VARIANTS {
            let base_tags = BTreeSet::from([slot.channel_tag().to_owned()]);
            let base = catalog.resolve(slot, Some(&base_tags)).unwrap();
            assert_eq!(base.tags.len(), 1);
            assert_eq!(base.tags[0].id, slot.channel_tag());
            let tags = BTreeSet::from([slot.channel_tag().to_owned(), "cpu:unknown".to_owned()]);
            assert_eq!(
                catalog.resolve(slot, Some(&tags)),
                Err(SlotUnavailable::VariantUnavailable)
            );
        }
    }
}

#[test]
fn musl_prefers_a_native_build_without_overriding_explicit_choices() {
    let x64 = CoreCatalog::open(fixture(), SupportedPlatform::LinuxAmd64, now()).unwrap();
    let arm = CoreCatalog::open(fixture(), SupportedPlatform::LinuxAarch64, now()).unwrap();
    for slot in [ClashCore::ClashRs, ClashCore::ClashRsAlpha] {
        let base = BTreeSet::from([slot.channel_tag().to_owned()]);
        let mut native = base.clone();
        native.insert("libc:musl".to_owned());
        assert_eq!(x64.platform_tags(slot, true), native);
        assert_eq!(x64.platform_tags(slot, false), base);
        assert_eq!(arm.platform_tags(slot, true), base);
        assert_eq!(x64.resolve(slot, Some(&base)).unwrap().tags.len(), 1);
        assert_eq!(x64.resolve(slot, Some(&native)).unwrap().tags.len(), 2);
    }
}

#[test]
fn rolling_variants_are_installable_with_upstream_checksums() {
    let current = serde_json::from_slice(POLICY_BYTES).unwrap();
    for &platform in SupportedPlatform::VARIANTS {
        let catalog = CoreCatalog::open(fixture(), platform, now()).unwrap();
        for &slot in ClashCore::VARIANTS.iter().filter(|slot| slot.is_alpha()) {
            for variant in catalog.variants(slot).unwrap() {
                let view = catalog.describe_variant(slot, variant, &current, Some(&current), None);
                assert_eq!(view.checksum, manifest_core::ChecksumKind::Parsed);
                assert_eq!(view.blocked, None, "{platform:?} {slot} {}", variant.id);
            }
        }
    }
}

#[test]
fn remote_variants_defer_the_exact_build_check_to_live_resolution() {
    use nyanpasu_contracts::core_compat::BlockReason;

    let catalog = CoreCatalog::open(fixture(), PLATFORM, now()).unwrap();
    let slot = ClashCore::MihomoAlpha;
    let variant = catalog.resolve(slot, None).unwrap();
    let mut doc: serde_json::Value = serde_json::from_slice(POLICY_BYTES).unwrap();
    doc["slots"]["mihomo-alpha"] = serde_json::json!({"kind":"exact","builds":[]});
    let empty: CorePolicy = serde_json::from_value(doc.clone()).unwrap();
    doc["slots"]["mihomo-alpha"]["builds"] = serde_json::json!(["alpha-1234567"]);
    let approved = serde_json::from_value(doc).unwrap();
    let view = catalog.describe_variant(slot, variant, &approved, None, None);
    assert_eq!(view.version, None);
    assert_eq!(view.blocked, None);
    for (current, target) in [(&empty, None), (&approved, Some(&empty))] {
        let view = catalog.describe_variant(slot, variant, current, target, None);
        assert_eq!(view.blocked, Some(BlockReason::UnknownBuild));
    }
}

#[tokio::test]
async fn desktop_mihomo_defaults_to_the_signed_v2_artifact_on_x64() {
    let policy = serde_json::from_slice(POLICY_BYTES).unwrap();
    for platform in [
        SupportedPlatform::WindowsX86_64,
        SupportedPlatform::LinuxAmd64,
        SupportedPlatform::DarwinX64,
    ] {
        let catalog = CoreCatalog::open(fixture(), platform, now()).unwrap();
        let plan = catalog
            .plan_core(&Client::new(), ClashCore::Mihomo, None, &policy, None, None)
            .await
            .unwrap();
        assert!(plan.anchored());
        assert!(
            plan.artifact().contains("-amd64-v2-"),
            "{}",
            plan.artifact()
        );
    }
}

#[tokio::test]
async fn history_uses_the_highest_verifiable_common_release() {
    let catalog = CoreCatalog::open(fixture(), PLATFORM, now()).unwrap();
    let current: CorePolicy = serde_json::from_slice(POLICY_BYTES).unwrap();
    let mut doc: serde_json::Value = serde_json::from_slice(POLICY_BYTES).unwrap();
    doc["slots"]["mihomo"]["max_exclusive"] = "1.19.36".into();
    let target = serde_json::from_value(doc).unwrap();
    let plan = catalog
        .plan_core(
            &Client::new(),
            ClashCore::Mihomo,
            None,
            &current,
            Some(&target),
            None,
        )
        .await
        .unwrap();
    assert_eq!(plan.version(), "v1.19.35");
    let slot = ClashCore::Mihomo;
    let installed = nyanpasu_contracts::core_compat::CoreIdentity::from_banner(
        slot,
        [1; 32].into(),
        "Mihomo Meta v1.19.36",
        None,
    )
    .unwrap();
    assert!(matches!(
        catalog
            .plan_core(
                &Client::new(),
                slot,
                None,
                &current,
                Some(&target),
                Some(&installed)
            )
            .await,
        Err(super::PlanError::NoCommonRelease)
    ));
    let view = catalog.describe_variant(
        ClashCore::Mihomo,
        catalog.resolve(ClashCore::Mihomo, None).unwrap(),
        &current,
        Some(&target),
        None,
    );
    assert_eq!(view.version.as_deref(), Some(plan.version()));
    assert_eq!(view.blocked, None);
    assert_eq!(view.checksum, manifest_core::ChecksumKind::Authoritative);
    let blocked = catalog.describe_variant(
        slot,
        catalog.resolve(slot, None).unwrap(),
        &current,
        Some(&target),
        Some(&installed),
    );
    assert_eq!(blocked.version, None);
    assert_eq!(
        blocked.blocked,
        Some(nyanpasu_contracts::core_compat::BlockReason::NoCommonRelease)
    );
    assert!(plan.anchored());
    assert_eq!(plan.evidence().manifest, RAW);
}

#[tokio::test]
async fn history_skips_weak_and_absent_digests() {
    let mut catalog = CoreCatalog::open(fixture(), PLATFORM, now()).unwrap();
    let current = serde_json::from_slice(POLICY_BYTES).unwrap();
    let mut doc: serde_json::Value = serde_json::from_str(RAW).unwrap();
    let variant = doc["resources"]["mihomo"]["variants"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|v| v["id"] == "stable")
        .unwrap();
    let releases = &mut variant["artifacts"]["windows-x86_64"]["version"]["releases"];
    releases[0]["checksum"] = format!("md5:{}", "0".repeat(32)).into();
    releases[1].as_object_mut().unwrap().remove("checksum");
    let expected = releases[2]["version"].clone();
    catalog.checked =
        manifest_core::validate_manifest(serde_json::from_value(doc).unwrap()).unwrap();
    let plan = catalog
        .plan_core(
            &Client::new(),
            ClashCore::Mihomo,
            None,
            &current,
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(expected, plan.version());
}

#[tokio::test]
async fn mismatched_pair_is_retried_once_before_switching_origin() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let count = attempts.clone();
    let app = Router::new()
        .route(
            "/bad",
            routing::get(move || async move {
                count.fetch_add(1, Ordering::SeqCst);
                "not signed"
            }),
        )
        .route("/bad.minisig", routing::get(|| async { SIGNATURE }))
        .route("/ok", routing::get(|| async { RAW }))
        .route("/ok.minisig", routing::get(|| async { SIGNATURE }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let cache = dir.path().join("catalog.json");
    let client = Client::builder().no_proxy().build().unwrap();
    let bad = format!("{origin}/bad");
    let good = format!("{origin}/ok");
    assert!(
        CoreCatalog::inspect(&cache, PLATFORM, now())
            .unwrap()
            .is_none()
    );
    let catalog = CoreCatalog::fetch(&client, &cache, PLATFORM, &[&bad, &good], now())
        .await
        .unwrap();
    assert_eq!(attempts.load(Ordering::SeqCst), 2);
    assert!(matches!(
        CoreCatalog::fetch(&client, &cache, PLATFORM, &[&bad], now()).await,
        Err(CatalogError::Signature { .. })
    ));
    server.abort();
    let verified = CoreCatalog::inspect(&cache, PLATFORM, now())
        .unwrap()
        .unwrap();
    assert_eq!(verified.manifest_bytes(), RAW.as_bytes());
    assert_eq!(verified.updated_at(), catalog.updated_at());
    assert!(matches!(
        CoreCatalog::open(
            fixture(),
            PLATFORM,
            catalog.updated_at() - TimeDelta::days(1)
        ),
        Err(CatalogError::Stale)
    ));
}
