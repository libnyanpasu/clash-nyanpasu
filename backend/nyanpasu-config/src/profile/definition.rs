use serde::{Deserialize, Serialize};
use specta::Type;

use super::*;

/// Top-level semantic split.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ProfileDefinition {
    Config { config: ConfigDefinition },
    Transform { transform: TransformDefinition },
}

/// A profile that can produce a complete config and can be selected by current.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ConfigDefinition {
    /// A config parsed from a locally materialized file.
    File(FileConfig),

    /// A config composed from an optional full base and proxy contributors.
    Composition(CompositionConfig),
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct FileConfig {
    pub source: ProfileSource,

    /// Scoped post-processing transforms.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub transforms: Vec<ProfileId>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct CompositionConfig {
    /// Optional full config seed.
    ///
    /// - Some(id): inherit a full scoped config from `id`.
    /// - None: start from a clean config seed and only extend proxies/nodes from
    ///   `extend_proxies_from` before running `transforms`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<ProfileId>,

    /// Members that only contribute their scoped-result proxies/nodes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extend_proxies_from: Vec<CompositionMember>,

    /// What to do with a contributed proxy whose name is already taken.
    #[serde(default, skip_serializing_if = "is_default")]
    pub duplicate_names: DuplicateNamePolicy,

    /// Post-processing transforms after proxies have been extended.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub transforms: Vec<ProfileId>,
}

impl CompositionConfig {
    pub fn is_empty(&self) -> bool {
        self.dependencies().next().is_none()
    }

    pub fn dependencies(&self) -> impl Iterator<Item = &ProfileId> {
        self.base
            .iter()
            .chain(
                self.extend_proxies_from
                    .iter()
                    .map(|member| &member.profile),
            )
            .chain(&self.transforms)
    }
}

pub(super) fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

/// A contributor of a composition.
///
/// Persists as a bare profile id when it has no prefix, so a file without
/// prefixes stays readable by versions that only know the id form. Reads both
/// forms. An empty prefix is the same as none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "CompositionMemberRepr", into = "CompositionMemberRepr")]
pub struct CompositionMember {
    pub profile: ProfileId,

    /// Literal text prepended to every proxy name this member contributes.
    pub prefix: Option<String>,
}

impl CompositionMember {
    /// A member that contributes its proxies under their own names.
    pub fn new(profile: ProfileId) -> Self {
        Self {
            profile,
            prefix: None,
        }
    }

    /// The prefix to apply, or `None` when it is absent or empty.
    pub fn effective_prefix(&self) -> Option<&str> {
        self.prefix.as_deref().filter(|prefix| !prefix.is_empty())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(untagged)]
enum CompositionMemberRepr {
    Id(ProfileId),
    Full {
        profile: ProfileId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        prefix: Option<String>,
    },
}

impl From<CompositionMemberRepr> for CompositionMember {
    fn from(repr: CompositionMemberRepr) -> Self {
        match repr {
            CompositionMemberRepr::Id(profile) => Self::new(profile),
            CompositionMemberRepr::Full { profile, prefix } => Self {
                profile,
                prefix: prefix.filter(|prefix| !prefix.is_empty()),
            },
        }
    }
}

impl From<CompositionMember> for CompositionMemberRepr {
    fn from(member: CompositionMember) -> Self {
        match member.prefix.filter(|prefix| !prefix.is_empty()) {
            None => Self::Id(member.profile),
            prefix => Self::Full {
                profile: member.profile,
                prefix,
            },
        }
    }
}

/// How a composition resolves a contributed proxy whose name is already taken
/// by a proxy or a proxy group.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum DuplicateNamePolicy {
    /// Drop an identical duplicate, rename a different proxy with a numeric suffix.
    #[default]
    Rename,
    /// Drop every proxy whose name is taken.
    Drop,
}

/// A named config transformer. Transform profiles are reusable but not activatable.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TransformDefinition {
    /// Declarative YAML overlay/patch. This is the new name for legacy Merge.
    Overlay(OverlayTransform),

    /// Imperative JS/Lua transform.
    Script(ScriptTransform),
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct OverlayTransform {
    pub source: ProfileSource,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
pub struct ScriptTransform {
    pub source: ProfileSource,
    pub runtime: ScriptRuntime,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub options: std::collections::BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ProfileCategory {
    Config,
    Transform,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TransformKind {
    Overlay,
    Script { runtime: ScriptRuntime },
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ScriptRuntime {
    #[default]
    #[serde(rename = "javascript")]
    JavaScript,
    Lua,
}

impl ProfileDefinition {
    pub fn category(&self) -> ProfileCategory {
        match self {
            Self::Config { .. } => ProfileCategory::Config,
            Self::Transform { .. } => ProfileCategory::Transform,
        }
    }

    pub fn is_config(&self) -> bool {
        matches!(self, Self::Config { .. })
    }

    pub fn is_transform(&self) -> bool {
        matches!(self, Self::Transform { .. })
    }

    pub fn is_direct_file_config(&self) -> bool {
        matches!(
            self,
            Self::Config {
                config: ConfigDefinition::File(_)
            }
        )
    }

    pub fn source(&self) -> Option<&ProfileSource> {
        match self {
            Self::Config {
                config: ConfigDefinition::File(file),
            } => Some(&file.source),
            Self::Config {
                config: ConfigDefinition::Composition(_),
            } => None,
            Self::Transform { transform } => Some(transform.source()),
        }
    }

    pub fn source_mut(&mut self) -> Option<&mut ProfileSource> {
        match self {
            Self::Config {
                config: ConfigDefinition::File(file),
            } => Some(&mut file.source),
            Self::Config {
                config: ConfigDefinition::Composition(_),
            } => None,
            Self::Transform { transform } => Some(transform.source_mut()),
        }
    }
}

impl ConfigDefinition {
    pub fn transforms(&self) -> &[ProfileId] {
        match self {
            Self::File(file) => &file.transforms,
            Self::Composition(composition) => &composition.transforms,
        }
    }

    pub fn transforms_mut(&mut self) -> &mut Vec<ProfileId> {
        match self {
            Self::File(file) => &mut file.transforms,
            Self::Composition(composition) => &mut composition.transforms,
        }
    }

    pub fn source(&self) -> Option<&ProfileSource> {
        match self {
            Self::File(file) => Some(&file.source),
            Self::Composition(_) => None,
        }
    }
}

impl TransformDefinition {
    pub fn kind(&self) -> TransformKind {
        match self {
            Self::Overlay(_) => TransformKind::Overlay,
            Self::Script(script) => TransformKind::Script {
                runtime: script.runtime,
            },
        }
    }

    pub fn source(&self) -> &ProfileSource {
        match self {
            Self::Overlay(overlay) => &overlay.source,
            Self::Script(script) => &script.source,
        }
    }

    pub fn source_mut(&mut self) -> &mut ProfileSource {
        match self {
            Self::Overlay(overlay) => &mut overlay.source,
            Self::Script(script) => &mut script.source,
        }
    }
}

mod specta_wire {
    use serde::{Deserialize, Serialize};
    use specta::Type;

    /// A profile that can produce a complete config and can be selected by current.
    #[allow(dead_code)]
    #[derive(Serialize, Deserialize, Type)]
    #[specta(remote = super::ConfigDefinition)]
    #[serde(tag = "type", rename_all = "snake_case")]
    enum ConfigDefinition {
        /// A config parsed from a locally materialized file.
        File {
            source: crate::profile::ProfileSource,
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            transforms: Vec<crate::profile::ProfileId>,
        },
        /// A config composed from an optional full base and proxy contributors.
        Composition {
            #[serde(default, skip_serializing_if = "Option::is_none")]
            base: Option<crate::profile::ProfileId>,
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            extend_proxies_from: Vec<crate::profile::CompositionMember>,
            #[serde(default, skip_serializing_if = "super::is_default")]
            duplicate_names: crate::profile::DuplicateNamePolicy,
            #[serde(default, skip_serializing_if = "Vec::is_empty")]
            transforms: Vec<crate::profile::ProfileId>,
        },
    }

    /// A contributor of a composition: a bare profile id, or an object with a name prefix.
    #[allow(dead_code)]
    #[derive(Serialize, Deserialize, Type)]
    #[specta(remote = super::CompositionMember)]
    #[serde(untagged)]
    enum CompositionMember {
        Id(crate::profile::ProfileId),
        Full {
            profile: crate::profile::ProfileId,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            prefix: Option<String>,
        },
    }

    /// A named config transformer. Transform profiles are reusable but not activatable.
    #[allow(dead_code)]
    #[derive(Serialize, Deserialize, Type)]
    #[specta(remote = super::TransformDefinition)]
    #[serde(tag = "type", rename_all = "snake_case")]
    enum TransformDefinition {
        /// Declarative YAML overlay/patch. This is the new name for legacy Merge.
        Overlay {
            source: crate::profile::ProfileSource,
        },
        /// Imperative JS/Lua transform.
        Script {
            source: crate::profile::ProfileSource,
            runtime: crate::profile::ScriptRuntime,
            #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
            options: std::collections::BTreeMap<String, serde_json::Value>,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::ScriptRuntime;

    #[test]
    fn javascript_keeps_its_legacy_wire_name() {
        assert_eq!(
            serde_json::to_string(&ScriptRuntime::JavaScript).unwrap(),
            "\"javascript\""
        );
        assert_eq!(
            serde_json::from_str::<ScriptRuntime>("\"javascript\"").unwrap(),
            ScriptRuntime::JavaScript
        );
    }
}
