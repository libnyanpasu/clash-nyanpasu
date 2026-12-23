//! HCT: CAM16 hue and chroma with L* tone.

mod solver;
mod tables;
mod value;

pub use value::Hct;
pub(crate) use value::is_yellow;
