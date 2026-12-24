use nyanpasu_color::Argb;
use nyanpasu_theme::Theme;
use nyanpasu_widget_protocol::LogoPreset;
use slint::{Color, ComponentHandle, Global, Image, Rgba8Pixel, SharedPixelBuffer};

use crate::{format::StatisticText, logo, ui};

/// How opaque the translucent fills of the large widget are.
const FILL_ALPHA: u8 = 128;

/// A widget window that shows the shared [`ui::StatisticData`]. Every window
/// exported by `ui/widgets.slint` is one, so the IPC wiring is written once.
pub(crate) trait StatisticView: ComponentHandle + 'static {
    fn show_statistic(&self, text: StatisticText);
    /// Paints the window with the colours of `theme`.
    fn show_theme(&self, theme: &Theme);
    /// Shows the bundled cat in the colour of `preset`.
    fn show_builtin_logo(&self, preset: LogoPreset);
    /// Shows `source`, a decoded image logo, rasterized at `size` × `size`
    /// physical pixels.
    fn show_image_logo(&self, source: SharedPixelBuffer<Rgba8Pixel>, size: u32);
    /// Rasterizes the shown image logo again at `size`, once the scale factor
    /// changed. Does nothing while the bundled cat is shown.
    fn rescale_image_logo(&self, size: u32);
}

impl<T> StatisticView for T
where
    T: ComponentHandle + 'static,
    for<'a> ui::StatisticData<'a>: Global<'a, T>,
    for<'a> ui::Theme<'a>: Global<'a, T>,
{
    fn show_statistic(&self, text: StatisticText) {
        let data = self.global::<ui::StatisticData>();
        data.set_download_total(text.download_total);
        data.set_upload_total(text.upload_total);
        data.set_download_speed(text.download_speed);
        data.set_upload_speed(text.upload_speed);
    }

    fn show_theme(&self, theme: &Theme) {
        let (light, dark) = (&theme.schemes.light, &theme.schemes.dark);
        let color = |argb: Argb| Color::from_argb_encoded(argb.0);
        let fill =
            |argb: Argb| Color::from_argb_u8(FILL_ALPHA, argb.red(), argb.green(), argb.blue());
        let tokens = self.global::<ui::Theme>();
        tokens.set_text(color(dark.on_surface));
        tokens.set_surface(fill(dark.surface_container_low));
        tokens.set_sheet(fill(dark.surface_variant));
        tokens.set_accent(color(dark.primary_container));
        tokens.set_on_accent(color(dark.on_primary_container));
        tokens.set_logo_badge(fill(dark.primary_container));
        tokens.set_light_compact_surface(color(light.primary_container));
        tokens.set_light_compact_text(color(light.on_primary_container));
        tokens.set_dark_compact_surface(color(dark.surface_container_low));
        tokens.set_dark_compact_text(color(dark.on_surface));
    }

    fn show_builtin_logo(&self, preset: LogoPreset) {
        let preset = match preset {
            LogoPreset::Default => ui::LogoPreset::Default,
            LogoPreset::System => ui::LogoPreset::System,
            LogoPreset::Tun => ui::LogoPreset::Tun,
        };
        let data = self.global::<ui::StatisticData>();
        data.set_logo(preset);
        data.set_logo_image_shown(false);
        // Releases the pixels of an image logo shown before.
        data.set_logo_source(Image::default());
        data.set_logo_image(Image::default());
    }

    fn show_image_logo(&self, source: SharedPixelBuffer<Rgba8Pixel>, size: u32) {
        let data = self.global::<ui::StatisticData>();
        data.set_logo_image(Image::from_rgba8_premultiplied(logo::rasterize(
            &source, size,
        )));
        data.set_logo_source(Image::from_rgba8_premultiplied(source));
        data.set_logo_image_shown(true);
    }

    fn rescale_image_logo(&self, size: u32) {
        let data = self.global::<ui::StatisticData>();
        if !data.get_logo_image_shown() {
            return;
        }
        if let Some(source) = data.get_logo_source().to_rgba8_premultiplied() {
            data.set_logo_image(Image::from_rgba8_premultiplied(logo::rasterize(
                &source, size,
            )));
        }
    }
}
