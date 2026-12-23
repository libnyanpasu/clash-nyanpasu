//! Reduces an image's pixels to its main colors: Celebi's method, which seeds
//! weighted square-means clustering with Wu's quantizer.

mod celebi;
mod random;
mod wsmeans;
mod wu;

pub use celebi::celebi;
