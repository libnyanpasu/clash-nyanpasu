//! A port of Material Color Utilities 0.4.0: the HCT color space, tonal
//! palettes and dynamic color schemes.
//!
//! Every function here is pure and gives the same bytes on every platform. The
//! vectors under `tests/fixtures/` are written by the upstream package (see
//! `frontend/theme/tests/color-vectors.test.ts`), so a change that "tidies" the
//! arithmetic away from upstream fails them.

mod argb;
pub mod blend;
mod cam16;
mod color_space;
pub mod contrast;
mod hct;
mod math;
mod palette;
mod viewing_conditions;

pub use argb::Argb;
pub use hct::Hct;
pub use palette::TonalPalette;
