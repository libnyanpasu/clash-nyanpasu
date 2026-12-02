use anyhow::{Context, Result, bail};
use display_info::DisplayInfo;
use fast_image_resize::{
    FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
    images::{Image, ImageRef},
};
use image::{ColorType, ImageEncoder, ImageReader, codecs::png::PngEncoder};
use nanoid::nanoid;
use nyanpasu_config::application::ProfileFileOpener;
use std::{
    io::{BufWriter, Cursor},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};
use tokio::process::Command;
use tracing::{debug, warn};
use tracing_attributes::instrument;

const ALPHABET: [char; 62] = [
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i',
    'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', 'A', 'B',
    'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U',
    'V', 'W', 'X', 'Y', 'Z',
];

/// generate the uid
pub fn get_uid(prefix: &str) -> String {
    let id = nanoid!(11, &ALPHABET);
    format!("{prefix}{id}")
}

/// Open with the selected program, without falling back to another editor.
pub fn open_profile_file(path: &Path, opener: &ProfileFileOpener) -> Result<()> {
    if matches!(opener, ProfileFileOpener::SystemDefault) {
        nyanpasu_panics::catch_recoverable(|| tauri_plugin_opener::open_path(path, None::<&str>))??;
        return Ok(());
    }

    let executable = match opener {
        ProfileFileOpener::Custom { path } => {
            validate_profile_file_opener(opener)?;
            path.clone()
        }
        _ => find_profile_editor(opener)?,
    };
    let mut command = Command::new(&executable);
    command.arg(path);
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        command.env_remove("LD_LIBRARY_PATH");
    }
    command
        .spawn()
        .with_context(|| format!("failed to launch editor {}", executable.display()))?;
    Ok(())
}

/// A custom editor must be an existing absolute executable path, never a shell command.
pub fn validate_profile_file_opener(opener: &ProfileFileOpener) -> Result<()> {
    if let ProfileFileOpener::Custom { path } = opener
        && !is_executable(path)
    {
        bail!("not an executable file: {}", path.display());
    }
    #[cfg(not(windows))]
    if matches!(opener, ProfileFileOpener::NotepadPlusPlus) {
        bail!("Notepad++ is only available on Windows");
    }
    Ok(())
}

fn is_executable(path: &Path) -> bool {
    if !path.is_absolute() || !path.is_file() {
        return false;
    }
    #[cfg(windows)]
    {
        path.extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|metadata| metadata.permissions().mode() & 0o111 != 0)
    }
}

fn find_profile_editor(opener: &ProfileFileOpener) -> Result<PathBuf> {
    let (label, name) = match opener {
        ProfileFileOpener::VsCode => ("VS Code", if cfg!(windows) { "Code.exe" } else { "code" }),
        ProfileFileOpener::Zed => ("Zed", if cfg!(windows) { "zed.exe" } else { "zed" }),
        ProfileFileOpener::NotepadPlusPlus if cfg!(windows) => ("Notepad++", "notepad++.exe"),
        _ => bail!("editor is not available on this platform"),
    };
    let mut candidates = Vec::new();
    #[cfg(windows)]
    {
        let relative = match opener {
            ProfileFileOpener::VsCode => "Microsoft VS Code/Code.exe",
            ProfileFileOpener::Zed => "Zed/zed.exe",
            ProfileFileOpener::NotepadPlusPlus => "Notepad++/notepad++.exe",
            _ => unreachable!("only supported presets reach here"),
        };
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs").join(relative));
        }
        for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(programs) = std::env::var_os(variable) {
                candidates.push(PathBuf::from(programs).join(relative));
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let relative = match opener {
            ProfileFileOpener::VsCode => "Visual Studio Code.app/Contents/Resources/app/bin/code",
            ProfileFileOpener::Zed => "Zed.app/Contents/MacOS/zed",
            _ => unreachable!("only supported presets reach here"),
        };
        candidates.push(PathBuf::from("/Applications").join(relative));
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(PathBuf::from(home).join("Applications").join(relative));
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(PathBuf::from(home).join(".local/bin").join(name));
        }
        for directory in ["/usr/bin", "/usr/local/bin"] {
            candidates.push(Path::new(directory).join(name));
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|directory| directory.join(name)));
    }
    candidates
        .into_iter()
        .find(|candidate| is_executable(candidate))
        .with_context(|| {
            format!("{label} was not found; install it or choose another editor in Settings")
        })
}

/// Reveal a file in its parent directory without opening it.
pub fn reveal_in_file_manager(path: &Path) -> Result<()> {
    nyanpasu_panics::catch_recoverable(|| tauri_plugin_opener::reveal_item_in_dir(path))??;
    Ok(())
}

/// Resolve the UI language from the OS locale, as the canonical i18n key.
///
/// The key names a `rust_i18n` bundle in `backend/tauri/locales` and a paraglide
/// locale in the frontend; both use the same lowercase spelling.
pub fn detect_system_i18n_key() -> &'static str {
    nyanpasu_config::application::default_i18n_language().as_str()
}

/// The pixel square a tray icon is drawn on, and the centered part of it the
/// image fills.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrayIconSize {
    pub canvas: u32,
    pub content: u32,
}

impl TrayIconSize {
    /// The size this platform's tray shows an icon at, on a display with
    /// `scale_factor`.
    ///
    /// Windows asks the taskbar for its icon slot instead, whatever display
    /// reported the scale; `scale_factor` is only its fallback.
    pub fn current(scale_factor: f64) -> Self {
        if cfg!(target_os = "macos") {
            Self::macos(scale_factor)
        } else if cfg!(windows) {
            Self::windows(windows_tray_slot(), scale_factor)
        } else {
            Self::linux(scale_factor)
        }
    }

    /// The notification area shows a small icon (`SM_CXSMICON`, 16 px per
    /// unit of scale), which the image fills. A larger image would be scaled
    /// down a second time by the shell and blur.
    fn windows(slot: Option<u32>, scale_factor: f64) -> Self {
        Self::filled(slot.unwrap_or_else(|| pixels(16.0 * scale_factor)))
    }

    /// A Linux panel gets 32 px per unit of scale and fits it to its height.
    fn linux(scale_factor: f64) -> Self {
        Self::filled(pixels(32.0 * scale_factor))
    }

    /// A macOS menu bar item is 22 pt high and its icon 18 pt, so the icon is
    /// centered in a transparent 22 pt square, at least at 2x so it stays
    /// sharp on Retina displays; the status item scales the square down to the
    /// bar height.
    fn macos(scale_factor: f64) -> Self {
        let scale = scale_factor.max(2.0);
        Self {
            canvas: pixels(22.0 * scale),
            content: pixels(18.0 * scale),
        }
    }

    fn filled(side: u32) -> Self {
        Self {
            canvas: side,
            content: side,
        }
    }
}

fn pixels(length: f64) -> u32 {
    length.round() as u32
}

/// The taskbar's small-icon size at the taskbar's own DPI, so a new scale on
/// its display counts without signing out, or `None` if Windows gives none.
#[cfg(windows)]
fn windows_tray_slot() -> Option<u32> {
    use windows_core::w;
    use windows_sys::Win32::UI::{
        HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
        WindowsAndMessaging::{FindWindowW, GetSystemMetrics, SM_CXSMICON},
    };

    // SAFETY: a valid class name and no window name; a missing taskbar is a
    // null handle, checked before use.
    let taskbar = unsafe { FindWindowW(w!("Shell_TrayWnd").as_ptr(), std::ptr::null()) };
    // SAFETY: `taskbar` is a window handle; a stale one makes this return 0.
    let dpi = if taskbar.is_null() {
        0
    } else {
        unsafe { GetDpiForWindow(taskbar) }
    };
    // SAFETY: plain metric queries without pointers.
    let side = unsafe {
        if dpi == 0 {
            GetSystemMetrics(SM_CXSMICON)
        } else {
            GetSystemMetricsForDpi(SM_CXSMICON, dpi)
        }
    };
    u32::try_from(side).ok().filter(|side| *side > 0)
}

#[cfg(not(windows))]
fn windows_tray_slot() -> Option<u32> {
    None
}

/// Resizes `img` to `size.content` px centered on a transparent `size.canvas`
/// px square, as a PNG.
pub fn resize_tray_image(img: &[u8], size: TrayIconSize) -> Result<Vec<u8>> {
    let TrayIconSize { canvas, content } = size;
    let img = ImageReader::new(Cursor::new(img))
        .with_guessed_format()?
        .decode()?;
    let width = img.width();
    let height = img.height();
    let src_pixels = img.into_rgba8().into_raw();
    let src_image = ImageRef::new(width, height, &src_pixels, PixelType::U8x4)
        .context("failed to parse image")?;

    let mut resized = Image::new(content, content, src_image.pixel_type());
    let mut resizer = Resizer::new();
    // Alpha stays premultiplied while resizing (the default), so the edges
    // keep their color.
    let resizer_options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(
        tray_resize_filter(width, height, content),
    ));
    resizer
        .resize(&src_image, &mut resized, &resizer_options)
        .context("failed to resize image")?;

    let mut pixels = vec![0_u8; (canvas * canvas * 4) as usize];
    let margin = (canvas - content) / 2;
    let row = (content * 4) as usize;
    for (y, line) in resized.buffer().chunks_exact(row).enumerate() {
        let start = (((margin + y as u32) * canvas + margin) * 4) as usize;
        pixels[start..start + row].copy_from_slice(line);
    }

    let mut result_buf = BufWriter::new(Vec::new());
    PngEncoder::new(&mut result_buf).write_image(
        &pixels,
        canvas,
        canvas,
        ColorType::Rgba8.into(),
    )?;
    Ok(result_buf.into_inner()?)
}

/// The filter that shrinks a `width` × `height` image to a `content` px
/// square. Box averages whole blocks of pixels when the image shrinks by a
/// whole factor, which is sharp and cannot ring; CatmullRom serves any other
/// factor. Lanczos3 rings on the hard alpha edges of a small icon.
fn tray_resize_filter(width: u32, height: u32, content: u32) -> FilterType {
    let whole = |side: u32| side.checked_rem(content) == Some(0);
    if whole(width) && whole(height) {
        FilterType::Box
    } else {
        FilterType::CatmullRom
    }
}

#[instrument]
pub fn get_max_scale_factor() -> f64 {
    match DisplayInfo::all() {
        Ok(displays) => {
            let mut scale_factor = 0.0;
            debug!("displays: {:?}", displays);
            for display in displays {
                if display.scale_factor > scale_factor {
                    scale_factor = display.scale_factor;
                }
            }
            scale_factor as f64
        }
        Err(err) => {
            warn!("failed to get display info: {:?}", err);
            1.0_f64
        }
    }
}

#[instrument(skip(app_handle))]
pub fn quit_application(app_handle: &AppHandle) {
    app_handle.exit(0);
}

/// Exits through the exit boundary, which starts the relauncher once every
/// owner has shut down.
#[instrument(skip(app_handle))]
pub fn restart_application(app_handle: &AppHandle) {
    app_handle
        .state::<super::exit::ExitBoundary>()
        .request_restart();
    app_handle.exit(0);
}

#[macro_export]
macro_rules! error {
    ($result: expr) => {
        log::error!(target: "app", "{:?}", $result);
    };
}

#[macro_export]
macro_rules! log_err {
    ($result: expr) => {
        if let Err(err) = $result {
            log::error!(target: "app", "{:#?}", err);
        }
    };

    ($result: expr, $label: expr) => {
        if let Err(err) = $result {
            log::error!(target: "app", "{}: {:#?}", $label, err);
        }
    };
}

#[macro_export]
macro_rules! dialog_err {
    ($result: expr) => {
        if let Err(err) = $result {
            $crate::utils::dialog::error_dialog(format!("{:?}", err));
        }
    };

    ($result: expr, $err_str: expr) => {
        if let Err(_) = $result {
            $crate::utils::dialog::error_dialog($err_str.into());
        }
    };
}

#[macro_export]
macro_rules! trace_err {
    ($result: expr, $err_str: expr) => {
        if let Err(err) = $result {
            log::trace!(target: "app", "{}, err {:?}", $err_str, err);
        }
    }
}

#[cfg(test)]
mod profile_opener_tests {
    use super::*;

    #[test]
    fn unavailable_custom_editor_is_an_error_not_a_fallback() {
        let directory = tempfile::tempdir().unwrap();
        let profile = directory.path().join("profile.yaml");
        std::fs::write(&profile, "proxies: []").unwrap();
        let opener = ProfileFileOpener::Custom {
            path: directory.path().join("missing.exe"),
        };
        let error = open_profile_file(&profile, &opener).unwrap_err();
        assert!(error.to_string().contains("not an executable file"));
    }

    #[test]
    fn custom_editor_must_be_an_absolute_executable_file() {
        let directory = tempfile::tempdir().unwrap();
        for path in [
            PathBuf::from("relative-editor"),
            directory.path().to_owned(),
            directory.path().join("missing.exe"),
        ] {
            assert!(validate_profile_file_opener(&ProfileFileOpener::Custom { path }).is_err());
        }
        let executable = std::env::current_exe().unwrap();
        assert!(
            validate_profile_file_opener(&ProfileFileOpener::Custom { path: executable }).is_ok()
        );
    }
}

#[cfg(test)]
mod tray_image_tests {
    use super::{TrayIconSize, resize_tray_image, tray_resize_filter};
    use fast_image_resize::FilterType;

    const CAT: &[u8] = include_bytes!("../../icons/tray/cat/normal.png");

    /// The bundled normal cat, fitted as macOS fits it at 2x and 3x.
    #[test]
    fn a_fitted_tray_image_keeps_a_transparent_margin() {
        for scale in [2.0, 3.0] {
            let size = TrayIconSize::macos(scale);
            let TrayIconSize { canvas, content } = size;
            let png = resize_tray_image(CAT, size).unwrap();
            let image = image::load_from_memory(&png).unwrap().into_rgba8();
            assert_eq!(image.dimensions(), (canvas, canvas));

            let margin = (canvas - content) / 2;
            for (x, y, pixel) in image.enumerate_pixels() {
                let inside = (margin..canvas - margin).contains(&x)
                    && (margin..canvas - margin).contains(&y);
                if !inside {
                    assert_eq!(pixel[3], 0, "({x}, {y}) of {canvas} px is not transparent");
                }
            }
            assert!(image.pixels().any(|pixel| pixel[3] == 255));
        }
    }

    #[test]
    fn each_platform_sizes_the_tray_icon_for_its_slot() {
        let filled = |side| TrayIconSize {
            canvas: side,
            content: side,
        };
        // Windows uses the taskbar's slot whatever the scale says, and 16 px
        // per unit of scale only without one.
        assert_eq!(TrayIconSize::windows(Some(32), 1.0), filled(32));
        assert_eq!(TrayIconSize::windows(Some(16), 2.0), filled(16));
        for (scale, side) in [(1.0, 16), (1.25, 20), (1.5, 24), (2.0, 32), (2.5, 40)] {
            assert_eq!(TrayIconSize::windows(None, scale), filled(side), "{scale}x");
        }
        assert_eq!(TrayIconSize::linux(1.0), filled(32));
        assert_eq!(TrayIconSize::linux(1.5), filled(48));
        // macOS draws at 2x at least.
        let macos = |canvas, content| TrayIconSize { canvas, content };
        assert_eq!(TrayIconSize::macos(1.0), macos(44, 36));
        assert_eq!(TrayIconSize::macos(2.0), macos(44, 36));
        assert_eq!(TrayIconSize::macos(3.0), macos(66, 54));
    }

    #[test]
    fn whole_shrink_factors_average_and_others_use_catmull_rom() {
        for content in [16, 24, 32, 48, 64] {
            assert_eq!(
                tray_resize_filter(192, 192, content),
                FilterType::Box,
                "{content}"
            );
        }
        for content in [20, 36, 40, 54] {
            assert_eq!(
                tray_resize_filter(192, 192, content),
                FilterType::CatmullRom,
                "{content}"
            );
        }
        // An upload of another size, or one smaller than the slot.
        assert_eq!(tray_resize_filter(200, 200, 32), FilterType::CatmullRom);
        assert_eq!(tray_resize_filter(16, 16, 32), FilterType::CatmullRom);
        assert_eq!(tray_resize_filter(192, 96, 32), FilterType::Box);
        assert_eq!(tray_resize_filter(192, 192, 0), FilterType::CatmullRom);
    }

    /// The Windows slot sizes, resized from the bundled cat, fill their square.
    #[test]
    fn a_windows_tray_image_fills_its_slot() {
        for side in [16, 20, 24, 32] {
            let png = resize_tray_image(CAT, TrayIconSize::windows(Some(side), 1.0)).unwrap();
            let image = image::load_from_memory(&png).unwrap().into_rgba8();
            assert_eq!(image.dimensions(), (side, side));
            assert!(image.pixels().any(|pixel| pixel[3] == 255), "{side} px");
        }
    }
}
