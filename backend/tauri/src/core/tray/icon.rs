use crate::utils::help::TrayIconSize;
use nyanpasu_paths::PathResolver;
use nyanpasu_rpc_protocol::values::TrayIcon;
use std::{borrow::Cow, path::PathBuf};

pub(crate) fn icon_path(config_dir: &std::path::Path, mode: &str) -> PathBuf {
    config_dir.join("icons").join(format!("{mode}.png"))
}

pub(crate) fn tray_icons_path(paths: &PathResolver, mode: &str) -> PathBuf {
    let config = paths.app_config_dir();
    crate::log_err!(nyanpasu_paths::create_dir_all(&config.join("icons")));
    icon_path(config.as_std_path(), mode)
}

/// Which bundled cat the tray shows in the normal state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NormalCat {
    /// For a dark bar; also the bundled normal icon of [`raw_bytes`].
    White,
    /// For a light bar.
    Black,
}

/// The bundled black normal cat, which no stored icon slot stands for.
const BLACK_NORMAL: &[u8] = include_bytes!("../../../icons/tray/cat/normal-dark.png");
const BLACK_NORMAL_CACHE: &str = "tray_normal_black.png";

pub fn raw_bytes(mode: &TrayIcon) -> &'static [u8] {
    match mode {
        TrayIcon::Normal => include_bytes!("../../../icons/tray/cat/normal.png"),
        TrayIcon::Tun => include_bytes!("../../../icons/tray/cat/tun.png"),
        TrayIcon::SystemProxy => include_bytes!("../../../icons/tray/cat/system-proxy.png"),
        TrayIcon::TransparentProxy => {
            include_bytes!("../../../icons/tray/cat/transparent-proxy.png")
        }
    }
}

#[tracing_attributes::instrument(skip(paths))]
pub fn get_raw_icon<'n>(paths: &PathResolver, mode: TrayIcon) -> Cow<'n, [u8]> {
    let path = tray_icons_path(paths, mode.as_str());
    if !path.exists() {
        return Cow::Borrowed(raw_bytes(&mode));
    }
    match std::fs::read(path) {
        Ok(bytes) => Cow::Owned(bytes),
        Err(e) => {
            tracing::error!("failed to read icon file: {:?}", e);
            Cow::Borrowed(raw_bytes(&mode))
        }
    }
}

#[tracing_attributes::instrument(skip(paths))]
fn resize_image(paths: &PathResolver, mode: TrayIcon, size: TrayIconSize) {
    let raw_icon: Cow<[u8]> = get_raw_icon(paths, mode);
    cache_resized(paths, &raw_icon, &format!("tray_{mode}.png"), size);
}

/// Resizes `raw_icon` to `size` into the icon cache as `file_name`.
fn cache_resized(paths: &PathResolver, raw_icon: &[u8], file_name: &str, size: TrayIconSize) {
    let icon = match crate::utils::help::resize_tray_image(raw_icon, size) {
        Ok(icon) => icon,
        Err(e) => {
            tracing::error!("failed to resize icon: {:?}", e);
            raw_icon.to_vec()
        }
    };
    let cache_dir = paths.cache_dir().join("icons");
    if !cache_dir.exists()
        && let Err(e) = std::fs::create_dir_all(&cache_dir)
    {
        tracing::error!("failed to create cache dir: {:?}", e);
    }
    if let Err(e) = std::fs::write(cache_dir.join(file_name), icon) {
        tracing::error!("failed to write icon file: {:?}", e);
    }
}

// TODO: migrate to async fn
#[tracing_attributes::instrument(skip(paths))]
pub fn resize_images(paths: &PathResolver, scale_factor: f64) {
    let size = TrayIconSize::current(scale_factor);
    for item in TrayIcon::all_supported() {
        resize_image(paths, *item, size);
    }
    cache_resized(paths, BLACK_NORMAL, BLACK_NORMAL_CACHE, size);
}

pub fn set_icon(paths: &PathResolver, mode: TrayIcon, path: Option<PathBuf>) -> anyhow::Result<()> {
    match path {
        Some(path) => {
            // try parse path and convert image to png
            let image = image::open(&path)?;
            image.save(tray_icons_path(paths, mode.as_str()))?;
        }
        None => {
            // Use the bundled icon; one that is already in use is no error.
            match std::fs::remove_file(tray_icons_path(paths, mode.as_str())) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into());
                }
                _ => {}
            }
        }
    }
    refresh_icon(paths, mode);
    Ok(())
}

pub fn set_icon_from_bytes(
    paths: &PathResolver,
    mode: TrayIcon,
    bytes: &[u8],
) -> anyhow::Result<()> {
    image::load_from_memory(bytes)?.save(tray_icons_path(paths, mode.as_str()))?;
    refresh_icon(paths, mode);
    Ok(())
}

fn refresh_icon(paths: &PathResolver, mode: TrayIcon) {
    let factor = crate::utils::help::get_max_scale_factor();
    resize_image(paths, mode, TrayIconSize::current(factor));
}

/// Resizes the cached icons after a window's scale changed. On Windows this
/// only asks the taskbar for its slot again, so a window on another display
/// does not size the icons for that display.
pub fn on_scale_factor_changed(paths: &PathResolver, scale_factor: f64) {
    resize_images(paths, scale_factor);
}

pub fn get_icon(paths: &PathResolver, mode: &TrayIcon) -> Vec<u8> {
    cached_icon(paths, &format!("tray_{mode}.png"), raw_bytes(mode))
}

/// The icon the tray shows for `mode`: the one the user stored for it, else
/// the bundled one, with `cat` choosing the normal cat.
pub fn tray_icon(paths: &PathResolver, mode: TrayIcon, cat: NormalCat) -> Vec<u8> {
    let black_normal = mode == TrayIcon::Normal
        && cat == NormalCat::Black
        && !tray_icons_path(paths, mode.as_str()).exists();
    if black_normal {
        cached_icon(paths, BLACK_NORMAL_CACHE, BLACK_NORMAL)
    } else {
        get_icon(paths, &mode)
    }
}

/// The resized icon cached as `file_name`, or `bundled` at its own size when
/// the cache has none.
fn cached_icon(paths: &PathResolver, file_name: &str, bundled: &'static [u8]) -> Vec<u8> {
    let cache_file = paths.cache_dir().join("icons").join(file_name);
    match std::fs::read(&cache_file) {
        Ok(bytes) if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47]) => {
            tracing::info!("use cached icon: {:?}", cache_file);
            bytes
        }
        Err(e) => {
            tracing::error!("failed to read icon file: {:?}", e);
            bundled.to_vec()
        }
        _ => {
            tracing::error!("invalid icon file: {:?}", cache_file);
            bundled.to_vec()
        }
    }
}

/// Fails if `bytes` do not decode as a tray icon, as applying them to the
/// tray would.
pub fn check_icon(bytes: &[u8]) -> anyhow::Result<()> {
    tauri::image::Image::from_bytes(bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_every_tray_icon_picker_format() {
        use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
        use std::io::Cursor;

        let sample = DynamicImage::ImageRgba8(RgbaImage::from_pixel(2, 2, Rgba([10, 20, 30, 255])));
        for format in [
            ImageFormat::Png,
            ImageFormat::Jpeg,
            ImageFormat::Bmp,
            ImageFormat::Ico,
        ] {
            let mut buf = Cursor::new(Vec::new());
            sample
                .write_to(&mut buf, format)
                .unwrap_or_else(|e| panic!("encode {format:?} failed: {e}"));
            let decoded = image::load_from_memory(buf.get_ref())
                .unwrap_or_else(|e| panic!("decode {format:?} failed: {e}"));
            assert_eq!(decoded.width(), 2, "{format:?}");
            assert_eq!(decoded.height(), 2, "{format:?}");
        }
    }

    // Moved from the original path tests: this assertion includes GUI icon layout.
    #[test]
    fn config_derived_paths_join_config_dir() {
        use nyanpasu_paths::{CLASH_CFG_GUARD_OVERRIDES, NYANPASU_CONFIG, PROFILE_YAML};
        use std::path::Path;
        let r = nyanpasu_core::utils::test_support::test_paths(
            PathBuf::from("/cfg"),
            PathBuf::from("/data"),
        );
        assert_eq!(r.profiles_path(), Path::new("/cfg").join(PROFILE_YAML));
        assert_eq!(
            r.nyanpasu_config_path(),
            Path::new("/cfg").join(NYANPASU_CONFIG)
        );
        assert_eq!(
            r.clash_guard_overrides_path(),
            Path::new("/cfg").join(CLASH_CFG_GUARD_OVERRIDES)
        );
        assert_eq!(
            r.application_config_path(),
            Path::new("/cfg").join("application.yaml")
        );
        assert_eq!(
            r.session_state_path(),
            Path::new("/cfg").join("session-state.yaml")
        );
        assert_eq!(
            r.clash_config_path(),
            Path::new("/cfg").join("clash-config.yaml")
        );
        assert_eq!(r.app_profiles_dir(), Path::new("/cfg").join("profiles"));
        assert_eq!(
            icon_path(r.app_config_dir().as_std_path(), "light"),
            Path::new("/cfg").join("icons").join("light.png")
        );
    }

    #[test]
    fn the_bundled_icons_pass_the_check_and_a_corrupt_png_fails_it() {
        for mode in TrayIcon::all_supported() {
            check_icon(raw_bytes(mode)).unwrap();
        }
        check_icon(BLACK_NORMAL).unwrap();
        assert!(check_icon(b"\x89PNG\r\n\x1a\nnot an image").is_err());
    }

    /// The black cat stands in for the bundled normal icon only: a normal
    /// icon the user stored shows whatever the bar color.
    #[test]
    fn the_black_cat_replaces_only_the_bundled_normal_icon() {
        let config = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let paths = nyanpasu_core::utils::test_support::test_paths(config.path(), data.path());

        assert_eq!(
            tray_icon(&paths, TrayIcon::Normal, NormalCat::Black),
            BLACK_NORMAL
        );
        assert_eq!(
            tray_icon(&paths, TrayIcon::Normal, NormalCat::White),
            raw_bytes(&TrayIcon::Normal)
        );
        assert_eq!(
            tray_icon(&paths, TrayIcon::Tun, NormalCat::Black),
            raw_bytes(&TrayIcon::Tun)
        );

        let stored = icon_path(config.path(), "normal");
        std::fs::create_dir_all(stored.parent().unwrap()).unwrap();
        std::fs::write(stored, b"stored").unwrap();
        assert_eq!(
            tray_icon(&paths, TrayIcon::Normal, NormalCat::Black),
            raw_bytes(&TrayIcon::Normal)
        );
    }

    #[test]
    fn resetting_an_icon_that_was_never_stored_succeeds() {
        let config = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let paths = nyanpasu_core::utils::test_support::test_paths(config.path(), data.path());

        set_icon(&paths, TrayIcon::Normal, None).unwrap();
    }
}
