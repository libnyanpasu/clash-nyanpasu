//! Rule-provider content resolution, parsing, bounded MRSv1 decoding, caching, and pagination.

mod mrs;
mod parser;
#[cfg(test)]
mod tests;

use std::{collections::VecDeque, sync::Arc};

use clash_api::{RuleProvider, VehicleType};
use nyanpasu_config::application::ClashCore;
use nyanpasu_contracts::rule_providers::{
    NativeStoreCoreHome, RuleProviderFileError, RuleProviderFilePort, RuleProviderStorageRoot,
};
use nyanpasu_core_manager::CoreKind;
use parking_lot::Mutex;

use super::{ClashReadError, NyanpasuClient};
use mrs::MrsDecodeError;
use parser::{NormalizedBehavior, NormalizedFormat};

/// Default page size when `limit` is omitted.
pub const DEFAULT_PAGE_LIMIT: u32 = 200;

/// Hard upper bound on `limit` per page.
pub const MAX_PAGE_LIMIT: u32 = 500;

/// Maximum raw on-disk rule-provider file size read into memory (16 MiB).
pub const MAX_RULE_PROVIDER_FILE_BYTES: usize = 16 * 1024 * 1024;

const MAX_CACHED_RULE_SETS: usize = 4;

/// Upper bound on the summed entry text held by [`RuleProviderContentCache`] (64 MiB).
const MAX_CACHED_BYTES: usize = 64 * 1024 * 1024;

pub use crate::clash::api::{
    RuleProviderContentPage, RuleProviderContentQuery, RuleProviderContentSource,
    RuleProviderContentStatus, RuleProviderRuleEntry,
};

#[derive(Debug, Clone, PartialEq, Eq)]
struct CacheKey {
    content_hash: u64,
    byte_len: usize,
    modified_unix_ms: Option<u64>,
    behavior: NormalizedBehavior,
    format: NormalizedFormat,
}

/// Bounded in-memory cache of parsed rule-provider entries owned by [`NyanpasuClient`].
#[derive(Default)]
pub(crate) struct RuleProviderContentCache {
    slots: Mutex<VecDeque<(CacheKey, Arc<Vec<RuleProviderRuleEntry>>)>>,
}

impl RuleProviderContentCache {
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.slots.lock().len()
    }

    fn get(&self, key: &CacheKey) -> Option<Arc<Vec<RuleProviderRuleEntry>>> {
        let mut guard = self.slots.lock();
        let idx = guard.iter().position(|(k, _)| k == key)?;
        let entry = guard.remove(idx)?;
        let rules = Arc::clone(&entry.1);
        guard.push_front(entry);
        Some(rules)
    }

    fn insert(&self, key: CacheKey, entries: Arc<Vec<RuleProviderRuleEntry>>) {
        let mut guard = self.slots.lock();
        if let Some(idx) = guard.iter().position(|(k, _)| k == &key) {
            guard.remove(idx);
        }
        let size = entries_text_bytes(&entries);
        if size > MAX_CACHED_BYTES {
            return;
        }
        guard.push_front((key, entries));
        let mut total = guard
            .iter()
            .map(|(_, cached)| entries_text_bytes(cached))
            .sum::<usize>();
        while guard.len() > MAX_CACHED_RULE_SETS || total > MAX_CACHED_BYTES {
            let Some((_, evicted)) = guard.pop_back() else {
                break;
            };
            total -= entries_text_bytes(&evicted);
        }
    }
}

fn entries_text_bytes(entries: &[RuleProviderRuleEntry]) -> usize {
    entries
        .iter()
        .map(|entry| {
            entry.payload.len()
                + entry.rule_type.as_deref().map_or(0, str::len)
                + entry.params.iter().map(String::len).sum::<usize>()
        })
        .sum()
}

/// Mihomo, Clash-RS and Meow name an HTTP provider's default cache file after the
/// lowercase hex MD5 of its URL.
fn default_http_cache_name(url: &str) -> String {
    use md5::{Digest as _, Md5};

    hex::encode(Md5::digest(url.as_bytes()))
}

#[derive(Debug, Default)]
struct ConfiguredRuleProvider {
    provider_type: Option<String>,
    behavior: Option<String>,
    format: Option<String>,
    path: Option<String>,
    url: Option<String>,
    inline_payload: Option<Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum VehicleKind {
    Http,
    File,
    Inline,
}

pub(crate) const fn core_kind_to_home(kind: CoreKind) -> NativeStoreCoreHome {
    match kind {
        CoreKind::Mihomo => NativeStoreCoreHome::Mihomo,
        CoreKind::ClashRust => NativeStoreCoreHome::ClashRust,
        CoreKind::Meow => NativeStoreCoreHome::Meow,
    }
}

pub(crate) const fn clash_core_to_home(core: Option<ClashCore>) -> NativeStoreCoreHome {
    match core {
        Some(ClashCore::ClashRs | ClashCore::ClashRsAlpha) => NativeStoreCoreHome::ClashRust,
        Some(ClashCore::Meow | ClashCore::MeowAlpha) => NativeStoreCoreHome::Meow,
        Some(ClashCore::Mihomo | ClashCore::MihomoAlpha) | None => NativeStoreCoreHome::Mihomo,
    }
}

pub(crate) fn resolve_rule_provider_content(
    file_port: &dyn RuleProviderFilePort,
    cache: &RuleProviderContentCache,
    core_home: NativeStoreCoreHome,
    runtime_yaml: Option<&str>,
    api_provider: Option<&RuleProvider>,
    query: &RuleProviderContentQuery,
) -> Result<RuleProviderContentPage, ClashReadError> {
    let offset = query.offset.unwrap_or(0);
    let limit = query
        .limit
        .unwrap_or(DEFAULT_PAGE_LIMIT)
        .clamp(1, MAX_PAGE_LIMIT);
    let search_needle = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let name = query.name.trim();
    if name.is_empty() {
        return Ok(empty_page(
            RuleProviderContentStatus::NotFound,
            RuleProviderContentSource::File,
            "",
            "",
            offset,
            limit,
        ));
    }

    let cfg = runtime_yaml.and_then(|yaml| extract_configured_rule_provider(yaml, name));
    if api_provider.is_none() && cfg.is_none() {
        return Ok(empty_page(
            RuleProviderContentStatus::NotFound,
            RuleProviderContentSource::File,
            "",
            "",
            offset,
            limit,
        ));
    }

    let vehicle = resolve_vehicle_kind(cfg.as_ref(), api_provider);
    let is_inline = vehicle == VehicleKind::Inline;
    let behavior = NormalizedBehavior::parse(
        api_provider
            .and_then(|p| p.behavior.as_ref().map(|b| b.as_str()))
            .or_else(|| cfg.as_ref().and_then(|c| c.behavior.as_deref())),
    );
    let format = NormalizedFormat::parse(
        api_provider
            .and_then(|p| p.format.as_ref().map(|f| f.as_str()))
            .or_else(|| cfg.as_ref().and_then(|c| c.format.as_deref())),
        is_inline,
    );

    let fallback_inline = cfg
        .as_ref()
        .and_then(|c| c.inline_payload.clone())
        .or_else(|| api_provider.and_then(|p| p.payload.clone()));

    if is_inline {
        let raw_rules = fallback_inline.unwrap_or_default();
        let entries = parser::build_rule_entries(raw_rules, &behavior);
        return Ok(paginate_entries(
            &entries,
            RuleProviderContentSource::Inline,
            &behavior,
            &format,
            offset,
            limit,
            search_needle,
        ));
    }

    if matches!(format, NormalizedFormat::Unsupported(_)) {
        return Ok(empty_page(
            RuleProviderContentStatus::UnsupportedFormat,
            RuleProviderContentSource::File,
            behavior.display_name(),
            format.display_name(),
            offset,
            limit,
        ));
    }

    let Some((storage_root, target_path)) =
        resolve_provider_file_location(name, vehicle, core_home, cfg.as_ref())
    else {
        if let Some(inline_rules) = fallback_inline.filter(|r| !r.is_empty()) {
            let entries = parser::build_rule_entries(inline_rules, &behavior);
            return Ok(paginate_entries(
                &entries,
                RuleProviderContentSource::Inline,
                &behavior,
                &format,
                offset,
                limit,
                search_needle,
            ));
        }
        return Ok(empty_page(
            RuleProviderContentStatus::MissingFile,
            RuleProviderContentSource::File,
            behavior.display_name(),
            format.display_name(),
            offset,
            limit,
        ));
    };

    let file_bytes = match file_port.read_rule_provider_file(
        storage_root,
        &target_path,
        MAX_RULE_PROVIDER_FILE_BYTES,
    ) {
        Ok(read) => read,
        Err(RuleProviderFileError::NotFound) => {
            if let Some(inline_rules) = fallback_inline.filter(|r| !r.is_empty()) {
                let entries = parser::build_rule_entries(inline_rules, &behavior);
                return Ok(paginate_entries(
                    &entries,
                    RuleProviderContentSource::Inline,
                    &behavior,
                    &format,
                    offset,
                    limit,
                    search_needle,
                ));
            }
            return Ok(empty_page(
                RuleProviderContentStatus::MissingFile,
                RuleProviderContentSource::File,
                behavior.display_name(),
                format.display_name(),
                offset,
                limit,
            ));
        }
        Err(RuleProviderFileError::TooLarge { .. }) => {
            return Ok(empty_page(
                RuleProviderContentStatus::FileTooLarge,
                RuleProviderContentSource::File,
                behavior.display_name(),
                format.display_name(),
                offset,
                limit,
            ));
        }
        Err(RuleProviderFileError::UnsafePath) => {
            tracing::warn!(
                provider = name,
                "rejected out-of-bounds or symlink rule-provider file path"
            );
            return Err(ClashReadError::RuleProvidersUnavailable);
        }
        Err(RuleProviderFileError::ReadFailed { source }) => {
            tracing::warn!(
                provider = name,
                %source,
                "failed to read rule-provider file"
            );
            return Err(ClashReadError::RuleProvidersUnavailable);
        }
    };

    let cache_key = CacheKey {
        content_hash: seahash::hash(&file_bytes.bytes),
        byte_len: file_bytes.bytes.len(),
        modified_unix_ms: file_bytes.modified_unix_ms,
        behavior: behavior.clone(),
        format: format.clone(),
    };

    let parsed_entries = if let Some(cached) = cache.get(&cache_key) {
        cached
    } else {
        let raw_rules = match parse_file_bytes(&file_bytes.bytes, &behavior, &format) {
            Ok(rules) => rules,
            Err(status) => {
                return Ok(empty_page(
                    status,
                    RuleProviderContentSource::File,
                    behavior.display_name(),
                    format.display_name(),
                    offset,
                    limit,
                ));
            }
        };
        let built = Arc::new(parser::build_rule_entries(raw_rules, &behavior));
        cache.insert(cache_key, Arc::clone(&built));
        built
    };

    Ok(paginate_entries(
        parsed_entries.as_slice(),
        RuleProviderContentSource::File,
        &behavior,
        &format,
        offset,
        limit,
        search_needle,
    ))
}

fn parse_file_bytes(
    bytes: &[u8],
    behavior: &NormalizedBehavior,
    format: &NormalizedFormat,
) -> Result<Vec<String>, RuleProviderContentStatus> {
    match format {
        NormalizedFormat::Yaml => {
            let text =
                std::str::from_utf8(bytes).map_err(|_| RuleProviderContentStatus::InvalidFormat)?;
            parser::parse_yaml_rules(text).map_err(|()| RuleProviderContentStatus::InvalidFormat)
        }
        NormalizedFormat::Text => {
            let text =
                std::str::from_utf8(bytes).map_err(|_| RuleProviderContentStatus::InvalidFormat)?;
            Ok(parser::parse_text_rules(text))
        }
        NormalizedFormat::Mrs => mrs::decode_mrs_rules(bytes, behavior).map_err(|err| match err {
            MrsDecodeError::Unsupported => RuleProviderContentStatus::UnsupportedFormat,
            MrsDecodeError::Invalid => RuleProviderContentStatus::InvalidFormat,
            MrsDecodeError::TooLarge => RuleProviderContentStatus::FileTooLarge,
        }),
        NormalizedFormat::Inline | NormalizedFormat::Unsupported(_) => {
            Err(RuleProviderContentStatus::UnsupportedFormat)
        }
    }
}

fn resolve_vehicle_kind(
    cfg: Option<&ConfiguredRuleProvider>,
    api_provider: Option<&RuleProvider>,
) -> VehicleKind {
    if let Some(raw_type) = cfg
        .and_then(|c| c.provider_type.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if raw_type.eq_ignore_ascii_case("inline") {
            return VehicleKind::Inline;
        }
        if raw_type.eq_ignore_ascii_case("file") {
            return VehicleKind::File;
        }
        if raw_type.eq_ignore_ascii_case("http") {
            return VehicleKind::Http;
        }
    }

    match api_provider.and_then(|p| p.vehicle_type.as_ref()) {
        Some(VehicleType::Inline) => VehicleKind::Inline,
        Some(VehicleType::File) => VehicleKind::File,
        Some(VehicleType::Http) => VehicleKind::Http,
        Some(VehicleType::Unknown(other)) if other.eq_ignore_ascii_case("inline") => {
            VehicleKind::Inline
        }
        Some(VehicleType::Unknown(other)) if other.eq_ignore_ascii_case("file") => {
            VehicleKind::File
        }
        _ => {
            if api_provider.and_then(|p| p.payload.as_ref()).is_some()
                && cfg.and_then(|c| c.path.as_ref()).is_none()
                && cfg.and_then(|c| c.url.as_ref()).is_none()
            {
                VehicleKind::Inline
            } else {
                VehicleKind::Http
            }
        }
    }
}

fn resolve_provider_file_location(
    name: &str,
    vehicle: VehicleKind,
    core_home: NativeStoreCoreHome,
    cfg: Option<&ConfiguredRuleProvider>,
) -> Option<(RuleProviderStorageRoot, String)> {
    let configured_path = cfg
        .and_then(|c| c.path.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    match vehicle {
        VehicleKind::Http => {
            let root = RuleProviderStorageRoot::CoreWorkingDir(core_home);
            if let Some(explicit) = configured_path {
                return Some((root, explicit.to_owned()));
            }
            match core_home {
                NativeStoreCoreHome::Meow => Some((root, format!("rule-providers/{name}.yaml"))),
                NativeStoreCoreHome::Mihomo | NativeStoreCoreHome::ClashRust => {
                    let url = cfg
                        .and_then(|c| c.url.as_deref())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())?;
                    Some((root, format!("rules/{}", default_http_cache_name(url))))
                }
            }
        }
        VehicleKind::File => {
            let path = configured_path?;
            Some((RuleProviderStorageRoot::AppDataDir, path.to_owned()))
        }
        VehicleKind::Inline => None,
    }
}

fn extract_configured_rule_provider(yaml_text: &str, name: &str) -> Option<ConfiguredRuleProvider> {
    let doc: yaml_serde::Mapping = yaml_serde::from_str(yaml_text).ok()?;
    let providers = doc.get("rule-providers")?.as_mapping()?;
    let entry = providers.get(name)?.as_mapping()?;

    let str_field = |key: &str| {
        entry
            .get(key)
            .and_then(yaml_serde::Value::as_str)
            .map(str::to_owned)
    };
    let inline_payload = entry
        .get("payload")
        .or_else(|| entry.get("inline-rules"))
        .and_then(yaml_serde::Value::as_sequence)
        .map(|seq| {
            seq.iter()
                .filter_map(parser::scalar_value_to_string)
                .collect::<Vec<_>>()
        });

    Some(ConfiguredRuleProvider {
        provider_type: str_field("type"),
        behavior: str_field("behavior"),
        format: str_field("format"),
        path: str_field("path"),
        url: str_field("url"),
        inline_payload,
    })
}

fn paginate_entries(
    all_entries: &[RuleProviderRuleEntry],
    source: RuleProviderContentSource,
    behavior: &NormalizedBehavior,
    format: &NormalizedFormat,
    offset: u32,
    limit: u32,
    search_needle: Option<&str>,
) -> RuleProviderContentPage {
    let total_rules = u32::try_from(all_entries.len()).unwrap_or(u32::MAX);
    let offset_usize = offset as usize;
    let limit_usize = limit as usize;

    let (matched_rules, entries) = if let Some(needle) = search_needle {
        let needle_lower = needle.to_lowercase();
        let mut matched_count = 0usize;
        let mut page_items = Vec::new();
        for entry in all_entries {
            if entry_matches_search(entry, &needle_lower) {
                if matched_count >= offset_usize && page_items.len() < limit_usize {
                    page_items.push(entry.clone());
                }
                matched_count += 1;
            }
        }
        (u32::try_from(matched_count).unwrap_or(u32::MAX), page_items)
    } else {
        let slice = if offset_usize < all_entries.len() {
            let end = offset_usize
                .saturating_add(limit_usize)
                .min(all_entries.len());
            all_entries[offset_usize..end].to_vec()
        } else {
            Vec::new()
        };
        (total_rules, slice)
    };

    RuleProviderContentPage {
        status: RuleProviderContentStatus::Ready,
        source,
        behavior: behavior.display_name().to_owned(),
        format: format.display_name().to_owned(),
        total_rules,
        matched_rules,
        offset,
        limit,
        entries,
    }
}

fn entry_matches_search(entry: &RuleProviderRuleEntry, needle_lower: &str) -> bool {
    contains_case_insensitive(&entry.payload, needle_lower)
        || entry
            .rule_type
            .as_deref()
            .is_some_and(|rt| contains_case_insensitive(rt, needle_lower))
        || entry
            .params
            .iter()
            .any(|param| contains_case_insensitive(param, needle_lower))
}

fn contains_case_insensitive(haystack: &str, needle_lower: &str) -> bool {
    if needle_lower.is_empty() {
        return true;
    }
    if haystack.len() < needle_lower.len() {
        return false;
    }
    if haystack.is_ascii() && needle_lower.is_ascii() {
        let needle_bytes = needle_lower.as_bytes();
        haystack
            .as_bytes()
            .windows(needle_bytes.len())
            .any(|window| window.eq_ignore_ascii_case(needle_bytes))
    } else {
        haystack.to_lowercase().contains(needle_lower)
    }
}

fn empty_page(
    status: RuleProviderContentStatus,
    source: RuleProviderContentSource,
    behavior: &str,
    format: &str,
    offset: u32,
    limit: u32,
) -> RuleProviderContentPage {
    RuleProviderContentPage {
        status,
        source,
        behavior: behavior.to_owned(),
        format: format.to_owned(),
        total_rules: 0,
        matched_rules: 0,
        offset,
        limit,
        entries: Vec::new(),
    }
}

impl NyanpasuClient {
    /// Reads, parses, filters, and paginates the rule entries belonging to one rule provider.
    pub async fn clash_rule_provider_content(
        &self,
        query: RuleProviderContentQuery,
    ) -> Result<RuleProviderContentPage, ClashReadError> {
        let providers = self
            .inner
            .core_api
            .api_client()
            .await
            .map_err(|_| ClashReadError::RuleProvidersUnavailable)?
            .rule_providers()
            .await
            .map_err(|_| ClashReadError::RuleProvidersUnavailable)?;

        let api_provider = providers
            .get(&clash_api::RuleProviderName::new(query.name.clone()))
            .cloned();

        let (runtime_yaml, snapshot_core) = self.active_runtime_config_yaml().await;
        let core_home = match self.inner.reconciler.applied_core_kind() {
            Some(kind) => core_kind_to_home(kind),
            None => clash_core_to_home(snapshot_core),
        };

        let file_port = Arc::clone(&self.inner.rule_provider_files);
        let cache = Arc::clone(&self.inner.rule_provider_cache);
        nyanpasu_owner_support::blocking::join(
            tokio::task::spawn_blocking(move || {
                resolve_rule_provider_content(
                    file_port.as_ref(),
                    cache.as_ref(),
                    core_home,
                    runtime_yaml.as_deref(),
                    api_provider.as_ref(),
                    &query,
                )
            })
            .await,
        )
    }

    async fn active_runtime_config_yaml(&self) -> (Option<String>, Option<ClashCore>) {
        let state = self.inner.reconciler.runtime();
        let snapshot_core = state
            .applied
            .as_ref()
            .or(state.promoted.as_ref())
            .map(|snapshot| snapshot.target_core);
        if let Ok(Some(effective)) = self.inner.core_api.effective_config().await {
            return (Some(effective.config), snapshot_core);
        }
        if let Some(applied) = state.applied {
            if let Some(effective) = &applied.effective {
                return (Some(effective.config.config.clone()), snapshot_core);
            }
            return (Some(applied.config_text.to_string()), snapshot_core);
        }
        (
            state
                .promoted
                .map(|promoted| promoted.config_text.to_string()),
            snapshot_core,
        )
    }
}
