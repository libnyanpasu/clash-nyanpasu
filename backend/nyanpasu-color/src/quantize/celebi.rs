use super::{wsmeans, wu};
use crate::Argb;

/// The main colors of `pixels`, at most `max_colors`, each with the number of
/// pixels that fell to it.
///
/// Pixels that are not opaque do not seed the clusters but are still counted, so
/// callers that want them ignored filter them out first.
#[must_use]
pub fn celebi(pixels: &[Argb], max_colors: usize) -> Vec<(Argb, u32)> {
    if max_colors == 0 {
        return Vec::new();
    }
    wsmeans::cluster(pixels, &wu::quantize(pixels, max_colors), max_colors)
}
