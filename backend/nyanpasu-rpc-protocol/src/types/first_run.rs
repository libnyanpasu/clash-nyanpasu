//! Wire-safe usage notice failures, identical in full and public responses.

use nyanpasu_config::application::NoticeRevision;
use serde::{Deserialize, Serialize};
use snafu::Snafu;
use specta::Type;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type, Snafu)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FirstRunCommandError {
    #[snafu(display("the usage notice revision changed"))]
    StaleRevision {
        shown: NoticeRevision,
        current: NoticeRevision,
    },
}
