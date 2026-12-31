//! Pure snapshot policy. Portable state can be imported from any machine.
//! Only a verified local record grants new path access.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::{DocumentError, PortableDocument, document};
use crate::{
    machine::MachineId,
    profile::{
        ExternalMode, ExternalProfilePath, LocalBinding, ProfileId, ProfileSource, Profiles,
        SubscriptionInfo,
    },
};

#[derive(Debug, Serialize, Deserialize)]
struct ExternalSource {
    uid: ProfileId,
    target: ExternalProfilePath,
    mode: ExternalMode,
}

/// Local observations kept apart from the portable catalog.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct LocalProfiles {
    current: Option<ProfileId>,
    external: Vec<ExternalSource>,
    subscriptions: BTreeMap<String, SubscriptionInfo>,
}

impl LocalProfiles {
    /// Capture only the fields whose recovery is permitted.
    #[must_use]
    pub fn capture(profiles: &Profiles) -> Self {
        let mut local = Self {
            current: profiles.current.clone(),
            ..Self::default()
        };
        for (uid, item) in &profiles.items {
            let Some(source) = item.definition.source() else {
                continue;
            };
            if let Some((target, mode)) = source.external() {
                local.external.push(ExternalSource {
                    uid: uid.clone(),
                    target: target.clone(),
                    mode,
                });
            }
            if let ProfileSource::Remote { subscription, .. } = source
                && !subscription.is_empty()
            {
                local
                    .subscriptions
                    .insert(uid.0.clone(), subscription.clone());
            }
        }
        local
    }
}

fn live_binding<'a>(current: &'a Profiles, uid: &ProfileId) -> Option<&'a LocalBinding> {
    let source = current.items.get(uid)?.definition.source()?;
    match source {
        ProfileSource::Local { binding } if source.external().is_some() => Some(binding),
        _ => None,
    }
}

/// Evidence is determined by the local adapter and never by the snapshot itself.
pub enum Origin<'a> {
    Verified(&'a LocalProfiles),
    Foreign,
}

/// Produce a candidate for the profile owner. Preserve its revision and live selection
/// where possible. An old snapshot may predate the currently selected profile.
///
/// # Errors
/// Rejects malformed catalogs before any resource action.
pub fn plan_profiles_restore(
    current: &Profiles,
    portable: &PortableDocument,
    machine: &MachineId,
    origin: Origin<'_>,
) -> Result<Profiles, DocumentError> {
    let mut next = document::decode_profiles(current, portable)?;
    next.repair_references();
    for (uid, item) in &mut next.items {
        let previous = current
            .items
            .get(uid)
            .and_then(|item| item.definition.source());
        match item.definition.source_mut() {
            Some(ProfileSource::Local {
                binding:
                    LocalBinding::External {
                        bound,
                        materialized,
                    },
            }) => {
                if let Some(LocalBinding::External {
                    bound: live,
                    materialized: old,
                }) = live_binding(current, uid)
                {
                    *bound = live.clone();
                    *materialized = old.clone();
                    continue;
                }
                if let Origin::Verified(local) = origin
                    && bound.machine_id.as_ref() == Some(machine)
                    && let Some(saved) = local.external.iter().find(|entry| {
                        entry.uid == *uid
                            && entry.mode == bound.value.portable.mode
                            && entry.target.as_path().is_absolute()
                    })
                {
                    bound.value.local = Some(saved.target.clone());
                }
            }
            Some(ProfileSource::Remote {
                subscription,
                url,
                materialized,
                ..
            }) => {
                // The signed portable catalog holds the full source URL. Never revive
                // a cache timestamp without evidence of matching cached bytes.
                if let Origin::Verified(local) = origin
                    && let Some(saved) = local.subscriptions.get(&uid.0)
                    && previous.is_none_or(|source| matches!(source,ProfileSource::Remote {url:live,..} if live == url))
                    && subscription.is_empty() {
                    *subscription = saved.clone();
                }
                if !matches!(previous,Some(ProfileSource::Remote {url:live,..}) if live == url) {
                    materialized.updated_at = None;
                }
            }
            _ => {}
        }
    }
    // Preserving a live slot can introduce a conflict absent from the old catalog.
    let mut errors = Vec::new();
    next.validate_slots(&mut errors);
    if !errors.is_empty() {
        return Err(DocumentError::ConflictingSlots { errors });
    }
    let saved = match origin {
        Origin::Verified(local) => local.current.as_ref(),
        Origin::Foreign => None,
    };
    select_restored_profile(&mut next, saved);
    Ok(next)
}

/// The owner repeats this check after verifying which local files still exist.
pub fn select_restored_profile(next: &mut Profiles, saved: Option<&ProfileId>) {
    let eligible = |uid: &ProfileId| {
        next.items
            .get(uid)
            .is_some_and(|item| item.definition.is_config())
            && next
                .runtime_profile_dependencies(Some(uid))
                .iter()
                .all(|id| {
                    next.items
                        .get(id)
                        .and_then(|item| item.definition.source())
                        .is_none_or(|source| {
                            !source.inactive()
                                && (!source.is_remote()
                                    || source.materialized().updated_at.is_some())
                        })
                })
    };
    if next.current.as_ref().is_some_and(|uid| !eligible(uid)) {
        next.current = saved
            .filter(|uid| eligible(uid))
            .or_else(|| next.items.keys().find(|uid| eligible(uid)))
            .cloned();
    }
}
