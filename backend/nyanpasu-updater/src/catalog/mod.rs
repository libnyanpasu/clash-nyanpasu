//! Verified resource manifests shared by the application and build host.

mod trust;

pub use trust::{CatalogError, verify_manifest};
