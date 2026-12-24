//! The download speed of the last minute as a curve.

use std::{collections::VecDeque, fmt::Write as _};

/// How many samples the curve shows. The application sends one a second.
const SAMPLES: usize = 60;
/// The speed that fills the curve's height unless a faster sample is in it. An
/// idle connection's few bytes stay a flat line.
const FLOOR: u64 = 64_000;
/// Keeps the line's stroke inside the area.
const MARGIN: f32 = 1.0;

/// The latest download speeds, oldest first.
pub(crate) struct History(VecDeque<u64>);

/// SVG path commands of the line and of the area below it.
pub(crate) struct CurvePaths {
    pub line: String,
    pub area: String,
}

impl Default for History {
    fn default() -> Self {
        Self(VecDeque::from([0; SAMPLES]))
    }
}

impl History {
    pub(crate) fn push(&mut self, speed: u64) {
        self.0.pop_front();
        self.0.push_back(speed);
    }

    /// The curve in an area of `width` × `height`.
    pub(crate) fn paths(&self, width: f32, height: f32) -> CurvePaths {
        let peak = self.0.iter().copied().max().unwrap_or(0).max(FLOOR) as f32;
        let points = self.0.iter().enumerate().map(|(index, &speed)| {
            let x = width * index as f32 / (SAMPLES - 1) as f32;
            let y = height - MARGIN - speed as f32 / peak * (height - 2.0 * MARGIN);
            (x, y)
        });
        let mut line = String::new();
        let mut previous: Option<(f32, f32)> = None;
        for (x, y) in points {
            // Level tangents at every sample: smooth, and never beyond the
            // samples' own range.
            let written = match previous {
                None => write!(line, "M{x:.2} {y:.2}"),
                Some((from_x, from_y)) => {
                    let middle = (from_x + x) / 2.0;
                    write!(
                        line,
                        "C{middle:.2} {from_y:.2} {middle:.2} {y:.2} {x:.2} {y:.2}"
                    )
                }
            };
            written.expect("writing to a string does not fail");
            previous = Some((x, y));
        }
        let area = format!("{line}L{width:.2} {height:.2}L0 {height:.2}Z");
        CurvePaths { line, area }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The end points of the segments.
    fn points(line: &str) -> Vec<(f32, f32)> {
        line.split(['M', 'C'])
            .skip(1)
            .map(|segment| {
                let numbers: Vec<f32> = segment.split(' ').map(|n| n.parse().unwrap()).collect();
                let [.., x, y] = numbers[..] else {
                    panic!("{segment}")
                };
                (x, y)
            })
            .collect()
    }

    #[test]
    fn the_newest_sample_is_at_the_right_edge_and_the_fastest_on_top() {
        let mut history = History::default();
        history.push(2_000_000);
        history.push(1_000_000);
        let points = points(&history.paths(118.0, 28.0).line);
        assert_eq!(points.len(), SAMPLES);
        assert_eq!(points[SAMPLES - 1], (118.0, 14.0));
        assert_eq!(points[SAMPLES - 2], (116.0, 1.0));
        assert_eq!(points[0], (0.0, 27.0));
    }

    #[test]
    fn idle_noise_stays_flat() {
        let mut history = History::default();
        history.push(500);
        let points = points(&history.paths(118.0, 28.0).line);
        assert!(points.iter().all(|(_, y)| *y > 26.5), "{points:?}");
    }

    #[test]
    fn old_samples_leave_the_curve() {
        let mut history = History::default();
        history.push(u64::MAX);
        for _ in 0..SAMPLES {
            history.push(0);
        }
        let points = points(&history.paths(118.0, 28.0).line);
        assert!(points.iter().all(|(_, y)| *y == 27.0));
    }
}
