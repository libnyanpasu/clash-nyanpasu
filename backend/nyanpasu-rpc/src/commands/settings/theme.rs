//! The colors of the theme, computed for the settings a page shows. Pages with a
//! backend ask here, so they and the native windows paint the same colors.

use nyanpasu_color::Argb;
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_theme::{HctColor, Theme, ThemeOptions};

use crate::{
    error::{IpcError, Result},
    registry::RpcState,
};

nyanpasu_rpc::namespace!(expose = [http]);

// Above what a page asks for at once, and low enough to bound one request: a
// theme takes milliseconds and a picker gradient has 100 colors.
const MAX_THEMES: usize = 64;
const MAX_COLORS: usize = 256;

fn ensure_batch(what: &str, len: usize, max: usize) -> Result<()> {
    if len > max {
        return Err(format!("{len} {what} were asked for at once, above {max}").into());
    }

    Ok(())
}

/// One theme for each of `options`, in order.
#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub async fn generate_themes(
    client: RpcState<'_, NyanpasuClient>,
    options: Vec<ThemeOptions>,
) -> Result<Vec<Theme>> {
    ensure_batch("themes", options.len(), MAX_THEMES)?;
    let client = client.clone();

    tokio::task::spawn_blocking(move || client.generate_themes(&options))
        .await
        .map_err(IpcError::unknown)
}

/// The color picker channels of `color`.
#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub fn get_hct_color(client: RpcState<'_, NyanpasuClient>, color: Argb) -> HctColor {
    client.hct_color(color)
}

/// The color of each of `channels`, in order.
#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub fn get_colors_from_hct(
    client: RpcState<'_, NyanpasuClient>,
    channels: Vec<HctColor>,
) -> Result<Vec<Argb>> {
    ensure_batch("colors", channels.len(), MAX_COLORS)?;

    Ok(client.colors_from_hct(&channels))
}
