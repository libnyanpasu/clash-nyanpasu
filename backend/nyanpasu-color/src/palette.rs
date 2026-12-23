use crate::{Argb, Hct, hct, math};

/// One hue and chroma across every tone.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TonalPalette {
    hue: f64,
    chroma: f64,
}

impl TonalPalette {
    /// A palette of one CAM16 hue (degrees) and chroma.
    #[must_use]
    pub const fn from_hue_chroma(hue: f64, chroma: f64) -> Self {
        Self { hue, chroma }
    }

    /// The palette `color` belongs to.
    #[must_use]
    pub fn from_hct(color: Hct) -> Self {
        Self::from_hue_chroma(color.hue(), color.chroma())
    }

    /// The hue in degrees.
    #[must_use]
    pub fn hue(&self) -> f64 {
        self.hue
    }

    /// The chroma asked for; a tone may not reach it.
    #[must_use]
    pub fn chroma(&self) -> f64 {
        self.chroma
    }

    /// The color of this palette at `tone`.
    ///
    /// A yellow palette takes tone 99 as the average of tones 98 and 100.
    #[must_use]
    pub fn tone(&self, tone: f64) -> Argb {
        if tone == 99.0 && hct::is_yellow(self.hue) {
            return average(self.tone(98.0), self.tone(100.0));
        }
        Hct::new(self.hue, self.chroma, tone).argb()
    }
}

fn average(a: Argb, b: Argb) -> Argb {
    let channel = |a: u8, b: u8| math::round((f64::from(a) + f64::from(b)) / 2.0) as u8;
    Argb::from_rgb(
        channel(a.red(), b.red()),
        channel(a.green(), b.green()),
        channel(a.blue(), b.blue()),
    )
}
