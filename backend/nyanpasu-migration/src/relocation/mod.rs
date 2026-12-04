//! Moving the config dir, the data dir or both to another location.
//!
//! A relocation is requested while the application runs ([`check`], [`schedule`]) and
//! carried out on the next launch, before any store is opened, by [`execute`] in a
//! separate process. It copies every planned file, verifies the copies, then switches
//! both directories in one atomic write of the location file, the only step that changes
//! what the next launch resolves. The originals are deleted afterwards from a ledger, so
//! an interruption at any point leaves both directories either where they were or where
//! they were moved to.
//!
//! Everything here is a pure function or filesystem IO on the paths it is given; the
//! legacy registry value is cleared through the injected [`LegacyConfigDirStore`].

mod check;
mod cleanup;
mod commit;
mod copy;
mod execute;
mod intent;
mod plan;
mod space;
#[cfg(test)]
mod tests;

pub use check::{
    DirBlocker, DirCheck, Probes, RelocationBlocker, RelocationCheck, RootBytes, TargetProbe,
    evaluate, probe_target,
};
pub use cleanup::{
    CleanupLedger, CleanupOutcome, CleanupSection, LEDGER_FILE, LedgerError, dismiss_cleanup,
    read_ledger, retry_cleanup,
};
pub use commit::LegacyConfigDirStore;
pub use execute::{Event, ExecuteError, Outcome, Pending, Ports, Step, execute, pending};
pub use intent::{
    DirMove, INTENT_FILE, IntentError, IntentState, MoveMode, RelocationFailure, RelocationIntent,
    dismiss, read_intent, schedule,
};
pub use space::{FsVolumes, VolumeKey, VolumeSpace, Volumes, required_bytes};

use camino::Utf8PathBuf;
use nyanpasu_paths::Root;
use serde::{Deserialize, Serialize};

/// Where one directory should go.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "path", rename_all = "snake_case")]
pub enum Target {
    /// This directory.
    Folder(#[cfg_attr(feature = "specta", specta(type = String))] Utf8PathBuf),
    /// The platform default of the directory.
    Default,
}

/// Which directories to move. At least one is `Some`; moving both together is the same
/// request with both set, and switches them in one commit.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct RelocationRequest {
    pub config: Option<Target>,
    pub data: Option<Target>,
}

impl RelocationRequest {
    pub fn target(&self, root: Root) -> Option<&Target> {
        match root {
            Root::Config => self.config.as_ref(),
            Root::Data => self.data.as_ref(),
        }
    }

    /// The requested roots, config first.
    pub fn roots(&self) -> impl Iterator<Item = Root> + '_ {
        [Root::Config, Root::Data]
            .into_iter()
            .filter(|root| self.target(*root).is_some())
    }
}
