use std::collections::HashMap;

use indexmap::IndexSet;

use super::{
    ConfigDefinition, FolderRepairReport, ProfileDefinition, ProfileId, Profiles,
    ProxyGroupRepairReport, definition::is_default,
};

impl Profiles {
    /// Include only locally enabled globals, even when there is no selection.
    #[must_use]
    pub fn runtime_profile_dependencies(
        &self,
        selected: Option<&ProfileId>,
    ) -> IndexSet<ProfileId> {
        let definition = |uid: &ProfileId| self.items.get(uid).map(|item| &item.definition);
        let mut dependencies = IndexSet::new();
        let mut transforms: IndexSet<_> = self.effective_global_transforms().cloned().collect();
        if let Some(uid) = selected {
            dependencies.insert(uid.clone());
            if let Some(ProfileDefinition::Config { config }) = definition(uid) {
                transforms.extend(config.transforms().iter().cloned());
                if let ConfigDefinition::Composition(composition) = config {
                    let members = composition.base.iter().chain(
                        composition
                            .extend_proxies_from
                            .iter()
                            .map(|member| &member.profile),
                    );
                    for member in members {
                        if let Some(ProfileDefinition::Config {
                            config: ConfigDefinition::File(file),
                        }) = definition(member)
                        {
                            dependencies.insert(member.clone());
                            transforms.extend(file.transforms.iter().cloned());
                        }
                    }
                }
            }
        }
        dependencies.extend(
            transforms
                .into_iter()
                .filter(|uid| definition(uid).is_some_and(|item| item.is_transform())),
        );
        dependencies
    }
}

/// Runtime-only reverse references. Rebuild after loading and after every
/// committed profile mutation. This is not persisted.
#[derive(Debug, Clone, Default)]
pub struct ProfileDependencyIndex {
    /// Direct FileConfig -> CompositionConfig users that use it as base.
    pub composition_base_dependents: HashMap<ProfileId, IndexSet<ProfileId>>,

    /// Direct FileConfig -> CompositionConfig users that extend proxies from it.
    pub extend_proxies_dependents: HashMap<ProfileId, IndexSet<ProfileId>>,

    /// Transform -> Config owners that reference it in scoped transforms.
    pub transform_dependents: HashMap<ProfileId, IndexSet<ProfileId>>,

    /// Top-level global transforms.
    pub global_transform_ids: IndexSet<ProfileId>,
}

impl ProfileDependencyIndex {
    pub fn build(profiles: &Profiles) -> Self {
        let mut index = Self::default();

        for transform in &profiles.global_transforms {
            index.global_transform_ids.insert(transform.clone());
        }

        for (uid, item) in &profiles.items {
            let ProfileDefinition::Config { config } = &item.definition else {
                continue;
            };

            let transforms = match config {
                ConfigDefinition::File(file) => &file.transforms,
                ConfigDefinition::Composition(composition) => {
                    if let Some(base) = &composition.base {
                        index
                            .composition_base_dependents
                            .entry(base.clone())
                            .or_default()
                            .insert(uid.clone());
                    }

                    for contributor in &composition.extend_proxies_from {
                        index
                            .extend_proxies_dependents
                            .entry(contributor.profile.clone())
                            .or_default()
                            .insert(uid.clone());
                    }

                    &composition.transforms
                }
            };

            for transform in transforms {
                index
                    .transform_dependents
                    .entry(transform.clone())
                    .or_default()
                    .insert(uid.clone());
            }
        }

        index
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReferenceRepairReport {
    pub dropped: Vec<(Option<ProfileId>, ProfileId)>,
    pub emptied: Vec<ProfileId>,
    pub folders: FolderRepairReport,
    pub proxy_groups: ProxyGroupRepairReport,
}

impl ReferenceRepairReport {
    pub fn is_empty(&self) -> bool {
        is_default(self)
    }
}

impl Profiles {
    pub fn repair_references(&mut self) -> ReferenceRepairReport {
        let of_type = |matches: fn(&ProfileDefinition) -> bool| -> IndexSet<ProfileId> {
            self.items
                .iter()
                .filter(|(_, item)| matches(&item.definition))
                .map(|(uid, _)| uid.clone())
                .collect()
        };
        let transforms = of_type(ProfileDefinition::is_transform);
        let members = of_type(ProfileDefinition::is_direct_file_config);

        let mut report = ReferenceRepairReport::default();
        let mut keep =
            |usable: &IndexSet<ProfileId>, owner: Option<&ProfileId>, uid: &ProfileId| {
                let keep = usable.contains(uid);
                if !keep {
                    report.dropped.push((owner.cloned(), uid.clone()));
                }
                keep
            };
        self.global_transforms
            .retain(|uid| keep(&transforms, None, uid));
        let mut emptied = Vec::new();
        for (owner, item) in &mut self.items {
            let ProfileDefinition::Config { config } = &mut item.definition else {
                continue;
            };
            config
                .transforms_mut()
                .retain(|uid| keep(&transforms, Some(owner), uid));
            let ConfigDefinition::Composition(composition) = config else {
                continue;
            };
            composition
                .base
                .take_if(|uid| !keep(&members, Some(owner), uid));
            composition
                .extend_proxies_from
                .retain(|member| keep(&members, Some(owner), &member.profile));
            if composition.is_empty() {
                emptied.push(owner.clone());
            }
        }
        for uid in &emptied {
            self.items.shift_remove(uid);
        }
        report.emptied = emptied;
        report.folders = self.repair_folders();
        report.proxy_groups = self.repair_proxy_group_layouts();
        report
    }
}
