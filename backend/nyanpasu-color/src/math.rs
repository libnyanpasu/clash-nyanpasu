//! Arithmetic with the semantics of the upstream JavaScript.

/// `Math.round`: halves go toward positive infinity, where [`f64::round`] takes
/// them away from zero.
pub(crate) fn round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// -1, 0 or 1; unlike [`f64::signum`], zero maps to zero.
pub(crate) fn signum(value: f64) -> f64 {
    if value < 0.0 {
        -1.0
    } else if value == 0.0 {
        0.0
    } else {
        1.0
    }
}

pub(crate) fn lerp(start: f64, stop: f64, amount: f64) -> f64 {
    (1.0 - amount) * start + amount * stop
}

/// `clampDouble`: unlike [`f64::clamp`], it accepts `min > max`, which the
/// tone delta constraints can produce.
pub(crate) fn clamp(min: f64, max: f64, value: f64) -> f64 {
    if value < min {
        min
    } else if value > max {
        max
    } else {
        value
    }
}

/// Wraps an angle into `0..=360`. A tiny negative input gives exactly 360.
pub(crate) fn sanitize_degrees(degrees: f64) -> f64 {
    let degrees = degrees % 360.0;
    if degrees < 0.0 {
        degrees + 360.0
    } else {
        degrees
    }
}

/// The shorter way around the circle between two angles.
pub(crate) fn difference_degrees(a: f64, b: f64) -> f64 {
    180.0 - ((a - b).abs() - 180.0).abs()
}

pub(crate) fn matrix_multiply(row: [f64; 3], matrix: &[[f64; 3]; 3]) -> [f64; 3] {
    matrix.map(|m| row[0] * m[0] + row[1] * m[1] + row[2] * m[2])
}
