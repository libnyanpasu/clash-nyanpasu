//! Cache hits retain the original icon bytes without another network operation.

use std::sync::Arc;

use bytes::Bytes;
use nyanpasu_contracts::net::MockIconFetcher;
use sha2::Digest as _;

use super::IconService;

#[tokio::test]
async fn fetches_and_caches_icons_with_the_callers_port() {
    let temp = tempfile::tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(temp.path(), temp.path().join("data"));
    let mut fetcher = MockIconFetcher::new();
    fetcher
        .expect_fetch()
        .times(1)
        .withf(|url, port| url.as_str() == "https://icons.example/icon.png" && *port == 7891)
        .return_once(|_, _| Ok(("image/png".into(), Bytes::from_static(b"cached icon"))));
    let service = IconService::new(paths, Arc::new(fetcher));

    for port in [7891, 7892] {
        assert_eq!(
            service
                .get_cached_icon("https://icons.example/icon.png", port)
                .await
                .unwrap(),
            ("image/png".into(), Bytes::from_static(b"cached icon"))
        );
    }
}

#[tokio::test]
async fn write_completes_before_get_cached_icon_returns() {
    let temp = tempfile::tempdir().unwrap();
    let paths = crate::utils::test_support::test_paths(temp.path(), temp.path().join("data"));
    let cache_dir = paths.cache_dir().join("icons").into_std_path_buf();
    let payload = Bytes::from(vec![0x5a; 64 * 1024]);
    let expected = payload.clone();
    let mut fetcher = MockIconFetcher::new();
    fetcher
        .expect_fetch()
        .times(16)
        .returning(move |_, _| Ok(("image/png".into(), payload.clone())));
    let service = IconService::new(paths, Arc::new(fetcher));

    for i in 0..16 {
        let url = format!("https://icons.example/icon-{i}.png");
        let first = service.get_cached_icon(&url, 7891).await.unwrap();
        assert_eq!(first, ("image/png".into(), expected.clone()));

        let hash = sha2::Sha256::digest(url.as_bytes());
        let cache_file = cache_dir.join(format!("{}.bin", hex::encode(hash)));
        let on_disk = std::fs::read(&cache_file).unwrap();
        let cached: super::CacheFile<'static> = postcard::from_bytes(&on_disk).unwrap();
        assert_eq!(cached.mime, "image/png");
        assert_eq!(cached.bytes, expected);

        let second = service.get_cached_icon(&url, 7891).await.unwrap();
        assert_eq!(second, ("image/png".into(), expected.clone()));
    }
}
