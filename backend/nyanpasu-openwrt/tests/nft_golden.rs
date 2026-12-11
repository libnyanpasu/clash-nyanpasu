//! Golden `table inet nyanpasu` rulesets. Regenerate with `UPDATE_GOLDEN=1 cargo test -p
//! nyanpasu-openwrt --test nft_golden`; review the diff, because every change is a ruleset change.
//!
//! `dump_rulesets_for_nft_check` writes the same scenarios to `NYANPASU_NFT_DUMP_DIR` so they can
//! be checked with a real `nft -c -f` (see `docs/development/testing.md`).

use std::{fs, path::PathBuf};

use nyanpasu_openwrt::tproxy::{
    config::{OpenWrtTransparentConfig, TransparentMode},
    nft::render_apply_nft,
};

fn enabled() -> OpenWrtTransparentConfig {
    OpenWrtTransparentConfig {
        enabled: true,
        ..Default::default()
    }
}

fn scenarios() -> Vec<(&'static str, OpenWrtTransparentConfig)> {
    let mut ipv6 = enabled();
    ipv6.ipv6_enabled = true;

    let mut acl_tproxy = ipv6.clone();
    acl_tproxy.block_dot_853 = true;
    acl_tproxy.acl.bypass_macs = vec!["AA:BB:CC:DD:EE:FF".into()];
    acl_tproxy.acl.bypass_ipv4 = vec!["192.168.1.50/32".parse().unwrap()];
    acl_tproxy.acl.bypass_ipv6 = vec!["fd00:1::/64".parse().unwrap()];
    acl_tproxy.acl.bypass_dst_ports = vec![51820, 5201];
    acl_tproxy.acl.allow_ipv4 = vec!["192.168.1.0/24".parse().unwrap()];

    let mut redirect = enabled();
    redirect.mode = TransparentMode::Redirect;
    redirect.acl.bypass_ipv4 = vec!["192.168.1.50/32".parse().unwrap()];
    redirect.acl.allow_ipv4 = vec!["192.168.1.0/24".parse().unwrap()];
    redirect.acl.bypass_dst_ports = vec![51820];

    vec![
        ("default_tproxy", enabled()),
        ("ipv6_tproxy", ipv6),
        ("acl_tproxy", acl_tproxy),
        ("acl_redirect", redirect),
    ]
}

fn golden_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/nft")
        .join(format!("{name}.nft"))
}

#[test]
fn rendered_rulesets_match_goldens() {
    let update = std::env::var_os("UPDATE_GOLDEN").is_some();
    for (name, config) in scenarios() {
        let rendered = render_apply_nft(&config);
        let path = golden_path(name);
        if update {
            fs::write(&path, &rendered).unwrap();
            continue;
        }
        let golden = fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("missing golden {}: {e}", path.display()));
        assert_eq!(rendered, golden, "ruleset `{name}` drifted from its golden");
    }
}

#[test]
#[ignore = "writes rulesets for an external `nft -c` run; set NYANPASU_NFT_DUMP_DIR"]
fn dump_rulesets_for_nft_check() {
    let dir =
        PathBuf::from(std::env::var_os("NYANPASU_NFT_DUMP_DIR").expect("NYANPASU_NFT_DUMP_DIR"));
    fs::create_dir_all(&dir).unwrap();
    for (name, config) in scenarios() {
        fs::write(dir.join(format!("{name}.nft")), render_apply_nft(&config)).unwrap();
    }
}
