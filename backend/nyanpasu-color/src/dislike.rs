use crate::{Hct, math};

/// Lightens a dark yellow-green, which people find unpleasant.
pub(crate) fn fix_if_disliked(color: Hct) -> Hct {
    let disliked = (90.0..=111.0).contains(&math::round(color.hue()))
        && math::round(color.chroma()) > 16.0
        && math::round(color.tone()) < 65.0;
    if disliked {
        Hct::new(color.hue(), color.chroma(), 70.0)
    } else {
        color
    }
}
