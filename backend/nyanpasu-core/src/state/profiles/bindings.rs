//! The profile owner remembers authorized targets across catalog deletions.
//! A remote item can only recover the same uid, slot, mode and installation.

use std::{collections::BTreeMap, io, path::PathBuf, sync::Arc};

use nyanpasu_config::{
    machine::{MachineActivation, MachineId},
    profile::{
        ExternalMode, ExternalProfilePath, LocalBinding, ManagedProfilePath, ProfileSource,
        Profiles,
    },
};
use nyanpasu_contracts::sync::MachineIdentity;
use serde::{Deserialize, Serialize};

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Authorization {
    owner: MachineId,
    file: ManagedProfilePath,
    mode: ExternalMode,
    target: ExternalProfilePath,
}

pub(crate) struct Bindings {
    pub(crate) machine: Arc<MachineIdentity>,
    path: PathBuf,
    targets: BTreeMap<String, Authorization>,
    dirty: bool,
}

impl Bindings {
    pub(crate) async fn load(machine: Arc<MachineIdentity>, path: PathBuf) -> io::Result<Self> {
        let mut targets: BTreeMap<String, Authorization> = match tokio::fs::read(&path).await {
            Ok(bytes) => yaml_serde::from_slice(&bytes).map_err(io::Error::other)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
            Err(error) => return Err(error),
        };
        let count = targets.len();
        targets.retain(|_, record| {
            record.owner == machine.id && record.target.as_path().is_absolute()
        });
        let mut ledger = Self {
            dirty: count != targets.len(),
            machine,
            path,
            targets,
        };
        ledger.flush().await?;
        Ok(ledger)
    }

    /// Called only on the local persisted document, before starting producers.
    pub(crate) fn normalize(&self, profiles: &mut Profiles) -> bool {
        let mut changed = false;
        for item in profiles.items.values_mut() {
            let Some(ProfileSource::Local {
                binding:
                    LocalBinding::External {
                        bound,
                        materialized,
                    },
            }) = item.definition.source_mut()
            else {
                continue;
            };
            if bound.machine_id.is_none() && bound.value.local.is_some() {
                bound.machine_id = Some(
                    self.machine
                        .cloned_from
                        .as_ref()
                        .unwrap_or(&self.machine.id)
                        .clone(),
                );
                changed = true;
            }
            if bound
                .value
                .local
                .as_ref()
                .is_some_and(|path| !path.as_path().is_absolute())
                || matches!(
                    bound.resolve(&self.machine.id),
                    MachineActivation::Inactive { .. }
                )
            {
                changed |= bound.value.local.take().is_some();
                changed |= materialized.updated_at.take().is_some();
            }
        }
        if profiles.current.is_some()
            && profiles.external_profiles_in_graph(None).iter().any(|uid| {
                profiles.items[uid]
                    .definition
                    .source()
                    .is_some_and(ProfileSource::inactive)
            })
        {
            profiles.current = None;
            changed = true;
        }
        changed
    }

    pub(crate) fn reconnect(&self, profiles: &mut Profiles) -> bool {
        let mut changed = false;
        for (uid, item) in &mut profiles.items {
            let Some(ProfileSource::Local {
                binding:
                    LocalBinding::External {
                        bound,
                        materialized,
                    },
            }) = item.definition.source_mut()
            else {
                continue;
            };
            if bound.value.local.is_none()
                && let Some(saved) = self.targets.get(&uid.0)
                && saved.owner == self.machine.id
                && Some(&saved.owner) == bound.machine_id.as_ref()
                && saved.file == materialized.file
                && saved.mode == bound.value.portable.mode
            {
                bound.value.local = Some(saved.target.clone());
                changed = true;
            }
        }
        changed
    }

    /// Only committed, locally authorized values can extend this ledger.
    pub(crate) async fn remember(&mut self, profiles: &Profiles) -> io::Result<()> {
        for (uid, item) in &profiles.items {
            let Some(ProfileSource::Local {
                binding:
                    LocalBinding::External {
                        bound,
                        materialized,
                    },
            }) = item.definition.source()
            else {
                continue;
            };
            if let MachineActivation::Active(value) = bound.resolve(&self.machine.id)
                && let Some(target) = &value.local
                && target.as_path().is_absolute()
            {
                let record = Authorization {
                    owner: self.machine.id.clone(),
                    file: materialized.file.clone(),
                    mode: value.portable.mode,
                    target: target.clone(),
                };
                if self.targets.get(&uid.0) != Some(&record) {
                    self.targets.insert(uid.0.clone(), record);
                    self.dirty = true;
                }
            }
        }
        self.flush().await
    }

    /// Failed writes remain dirty for the actor's periodic reconciliation.
    pub(crate) async fn flush(&mut self) -> io::Result<()> {
        if self.dirty {
            let bytes = yaml_serde::to_string(&self.targets).map_err(io::Error::other)?;
            let path = self.path.clone();
            nyanpasu_owner_support::blocking::join(
                tokio::task::spawn_blocking(move || {
                    nyanpasu_persistence::write::atomic_write(&path, bytes.as_bytes())
                })
                .await,
            )
            .map_err(io::Error::other)?;
            self.dirty = false;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::test_support::{
        profiles::{external_item, external_path},
        test_machine,
    };

    #[tokio::test]
    async fn clone_drops_foreign_records_and_failed_authorizations_can_be_retried() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ledger.yaml");
        let machine = test_machine();
        let mut ledger = Bindings::load(machine.clone(), path.clone()).await.unwrap();
        let mut profiles = Profiles::default();
        profiles.append_item(external_item(
            "link",
            ExternalMode::Mirror,
            external_path(&dir.path().join("first.yaml")),
        ));
        assert!(ledger.normalize(&mut profiles));
        tokio::fs::create_dir(&path).await.unwrap();
        assert!(ledger.remember(&profiles).await.is_err());
        tokio::fs::remove_dir(&path).await.unwrap();
        ledger.flush().await.unwrap();
        let saved = Bindings::load(machine.clone(), path.clone()).await.unwrap();
        assert!(saved.targets.contains_key("link"));
        let fork = Arc::new(MachineIdentity::new(
            MachineId::try_from("m_anotherinstallation".to_owned()).unwrap(),
            Some(machine.id.clone()),
            [1; 32].into(),
        ));
        let clone = Bindings::load(fork, path.clone()).await.unwrap();
        assert!(clone.targets.is_empty());
        assert!(clone.normalize(&mut profiles));
        assert!(!clone.reconnect(&mut profiles));
        assert!(
            Bindings::load(machine, path)
                .await
                .unwrap()
                .targets
                .is_empty()
        );
    }
}
