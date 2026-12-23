//! Finds the sRGB color with a given CAM16 hue, chroma and L* tone.

use std::f64::consts::PI;

use super::tables::{
    CRITICAL_PLANES, LINRGB_FROM_SCALED_DISCOUNT, SCALED_DISCOUNT_FROM_LINRGB, Y_FROM_LINRGB,
};
use crate::{Argb, color_space, math, viewing_conditions::DEFAULT as VC};

pub(super) fn solve(hue_degrees: f64, chroma: f64, lstar: f64) -> Argb {
    if chroma < 0.0001 || !(0.0001..=99.9999).contains(&lstar) {
        return color_space::argb_from_lstar(lstar);
    }
    let hue_radians = math::sanitize_degrees(hue_degrees) / 180.0 * PI;
    let y = color_space::y_from_lstar(lstar);
    find_result_by_j(hue_radians, chroma, y)
        .unwrap_or_else(|| color_space::argb_from_linrgb(bisect_to_limit(y, hue_radians)))
}

fn sanitize_radians(angle: f64) -> f64 {
    (angle + PI * 8.0) % (PI * 2.0)
}

fn true_delinearized(component: f64) -> f64 {
    let normalized = component / 100.0;
    let delinearized = if normalized <= 0.0031308 {
        normalized * 12.92
    } else {
        1.055 * libm::pow(normalized, 1.0 / 2.4) - 0.055
    };
    delinearized * 255.0
}

fn chromatic_adaptation(component: f64) -> f64 {
    let adapted = libm::pow(component.abs(), 0.42);
    math::signum(component) * 400.0 * adapted / (adapted + 27.13)
}

fn inverse_chromatic_adaptation(adapted: f64) -> f64 {
    let magnitude = adapted.abs();
    let base = f64::max(0.0, 27.13 * magnitude / (400.0 - magnitude));
    math::signum(adapted) * libm::pow(base, 1.0 / 0.42)
}

fn hue_of(linrgb: [f64; 3]) -> f64 {
    let [r_a, g_a, b_a] =
        math::matrix_multiply(linrgb, &SCALED_DISCOUNT_FROM_LINRGB).map(chromatic_adaptation);
    let a = (11.0 * r_a + -12.0 * g_a + b_a) / 11.0;
    let b = (r_a + g_a - 2.0 * b_a) / 9.0;
    libm::atan2(b, a)
}

fn are_in_cyclic_order(a: f64, b: f64, c: f64) -> bool {
    sanitize_radians(b - a) < sanitize_radians(c - a)
}

fn set_coordinate(source: [f64; 3], coordinate: f64, target: [f64; 3], axis: usize) -> [f64; 3] {
    let t = (coordinate - source[axis]) / (target[axis] - source[axis]);
    [0, 1, 2].map(|i| source[i] + (target[i] - source[i]) * t)
}

/// The `n`th of the twelve points where the plane of luminance `y` can cross an
/// edge of the RGB cube, or `None` when it does not.
fn nth_vertex(y: f64, n: usize) -> Option<[f64; 3]> {
    let [k_r, k_g, k_b] = Y_FROM_LINRGB;
    let coord_a = if n % 4 <= 1 { 0.0 } else { 100.0 };
    let coord_b = if n % 2 == 0 { 0.0 } else { 100.0 };
    let (vertex, free) = if n < 4 {
        let (g, b) = (coord_a, coord_b);
        let r = (y - g * k_g - b * k_b) / k_r;
        ([r, g, b], r)
    } else if n < 8 {
        let (b, r) = (coord_a, coord_b);
        let g = (y - r * k_r - b * k_b) / k_g;
        ([r, g, b], g)
    } else {
        let (r, g) = (coord_a, coord_b);
        let b = (y - r * k_r - g * k_g) / k_b;
        ([r, g, b], b)
    };
    (0.0..=100.0).contains(&free).then_some(vertex)
}

/// The edge of the luminance polygon that the target hue falls on.
fn bisect_to_segment(y: f64, target_hue: f64) -> [[f64; 3]; 2] {
    let mut left = [-1.0; 3];
    let mut right = left;
    let mut left_hue = 0.0;
    let mut right_hue = 0.0;
    let mut initialized = false;
    let mut uncut = true;
    for mid in (0..12).filter_map(|n| nth_vertex(y, n)) {
        let mid_hue = hue_of(mid);
        if !initialized {
            left = mid;
            right = mid;
            left_hue = mid_hue;
            right_hue = mid_hue;
            initialized = true;
            continue;
        }
        if uncut || are_in_cyclic_order(left_hue, mid_hue, right_hue) {
            uncut = false;
            if are_in_cyclic_order(left_hue, target_hue, mid_hue) {
                right = mid;
                right_hue = mid_hue;
            } else {
                left = mid;
                left_hue = mid_hue;
            }
        }
    }
    [left, right]
}

fn plane_below(value: f64) -> i32 {
    (value - 0.5).floor() as i32
}

fn plane_above(value: f64) -> i32 {
    (value - 0.5).ceil() as i32
}

fn bisect_to_limit(y: f64, target_hue: f64) -> [f64; 3] {
    let [mut left, mut right] = bisect_to_segment(y, target_hue);
    let mut left_hue = hue_of(left);
    for axis in 0..3 {
        if left[axis] == right[axis] {
            continue;
        }
        let (mut l_plane, mut r_plane) = if left[axis] < right[axis] {
            (
                plane_below(true_delinearized(left[axis])),
                plane_above(true_delinearized(right[axis])),
            )
        } else {
            (
                plane_above(true_delinearized(left[axis])),
                plane_below(true_delinearized(right[axis])),
            )
        };
        for _ in 0..8 {
            if (r_plane - l_plane).abs() <= 1 {
                break;
            }
            let m_plane = (l_plane + r_plane).div_euclid(2);
            let coordinate = CRITICAL_PLANES[m_plane as usize];
            let mid = set_coordinate(left, coordinate, right, axis);
            let mid_hue = hue_of(mid);
            if are_in_cyclic_order(left_hue, target_hue, mid_hue) {
                right = mid;
                r_plane = m_plane;
            } else {
                left = mid;
                left_hue = mid_hue;
                l_plane = m_plane;
            }
        }
    }
    [0, 1, 2].map(|i| (left[i] + right[i]) / 2.0)
}

/// Newton's method on the CAM16 lightness. `None` when the chroma is outside the
/// gamut, leaving the bisection to find the closest color.
fn find_result_by_j(hue_radians: f64, chroma: f64, y: f64) -> Option<Argb> {
    let mut j = y.sqrt() * 11.0;
    let t_inner_coeff = 1.0 / libm::pow(1.64 - libm::pow(0.29, VC.n), 0.73);
    let e_hue = 0.25 * (libm::cos(hue_radians + 2.0) + 3.8);
    let p1 = e_hue * (50000.0 / 13.0) * VC.nc * VC.ncb;
    let h_sin = libm::sin(hue_radians);
    let h_cos = libm::cos(hue_radians);
    for round in 0..5 {
        let j_normalized = j / 100.0;
        let alpha = if chroma == 0.0 || j == 0.0 {
            0.0
        } else {
            chroma / j_normalized.sqrt()
        };
        let t = libm::pow(alpha * t_inner_coeff, 1.0 / 0.9);
        let ac = VC.aw * libm::pow(j_normalized, 1.0 / VC.c / VC.z);
        let p2 = ac / VC.nbb;
        let gamma = 23.0 * (p2 + 0.305) * t / (23.0 * p1 + 11.0 * t * h_cos + 108.0 * t * h_sin);
        let a = gamma * h_cos;
        let b = gamma * h_sin;
        let scaled = [
            (460.0 * p2 + 451.0 * a + 288.0 * b) / 1403.0,
            (460.0 * p2 - 891.0 * a - 261.0 * b) / 1403.0,
            (460.0 * p2 - 220.0 * a - 6300.0 * b) / 1403.0,
        ]
        .map(inverse_chromatic_adaptation);
        let linrgb = math::matrix_multiply(scaled, &LINRGB_FROM_SCALED_DISCOUNT);

        if linrgb.iter().any(|&component| component < 0.0) {
            return None;
        }
        let [k_r, k_g, k_b] = Y_FROM_LINRGB;
        let fnj = k_r * linrgb[0] + k_g * linrgb[1] + k_b * linrgb[2];
        if fnj <= 0.0 {
            return None;
        }
        if round == 4 || (fnj - y).abs() < 0.002 {
            if linrgb.iter().any(|&component| component > 100.01) {
                return None;
            }
            return Some(color_space::argb_from_linrgb(linrgb));
        }
        j -= (fnj - y) * j / (2.0 * fnj);
    }
    None
}
