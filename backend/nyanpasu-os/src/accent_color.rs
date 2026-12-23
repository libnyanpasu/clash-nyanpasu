//! Adapter reading the desktop accent color from the XDG settings portal.

use std::time::Duration;

use tokio::sync::OnceCell;
use zbus::OwnedVariant;

/// The portal may have to be activated on the first call; a stuck one must not
/// hold the caller.
const PORTAL_TIMEOUT: Duration = Duration::from_secs(2);

/// Reads `org.freedesktop.appearance accent-color`, keeping one session bus
/// connection once it has one.
#[derive(Default)]
pub struct PortalAccentColor {
    connection: OnceCell<zbus::Connection>,
}

impl PortalAccentColor {
    /// `#RRGGBB`, or `None` when there is no session bus or portal, or the
    /// desktop has no accent color.
    pub async fn read(&self) -> Option<String> {
        match tokio::time::timeout(PORTAL_TIMEOUT, self.query()).await {
            Ok(Ok(color)) => to_hex(color),
            Ok(Err(error)) => {
                tracing::debug!(%error, "the settings portal has no accent color");
                None
            }
            Err(_) => {
                tracing::debug!("the settings portal did not answer in time");
                None
            }
        }
    }

    async fn query(&self) -> zbus::Result<(f64, f64, f64)> {
        let connection = self
            .connection
            .get_or_try_init(zbus::Connection::session)
            .await?;
        let reply = connection
            .call_method(
                Some("org.freedesktop.portal.Desktop"),
                "/org/freedesktop/portal/desktop",
                Some("org.freedesktop.portal.Settings"),
                "ReadOne",
                &("org.freedesktop.appearance", "accent-color"),
            )
            .await?;
        let value: OwnedVariant = reply.body().deserialize()?;
        let color: (f64, f64, f64) = value.try_into()?;

        Ok(color)
    }
}

/// The portal gives sRGB in `0..=1` and spells "no preference" as a value out
/// of that range.
fn to_hex((red, green, blue): (f64, f64, f64)) -> Option<String> {
    let channel = |value: f64| {
        (0.0..=1.0)
            .contains(&value)
            .then(|| (value * 255.0).round() as u8)
    };

    Some(format!(
        "#{:02X}{:02X}{:02X}",
        channel(red)?,
        channel(green)?,
        channel(blue)?
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_in_range_colors_are_reported() {
        assert_eq!(to_hex((1.0, 0.5, 0.0)).as_deref(), Some("#FF8000"));
        assert_eq!(to_hex((-1.0, -1.0, -1.0)), None);
        assert_eq!(to_hex((0.0, 1.5, 0.0)), None);
    }
}
