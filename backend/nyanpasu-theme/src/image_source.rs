//! Source colors from an image, such as a wallpaper.

use std::io::Cursor;

use image::{ImageFormat, ImageReader, Limits};
use nyanpasu_color::{Argb, quantize, score};
use snafu::{OptionExt, ResultExt, Snafu};

/// Wide enough for 8K and ultrawide wallpapers.
const MAX_SIDE: u32 = 16_384;
const MAX_DECODE_BYTES: u64 = 256 * 1024 * 1024;
/// Colors are read from a copy no larger than this on either side.
const SAMPLE_SIDE: u32 = 128;
const MAX_COLORS: usize = 128;
const WANTED: usize = 4;

/// Why an image gave no colors.
#[derive(Debug, Snafu)]
pub enum ImageSourceError {
    #[snafu(display("not a PNG, JPEG, WebP or BMP image"))]
    UnsupportedFormat,
    #[snafu(display("failed to decode the image"))]
    Decode { source: image::ImageError },
}

/// The colors of an encoded image that would make good theme sources, best first.
///
/// Empty when the image has none, being transparent or near gray. Colors are
/// taken as sRGB and EXIF orientation is ignored. Decoding is CPU bound, so
/// async callers run this on a blocking thread.
///
/// # Errors
///
/// Fails on a format other than PNG, JPEG, WebP or BMP, on a damaged image and
/// on one over 16384 pixels on a side or too large to decode in 256 MiB.
pub fn source_colors_from_image(bytes: &[u8]) -> Result<Vec<Argb>, ImageSourceError> {
    // Listed here rather than left to `image`'s features, which another crate in
    // the same build can widen.
    let format = image::guess_format(bytes)
        .ok()
        .filter(|format| {
            matches!(
                format,
                ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP | ImageFormat::Bmp
            )
        })
        .context(UnsupportedFormatSnafu)?;

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    reader.limits(limits);
    let mut image = reader.decode().context(DecodeSnafu)?;
    if image.width() > SAMPLE_SIDE || image.height() > SAMPLE_SIDE {
        image = image.thumbnail(SAMPLE_SIDE, SAMPLE_SIDE);
    }

    let pixels: Vec<Argb> = image
        .into_rgba8()
        .pixels()
        .filter(|pixel| pixel[3] == 0xff)
        .map(|pixel| Argb::from_rgb(pixel[0], pixel[1], pixel[2]))
        .collect();
    Ok(score::score(
        &quantize::celebi(&pixels, MAX_COLORS),
        score::ScoreOptions {
            desired: WANTED,
            fallback: None,
            filter: true,
        },
    ))
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
    use nyanpasu_color::Argb;

    use super::{ImageSourceError, source_colors_from_image};

    const RED: Rgba<u8> = Rgba([200, 30, 40, 255]);
    const BLUE: Rgba<u8> = Rgba([30, 60, 200, 255]);

    fn encode(image: RgbaImage, format: ImageFormat) -> Vec<u8> {
        let image = DynamicImage::ImageRgba8(image);
        // JPEG has no alpha channel.
        let image = match format {
            ImageFormat::Jpeg => DynamicImage::ImageRgb8(image.into_rgb8()),
            _ => image,
        };
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, format).expect("encode");
        bytes.into_inner()
    }

    fn solid(width: u32, height: u32, color: Rgba<u8>) -> RgbaImage {
        RgbaImage::from_pixel(width, height, color)
    }

    #[test]
    fn reads_every_accepted_format() {
        for format in [ImageFormat::Png, ImageFormat::WebP, ImageFormat::Bmp] {
            let colors = source_colors_from_image(&encode(solid(8, 8, RED), format));
            assert_eq!(
                colors.expect("colors"),
                [Argb::from_rgb(200, 30, 40)],
                "{format:?}"
            );
        }

        // JPEG is lossy, so only the dominance of red is certain.
        let colors =
            source_colors_from_image(&encode(solid(8, 8, RED), ImageFormat::Jpeg)).expect("colors");
        assert_eq!(colors.len(), 1);
        assert!(colors[0].red() > 180 && colors[0].green() < 60);
    }

    #[test]
    fn finds_both_colors_of_a_large_image() {
        let mut image = solid(600, 400, RED);
        for (x, _, pixel) in image.enumerate_pixels_mut() {
            if x >= 300 {
                *pixel = BLUE;
            }
        }

        let colors = source_colors_from_image(&encode(image, ImageFormat::Png)).expect("colors");
        assert!(colors.contains(&Argb::from_rgb(200, 30, 40)), "{colors:?}");
        assert!(colors.contains(&Argb::from_rgb(30, 60, 200)), "{colors:?}");
    }

    #[test]
    fn gives_nothing_for_an_image_without_usable_color() {
        for color in [Rgba([200, 30, 40, 0]), Rgba([128, 128, 128, 255])] {
            let colors = source_colors_from_image(&encode(solid(8, 8, color), ImageFormat::Png));
            assert_eq!(colors.expect("colors"), [], "{color:?}");
        }
    }

    #[test]
    fn refuses_other_formats_and_damaged_or_oversized_images() {
        for bytes in [&b"GIF89a\x01\x00\x01\x00"[..], &b"not an image"[..]] {
            assert!(matches!(
                source_colors_from_image(bytes),
                Err(ImageSourceError::UnsupportedFormat)
            ));
        }

        let mut truncated = encode(solid(8, 8, RED), ImageFormat::Png);
        truncated.truncate(20);
        let oversized = encode(solid(16_385, 1, RED), ImageFormat::Png);
        for bytes in [truncated, oversized] {
            assert!(matches!(
                source_colors_from_image(&bytes),
                Err(ImageSourceError::Decode { .. })
            ));
        }
    }
}
