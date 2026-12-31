// `nyanpasu_macro::OwnedFields` names its traits by this crate's path.
extern crate self as nyanpasu_config;

pub mod application;
pub mod clash;
pub mod machine;
pub mod profile;
pub mod runtime;
pub mod script_storage;
pub mod script_transform;
pub mod state;
pub mod sync;

pub mod redact;
pub mod request;
