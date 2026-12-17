use std::{
    collections::HashMap,
    io::Write as _,
    net::{Ipv4Addr, Ipv6Addr},
    sync::atomic::{AtomicUsize, Ordering},
};

use clash_api::{
    ProviderType, RuleFormat, RuleProvider, RuleProviderBehavior, RuleProviderName, VehicleType,
};
use nyanpasu_contracts::rule_providers::{
    NativeStoreCoreHome, RuleProviderFileBytes, RuleProviderFileError, RuleProviderFilePort,
    RuleProviderStorageRoot,
};

use super::*;

#[derive(Default)]
struct FakeRuleProviderFiles {
    files: HashMap<(RuleProviderStorageRoot, String), Result<RuleProviderFileBytes, FakeErr>>,
    reads: AtomicUsize,
}

#[derive(Clone, Copy)]
enum FakeErr {
    NotFound,
    UnsafePath,
    TooLarge(u64),
}

impl FakeRuleProviderFiles {
    fn with_file(
        mut self,
        root: RuleProviderStorageRoot,
        path: impl Into<String>,
        bytes: impl Into<Vec<u8>>,
        modified_unix_ms: Option<u64>,
    ) -> Self {
        self.files.insert(
            (root, path.into()),
            Ok(RuleProviderFileBytes {
                bytes: bytes.into(),
                modified_unix_ms,
            }),
        );
        self
    }

    fn with_err(
        mut self,
        root: RuleProviderStorageRoot,
        path: impl Into<String>,
        err: FakeErr,
    ) -> Self {
        self.files.insert((root, path.into()), Err(err));
        self
    }

    fn read_count(&self) -> usize {
        self.reads.load(Ordering::SeqCst)
    }
}

impl RuleProviderFilePort for FakeRuleProviderFiles {
    fn read_rule_provider_file(
        &self,
        root: RuleProviderStorageRoot,
        configured_path: &str,
        max_bytes: usize,
    ) -> Result<RuleProviderFileBytes, RuleProviderFileError> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        match self.files.get(&(root, configured_path.to_owned())) {
            Some(Ok(file)) => {
                if file.bytes.len() > max_bytes {
                    Err(RuleProviderFileError::TooLarge {
                        max_bytes: max_bytes as u64,
                    })
                } else {
                    Ok(file.clone())
                }
            }
            Some(Err(FakeErr::NotFound)) | None => Err(RuleProviderFileError::NotFound),
            Some(Err(FakeErr::UnsafePath)) => Err(RuleProviderFileError::UnsafePath),
            Some(Err(FakeErr::TooLarge(limit))) => {
                Err(RuleProviderFileError::TooLarge { max_bytes: *limit })
            }
        }
    }
}

fn make_api_provider(
    name: &str,
    behavior: RuleProviderBehavior,
    format: Option<RuleFormat>,
    vehicle: VehicleType,
    payload: Option<Vec<String>>,
) -> RuleProvider {
    RuleProvider {
        behavior: Some(behavior),
        format,
        name: RuleProviderName::new(name),
        rule_count: None,
        provider_type: Some(ProviderType::Rule),
        vehicle_type: Some(vehicle),
        updated_at: None,
        payload,
    }
}

/// Builds a real Zstd-compressed MRSv1 Domain binary matching Mihomo's `DomainSetBuilder` + `WriteMrs`.
fn encode_test_mrs_domain(patterns: &[&str], version: u8) -> Vec<u8> {
    let mut reversed_keys = Vec::new();
    for pat in patterns {
        if let Some(rest) = pat.strip_prefix("+.") {
            reversed_keys.push(rest.chars().rev().collect::<String>());
            reversed_keys.push(format!("+.{rest}").chars().rev().collect::<String>());
        } else if let Some(rest) = pat.strip_prefix('.') {
            reversed_keys.push(format!("+.{rest}").chars().rev().collect::<String>());
        } else {
            reversed_keys.push(pat.chars().rev().collect::<String>());
        }
    }
    reversed_keys.sort();
    reversed_keys.dedup();

    let set_bit = |bm: &mut Vec<u64>, idx: usize, val: u64| {
        while (idx >> 6) >= bm.len() {
            bm.push(0);
        }
        if val != 0 {
            bm[idx >> 6] |= 1u64 << (idx & 63);
        }
    };

    let key_bytes: Vec<&[u8]> = reversed_keys.iter().map(String::as_bytes).collect();
    let mut leaves = Vec::<u64>::new();
    let mut label_bitmap = Vec::<u64>::new();
    let mut labels = Vec::<u8>::new();
    let mut l_idx = 0usize;
    let mut node_id = 0usize;
    let mut queue = vec![(0usize, key_bytes.len())];
    let mut next = Vec::new();
    let mut col = 0usize;

    while !queue.is_empty() {
        for &(mut s, e) in &queue {
            if col == key_bytes[s].len() {
                s += 1;
                set_bit(&mut leaves, node_id, 1);
            }
            let mut j = s;
            while j < e {
                let frm = j;
                let ch = key_bytes[frm][col];
                while j < e && key_bytes[j][col] == ch {
                    j += 1;
                }
                next.push((frm, j));
                labels.push(ch);
                set_bit(&mut label_bitmap, l_idx, 0);
                l_idx += 1;
            }
            set_bit(&mut label_bitmap, l_idx, 1);
            l_idx += 1;
            node_id += 1;
        }
        queue.clear();
        std::mem::swap(&mut queue, &mut next);
        col += 1;
    }

    let mut raw = Vec::new();
    raw.extend_from_slice(&[b'M', b'R', b'S', version]);
    raw.push(0); // Domain behavior byte
    raw.extend_from_slice(&(patterns.len() as i64).to_be_bytes());
    raw.extend_from_slice(&0i64.to_be_bytes()); // extra length

    raw.push(1); // DomainSet binary version
    raw.extend_from_slice(&(leaves.len() as i64).to_be_bytes());
    for word in &leaves {
        raw.extend_from_slice(&word.to_be_bytes());
    }
    raw.extend_from_slice(&(label_bitmap.len() as i64).to_be_bytes());
    for word in &label_bitmap {
        raw.extend_from_slice(&word.to_be_bytes());
    }
    raw.extend_from_slice(&(labels.len() as i64).to_be_bytes());
    raw.extend_from_slice(&labels);

    let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), 1).unwrap();
    encoder.write_all(&raw).unwrap();
    encoder.finish().unwrap()
}

/// Builds a real Zstd-compressed MRSv1 IPCIDR binary matching Mihomo's `IpCidrSet.WriteBin`.
fn encode_test_mrs_ipcidr(ranges: &[([u8; 16], [u8; 16])]) -> Vec<u8> {
    let mut raw = Vec::new();
    raw.extend_from_slice(&[b'M', b'R', b'S', 1]);
    raw.push(1); // IPCIDR behavior byte
    raw.extend_from_slice(&(ranges.len() as i64).to_be_bytes());
    raw.extend_from_slice(&4i64.to_be_bytes()); // non-zero reserved extra header
    raw.extend_from_slice(&[0xde, 0xad, 0xbe, 0xef]);

    raw.push(1); // IpCidrSet version
    raw.extend_from_slice(&(ranges.len() as i64).to_be_bytes());
    for (from, to) in ranges {
        raw.extend_from_slice(from);
        raw.extend_from_slice(to);
    }

    let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), 1).unwrap();
    encoder.write_all(&raw).unwrap();
    encoder.finish().unwrap()
}

fn v4_mapped(ip: Ipv4Addr) -> [u8; 16] {
    ip.to_ipv6_mapped().octets()
}

/// Mihomo's own `convert-ruleset` output, with the expected lines dumped back by
/// `convert-ruleset <behavior> mrs`, so the decoder is checked against the real encoder.
#[test]
fn decodes_mrs_files_written_by_mihomo() {
    let cases = [
        (
            NormalizedBehavior::Domain,
            &include_bytes!("testdata/mihomo-domain.mrs")[..],
            include_str!("testdata/mihomo-domain.txt"),
        ),
        (
            NormalizedBehavior::IpCidr,
            &include_bytes!("testdata/mihomo-ipcidr.mrs")[..],
            include_str!("testdata/mihomo-ipcidr.txt"),
        ),
    ];
    for (behavior, bytes, expected) in cases {
        let mut decoded = mrs::decode_mrs_rules(bytes, &behavior).unwrap();
        let mut expected: Vec<&str> = expected.lines().collect();
        decoded.sort();
        expected.sort();
        assert_eq!(decoded, expected, "{behavior:?}");
    }
}

#[test]
fn rejects_mrs_domain_bitmap_with_more_nodes_than_labels() {
    // 8 MiB of one-bits compresses to a few KiB and would claim ~67M trie nodes.
    let mut raw = Vec::new();
    raw.extend_from_slice(&[b'M', b'R', b'S', 1, 0]);
    raw.extend_from_slice(&1i64.to_be_bytes());
    raw.extend_from_slice(&0i64.to_be_bytes());
    raw.push(1);
    raw.extend_from_slice(&1i64.to_be_bytes());
    raw.extend_from_slice(&0u64.to_be_bytes());
    let words = 1024 * 1024usize;
    raw.extend_from_slice(&(words as i64).to_be_bytes());
    raw.extend(std::iter::repeat_n(0xff, words * 8));
    raw.extend_from_slice(&0i64.to_be_bytes());
    let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), 1).unwrap();
    encoder.write_all(&raw).unwrap();
    let bomb = encoder.finish().unwrap();

    assert!(bomb.len() < 64 * 1024);
    assert_eq!(
        mrs::decode_mrs_rules(&bomb, &NormalizedBehavior::Domain),
        Err(mrs::MrsDecodeError::Invalid)
    );
}

#[test]
fn resolves_http_default_paths_for_mihomo_clash_rs_and_meow() {
    let url = "https://example.com/ruleset/direct.yaml";
    let hash = default_http_cache_name(url);
    let yaml_cfg = format!(
        "rule-providers:\n  direct:\n    type: http\n    behavior: domain\n    url: '{url}'\n"
    );
    let api = make_api_provider(
        "direct",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::YamlRule),
        VehicleType::Http,
        None,
    );

    for home in [NativeStoreCoreHome::Mihomo, NativeStoreCoreHome::ClashRust] {
        let files = FakeRuleProviderFiles::default().with_file(
            RuleProviderStorageRoot::CoreWorkingDir(home),
            format!("rules/{hash}"),
            "payload:\n  - '+.nyanpasu.elaina.moe'\n",
            Some(1000),
        );
        let cache = RuleProviderContentCache::default();
        let page = resolve_rule_provider_content(
            &files,
            &cache,
            home,
            Some(&yaml_cfg),
            Some(&api),
            &RuleProviderContentQuery {
                name: "direct".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(page.status, RuleProviderContentStatus::Ready);
        assert_eq!(page.total_rules, 1);
        assert_eq!(page.entries[0].payload, "+.nyanpasu.elaina.moe");
    }

    let meow_files = FakeRuleProviderFiles::default().with_file(
        RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Meow),
        "rule-providers/direct.yaml",
        "payload:\n  - 'meow.example'\n",
        Some(1000),
    );
    let cache = RuleProviderContentCache::default();
    let meow_page = resolve_rule_provider_content(
        &meow_files,
        &cache,
        NativeStoreCoreHome::Meow,
        Some(&yaml_cfg),
        Some(&api),
        &RuleProviderContentQuery {
            name: "direct".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(meow_page.status, RuleProviderContentStatus::Ready);
    assert_eq!(meow_page.entries[0].payload, "meow.example");
}

#[test]
fn parses_classical_rules_with_modifiers_compound_parens_and_text_comments() {
    let text_rules = "\u{feff}# leading comment\n\
        // clash premium comment\n\
        \n\
        DOMAIN-SUFFIX,google.com\n\
        IP-CIDR,192.168.0.0/16,no-resolve\n\
        AND,((DOMAIN,baidu.com),(DST-PORT,443))\n";
    let yaml_cfg = "rule-providers:\n  applications:\n    type: file\n    behavior: classical\n    format: text\n    path: /data/providers/apps.list\n";
    let api = make_api_provider(
        "applications",
        RuleProviderBehavior::Classical,
        Some(RuleFormat::TextRule),
        VehicleType::File,
        None,
    );
    let files = FakeRuleProviderFiles::default().with_file(
        RuleProviderStorageRoot::AppDataDir,
        "/data/providers/apps.list",
        text_rules,
        Some(2000),
    );
    let cache = RuleProviderContentCache::default();

    let page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&api),
        &RuleProviderContentQuery {
            name: "applications".into(),
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(page.status, RuleProviderContentStatus::Ready);
    assert_eq!(page.behavior, "Classical");
    assert_eq!(page.format, "TextRule");
    assert_eq!(page.total_rules, 3);

    assert_eq!(page.entries[0].index, 1);
    assert_eq!(page.entries[0].rule_type.as_deref(), Some("DOMAIN-SUFFIX"));
    assert_eq!(page.entries[0].payload, "google.com");
    assert!(page.entries[0].params.is_empty());

    assert_eq!(page.entries[1].index, 2);
    assert_eq!(page.entries[1].rule_type.as_deref(), Some("IP-CIDR"));
    assert_eq!(page.entries[1].payload, "192.168.0.0/16");
    assert_eq!(page.entries[1].params, vec!["no-resolve"]);

    assert_eq!(page.entries[2].index, 3);
    assert_eq!(page.entries[2].rule_type.as_deref(), Some("AND"));
    assert_eq!(
        page.entries[2].payload,
        "((DOMAIN,baidu.com),(DST-PORT,443))"
    );
    assert!(page.entries[2].params.is_empty());
}

#[test]
fn supports_inline_providers_and_utf8_safe_entry_truncation() {
    let long_cjk = "测".repeat(2000); // 6000 UTF-8 bytes > 4096 limit
    let yaml_cfg = format!(
        "rule-providers:\n  inline_set:\n    type: inline\n    behavior: domain\n    payload:\n      - '+.inline.example'\n      - '{long_cjk}'\n"
    );
    let api = make_api_provider(
        "inline_set",
        RuleProviderBehavior::Domain,
        None,
        VehicleType::Inline,
        None,
    );
    let files = FakeRuleProviderFiles::default();
    let cache = RuleProviderContentCache::default();

    let page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(&yaml_cfg),
        Some(&api),
        &RuleProviderContentQuery {
            name: "inline_set".into(),
            ..Default::default()
        },
    )
    .unwrap();

    assert_eq!(page.status, RuleProviderContentStatus::Ready);
    assert_eq!(page.source, RuleProviderContentSource::Inline);
    assert_eq!(page.total_rules, 2);
    assert!(!page.entries[0].truncated);
    assert_eq!(page.entries[0].payload, "+.inline.example");
    assert!(page.entries[1].truncated);
    assert!(page.entries[1].payload.len() <= parser::MAX_RULE_ENTRY_BYTES);
    assert!(page.entries[1].payload.chars().all(|ch| ch == '测'));
}

#[test]
fn decodes_mrsv1_domain_and_ipcidr_and_reports_unsupported_versions() {
    let domain_mrs = encode_test_mrs_domain(
        &[
            "exact.example",
            ".subonly.example",
            "+.merged.example",
            "*.wild.example",
            "例え.jp",
        ],
        1,
    );
    let yaml_cfg = "rule-providers:\n  geosite_mrs:\n    type: http\n    behavior: domain\n    format: mrs\n    path: ./ruleset/geosite.mrs\n  geoip_mrs:\n    type: http\n    behavior: ipcidr\n    format: mrs\n    path: ./ruleset/geoip.mrs\n  future_mrs:\n    type: http\n    behavior: domain\n    format: mrs\n    path: ./ruleset/future.mrs\n";

    let ip_mrs = encode_test_mrs_ipcidr(&[
        (
            v4_mapped(Ipv4Addr::new(1, 1, 1, 0)),
            v4_mapped(Ipv4Addr::new(1, 1, 1, 255)),
        ),
        (
            v4_mapped(Ipv4Addr::new(10, 0, 0, 1)),
            v4_mapped(Ipv4Addr::new(10, 0, 0, 3)),
        ),
        (
            "2001:db8::".parse::<Ipv6Addr>().unwrap().octets(),
            "2001:db8::ffff".parse::<Ipv6Addr>().unwrap().octets(),
        ),
    ]);
    let future_mrs = encode_test_mrs_domain(&["example.com"], 2);

    let root = RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo);
    let files = FakeRuleProviderFiles::default()
        .with_file(root, "./ruleset/geosite.mrs", domain_mrs, Some(10))
        .with_file(root, "./ruleset/geoip.mrs", ip_mrs, Some(20))
        .with_file(root, "./ruleset/future.mrs", future_mrs, Some(30));
    let cache = RuleProviderContentCache::default();

    let domain_api = make_api_provider(
        "geosite_mrs",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::MrsRule),
        VehicleType::Http,
        None,
    );
    let domain_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&domain_api),
        &RuleProviderContentQuery {
            name: "geosite_mrs".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(domain_page.status, RuleProviderContentStatus::Ready);
    let payloads: Vec<&str> = domain_page
        .entries
        .iter()
        .map(|e| e.payload.as_str())
        .collect();
    assert_eq!(
        payloads,
        vec![
            "*.wild.example",
            "+.merged.example",
            ".subonly.example",
            "exact.example",
            "例え.jp",
        ]
    );

    let ip_api = make_api_provider(
        "geoip_mrs",
        RuleProviderBehavior::IpCidr,
        Some(RuleFormat::MrsRule),
        VehicleType::Http,
        None,
    );
    let ip_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&ip_api),
        &RuleProviderContentQuery {
            name: "geoip_mrs".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(ip_page.status, RuleProviderContentStatus::Ready);
    let cidrs: Vec<&str> = ip_page.entries.iter().map(|e| e.payload.as_str()).collect();
    assert_eq!(
        cidrs,
        vec!["1.1.1.0/24", "10.0.0.1/32", "10.0.0.2/31", "2001:db8::/112",]
    );

    let future_api = make_api_provider(
        "future_mrs",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::MrsRule),
        VehicleType::Http,
        None,
    );
    let future_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&future_api),
        &RuleProviderContentQuery {
            name: "future_mrs".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        future_page.status,
        RuleProviderContentStatus::UnsupportedFormat
    );
}

#[test]
fn paginates_filters_and_reuses_cache_on_35k_rule_set_until_bytes_change() {
    let mut big_text = String::with_capacity(35_000 * 24);
    for idx in 1..=35_000 {
        if idx % 1000 == 0 {
            big_text.push_str(&format!("DOMAIN-SUFFIX,needle-{idx}.example.com\n"));
        } else {
            big_text.push_str(&format!("DOMAIN,host-{idx}.example.org\n"));
        }
    }

    let yaml_cfg = "rule-providers:\n  massive:\n    type: http\n    behavior: classical\n    format: text\n    path: ruleset/massive.list\n";
    let api = make_api_provider(
        "massive",
        RuleProviderBehavior::Classical,
        Some(RuleFormat::TextRule),
        VehicleType::Http,
        None,
    );
    let root = RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo);
    let files = FakeRuleProviderFiles::default().with_file(
        root,
        "ruleset/massive.list",
        big_text,
        Some(5000),
    );
    let cache = RuleProviderContentCache::default();

    let first_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&api),
        &RuleProviderContentQuery {
            name: "massive".into(),
            offset: Some(1000),
            limit: Some(9999), // clamped to 500
            search: None,
        },
    )
    .unwrap();
    assert_eq!(first_page.status, RuleProviderContentStatus::Ready);
    assert_eq!(first_page.total_rules, 35_000);
    assert_eq!(first_page.matched_rules, 35_000);
    assert_eq!(first_page.limit, MAX_PAGE_LIMIT);
    assert_eq!(first_page.entries.len(), 500);
    assert_eq!(first_page.entries[0].index, 1001);
    assert_eq!(cache.len(), 1);

    let filtered = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&api),
        &RuleProviderContentQuery {
            name: "massive".into(),
            offset: Some(5),
            limit: Some(10),
            search: Some("NEEDLE-".into()),
        },
    )
    .unwrap();
    assert_eq!(filtered.total_rules, 35_000);
    assert_eq!(filtered.matched_rules, 35);
    assert_eq!(filtered.entries.len(), 10);
    // Preserves 1-based original index in the 35,000-entry rule set!
    assert_eq!(filtered.entries[0].index, 6000);
    assert_eq!(filtered.entries[0].payload, "needle-6000.example.com");
    assert_eq!(files.read_count(), 2);
    assert_eq!(cache.len(), 1);

    // Updating the file content invalidates the cache key automatically.
    let updated_files = FakeRuleProviderFiles::default().with_file(
        root,
        "ruleset/massive.list",
        "DOMAIN,updated-only.example\n",
        Some(5000), // even with identical mtime!
    );
    let refreshed = resolve_rule_provider_content(
        &updated_files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&api),
        &RuleProviderContentQuery {
            name: "massive".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(refreshed.total_rules, 1);
    assert_eq!(refreshed.entries[0].payload, "updated-only.example");
}

#[test]
fn handles_missing_file_unsupported_format_oversized_and_unsafe_paths() {
    let yaml_cfg = "rule-providers:\n  missing:\n    type: http\n    behavior: domain\n    format: yaml\n    path: ruleset/missing.yaml\n  unknown_fmt:\n    type: http\n    behavior: domain\n    format: srs\n    path: ruleset/ rules.srs\n  oversized:\n    type: http\n    behavior: domain\n    format: text\n    path: ruleset/huge.txt\n  traversal:\n    type: http\n    behavior: domain\n    format: text\n    path: ../../etc/passwd\n";
    let root = RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo);
    let files = FakeRuleProviderFiles::default()
        .with_err(root, "ruleset/missing.yaml", FakeErr::NotFound)
        .with_err(
            root,
            "ruleset/huge.txt",
            FakeErr::TooLarge(MAX_RULE_PROVIDER_FILE_BYTES as u64),
        )
        .with_err(root, "../../etc/passwd", FakeErr::UnsafePath);
    let cache = RuleProviderContentCache::default();

    let missing_api = make_api_provider(
        "missing",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::YamlRule),
        VehicleType::Http,
        None,
    );
    let missing_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&missing_api),
        &RuleProviderContentQuery {
            name: "missing".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(missing_page.status, RuleProviderContentStatus::MissingFile);

    let unknown_api = make_api_provider(
        "unknown_fmt",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::Unknown("srs".into())),
        VehicleType::Http,
        None,
    );
    let unknown_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&unknown_api),
        &RuleProviderContentQuery {
            name: "unknown_fmt".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        unknown_page.status,
        RuleProviderContentStatus::UnsupportedFormat
    );

    let oversized_api = make_api_provider(
        "oversized",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::TextRule),
        VehicleType::Http,
        None,
    );
    let oversized_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&oversized_api),
        &RuleProviderContentQuery {
            name: "oversized".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        oversized_page.status,
        RuleProviderContentStatus::FileTooLarge
    );

    let traversal_api = make_api_provider(
        "traversal",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::TextRule),
        VehicleType::Http,
        None,
    );
    let err = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&traversal_api),
        &RuleProviderContentQuery {
            name: "traversal".into(),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_eq!(err, ClashReadError::RuleProvidersUnavailable);
}

#[test]
fn rejects_zstd_zip_bomb_corrupt_mrs_and_supports_fallback_or_not_found() {
    // 33 MiB of zeros compresses to ~3 KB in Zstd, testing the 32 MiB decompression cap.
    let mut encoder = zstd::stream::write::Encoder::new(Vec::new(), 1).unwrap();
    let chunk = vec![0u8; 1024 * 1024];
    for _ in 0..33 {
        encoder.write_all(&chunk).unwrap();
    }
    let zstd_bomb = encoder.finish().unwrap();
    assert!(zstd_bomb.len() < 64 * 1024);

    let domain_mrs = encode_test_mrs_domain(&["example.com"], 1);
    let yaml_cfg = "rule-providers:\n  bomb:\n    type: http\n    behavior: domain\n    format: mrs\n    path: ruleset/bomb.mrs\n  mismatch:\n    type: http\n    behavior: ipcidr\n    format: mrs\n    path: ruleset/mismatch.mrs\n  corrupt:\n    type: http\n    behavior: domain\n    format: yaml\n    path: ruleset/corrupt.yaml\n  with_fallback:\n    type: http\n    behavior: domain\n    format: yaml\n    path: ruleset/not-fetched-yet.yaml\n    payload:\n      - 'fallback.example'\n";

    let root = RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo);
    let files = FakeRuleProviderFiles::default()
        .with_file(root, "ruleset/bomb.mrs", zstd_bomb, Some(1))
        .with_file(root, "ruleset/mismatch.mrs", domain_mrs, Some(2))
        .with_file(root, "ruleset/corrupt.yaml", "not_payload: 123\n", Some(3));
    let cache = RuleProviderContentCache::default();

    let bomb_api = make_api_provider(
        "bomb",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::MrsRule),
        VehicleType::Http,
        None,
    );
    let bomb_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&bomb_api),
        &RuleProviderContentQuery {
            name: "bomb".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(bomb_page.status, RuleProviderContentStatus::FileTooLarge);

    let mismatch_api = make_api_provider(
        "mismatch",
        RuleProviderBehavior::IpCidr,
        Some(RuleFormat::MrsRule),
        VehicleType::Http,
        None,
    );
    let mismatch_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&mismatch_api),
        &RuleProviderContentQuery {
            name: "mismatch".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        mismatch_page.status,
        RuleProviderContentStatus::InvalidFormat
    );

    let corrupt_api = make_api_provider(
        "corrupt",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::YamlRule),
        VehicleType::Http,
        None,
    );
    let corrupt_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&corrupt_api),
        &RuleProviderContentQuery {
            name: "corrupt".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        corrupt_page.status,
        RuleProviderContentStatus::InvalidFormat
    );

    let fallback_api = make_api_provider(
        "with_fallback",
        RuleProviderBehavior::Domain,
        Some(RuleFormat::YamlRule),
        VehicleType::Http,
        None,
    );
    let fallback_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        Some(&fallback_api),
        &RuleProviderContentQuery {
            name: "with_fallback".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(fallback_page.status, RuleProviderContentStatus::Ready);
    assert_eq!(fallback_page.source, RuleProviderContentSource::Inline);
    assert_eq!(fallback_page.entries[0].payload, "fallback.example");

    let not_found_page = resolve_rule_provider_content(
        &files,
        &cache,
        NativeStoreCoreHome::Mihomo,
        Some(yaml_cfg),
        None,
        &RuleProviderContentQuery {
            name: "nonexistent".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(not_found_page.status, RuleProviderContentStatus::NotFound);
}
