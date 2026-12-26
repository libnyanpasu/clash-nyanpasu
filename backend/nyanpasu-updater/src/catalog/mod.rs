//! Verified resource manifests shared by the application and build host.

mod archive;
mod cache;
mod http;
#[cfg(feature = "prepare-cli")]
mod legacy;
mod plan;
mod selection;
#[cfg(test)]
mod tests;
mod trust;

pub use cache::{CoreCatalog, SignedCatalog};
pub use http::TransferError;
#[cfg(feature = "prepare-cli")]
pub use legacy::LegacyManifest;
pub use plan::{ArtifactPlan, PlanError};
pub use selection::{Geodata, SlotUnavailable};
pub use trust::{CatalogError, verify_manifest};
mod view;
pub use view::CoreVariantInfo;
