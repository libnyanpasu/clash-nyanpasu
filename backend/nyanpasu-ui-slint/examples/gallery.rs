//! Shows the component library in a window.

use nyanpasu_ui_slint::{Gallery, WindowTheme, configure_fonts, platform::select_overlay_backend};

fn main() -> Result<(), slint::PlatformError> {
    select_overlay_backend()?;
    configure_fonts("zh-cn");
    Gallery::new(&WindowTheme::default())?.run()
}
