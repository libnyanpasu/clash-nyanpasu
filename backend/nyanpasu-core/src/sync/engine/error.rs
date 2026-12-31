use nyanpasu_contracts::sync::RemoteError;
use snafu::Snafu;

use crate::sync::{commit, plan, ports::ApplyError, state};

#[derive(Debug, Snafu)]
#[snafu(visibility(pub))]
pub enum CycleError {
    #[snafu(display("the remote is unreachable"))]
    Remote { source: RemoteError },
    #[snafu(display("failed to read or write the sync baseline"))]
    State { source: state::StateError },
    #[snafu(display("failed to read or apply a local item"))]
    Apply { source: ApplyError },
    #[snafu(display("failed to plan the cycle"))]
    Plan { source: plan::PlanError },
    #[snafu(display("the vault was written by a newer protocol"))]
    VaultTooNew { found: u32, supported: u32 },
    #[snafu(display("the vault belongs to a different baseline"))]
    VaultMismatch { found: String, expected: String },
    #[snafu(display("the previously joined vault was cleared"))]
    VaultCleared { head: Option<String>, shared: bool },
    #[snafu(display("the approved sync plan has changed"))]
    PlanChanged,
    #[snafu(display("the replica is behind or incomplete"))]
    ReplicaIncomplete,
    #[snafu(display("the destination is outside the verified history"))]
    ReplicaDiverged,
    #[snafu(display("the local deletion plan requires confirmation"))]
    MassDeletion {
        items: Vec<String>,
        total_files: u32,
        plan_id: String,
    },
    #[snafu(display("failed to read or write a commit"))]
    Commit { source: commit::CommitError },
    #[snafu(display("the cycle was cancelled"))]
    Cancelled,
    #[snafu(display("failed to project or parse a configuration document"))]
    Document {
        source: nyanpasu_config::sync::DocumentError,
    },
    #[snafu(display("failed to read or write an object id"))]
    ObjectId {
        source: nyanpasu_config::sync::CanonicalError,
    },
}
