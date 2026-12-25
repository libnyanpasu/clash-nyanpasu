//! Neutral RPC envelopes, caller labels and shared event identities.

mod command;
mod error;
mod event;
mod owner;
mod request;

pub use command::{CommandKind, ShellCapability};
pub use error::{ResponseVisibility, RpcError, RpcValue};
pub use event::EventName;
/// Canonical authentication types shared across core and transports.
pub use nyanpasu_contracts::auth::{AuthContext, Principal};
pub use nyanpasu_rpc_wire::{
    CommandEffect, DescribedCommand, RpcDescribeResponse, RpcTarget, ServerHost, ServerInfo,
    ServerKind,
};
pub use owner::{ClientNonce, ClientNonceError, MAX_CLIENT_NONCE_LEN, RpcOwner};
pub use request::Request;

pub use nyanpasu_rpc_wire::frame;
pub mod operation;
pub mod operations;
pub mod permission;
pub mod session;
pub mod types;
pub mod values;

#[cfg(feature = "local-client")]
pub mod client;

#[cfg(test)]
mod frame_tests;
