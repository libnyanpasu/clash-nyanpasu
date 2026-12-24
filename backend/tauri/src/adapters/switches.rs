//! The proxy switches of the native windows, with their real outcome.

use nyanpasu_core::client::{NyanpasuClient, effects::status::failure_text};
use nyanpasu_runtime_values::{
    configuration::EffectKind,
    hotkey::HotkeyAction,
    runtime::{Degradation, DegradationReason},
};

/// Runs `action` and says whether its change is in effect. The cause of a
/// failure is logged.
pub(super) async fn took_effect(client: &NyanpasuClient, action: HotkeyAction) -> bool {
    match client.dispatch_hotkey_action(action).await {
        Ok(degradations) => is_in_effect(client, action, &degradations).await,
        Err(error) => {
            tracing::warn!(%error, %action, "a proxy switch failed");
            false
        }
    }
}

/// Whether the committed change of `action` is in effect, once that is known.
/// `degradations` is what did not follow the commit.
pub(super) async fn is_in_effect(
    client: &NyanpasuClient,
    action: HotkeyAction,
    degradations: &[Degradation],
) -> bool {
    if left_unapplied(degradations) {
        return false;
    }
    let Some(kind) = effect_after_commit(action) else {
        return true;
    };
    match client.settled_effect_failure(kind).await {
        Ok(None) => true,
        // Logged by the effects owner.
        Ok(Some(_)) => false,
        Err(error) => {
            tracing::warn!(
                "the outcome of {action} is unknown: {}",
                failure_text(&error)
            );
            false
        }
    }
}

/// The effect that carries out `action` after its commit, if it is not done
/// with the commit.
fn effect_after_commit(action: HotkeyAction) -> Option<EffectKind> {
    match action {
        HotkeyAction::ToggleSystemProxy
        | HotkeyAction::EnableSystemProxy
        | HotkeyAction::DisableSystemProxy => Some(EffectKind::SystemProxy),
        HotkeyAction::ToggleTransparentProxy
        | HotkeyAction::EnableTransparentProxy
        | HotkeyAction::DisableTransparentProxy => Some(EffectKind::TransparentProxy),
        HotkeyAction::OpenOrCloseDashboard
        | HotkeyAction::ClashModeRule
        | HotkeyAction::ClashModeGlobal
        | HotkeyAction::ClashModeDirect
        | HotkeyAction::ToggleTunMode
        | HotkeyAction::EnableTunMode
        | HotkeyAction::DisableTunMode => None,
    }
}

/// Whether the running core does not follow the committed change yet. The
/// other degradations, such as connections left open, come after the switch
/// itself worked.
fn left_unapplied(degradations: &[Degradation]) -> bool {
    degradations.iter().any(|degradation| {
        matches!(
            degradation.reason,
            DegradationReason::RuntimeDeferred { .. }
        )
    })
}

#[cfg(test)]
mod tests {
    use nyanpasu_runtime_values::runtime::{DegradationPhase, InterruptFailure};

    use super::*;

    #[test]
    fn connections_left_open_do_not_fail_the_switch() {
        let degradation = Degradation {
            phase: DegradationPhase::RuntimeApply,
            reason: DegradationReason::ModeInterruptionFailed {
                cause: InterruptFailure::Timeout,
            },
            message: String::new(),
            retryable: false,
        };
        assert!(!left_unapplied(&[degradation]));
    }
}
