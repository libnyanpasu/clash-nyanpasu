//! Delivers the shared bus to the webview, synchronously as the desktop shell does.

use nyanpasu_rpc::events::{DeliveryTarget, EventDelivery, NativeEventSink};
use tauri::{Emitter as _, Manager as _};

pub(crate) struct WebviewEvents(pub(crate) tauri::AppHandle);

impl NativeEventSink for WebviewEvents {
    fn deliver(&self, event: &EventDelivery<'_>) -> anyhow::Result<()> {
        match event.target {
            DeliveryTarget::AllWindows => self.0.emit(event.name, event.payload)?,
            DeliveryTarget::Window(label) | DeliveryTarget::WindowType { label, .. } => {
                anyhow::ensure!(
                    self.0.get_webview_window(label).is_some(),
                    "window '{label}' not found"
                );
                self.0.emit_to(label, event.name, event.payload)?;
            }
        }
        Ok(())
    }
}
