//! Ranks quantized colors by how well each would seed a theme.

use crate::{Argb, Hct, math};

const TARGET_CHROMA: f64 = 48.0;
const PROPORTION_WEIGHT: f64 = 0.7;
const CHROMA_ABOVE_WEIGHT: f64 = 0.3;
const CHROMA_BELOW_WEIGHT: f64 = 0.1;
const CUTOFF_CHROMA: f64 = 5.0;
const CUTOFF_PROPORTION: f64 = 0.01;

/// What [`score`] returns.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScoreOptions {
    /// How many colors to aim for.
    pub desired: usize,
    /// The color to return when none qualifies.
    pub fallback: Option<Argb>,
    /// Whether to drop near-grays and colors that are barely present.
    pub filter: bool,
}

impl Default for ScoreOptions {
    /// Upstream's defaults, with Google Blue as the fallback.
    fn default() -> Self {
        Self {
            desired: 4,
            fallback: Some(Argb(0xff42_85f4)),
            filter: true,
        }
    }
}

/// The colors best suited to seed a theme, best first and of distinct hues.
#[must_use]
pub fn score(colors: &[(Argb, u32)], options: ScoreOptions) -> Vec<Argb> {
    let colors: Vec<(Hct, u32)> = colors
        .iter()
        .map(|&(color, population)| (Hct::from_argb(color), population))
        .collect();

    let mut hue_population = [0.0; 360];
    let mut total = 0.0;
    for (color, population) in &colors {
        // A hue of exactly 360 counts toward the total only.
        if let Some(slot) = hue_population.get_mut(color.hue().floor() as usize) {
            *slot += f64::from(*population);
        }
        total += f64::from(*population);
    }

    // How present each hue is, counting its neighbors.
    let mut proportions = [0.0; 360];
    if total > 0.0 {
        for (hue, population) in hue_population.iter().enumerate() {
            let proportion = population / total;
            for neighbor in hue + 346..hue + 376 {
                proportions[neighbor % 360] += proportion;
            }
        }
    }

    let mut scored: Vec<(Hct, f64)> = colors
        .into_iter()
        .filter_map(|(color, _)| {
            let proportion = proportions[math::round(color.hue()) as usize % 360];
            if options.filter && (color.chroma() < CUTOFF_CHROMA || proportion <= CUTOFF_PROPORTION)
            {
                return None;
            }
            let chroma_weight = if color.chroma() < TARGET_CHROMA {
                CHROMA_BELOW_WEIGHT
            } else {
                CHROMA_ABOVE_WEIGHT
            };
            let score = proportion * 100.0 * PROPORTION_WEIGHT
                + (color.chroma() - TARGET_CHROMA) * chroma_weight;
            Some((color, score))
        })
        .collect();
    // Stable, so equal scores keep the input order.
    scored.sort_by(|a, b| b.1.total_cmp(&a.1));

    // Ask for hues as far apart as still give enough colors.
    let mut chosen: Vec<Hct> = Vec::new();
    for apart in (15..=90).rev() {
        chosen.clear();
        for &(color, _) in &scored {
            let distinct = chosen.iter().all(|other| {
                math::difference_degrees(color.hue(), other.hue()) >= f64::from(apart)
            });
            if distinct {
                chosen.push(color);
            }
            if chosen.len() >= options.desired {
                break;
            }
        }
        if chosen.len() >= options.desired {
            break;
        }
    }

    if chosen.is_empty() {
        options.fallback.into_iter().collect()
    } else {
        chosen.iter().map(Hct::argb).collect()
    }
}
