use std::collections::{HashMap, HashSet};

use indexmap::{IndexMap, IndexSet, map::Entry};
use serde::{Deserialize, Deserializer, Serialize};
use specta::Type;
use thiserror::Error;

use super::*;

/// Persisted profile document.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Profiles {
    /// Server-owned durable state generation for materialization recovery.
    ///
    /// Read-only precondition for binding changes. Writers must advance
    /// it once for every forward or compensating persisted state
    /// commit; it must never be sourced from a process-local MVCC counter.
    #[serde(default, skip_serializing_if = "is_zero")]
    revision: u64,

    /// The single selected activatable Config profile.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current: Option<ProfileId>,

    /// Global post-processing transforms. They run once after the selected Config
    /// has been resolved.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub global_transforms: Vec<ProfileId>,

    /// Clash fields retained by the runtime extraction stage.
    #[serde(default = "default_valid")]
    pub valid: Vec<String>,

    /// User-named groups of Config profiles. A profile is in at most one
    /// folder; `items` order already follows the folders (see
    /// [`Profiles::apply_layout`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folders: Vec<ProfileFolder>,

    /// How each Config profile's proxy groups are arranged in the Proxies
    /// sidebar, by profile. Presentation only: it never reaches the runtime.
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub proxy_group_layouts: IndexMap<ProfileId, ProxyGroupLayout>,

    /// Serialized as a sequence, kept as an ordered map in memory.
    #[serde(default, with = "items_serde")]
    pub items: IndexMap<ProfileId, ProfileItem>,
}

#[allow(dead_code)]
#[derive(Type)]
#[specta(remote = Profiles)]
struct ProfileDocument {
    #[specta(optional)]
    revision: u64,
    #[specta(optional)]
    current: Option<ProfileId>,
    #[specta(optional)]
    global_transforms: Vec<ProfileId>,
    valid: Vec<String>,
    #[specta(optional)]
    folders: Vec<ProfileFolder>,
    #[specta(optional, type = HashMap<ProfileId, ProxyGroupLayout>)]
    proxy_group_layouts: IndexMap<ProfileId, ProxyGroupLayout>,
    #[specta(type = Vec<ProfileItem>)]
    items: IndexMap<ProfileId, ProfileItem>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("profile revision overflow")]
pub enum ProfileRevisionError {
    Overflow,
}

impl Default for Profiles {
    fn default() -> Self {
        Self {
            revision: 0,
            current: None,
            global_transforms: Vec::new(),
            valid: default_valid(),
            folders: Vec::new(),
            proxy_group_layouts: IndexMap::new(),
            items: IndexMap::new(),
        }
    }
}

impl Profiles {
    /// Durable, persisted profile state generation used by materialization journals.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Advance the server-owned durable generation before persisting a forward
    /// or compensating profile state commit.
    pub fn bump_revision(&mut self) -> Result<u64, ProfileRevisionError> {
        self.revision = self
            .revision
            .checked_add(1)
            .ok_or(ProfileRevisionError::Overflow)?;
        Ok(self.revision)
    }

    pub fn get_item(&self, uid: &ProfileId) -> Option<&ProfileItem> {
        self.items.get(uid)
    }

    pub fn append_item(&mut self, item: ProfileItem) -> bool {
        match self.items.entry(item.uid.clone()) {
            Entry::Vacant(entry) => {
                entry.insert(item);
                true
            }
            Entry::Occupied(_) => false,
        }
    }

    pub fn replace_item(&mut self, item: ProfileItem) -> Option<ProfileItem> {
        self.items
            .get_mut(&item.uid)
            .map(|slot| std::mem::replace(slot, item))
    }

    pub fn remove_item_unchecked(&mut self, uid: &ProfileId) -> Option<ProfileItem> {
        self.items.shift_remove(uid)
    }

    pub fn reorder(&mut self, active_id: &ProfileId, over_id: &ProfileId) -> bool {
        let (Some(active_index), Some(over_index)) = (
            self.items.get_index_of(active_id),
            self.items.get_index_of(over_id),
        ) else {
            return false;
        };

        if active_index == over_index {
            return false;
        }

        self.items.move_index(active_index, over_index);
        true
    }

    /// Repairs only safe top-level references. Composition membership is not
    /// changed silently because that would change user-visible config semantics.
    pub fn sanitize_top_level(&mut self) -> ProfilesSanitizeReport {
        let removed_current = match self.current.as_ref() {
            Some(uid)
                if self
                    .items
                    .get(uid)
                    .is_some_and(|item| item.definition.is_config()) =>
            {
                None
            }
            Some(_) => self.current.take(),
            None => None,
        };

        let mut removed_global_transforms = Vec::new();
        self.global_transforms.retain(|uid| {
            let keep = self
                .items
                .get(uid)
                .is_some_and(|item| item.definition.is_transform());
            if !keep {
                removed_global_transforms.push(uid.clone());
            }
            keep
        });

        let default_config = self
            .items
            .iter()
            .find_map(|(uid, item)| item.definition.is_config().then(|| uid.clone()));

        let current_needs_activation = self.current.is_none() && default_config.is_some();

        ProfilesSanitizeReport {
            removed_current,
            removed_global_transforms,
            default_config,
            current_needs_activation,
        }
    }

    /// Clears only a selection whose item is absent, preserving transforms and
    /// selections of an existing item for the caller's ordinary validation.
    pub fn clear_dangling_current(&mut self) -> Option<ProfileId> {
        if self
            .current
            .as_ref()
            .is_some_and(|id| !self.items.contains_key(id))
        {
            self.current.take()
        } else {
            None
        }
    }

    /// Whether a single profile item reads from an external host filesystem path.
    #[must_use]
    pub fn is_external_item(item: &ProfileItem) -> bool {
        matches!(
            item.definition.source(),
            Some(ProfileSource::Local {
                binding: LocalBinding::External { .. }
            })
        )
    }

    /// Keep the portable list intact. A global transform without local authorization
    /// is dormant here, but a scoped reference to it still blocks selection.
    pub fn effective_global_transforms(&self) -> impl Iterator<Item = &ProfileId> {
        self.global_transforms.iter().filter(|uid| {
            !self
                .items
                .get(*uid)
                .and_then(|item| item.definition.source())
                .is_some_and(ProfileSource::inactive)
        })
    }

    /// Recursively walks the dependency graph rooted at `root` (or `self.current` when `None`)
    /// plus `self.global_transforms` inside this snapshot, returning every reachable external
    /// profile id in deterministic order.
    #[must_use]
    pub fn external_profiles_in_graph(&self, root: Option<&ProfileId>) -> Vec<ProfileId> {
        let mut stack: Vec<ProfileId> = self.effective_global_transforms().cloned().collect();
        if let Some(target) = root.or(self.current.as_ref()) {
            stack.push(target.clone());
        }
        let mut visited = std::collections::HashSet::new();
        let mut external = Vec::new();
        while let Some(uid) = stack.pop() {
            if !visited.insert(uid.clone()) {
                continue;
            }
            let Some(item) = self.items.get(&uid) else {
                continue;
            };
            if Self::is_external_item(item) {
                external.push(uid);
            }
            match &item.definition {
                ProfileDefinition::Config { config } => match config {
                    ConfigDefinition::File(file) => {
                        stack.extend(file.transforms.iter().cloned());
                    }
                    ConfigDefinition::Composition(composition) => {
                        stack.extend(composition.dependencies().cloned());
                    }
                },
                ProfileDefinition::Transform { .. } => {}
            }
        }
        external.sort_by(|a, b| a.0.cmp(&b.0));
        external.dedup();
        external
    }

    /// Active slots protect their on-disk file from old cleanup jobs and tombstones.
    #[must_use]
    pub fn active_materialized_slots(&self) -> HashSet<String> {
        self.items
            .values()
            .filter_map(|item| item.definition.source())
            .filter(|source| !source.inactive())
            .map(|source| source.reserved_file().slot_key())
            .collect()
    }

    /// Check reservations before reading any materialization, including dormant ones.
    pub(crate) fn validate_slots(&self, errors: &mut Vec<ProfileValidationError>) {
        let mut owners = HashMap::new();
        for (uid, item) in &self.items {
            if let Some(source) = item.definition.source() {
                let file = source.reserved_file();
                if let Some(first) = owners.insert(file.slot_key(), uid.clone()) {
                    errors.push(ProfileValidationError::DuplicateMaterializedFile {
                        file: file.clone(),
                        first,
                        second: uid.clone(),
                    });
                }
            }
        }
    }

    /// Referential and semantic validation for an already deserialized document.
    pub fn validate(&self) -> Result<(), Vec<ProfileValidationError>> {
        self.validate_with_external_policy(true)
    }

    /// Referential and semantic validation with an explicit policy for `External` local paths.
    pub fn validate_with_external_policy(
        &self,
        allow_external: bool,
    ) -> Result<(), Vec<ProfileValidationError>> {
        let mut errors = Vec::new();
        self.validate_slots(&mut errors);

        if let Some(current) = &self.current {
            match self.items.get(current) {
                None => errors.push(ProfileValidationError::CurrentNotFound(current.clone())),
                Some(item) if !item.definition.is_config() => {
                    errors.push(ProfileValidationError::CurrentNotConfig(current.clone()))
                }
                Some(_) => {}
            }
        }

        validate_transforms(
            self,
            TransformOwner::Global,
            &self.global_transforms,
            &mut errors,
        );

        for (uid, item) in &self.items {
            if uid != &item.uid {
                errors.push(ProfileValidationError::ItemKeyMismatch {
                    key: uid.clone(),
                    item_uid: item.uid.clone(),
                });
            }

            if !allow_external
                && item
                    .definition
                    .source()
                    .and_then(ProfileSource::external)
                    .is_some()
            {
                errors.push(ProfileValidationError::ExternalProfileDisabled {
                    profile: uid.clone(),
                });
            }

            match &item.definition {
                ProfileDefinition::Config { config } => match config {
                    ConfigDefinition::File(file) => {
                        validate_transforms(
                            self,
                            TransformOwner::Config { uid: uid.clone() },
                            &file.transforms,
                            &mut errors,
                        );
                    }
                    ConfigDefinition::Composition(composition) => {
                        validate_transforms(
                            self,
                            TransformOwner::Config { uid: uid.clone() },
                            &composition.transforms,
                            &mut errors,
                        );
                        validate_composition_config(self, uid, composition, &mut errors);
                    }
                },
                ProfileDefinition::Transform { .. } => {}
            }

            if let Some(source) = item.definition.source() {
                validate_source(uid, source, &mut errors);
            }
        }

        validate_folders(&self.items, &self.folders, &mut errors);
        validate_proxy_group_layouts(&self.items, &self.proxy_group_layouts, &mut errors);

        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct ProfilesSanitizeReport {
    pub removed_current: Option<ProfileId>,
    pub removed_global_transforms: Vec<ProfileId>,
    pub default_config: Option<ProfileId>,
    pub current_needs_activation: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TransformOwner {
    Global,
    Config { uid: ProfileId },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum CompositionMemberRole {
    Base,
    Contributor,
}

#[derive(Debug, Clone, PartialEq, Eq, Error, Serialize, Deserialize, Type)]
pub enum ProfileValidationError {
    #[error("profile map key {key} does not match item uid {item_uid}")]
    ItemKeyMismatch { key: ProfileId, item_uid: ProfileId },

    #[error("current profile does not exist: {0}")]
    CurrentNotFound(ProfileId),

    #[error("current profile is not a Config: {0}")]
    CurrentNotConfig(ProfileId),

    #[error("transform target does not exist: {target}")]
    TransformTargetNotFound {
        owner: TransformOwner,
        target: ProfileId,
    },

    #[error("transform target is not a Transform: {target}")]
    TransformTargetNotTransform {
        owner: TransformOwner,
        target: ProfileId,
    },

    #[error("composition is empty and cannot produce a meaningful config: {composition}")]
    EmptyCompositionConfig { composition: ProfileId },

    #[error("composition references itself: {composition}")]
    CompositionSelfReference {
        composition: ProfileId,
        role: CompositionMemberRole,
    },

    #[error("composition member does not exist: {profile}")]
    CompositionMemberNotFound {
        composition: ProfileId,
        role: CompositionMemberRole,
        profile: ProfileId,
    },

    #[error("composition member must be a direct file Config: {profile}")]
    CompositionMemberNotDirectFileConfig {
        composition: ProfileId,
        role: CompositionMemberRole,
        profile: ProfileId,
    },

    #[error("composition base is repeated in extend_proxies_from: {profile}")]
    CompositionBaseAlsoContributor {
        composition: ProfileId,
        profile: ProfileId,
    },

    #[error("composition contains a duplicate contributor: {profile}")]
    CompositionDuplicateContributor {
        composition: ProfileId,
        profile: ProfileId,
    },

    #[error("composition member prefix contains a control character: {profile}")]
    CompositionPrefixControlCharacter {
        composition: ProfileId,
        profile: ProfileId,
    },

    #[error("composition member prefix is longer than {max} characters: {profile}")]
    CompositionPrefixTooLong {
        composition: ProfileId,
        profile: ProfileId,
        max: usize,
    },

    #[error("multiple profiles use the same materialized file {file}: {first}, {second}")]
    DuplicateMaterializedFile {
        file: ManagedProfilePath,
        first: ProfileId,
        second: ProfileId,
    },

    #[error("external local profile is disabled by host policy: {profile}")]
    ExternalProfileDisabled { profile: ProfileId },

    #[error("external profile is not bound on this device: {profile}")]
    ExternalProfileInactive { profile: ProfileId },

    #[error("remote URL scheme is not supported for {profile}: {scheme}")]
    UnsupportedRemoteUrlScheme { profile: ProfileId, scheme: String },

    #[error("folder id is used more than once: {id}")]
    FolderDuplicateId { id: FolderId },

    #[error("folder name is empty: {id}")]
    FolderNameEmpty { id: FolderId },

    #[error("folder {folder} lists a profile that does not exist: {profile}")]
    FolderMemberNotFound {
        folder: FolderId,
        profile: ProfileId,
    },

    #[error("folder {folder} lists a profile that is not a Config: {profile}")]
    FolderMemberNotConfig {
        folder: FolderId,
        profile: ProfileId,
    },

    #[error("profile is placed more than once in the layout: {profile}")]
    FolderMemberDuplicate { profile: ProfileId },

    #[error("folder does not exist: {id}")]
    FolderNotFound { id: FolderId },

    #[error("layout does not place the Config profile: {profile}")]
    LayoutMissingProfile { profile: ProfileId },

    #[error("layout places a profile that is not an existing Config: {profile}")]
    LayoutUnknownProfile { profile: ProfileId },

    #[error("proxy group layout belongs to a profile that is not an existing Config: {profile}")]
    ProxyGroupLayoutProfileNotConfig { profile: ProfileId },

    #[error("proxy group folder id is used more than once in the layout of {profile}: {id}")]
    ProxyGroupFolderDuplicateId { profile: ProfileId, id: FolderId },

    #[error("proxy group folder name is empty in the layout of {profile}: {id}")]
    ProxyGroupFolderNameEmpty { profile: ProfileId, id: FolderId },

    #[error("proxy group name is empty in the layout of {profile}")]
    ProxyGroupNameEmpty { profile: ProfileId },

    #[error("proxy group is placed more than once in the layout of {profile}: {name}")]
    ProxyGroupDuplicate { profile: ProfileId, name: String },
}

fn validate_transforms(
    profiles: &Profiles,
    owner: TransformOwner,
    transforms: &[ProfileId],
    errors: &mut Vec<ProfileValidationError>,
) {
    for target in transforms {
        match profiles.items.get(target) {
            None => errors.push(ProfileValidationError::TransformTargetNotFound {
                owner: owner.clone(),
                target: target.clone(),
            }),
            Some(item) if !item.definition.is_transform() => {
                errors.push(ProfileValidationError::TransformTargetNotTransform {
                    owner: owner.clone(),
                    target: target.clone(),
                })
            }
            Some(_) => {}
        }
    }
}

/// The longest member prefix, in characters.
const MAX_COMPOSITION_PREFIX_CHARS: usize = 32;

fn validate_composition_config(
    profiles: &Profiles,
    composition_id: &ProfileId,
    composition: &CompositionConfig,
    errors: &mut Vec<ProfileValidationError>,
) {
    if composition.is_empty() {
        errors.push(ProfileValidationError::EmptyCompositionConfig {
            composition: composition_id.clone(),
        });
    }

    if let Some(base) = &composition.base {
        validate_composition_member(
            profiles,
            composition_id,
            CompositionMemberRole::Base,
            base,
            errors,
        );
    }

    let mut seen = IndexSet::new();
    for member in &composition.extend_proxies_from {
        let contributor = &member.profile;
        if let Some(base) = &composition.base
            && contributor == base
        {
            errors.push(ProfileValidationError::CompositionBaseAlsoContributor {
                composition: composition_id.clone(),
                profile: contributor.clone(),
            });
        }

        if !seen.insert(contributor.clone()) {
            errors.push(ProfileValidationError::CompositionDuplicateContributor {
                composition: composition_id.clone(),
                profile: contributor.clone(),
            });
        }

        if let Some(prefix) = member.effective_prefix() {
            if prefix.chars().any(char::is_control) {
                errors.push(ProfileValidationError::CompositionPrefixControlCharacter {
                    composition: composition_id.clone(),
                    profile: contributor.clone(),
                });
            }
            if prefix.chars().count() > MAX_COMPOSITION_PREFIX_CHARS {
                errors.push(ProfileValidationError::CompositionPrefixTooLong {
                    composition: composition_id.clone(),
                    profile: contributor.clone(),
                    max: MAX_COMPOSITION_PREFIX_CHARS,
                });
            }
        }

        validate_composition_member(
            profiles,
            composition_id,
            CompositionMemberRole::Contributor,
            contributor,
            errors,
        );
    }
}

fn validate_composition_member(
    profiles: &Profiles,
    composition: &ProfileId,
    role: CompositionMemberRole,
    member: &ProfileId,
    errors: &mut Vec<ProfileValidationError>,
) {
    if composition == member {
        errors.push(ProfileValidationError::CompositionSelfReference {
            composition: composition.clone(),
            role,
        });
        return;
    }

    match profiles.items.get(member) {
        None => errors.push(ProfileValidationError::CompositionMemberNotFound {
            composition: composition.clone(),
            role,
            profile: member.clone(),
        }),
        Some(item) if !item.definition.is_direct_file_config() => errors.push(
            ProfileValidationError::CompositionMemberNotDirectFileConfig {
                composition: composition.clone(),
                role,
                profile: member.clone(),
            },
        ),
        Some(_) => {}
    }
}

fn validate_source(
    profile: &ProfileId,
    source: &ProfileSource,
    errors: &mut Vec<ProfileValidationError>,
) {
    if let ProfileSource::Remote { url, .. } = source
        && !matches!(url.scheme(), "http" | "https")
    {
        errors.push(ProfileValidationError::UnsupportedRemoteUrlScheme {
            profile: profile.clone(),
            scheme: url.scheme().to_owned(),
        });
    }
}

fn is_zero(value: &u64) -> bool {
    *value == 0
}

fn default_valid() -> Vec<String> {
    vec![
        "dns".into(),
        "unified-delay".into(),
        "tcp-concurrent".into(),
    ]
}

/// Serde glue: sequence on disk, ordered uid map in memory. Duplicate ids are
/// rejected rather than silently dropping one item.
mod items_serde {
    use super::*;
    use serde::de::Error as _;

    pub fn serialize<S>(
        items: &IndexMap<ProfileId, ProfileItem>,
        serializer: S,
    ) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.collect_seq(items.values())
    }

    pub fn deserialize<'de, D>(
        deserializer: D,
    ) -> Result<IndexMap<ProfileId, ProfileItem>, D::Error>
    where
        D: Deserializer<'de>,
    {
        let items = Vec::<ProfileItem>::deserialize(deserializer)?;
        let mut map = IndexMap::with_capacity(items.len());

        for item in items {
            let uid = item.uid.clone();
            match map.entry(uid.clone()) {
                Entry::Vacant(entry) => {
                    entry.insert(item);
                }
                Entry::Occupied(_) => {
                    return Err(D::Error::custom(format!("duplicate profile id: {uid}")));
                }
            }
        }

        Ok(map)
    }
}

impl From<&Profiles> for ProfilesListing {
    fn from(profiles: &Profiles) -> Self {
        let Profiles {
            // The private persisted generation counter.
            revision: _,
            current,
            global_transforms,
            // Clash field names, edited on the runtime page: full document only.
            valid: _,
            folders,
            proxy_group_layouts,
            items,
        } = profiles;

        Self {
            current: current.clone(),
            global_transforms: global_transforms.clone(),
            folders: folders
                .iter()
                .map(|ProfileFolder { id, name, members }| ProfileFolder {
                    id: id.clone(),
                    name: name.clone(),
                    members: members.clone(),
                })
                .collect(),
            proxy_group_layouts: proxy_group_layouts
                .iter()
                .map(|(uid, ProxyGroupLayout { folders, ungrouped })| {
                    (
                        uid.clone(),
                        ProxyGroupLayout {
                            folders: folders
                                .iter()
                                .map(|ProxyGroupFolder { id, name, members }| ProxyGroupFolder {
                                    id: id.clone(),
                                    name: name.clone(),
                                    members: members.clone(),
                                })
                                .collect(),
                            ungrouped: ungrouped.clone(),
                        },
                    )
                })
                .collect(),
            items: items.values().map(Into::into).collect(),
        }
    }
}
