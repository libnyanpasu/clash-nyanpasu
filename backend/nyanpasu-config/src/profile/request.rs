//! Inputs for creating a profile in its owning profiles document.

use super::{FolderId, ProfileDefinition, ProfileMetadata};

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct NewProfileRequest {
    pub metadata: ProfileMetadata,
    /// Add rewrites the materialized path to `{uid}.{ext}`.
    pub definition: ProfileDefinition,
    /// Folder the new Config profile joins in the same commit.
    #[serde(default)]
    pub folder: Option<FolderId>,
}

/// The external binding visible when the user confirmed the action.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct BindingReview {
    pub uid: super::ProfileId,
    pub revision: u64,
    pub binding: super::LocalBinding,
}
