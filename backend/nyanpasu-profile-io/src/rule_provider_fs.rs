//! Filesystem adapter implementing [`RuleProviderFilePort`] under [`PathResolver`].
//!
//! This adapter confines `http` rule-provider reads to `<app_data_dir>/native-store/v1/<kind>`
//! and `file` rule-provider reads to `<app_data_dir>` outside manifest-registered application
//! state, secrets, logs, caches, and core databases, rejecting path traversal and
//! symlinks/reparse points at every directory and file component.

use std::{
    ffi::{OsStr, OsString},
    fs::File,
    io::{self, Read as _},
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};

use nyanpasu_contracts::rule_providers::{
    RuleProviderFileBytes, RuleProviderFileError, RuleProviderFilePort, RuleProviderStorageRoot,
};
use nyanpasu_paths::{
    PathResolver,
    layout::{MANIFEST, Root as ManifestRoot},
};

use crate::materialization;

const PROTECTED_CORE_HOME_FILES: &[&str] = &[
    "cache.db",
    "selector-cache.json",
    "lease.lock",
    "active",
    "Country.mmdb",
    "geoip.dat",
    "geosite.dat",
    "wintun.dll",
];

const PROTECTED_DATA_ROOT_FILES: &[&str] =
    &["Country.mmdb", "geoip.dat", "geosite.dat", "wintun.dll"];

const ALLOWED_NATIVE_STORE_CORES: &[&str] = &["mihomo", "clash-rs", "meow"];

/// Concrete filesystem implementation of [`RuleProviderFilePort`].
pub struct FsRuleProviderFileReader {
    paths: PathResolver,
}

impl FsRuleProviderFileReader {
    /// Creates a reader rooted at the directories resolved by `paths`.
    #[must_use]
    pub fn new(paths: PathResolver) -> Self {
        Self { paths }
    }

    fn resolve_relative_segments(
        &self,
        root: RuleProviderStorageRoot,
        configured_path: &str,
    ) -> Result<Vec<OsString>, RuleProviderFileError> {
        let trimmed = configured_path.trim();
        if trimmed.is_empty() || configured_path.contains('\0') {
            return Err(RuleProviderFileError::UnsafePath);
        }

        let allowed_root = self.allowed_root_path(root);
        let candidate = Path::new(trimmed);
        let rel_segments = if candidate.is_absolute() {
            let (root_prefix, root_normals) =
                normalize_absolute(&allowed_root).ok_or(RuleProviderFileError::UnsafePath)?;
            let (cand_prefix, mut cand_normals) =
                normalize_absolute(candidate).ok_or(RuleProviderFileError::UnsafePath)?;
            if !prefixes_match(&root_prefix, &cand_prefix)
                || cand_normals.len() <= root_normals.len()
            {
                return Err(RuleProviderFileError::UnsafePath);
            }
            for (root_seg, cand_seg) in root_normals.iter().zip(cand_normals.iter()) {
                if !root_segment_matches(root_seg, cand_seg) {
                    return Err(RuleProviderFileError::UnsafePath);
                }
            }
            cand_normals.split_off(root_normals.len())
        } else {
            normalize_relative(candidate).ok_or(RuleProviderFileError::UnsafePath)?
        };

        if rel_segments.is_empty() {
            return Err(RuleProviderFileError::UnsafePath);
        }

        // The protected-name checks compare literal segment names; on Windows a file also
        // answers to NTFS stream suffixes and 8.3 short names that would bypass them.
        if cfg!(windows)
            && rel_segments
                .iter()
                .any(|segment| is_windows_alias_segment(segment))
        {
            return Err(RuleProviderFileError::UnsafePath);
        }

        self.ensure_not_protected(root, &rel_segments)?;
        Ok(rel_segments)
    }

    fn allowed_root_path(&self, root: RuleProviderStorageRoot) -> PathBuf {
        let data_dir = self.paths.app_data_dir().as_std_path();
        match root {
            RuleProviderStorageRoot::CoreWorkingDir(home) => data_dir
                .join("native-store")
                .join("v1")
                .join(home.dir_name()),
            RuleProviderStorageRoot::AppDataDir => data_dir.to_path_buf(),
        }
    }

    fn ensure_not_protected(
        &self,
        root: RuleProviderStorageRoot,
        rel_segments: &[OsString],
    ) -> Result<(), RuleProviderFileError> {
        let data_rel_segments: Vec<OsString> = match root {
            RuleProviderStorageRoot::AppDataDir => rel_segments.to_vec(),
            RuleProviderStorageRoot::CoreWorkingDir(home) => {
                let mut v = Vec::with_capacity(3 + rel_segments.len());
                v.push(OsString::from("native-store"));
                v.push(OsString::from("v1"));
                v.push(OsString::from(home.dir_name()));
                v.extend_from_slice(rel_segments);
                v
            }
        };

        // 1. Reject every manifest-registered Data entry (secrets, DBs, logs, caches, binaries, PID).
        for entry in MANIFEST {
            if entry.root == ManifestRoot::Data
                && !entry.relative.is_empty()
                && starts_with_slash_pattern_ci(&data_rel_segments, entry.relative)
            {
                return Err(RuleProviderFileError::UnsafePath);
            }
        }

        // 2. If config_dir overlaps data_dir (e.g. shared portable layout), protect Config manifest
        //    entries as well, except user profile files under `profiles/` outside materialization.
        if let Some(config_rel) = self.relative_to_config_dir(&data_rel_segments) {
            for entry in MANIFEST {
                if entry.root == ManifestRoot::Config
                    && entry.id != "profile_files"
                    && !entry.relative.is_empty()
                    && starts_with_slash_pattern_ci(&config_rel, entry.relative)
                {
                    return Err(RuleProviderFileError::UnsafePath);
                }
            }
        }

        // 3. Reject bundled geodata/driver binaries at the root of <app_data_dir>.
        if data_rel_segments.len() == 1
            && PROTECTED_DATA_ROOT_FILES
                .iter()
                .any(|name| seg_eq_ci(&data_rel_segments[0], name))
        {
            return Err(RuleProviderFileError::UnsafePath);
        }

        // 4. Reject internal native-store bookkeeping, migrations, and per-core cache DBs.
        if seg_eq_ci(&data_rel_segments[0], "native-store") {
            if data_rel_segments.len() < 4 || !seg_eq_ci(&data_rel_segments[1], "v1") {
                return Err(RuleProviderFileError::UnsafePath);
            }
            let valid_core = ALLOWED_NATIVE_STORE_CORES
                .iter()
                .any(|core| seg_eq_ci(&data_rel_segments[2], core));
            if !valid_core {
                return Err(RuleProviderFileError::UnsafePath);
            }
            let in_core_rel = &data_rel_segments[3..];
            if in_core_rel.len() == 1
                && PROTECTED_CORE_HOME_FILES
                    .iter()
                    .any(|name| seg_eq_ci(&in_core_rel[0], name))
            {
                return Err(RuleProviderFileError::UnsafePath);
            }
        }

        Ok(())
    }

    fn relative_to_config_dir(&self, data_rel_segments: &[OsString]) -> Option<Vec<OsString>> {
        let mut full_data_target = self.paths.app_data_dir().as_std_path().to_path_buf();
        for seg in data_rel_segments {
            full_data_target.push(seg);
        }
        let (cfg_prefix, cfg_normals) =
            normalize_absolute(self.paths.app_config_dir().as_std_path())?;
        let (tgt_prefix, mut tgt_normals) = normalize_absolute(&full_data_target)?;
        if !prefixes_match(&cfg_prefix, &tgt_prefix) || tgt_normals.len() <= cfg_normals.len() {
            return None;
        }
        for (c, t) in cfg_normals.iter().zip(tgt_normals.iter()) {
            if !root_segment_matches(c, t) {
                return None;
            }
        }
        Some(tgt_normals.split_off(cfg_normals.len()))
    }
}

impl RuleProviderFilePort for FsRuleProviderFileReader {
    fn read_rule_provider_file(
        &self,
        root: RuleProviderStorageRoot,
        configured_path: &str,
        max_bytes: usize,
    ) -> Result<RuleProviderFileBytes, RuleProviderFileError> {
        let rel_segments = self.resolve_relative_segments(root, configured_path)?;

        // Walk every component from <app_data_dir> downward without following symlinks/reparse points.
        let mut current = self.paths.app_data_dir().as_std_path().to_path_buf();
        verify_real_directory(&current)?;

        if let RuleProviderStorageRoot::CoreWorkingDir(home) = root {
            for seg in ["native-store", "v1", home.dir_name()] {
                current.push(seg);
                verify_real_directory(&current)?;
            }
        }

        let (file_seg, parent_segs) = rel_segments
            .split_last()
            .ok_or(RuleProviderFileError::UnsafePath)?;
        for seg in parent_segs {
            current.push(seg);
            verify_real_directory(&current)?;
        }

        current.push(file_seg);
        let pre_open_meta = match std::fs::symlink_metadata(&current) {
            Ok(meta) => meta,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                return Err(RuleProviderFileError::NotFound);
            }
            Err(err) => {
                return Err(RuleProviderFileError::ReadFailed {
                    source: Box::new(err),
                });
            }
        };

        if materialization::is_symlink_or_reparse(&pre_open_meta) || !pre_open_meta.is_file() {
            return Err(RuleProviderFileError::UnsafePath);
        }

        let max_u64 = max_bytes as u64;
        if pre_open_meta.len() > max_u64 {
            return Err(RuleProviderFileError::TooLarge { max_bytes: max_u64 });
        }

        let file = match File::open(&current) {
            Ok(file) => file,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                return Err(RuleProviderFileError::NotFound);
            }
            Err(err) => {
                return Err(RuleProviderFileError::ReadFailed {
                    source: Box::new(err),
                });
            }
        };

        let opened_meta = file
            .metadata()
            .map_err(|err| RuleProviderFileError::ReadFailed {
                source: Box::new(err),
            })?;
        if materialization::is_symlink_or_reparse(&opened_meta)
            || !opened_meta.is_file()
            || !same_file_identity(&pre_open_meta, &opened_meta)
        {
            return Err(RuleProviderFileError::UnsafePath);
        }
        if opened_meta.len() > max_u64 {
            return Err(RuleProviderFileError::TooLarge { max_bytes: max_u64 });
        }

        let capacity = usize::try_from(opened_meta.len())
            .unwrap_or(0)
            .min(max_bytes);
        let mut bytes = Vec::with_capacity(capacity);
        file.take(max_u64.saturating_add(1))
            .read_to_end(&mut bytes)
            .map_err(|err| RuleProviderFileError::ReadFailed {
                source: Box::new(err),
            })?;
        if bytes.len() > max_bytes {
            return Err(RuleProviderFileError::TooLarge { max_bytes: max_u64 });
        }

        let modified_unix_ms = opened_meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .and_then(|d| u64::try_from(d.as_millis()).ok());

        Ok(RuleProviderFileBytes {
            bytes,
            modified_unix_ms,
        })
    }
}

fn verify_real_directory(path: &Path) -> Result<(), RuleProviderFileError> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => {
            if materialization::is_symlink_or_reparse(&meta) || !meta.is_dir() {
                Err(RuleProviderFileError::UnsafePath)
            } else {
                Ok(())
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => Err(RuleProviderFileError::NotFound),
        Err(err) => Err(RuleProviderFileError::ReadFailed {
            source: Box::new(err),
        }),
    }
}

#[cfg(unix)]
fn same_file_identity(before: &std::fs::Metadata, after: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt as _;
    before.dev() == after.dev() && before.ino() == after.ino()
}

#[cfg(not(unix))]
fn same_file_identity(_before: &std::fs::Metadata, _after: &std::fs::Metadata) -> bool {
    true
}

fn normalize_relative(path: &Path) -> Option<Vec<OsString>> {
    let mut normals = Vec::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::Normal(seg) => {
                if seg.is_empty() {
                    return None;
                }
                normals.push(seg.to_os_string());
            }
            Component::ParentDir => {
                normals.pop()?;
            }
            Component::Prefix(_) | Component::RootDir => return None,
        }
    }
    Some(normals)
}

fn normalize_absolute(path: &Path) -> Option<(OsString, Vec<OsString>)> {
    if !path.is_absolute() {
        return None;
    }
    let mut prefix = OsString::new();
    let mut saw_root = false;
    let mut normals = Vec::new();
    for comp in path.components() {
        match comp {
            Component::Prefix(p) => {
                if saw_root {
                    return None;
                }
                prefix.push(p.as_os_str());
            }
            Component::RootDir => {
                saw_root = true;
            }
            Component::CurDir => {}
            Component::Normal(seg) => {
                if seg.is_empty() {
                    return None;
                }
                normals.push(seg.to_os_string());
            }
            Component::ParentDir => {
                normals.pop()?;
            }
        }
    }
    saw_root.then_some((prefix, normals))
}

fn prefixes_match(left: &OsStr, right: &OsStr) -> bool {
    #[cfg(windows)]
    {
        match (left.to_str(), right.to_str()) {
            (Some(a), Some(b)) => a.eq_ignore_ascii_case(b),
            _ => left == right,
        }
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

fn root_segment_matches(left: &OsStr, right: &OsStr) -> bool {
    #[cfg(windows)]
    {
        match (left.to_str(), right.to_str()) {
            (Some(a), Some(b)) => a
                .trim_end_matches(['.', ' '])
                .eq_ignore_ascii_case(b.trim_end_matches(['.', ' '])),
            _ => left == right,
        }
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

/// Whether a segment can name a file through an NTFS alias: an alternate data stream or
/// index suffix (`name::$DATA`) or an 8.3 short name (`CREDEN~1.JSO`).
fn is_windows_alias_segment(segment: &OsStr) -> bool {
    let text = segment.to_string_lossy();
    text.contains(':')
        || text
            .as_bytes()
            .windows(2)
            .any(|pair| pair[0] == b'~' && pair[1].is_ascii_digit())
}

fn seg_eq_ci(segment: &OsStr, expected: &str) -> bool {
    let Some(text) = segment.to_str() else {
        return false;
    };
    text.trim_end_matches(['.', ' '])
        .eq_ignore_ascii_case(expected)
}

fn starts_with_slash_pattern_ci(segments: &[OsString], slash_pattern: &str) -> bool {
    let mut parts = slash_pattern.split('/').filter(|part| !part.is_empty());
    let mut idx = 0;
    for expected in &mut parts {
        let Some(actual) = segments.get(idx) else {
            return false;
        };
        if !seg_eq_ci(actual, expected) {
            return false;
        }
        idx += 1;
    }
    idx > 0
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use nyanpasu_contracts::rule_providers::NativeStoreCoreHome;

    use super::*;

    fn test_reader(dir: &tempfile::TempDir) -> (PathResolver, FsRuleProviderFileReader) {
        let root = dir.path().to_str().unwrap();
        let paths = PathResolver::with_base_dirs(
            format!("{root}/config").into(),
            format!("{root}/data").into(),
        );
        paths.create_base_dirs().unwrap();
        let reader = FsRuleProviderFileReader::new(paths.clone());
        (paths, reader)
    }

    fn write_file(path: &Path, bytes: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    #[cfg(unix)]
    fn make_file_symlink(target: &Path, link: &Path) {
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[cfg(windows)]
    fn make_file_symlink(target: &Path, link: &Path) {
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::windows::fs::symlink_file(target, link).unwrap();
    }

    #[cfg(unix)]
    fn make_dir_symlink(target: &Path, link: &Path) {
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[cfg(windows)]
    fn make_dir_symlink(target: &Path, link: &Path) {
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::windows::fs::symlink_dir(target, link).unwrap();
    }

    #[test]
    fn reads_relative_and_curdir_paths_inside_core_working_dir() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, reader) = test_reader(&dir);
        let rule_file = paths
            .app_data_dir()
            .as_std_path()
            .join("native-store/v1/mihomo/ruleset/direct.yaml");
        write_file(&rule_file, b"payload:\n  - '+.example.com'\n");

        let read = reader
            .read_rule_provider_file(
                RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo),
                "./ruleset/direct.yaml",
                1024,
            )
            .unwrap();

        assert_eq!(read.bytes, b"payload:\n  - '+.example.com'\n");
        assert!(read.modified_unix_ms.is_some());
    }

    #[test]
    fn reads_rebased_absolute_path_inside_allowed_root() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, reader) = test_reader(&dir);
        let local_rule = paths
            .app_data_dir()
            .as_std_path()
            .join("providers/local.txt");
        write_file(&local_rule, b"example.org\n");

        let read = reader
            .read_rule_provider_file(
                RuleProviderStorageRoot::AppDataDir,
                local_rule.to_str().unwrap(),
                1024,
            )
            .unwrap();

        assert_eq!(read.bytes, b"example.org\n");
    }

    #[test]
    fn rejects_parent_traversal_and_out_of_root_absolute_paths() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, reader) = test_reader(&dir);
        let outside = dir.path().join("outside.txt");
        write_file(&outside, b"secret\n");
        let app_data_file = paths.app_data_dir().as_std_path().join("providers/a.txt");
        write_file(&app_data_file, b"a.example\n");
        let rebased_escape = format!("{}/../outside.txt", paths.app_data_dir());

        for bad in [
            "",
            ".",
            "../outside.txt",
            "ruleset/../../../../../outside.txt",
            outside.to_str().unwrap(),
            app_data_file.to_str().unwrap(),
            rebased_escape.as_str(),
        ] {
            let err = reader
                .read_rule_provider_file(
                    RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo),
                    bad,
                    1024,
                )
                .unwrap_err();
            assert!(
                matches!(err, RuleProviderFileError::UnsafePath),
                "path {bad:?} gave {err:?}"
            );
        }
    }

    #[test]
    fn rejects_directory_and_file_symlinks_escaping_root() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, reader) = test_reader(&dir);
        let secret_dir = dir.path().join("secret-dir");
        let secret_file = secret_dir.join("leak.txt");
        write_file(&secret_file, b"leaked\n");

        let home = paths
            .app_data_dir()
            .as_std_path()
            .join("native-store/v1/mihomo");
        make_dir_symlink(&secret_dir, &home.join("linked-dir"));
        make_file_symlink(&secret_file, &home.join("ruleset/linked-file.txt"));

        // Even an intra-root symlink is rejected.
        let benign = home.join("ruleset/benign.txt");
        write_file(&benign, b"example.com\n");
        make_file_symlink(&benign, &home.join("ruleset/intra-link.txt"));

        for rel in [
            "linked-dir/leak.txt",
            "ruleset/linked-file.txt",
            "ruleset/intra-link.txt",
        ] {
            let err = reader
                .read_rule_provider_file(
                    RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo),
                    rel,
                    1024,
                )
                .unwrap_err();
            assert!(
                matches!(err, RuleProviderFileError::UnsafePath),
                "symlink path {rel} gave {err:?}"
            );
        }
    }

    #[test]
    fn detects_windows_stream_and_short_name_aliases() {
        for alias in [
            "credentials.json::$DATA",
            "remote-access::$INDEX_ALLOCATION",
            "CREDEN~1.JSO",
            "rules~2",
        ] {
            assert!(is_windows_alias_segment(OsStr::new(alias)), "{alias}");
        }
        for plain in ["credentials.json", "rules.yaml", "my~rules.yaml", "~"] {
            assert!(!is_windows_alias_segment(OsStr::new(plain)), "{plain}");
        }
    }

    #[test]
    fn rejects_manifest_registered_secrets_state_logs_and_core_caches() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, reader) = test_reader(&dir);
        let data = paths.app_data_dir().as_std_path();

        for protected in [
            "remote-access/auth-secrets.json",
            "REMOTE-ACCESS/auth-secrets.json",
            "sync/credentials.json",
            "sync/state.redb",
            "storage.db",
            "script-storage.redb",
            "jobs.redb",
            "logs/app.log",
            "logs/core/current.redb",
            "backups/b1/manifest.json",
            "cache/icons/a.png",
            "cores/meow/skills/meow-cli/SKILL.md",
            "traffic/db",
            "clash.pid",
            "Country.mmdb",
            "geoip.dat",
            "geosite.dat",
            "native-store/lease.lock",
            "native-store/active",
            "native-store/migration/cache.db.backup",
            "native-store/v1/mihomo/cache.db",
            "native-store/v1/meow/selector-cache.json",
        ] {
            write_file(&data.join(protected), b"sensitive");
            let err = reader
                .read_rule_provider_file(RuleProviderStorageRoot::AppDataDir, protected, 1024)
                .unwrap_err();
            assert!(
                matches!(err, RuleProviderFileError::UnsafePath),
                "protected AppDataDir path {protected} gave {err:?}"
            );
        }

        for core_cache in [
            "cache.db",
            "selector-cache.json",
            "lease.lock",
            "active",
            "Country.mmdb",
            "geoip.dat",
            "geosite.dat",
        ] {
            write_file(
                &data.join("native-store/v1/mihomo").join(core_cache),
                b"cache",
            );
            let err = reader
                .read_rule_provider_file(
                    RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo),
                    core_cache,
                    1024,
                )
                .unwrap_err();
            assert!(
                matches!(err, RuleProviderFileError::UnsafePath),
                "core internal file {core_cache} gave {err:?}"
            );
        }
    }

    #[test]
    fn reports_not_found_and_enforces_max_bytes_limit() {
        let dir = tempfile::tempdir().unwrap();
        let (paths, reader) = test_reader(&dir);
        let err = reader
            .read_rule_provider_file(
                RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo),
                "rules/missing.yaml",
                1024,
            )
            .unwrap_err();
        assert!(matches!(err, RuleProviderFileError::NotFound));

        let large_file = paths
            .app_data_dir()
            .as_std_path()
            .join("native-store/v1/mihomo/rules/big.txt");
        write_file(&large_file, &[b'a'; 129]);

        let err = reader
            .read_rule_provider_file(
                RuleProviderStorageRoot::CoreWorkingDir(NativeStoreCoreHome::Mihomo),
                "rules/big.txt",
                128,
            )
            .unwrap_err();
        assert!(matches!(
            err,
            RuleProviderFileError::TooLarge { max_bytes: 128 }
        ));
    }
}
