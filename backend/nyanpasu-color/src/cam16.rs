//! The CAM16 color appearance model, reduced to what HCT reads from it.

use std::f64::consts::PI;

use crate::{Argb, color_space, math, viewing_conditions::DEFAULT as VC};

/// The CAM16 hue (degrees) and chroma of a color.
pub(crate) fn hue_and_chroma(argb: Argb) -> (f64, f64) {
    let [x, y, z] = color_space::xyz_from_argb(argb);

    let r_c = 0.401288 * x + 0.650173 * y - 0.051461 * z;
    let g_c = -0.250268 * x + 1.204414 * y + 0.045854 * z;
    let b_c = -0.002079 * x + 0.048952 * y + 0.953127 * z;

    let [r_a, g_a, b_a] = [(r_c, 0), (g_c, 1), (b_c, 2)].map(|(component, axis)| {
        let discounted = VC.rgb_d[axis] * component;
        let adapted = libm::pow((VC.fl * discounted.abs()) / 100.0, 0.42);
        (math::signum(discounted) * 400.0 * adapted) / (adapted + 27.13)
    });

    let a = (11.0 * r_a + -12.0 * g_a + b_a) / 11.0;
    let b = (r_a + g_a - 2.0 * b_a) / 9.0;
    let u = (20.0 * r_a + 20.0 * g_a + 21.0 * b_a) / 20.0;
    let p2 = (40.0 * r_a + 20.0 * g_a + b_a) / 20.0;

    let hue = math::sanitize_degrees((libm::atan2(b, a) * 180.0) / PI);
    let ac = p2 * VC.nbb;
    let j = 100.0 * libm::pow(ac / VC.aw, VC.c * VC.z);

    let hue_prime = if hue < 20.14 { hue + 360.0 } else { hue };
    let e_hue = 0.25 * (libm::cos((hue_prime * PI) / 180.0 + 2.0) + 3.8);
    let p1 = (50000.0 / 13.0) * e_hue * VC.nc * VC.ncb;
    let t = (p1 * (a * a + b * b).sqrt()) / (u + 0.305);
    let alpha = libm::pow(t, 0.9) * libm::pow(1.64 - libm::pow(0.29, VC.n), 0.73);

    (hue, alpha * (j / 100.0).sqrt())
}
