//! Fixed source inputs and content for one runtime target and build.
use crate::state::mutation::impact;
use nyanpasu_config::{
    application::NyanpasuAppConfig,
    clash::config::ClashConfig,
    profile::{ManagedProfilePath, Profiles},
    runtime::executor::{PortError, ProfileContentSource},
};
use std::{collections::BTreeMap, sync::Arc};

#[derive(Debug, Clone, Default)]
pub struct FrozenProfileContent(pub BTreeMap<String, Result<String, String>>);

impl ProfileContentSource for FrozenProfileContent {
    fn read(&self, path: &ManagedProfilePath) -> Result<String, PortError> {
        self.0
            .get(&path.to_string())
            .cloned()
            .map(|result| result.map_err(Into::into))
            .ok_or_else(|| -> PortError {
                format!("profile content was not captured: {path}").into()
            })?
    }
}

#[derive(Clone)]
pub struct RuntimeInputs {
    pub app: NyanpasuAppConfig,
    pub clash: ClashConfig,
    pub profiles: Arc<Profiles>,
    pub content: FrozenProfileContent,
    pub script_storage_revision: u64,
}

impl RuntimeInputs {
    /// `None` when a projection cannot be serialized: a target with no
    /// identity is never treated as equal to another one.
    pub fn target_key(&self) -> Option<String> {
        let projections = (
            impact::application_target(&self.app)?,
            impact::clash_target(&self.clash)?,
            impact::profiles_target(&self.profiles)?,
            &self.content.0,
            self.script_storage_revision,
        );
        Some(nyanpasu_core_manager::payload_digest(
            &serde_json::to_vec(&projections).ok()?,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inputs() -> RuntimeInputs {
        RuntimeInputs {
            app: NyanpasuAppConfig::default(),
            clash: ClashConfig::default(),
            profiles: Arc::new(Profiles::default()),
            content: FrozenProfileContent::default(),
            script_storage_revision: 0,
        }
    }

    #[test]
    fn target_identity_covers_all_runtime_inputs_but_not_gui_settings() {
        let mut inputs = inputs();
        let first = inputs.target_key().unwrap();
        inputs.app.language = nyanpasu_config::application::I18nLanguage::English;
        assert_eq!(inputs.target_key().unwrap(), first);
        inputs.app.enable_builtin_enhanced = !inputs.app.enable_builtin_enhanced;
        let application_changed = inputs.target_key().unwrap();
        assert_ne!(application_changed, first);
        inputs.clash.enable_tun_mode = !inputs.clash.enable_tun_mode;
        let clash_changed = inputs.target_key().unwrap();
        assert_ne!(clash_changed, application_changed);
        inputs
            .content
            .0
            .insert("profile.yaml".into(), Ok("mode: rule".into()));
        let content_changed = inputs.target_key().unwrap();
        assert_ne!(content_changed, clash_changed);
        inputs
            .content
            .0
            .insert("profile.yaml".into(), Ok("mode: direct".into()));
        let direct_changed = inputs.target_key().unwrap();
        assert_ne!(direct_changed, content_changed);
        inputs.script_storage_revision = 1;
        assert_ne!(inputs.target_key().unwrap(), direct_changed);
    }
}
