//! Conversions between sRGB, linear RGB, XYZ and L*a*b*.

use crate::{Argb, math};

const SRGB_TO_XYZ: [[f64; 3]; 3] = [
    [0.41233895, 0.35762064, 0.18051042],
    [0.2126, 0.7152, 0.0722],
    [0.01932141, 0.11916382, 0.95034478],
];

const XYZ_TO_SRGB: [[f64; 3]; 3] = [
    [
        3.2413774792388685,
        -1.5376652402851851,
        -0.49885366846268053,
    ],
    [-0.9691452513005321, 1.8758853451067872, 0.04156585616912061],
    [
        0.05562093689691305,
        -0.20395524564742123,
        1.0571799111220335,
    ],
];

pub(crate) const WHITE_POINT_D65: [f64; 3] = [95.047, 100.0, 108.883];

/// The linear value, in `0..=100`, of an sRGB channel.
pub(crate) fn linearized(channel: u8) -> f64 {
    let normalized = f64::from(channel) / 255.0;
    if normalized <= 0.040449936 {
        normalized / 12.92 * 100.0
    } else {
        libm::pow((normalized + 0.055) / 1.055, 2.4) * 100.0
    }
}

/// The sRGB channel of a linear value in `0..=100`, clamped to the gamut.
pub(crate) fn delinearized(component: f64) -> u8 {
    let normalized = component / 100.0;
    let delinearized = if normalized <= 0.0031308 {
        normalized * 12.92
    } else {
        1.055 * libm::pow(normalized, 1.0 / 2.4) - 0.055
    };
    // The cast saturates, which is upstream's clamp to 0..=255.
    math::round(delinearized * 255.0) as u8
}

pub(crate) fn argb_from_linrgb(linrgb: [f64; 3]) -> Argb {
    let [r, g, b] = linrgb.map(delinearized);
    Argb::from_rgb(r, g, b)
}

fn linrgb_from_argb(argb: Argb) -> [f64; 3] {
    [argb.red(), argb.green(), argb.blue()].map(linearized)
}

pub(crate) fn xyz_from_argb(argb: Argb) -> [f64; 3] {
    math::matrix_multiply(linrgb_from_argb(argb), &SRGB_TO_XYZ)
}

fn lab_f(t: f64) -> f64 {
    let e = 216.0 / 24389.0;
    let kappa = 24389.0 / 27.0;
    if t > e {
        libm::pow(t, 1.0 / 3.0)
    } else {
        (kappa * t + 16.0) / 116.0
    }
}

fn lab_inverse_f(ft: f64) -> f64 {
    let e = 216.0 / 24389.0;
    let kappa = 24389.0 / 27.0;
    let ft3 = ft * ft * ft;
    if ft3 > e {
        ft3
    } else {
        (116.0 * ft - 16.0) / kappa
    }
}

/// The CIE Y, in `0..=100`, of an L* tone.
pub(crate) fn y_from_lstar(lstar: f64) -> f64 {
    100.0 * lab_inverse_f((lstar + 16.0) / 116.0)
}

pub(crate) fn lstar_from_y(y: f64) -> f64 {
    lab_f(y / 100.0) * 116.0 - 16.0
}

/// The gray with this L* tone.
pub(crate) fn argb_from_lstar(lstar: f64) -> Argb {
    let component = delinearized(y_from_lstar(lstar));
    Argb::from_rgb(component, component, component)
}

pub(crate) fn lstar_from_argb(argb: Argb) -> f64 {
    let y = xyz_from_argb(argb)[1];
    116.0 * lab_f(y / 100.0) - 16.0
}

pub(crate) fn lab_from_argb(argb: Argb) -> [f64; 3] {
    let xyz = xyz_from_argb(argb);
    let [fx, fy, fz] = [0, 1, 2].map(|axis| lab_f(xyz[axis] / WHITE_POINT_D65[axis]));
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

pub(crate) fn argb_from_lab([l, a, b]: [f64; 3]) -> Argb {
    let fy = (l + 16.0) / 116.0;
    let f = [a / 500.0 + fy, fy, fy - b / 200.0];
    let xyz = [0, 1, 2].map(|axis| lab_inverse_f(f[axis]) * WHITE_POINT_D65[axis]);
    argb_from_linrgb(math::matrix_multiply(xyz, &XYZ_TO_SRGB))
}
