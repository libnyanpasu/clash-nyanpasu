//! Render tests without an OS window.

use std::{cell::Cell, path::Path, rc::Rc, time::Duration};

pub use nyanpasu_slint::testing::HeadlessPlatform;

pub use crate::font::set_cjk_fallbacks;
use slint::{LogicalSize, Rgba8Pixel, SharedPixelBuffer, Window, platform::WindowEvent};

/// Names a directory that [`Snapshot::save`] writes to, for looking at what
/// the tests render.
const SNAPSHOT_DIR: &str = "NYANPASU_UI_SNAPSHOT_DIR";

/// Makes the software renderer the platform of this test process, with the
/// application's fonts, and returns its clock, which drives timers and
/// animations and stands still on its own. Call it once per process.
///
/// # Panics
///
/// If the process has a platform already.
pub fn install_headless_platform() -> Rc<Cell<Duration>> {
    let platform = HeadlessPlatform::default();
    let clock = platform.clock();
    slint::platform::set_platform(Box::new(platform)).expect("no platform is set yet");
    crate::configure_fonts("zh-cn");
    clock
}

/// What a window looks like.
pub struct Snapshot {
    pixels: SharedPixelBuffer<Rgba8Pixel>,
    scale: f32,
}

impl Snapshot {
    /// Renders `window` with the logical size `(width, height)`.
    ///
    /// # Panics
    ///
    /// If the window cannot be rendered.
    pub fn take(window: &Window, (width, height): (f32, f32), scale: f32) -> Self {
        window.dispatch_event(WindowEvent::ScaleFactorChanged {
            scale_factor: scale,
        });
        window.set_size(LogicalSize::new(width, height));
        let pixels = window.take_snapshot().expect("the window renders");
        Self { pixels, scale }
    }

    pub fn pixels(&self) -> &SharedPixelBuffer<Rgba8Pixel> {
        &self.pixels
    }

    /// The pixel at the logical point `(x, y)`.
    pub fn at(&self, x: f32, y: f32) -> Rgba8Pixel {
        let physical = |logical: f32| (logical * self.scale) as usize;
        self.pixels.as_slice()[physical(y) * self.pixels.width() as usize + physical(x)]
    }

    /// The number of pixels in the logical rectangle that differ from
    /// `background` by more than antialiasing noise, such as those of text.
    pub fn marks(&self, x: (f32, f32), y: (f32, f32), background: Rgba8Pixel) -> usize {
        let range =
            |(from, to): (f32, f32)| (from * self.scale) as usize..(to * self.scale) as usize;
        let width = self.pixels.width() as usize;
        range(y)
            .flat_map(|y| range(x).map(move |x| y * width + x))
            .map(|index| self.pixels.as_slice()[index])
            .filter(|pixel| {
                pixel.r.abs_diff(background.r) > 48
                    || pixel.g.abs_diff(background.g) > 48
                    || pixel.b.abs_diff(background.b) > 48
            })
            .count()
    }

    /// # Panics
    ///
    /// If the window paints one of its corner pixels.
    pub fn assert_corners_transparent(&self) {
        let (right, bottom) = (self.pixels.width() - 1, self.pixels.height() - 1);
        for (x, y) in [(0, 0), (right, 0), (0, bottom), (right, bottom)] {
            let pixel = self.pixels.as_slice()[(y * self.pixels.width() + x) as usize];
            assert_eq!(pixel.a, 0, "corner ({x}, {y}) at scale {}", self.scale);
        }
    }

    /// Writes the image as `name`.png if [`SNAPSHOT_DIR`] names a directory.
    ///
    /// # Panics
    ///
    /// If the file cannot be written.
    pub fn save(&self, name: &str) {
        let Some(directory) = std::env::var_os(SNAPSHOT_DIR) else {
            return;
        };
        let path = Path::new(&directory).join(format!("{name}.png"));
        let file = std::fs::File::create(&path).expect("the snapshot directory is writable");
        let mut encoder = png::Encoder::new(file, self.pixels.width(), self.pixels.height());
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .and_then(|mut writer| writer.write_image_data(self.pixels.as_bytes()))
            .expect("the snapshot is written");
    }
}
