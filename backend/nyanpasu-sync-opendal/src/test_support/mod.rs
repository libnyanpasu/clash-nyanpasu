//! Test doubles for the stores this crate opens.
//!
//! [`FakeWebdav`] is a real HTTP server on the loopback interface, so a test
//! through it exercises the whole path a user's request takes: the shell's
//! `reqwest` client, OpenDAL's WebDAV service and the layers above it. The
//! in-memory and filesystem stores never reach that code.

mod webdav;

pub use webdav::{FakeWebdav, RecordedRequest, WebdavOptions};

use crate::OpendalStoreFactory;

/// A factory whose requests ignore the proxy environment, so a loopback server
/// is reached directly whatever the developer's shell exports.
pub fn direct_factory() -> OpendalStoreFactory {
    OpendalStoreFactory::new(|_| {
        Ok(reqwest::Client::builder()
            .no_proxy()
            .build()
            .expect("a client without a proxy builds"))
    })
}
