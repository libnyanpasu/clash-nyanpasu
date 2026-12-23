/// Mulberry32, restarted for every quantization so that one image always gives
/// the same colors. Upstream uses `Math.random`.
pub(super) struct Random(u32);

impl Random {
    pub(super) fn new() -> Self {
        Self(0x42688)
    }

    /// The next value in `0.0..1.0`.
    pub(super) fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}
