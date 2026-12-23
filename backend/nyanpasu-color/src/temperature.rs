//! Warm and cool colors around one input, for the content and fidelity variants.

use std::f64::consts::PI;

use crate::{Argb, Hct, color_space, math};

#[derive(Clone, Copy)]
struct Sample {
    color: Hct,
    temperature: f64,
}

impl Sample {
    fn new(color: Hct) -> Self {
        Self {
            color,
            temperature: temperature_of(color.argb()),
        }
    }
}

/// The input's chroma and tone around the whole hue wheel.
pub(crate) struct TemperatureCache {
    input: Sample,
    /// One sample per whole hue, `0..=360`.
    by_hue: Vec<Sample>,
    coldest: Sample,
    warmest: Sample,
}

impl TemperatureCache {
    pub(crate) fn new(input: Hct) -> Self {
        let by_hue: Vec<Sample> = (0..=360)
            .map(|hue| Sample::new(Hct::new(f64::from(hue), input.chroma(), input.tone())))
            .collect();
        let input = Sample::new(input);
        // Upstream takes the ends of a stable sort: `min_by` keeps the first of
        // equal values and `max_by` the last.
        let coldest = by_hue
            .iter()
            .chain([&input])
            .copied()
            .min_by(|a, b| a.temperature.total_cmp(&b.temperature))
            .unwrap_or(input);
        let warmest = by_hue
            .iter()
            .chain([&input])
            .copied()
            .max_by(|a, b| a.temperature.total_cmp(&b.temperature))
            .unwrap_or(input);
        Self {
            input,
            by_hue,
            coldest,
            warmest,
        }
    }

    /// The color as warm as the input is cool.
    pub(crate) fn complement(&self) -> Hct {
        let coldest_hue = self.coldest.color.hue();
        let warmest_hue = self.warmest.color.hue();
        let range = self.warmest.temperature - self.coldest.temperature;
        let (start, end) = if is_between(self.input.color.hue(), coldest_hue, warmest_hue) {
            (warmest_hue, coldest_hue)
        } else {
            (coldest_hue, warmest_hue)
        };
        let desired = 1.0 - self.relative_temperature(self.input);
        let mut smallest_error = 1000.0;
        let mut answer = self.at(self.input.color.hue()).color;
        for addend in 0..=360 {
            let hue = math::sanitize_degrees(start + f64::from(addend));
            if !is_between(hue, start, end) {
                continue;
            }
            let candidate = self.at(hue);
            let relative = (candidate.temperature - self.coldest.temperature) / range;
            let error = (desired - relative).abs();
            if error < smallest_error {
                smallest_error = error;
                answer = candidate.color;
            }
        }
        answer
    }

    /// The neighbor one step warmer-or-cooler than the input, when the wheel is
    /// cut into `divisions` steps of equal temperature change. This is
    /// `analogous(3, divisions)[2]` upstream.
    pub(crate) fn next_analogous(&self, divisions: u32) -> Hct {
        let start_hue = math::round(self.input.color.hue()) as usize;
        let start = self.relative_temperature(self.by_hue[start_hue]);

        let mut last = start;
        let mut total = 0.0;
        for offset in 0..360 {
            let next = self.relative_temperature(self.by_hue[(start_hue + offset) % 360]);
            total += (next - last).abs();
            last = next;
        }
        let step = total / f64::from(divisions);

        let mut last = start;
        let mut travelled = 0.0;
        let mut answer = self.by_hue[start_hue];
        for offset in 1..=360 {
            answer = self.by_hue[(start_hue + offset) % 360];
            let next = self.relative_temperature(answer);
            travelled += (next - last).abs();
            last = next;
            if travelled >= step {
                break;
            }
        }
        answer.color
    }

    fn at(&self, hue: f64) -> Sample {
        self.by_hue[math::round(hue) as usize]
    }

    fn relative_temperature(&self, sample: Sample) -> f64 {
        let range = self.warmest.temperature - self.coldest.temperature;
        if range == 0.0 {
            0.5
        } else {
            (sample.temperature - self.coldest.temperature) / range
        }
    }
}

fn is_between(angle: f64, a: f64, b: f64) -> bool {
    if a < b {
        a <= angle && angle <= b
    } else {
        a <= angle || angle <= b
    }
}

/// Ou, Woodcock and Wright's warm-cool factor.
fn temperature_of(argb: Argb) -> f64 {
    let [_, a, b] = color_space::lab_from_argb(argb);
    let hue = math::sanitize_degrees(libm::atan2(b, a) * 180.0 / PI);
    let chroma = (a * a + b * b).sqrt();
    -0.5 + 0.02
        * libm::pow(chroma, 1.07)
        * libm::cos(math::sanitize_degrees(hue - 50.0) * PI / 180.0)
}
