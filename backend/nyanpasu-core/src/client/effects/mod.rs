//! Peripheral effects are queued after commit and never vote on source state.
use self::plan::{ApplicationEffectFields, ApplicationEffectInputs, ThemeDesired, TrayView};
use super::NyanpasuClient;

pub mod actor;
pub mod executor;
pub mod plan;
pub mod ports;
pub mod status;

impl NyanpasuClient {
    /// What the tray renders from the committed configuration, for the tray
    /// to start from before the first tray effect reaches it.
    pub fn tray_view(&self) -> TrayView {
        ApplicationEffectInputs::project(
            &self.inner.application.snapshot().state,
            &self.inner.clash_config.snapshot().state,
            self.inner.ports.confirmed(),
        )
        .tray_view()
    }

    /// The committed theme, as a native window follows it.
    pub fn theme_view(&self) -> ThemeDesired {
        ApplicationEffectFields::from(&self.inner.application.snapshot().state).theme
    }
}

#[cfg(test)]
mod tests;
