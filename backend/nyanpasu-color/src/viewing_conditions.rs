//! The CAM16 viewing conditions, fixed to the sRGB-like defaults upstream uses.

pub(crate) struct ViewingConditions {
    pub n: f64,
    pub aw: f64,
    pub nbb: f64,
    pub ncb: f64,
    pub c: f64,
    pub nc: f64,
    pub rgb_d: [f64; 3],
    pub fl: f64,
    pub z: f64,
}

/// `ViewingConditions.make()` with its default arguments, as literals: the
/// solver reads it in its inner loop. A test recomputes it.
pub(crate) const DEFAULT: ViewingConditions = ViewingConditions {
    n: 0.18418651851244416,
    aw: 29.980997194447333,
    nbb: 1.0169191804458755,
    ncb: 1.0169191804458755,
    c: 0.69,
    nc: 1.0,
    rgb_d: [1.02117770275752, 0.9863077294280124, 0.9339605082802299],
    fl: 0.3884814537800353,
    z: 1.909169568483652,
};

#[cfg(test)]
mod tests {
    use std::f64::consts::PI;

    use super::DEFAULT;
    use crate::color_space;

    #[test]
    fn default_matches_the_upstream_formula() {
        let white = color_space::WHITE_POINT_D65;
        let adapting_luminance = (200.0 / PI) * color_space::y_from_lstar(50.0) / 100.0;
        let surround = 2.0;
        let r_w = white[0] * 0.401288 + white[1] * 0.650173 + white[2] * -0.051461;
        let g_w = white[0] * -0.250268 + white[1] * 1.204414 + white[2] * 0.045854;
        let b_w = white[0] * -0.002079 + white[1] * 0.048952 + white[2] * 0.953127;
        let f = 0.8 + surround / 10.0;
        let c = 0.59 + (0.69 - 0.59) * (f - 0.9) * 10.0;
        let d = f * (1.0 - (1.0 / 3.6) * libm::exp((-adapting_luminance - 42.0) / 92.0));
        let d = d.clamp(0.0, 1.0);
        let rgb_d = [r_w, g_w, b_w].map(|w| d * (100.0 / w) + 1.0 - d);
        let k = 1.0 / (5.0 * adapting_luminance + 1.0);
        let k4 = k * k * k * k;
        let k4f = 1.0 - k4;
        let fl = k4 * adapting_luminance + 0.1 * k4f * k4f * libm::cbrt(5.0 * adapting_luminance);
        let n = color_space::y_from_lstar(50.0) / white[1];
        let z = 1.48 + n.sqrt();
        let nbb = 0.725 / libm::pow(n, 0.2);
        let factors = [(rgb_d[0], r_w), (rgb_d[1], g_w), (rgb_d[2], b_w)]
            .map(|(d, w)| libm::pow((fl * d * w) / 100.0, 0.42));
        let rgb_a = factors.map(|factor| (400.0 * factor) / (factor + 27.13));
        let aw = (2.0 * rgb_a[0] + rgb_a[1] + 0.05 * rgb_a[2]) * nbb;

        let pairs = [
            (DEFAULT.n, n),
            (DEFAULT.aw, aw),
            (DEFAULT.nbb, nbb),
            (DEFAULT.ncb, nbb),
            (DEFAULT.c, c),
            (DEFAULT.nc, f),
            (DEFAULT.rgb_d[0], rgb_d[0]),
            (DEFAULT.rgb_d[1], rgb_d[1]),
            (DEFAULT.rgb_d[2], rgb_d[2]),
            (DEFAULT.fl, fl),
            (DEFAULT.z, z),
        ];
        for (literal, computed) in pairs {
            assert!(
                (literal - computed).abs() < 1e-12,
                "{literal} != {computed}"
            );
        }
    }
}
