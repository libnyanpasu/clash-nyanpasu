//! Persistent State and only if recover while startup, not notify other module while state changed, just save to disk
//!

pub mod window;

use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::{BTreeMap, BTreeSet};
use struct_patch::Patch;

use crate::application::{NavigationSection, ReleaseChannel, UpdateSource};

/// A reason to recheck the recorded channel, never a usable release or package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct AppUpdateOfferHint {
    pub sources: Vec<UpdateSource>,
    pub version: String,
    /// Nightly builds can share a version and differ only in build metadata.
    pub published_at: Option<String>,
}

/// Device-local record of the last successful application update check.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct AppUpdateCheckState {
    /// RFC 3339 wall time, independent of the lifetime of the process.
    pub last_successful_check_at: Option<String>,
    pub checked_channel: Option<ReleaseChannel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offer_hint: Option<AppUpdateOfferHint>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, Type, Patch)]
#[patch(attribute(serde_with::skip_serializing_none))]
#[patch(attribute(derive(Debug, Default, Serialize, Deserialize, specta::Type)))]
pub struct PersistentState {
    pub window_state: BTreeMap<window::WindowLabel, window::WindowState>,
    #[serde(default)]
    pub app_update: AppUpdateCheckState,
    /// Pages that were in a window of their own and not closed by the user
    /// since, so quitting the app keeps them.
    #[serde(default)]
    pub detached_sections: BTreeSet<NavigationSection>,
}
