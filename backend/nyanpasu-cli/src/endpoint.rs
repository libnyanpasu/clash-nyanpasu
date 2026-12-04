//! Discovery of the local RPC endpoint.
//!
//! Desktop, server and CLI find the listener of one data directory through the same
//! `nyanpasu-single-instance` discovery, so the CLI needs no discovery file. Connecting
//! goes through the validated endpoint, which refuses a socket in an untrusted
//! directory before any byte is sent.

use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Arc,
};

use nyanpasu_paths::{HostInputs, InstallDirError, PathResolver, StorageEnvironment};
use nyanpasu_single_instance::endpoint::{Endpoint, Namespace};

use crate::error::CliError;

/// The namespace of the RPC listener. It must equal `nyanpasu_rpc::local::ENDPOINT_NAMESPACE`,
/// which the CLI cannot depend on; the integration tests against a real shell guard it.
pub const RPC_NAMESPACE: Namespace = Namespace::new("nyanpasu-rpc");

/// The application name whose data directory identifies the desktop instance.
const APP_NAME: &str = "clash-nyanpasu";

/// Marker file of a portable Windows install, next to the executable.
#[cfg(windows)]
const PORTABLE_MARKER: &str = ".config/PORTABLE";

fn default_data_directory() -> Result<PathBuf, CliError> {
    let install_dir = std::env::current_exe()
        .map_err(|source| InstallDirError::Executable {
            source: Arc::new(source),
        })
        .and_then(|executable| nyanpasu_paths::installation_dir(&executable));
    #[cfg(windows)]
    let portable = install_dir
        .as_ref()
        .is_ok_and(|dir| dir.as_std_path().join(PORTABLE_MARKER).exists());
    #[cfg(not(windows))]
    let portable = false;
    let resolver = PathResolver::discover(HostInputs {
        app_name: APP_NAME.to_owned(),
        install_dir,
        portable,
        development_binaries: BTreeMap::new(),
        // The location file and the desktop's variables move the data dir, and with it the
        // endpoint; a variable set only for the desktop process is not seen here.
        environment: StorageEnvironment::from_process(APP_NAME),
    })
    .map_err(|error| CliError::Unreachable {
        target: "the local socket".to_owned(),
        detail: format!("cannot resolve the app data directory: {error}"),
    })?;
    Ok(endpoint_directory(&resolver))
}

/// The directory whose listener the CLI looks for: the data dir, wherever its source put it.
fn endpoint_directory(resolver: &PathResolver) -> PathBuf {
    resolver.app_data_dir().as_std_path().to_owned()
}

/// The existing directory discovery needs beside an explicit location. The location replaces the
/// one the directory would derive, so any existing directory serves: a Unix socket's own.
#[cfg(unix)]
fn explicit_location_directory(path: &Path) -> Result<PathBuf, CliError> {
    path.parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| CliError::usage("the socket endpoint has no parent directory"))
}

/// A named pipe has no directory on disk, and the app data directory need not exist where the
/// CLI runs, so the temporary directory stands in.
#[cfg(windows)]
fn explicit_location_directory(_path: &Path) -> Result<PathBuf, CliError> {
    Ok(std::env::temp_dir())
}

fn discover_blocking(location: Option<PathBuf>) -> Result<Endpoint, CliError> {
    let directory = match &location {
        Some(path) => explicit_location_directory(path)?,
        None => default_data_directory()?,
    };
    Endpoint::discover(RPC_NAMESPACE, &directory, location.as_deref()).map_err(|error| {
        CliError::Unreachable {
            target: "the local socket".to_owned(),
            detail: crate::transport::error_chain(&error),
        }
    })
}

/// Locates the local RPC endpoint: the explicit `location`, or the default one of the
/// app data directory. Runs the blocking filesystem inspection off the async workers.
///
/// # Errors
/// An unresolvable data directory or an insecure location is unreachable.
pub async fn locate(location: Option<PathBuf>) -> Result<Endpoint, CliError> {
    tokio::task::spawn_blocking(move || discover_blocking(location))
        .await
        .map_err(|error| CliError::failed(format!("endpoint discovery failed: {error}")))?
}

/// A `0700` directory inside a temporary one, as the endpoint policy requires.
#[cfg(all(test, unix))]
pub(crate) fn private_test_directory(parent: &Path) -> PathBuf {
    use std::os::unix::fs::DirBuilderExt as _;

    let directory = parent.canonicalize().unwrap().join("run");
    std::fs::DirBuilder::new()
        .mode(0o700)
        .create(&directory)
        .unwrap();
    directory
}

#[cfg(test)]
mod location_tests {
    use super::*;

    #[test]
    fn a_location_file_naming_only_the_data_dir_moves_the_endpoint_directory() {
        let base = tempfile::tempdir().unwrap();
        let base = camino::Utf8PathBuf::from_path_buf(base.path().to_owned()).unwrap();
        let moved = base.join("moved-data");
        std::fs::create_dir_all(&moved).unwrap();
        nyanpasu_paths::location::write(
            &base.join("config").join(nyanpasu_paths::LOCATION_FILE),
            &nyanpasu_paths::LocationFile {
                config: None,
                data: Some(moved.clone()),
            },
        )
        .unwrap();

        let resolver =
            nyanpasu_paths::test_support::resolve(&nyanpasu_paths::test_support::Sources {
                app_name: APP_NAME.to_owned(),
                default_config: base.join("config"),
                default_data: base.join("data"),
                ..Default::default()
            })
            .unwrap();

        assert_eq!(endpoint_directory(&resolver), moved.as_std_path());
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn an_explicit_location_is_used_verbatim() {
        let directory = tempfile::tempdir().unwrap();
        let path = private_test_directory(directory.path()).join("rpc.sock");
        let endpoint = locate(Some(path.clone())).await.unwrap();
        assert_eq!(endpoint.path(), path);
    }

    #[tokio::test]
    async fn a_relative_location_is_refused() {
        let error = locate(Some(PathBuf::from("rpc.sock")))
            .await
            .expect_err("relative sockets are refused");
        assert!(
            matches!(error, CliError::Unreachable { .. } | CliError::Usage { .. }),
            "{error}"
        );
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;

    /// The pipe `remote status` prints for another data directory, as `context add --endpoint`
    /// stores it.
    fn listener_pipe() -> PathBuf {
        let directory = tempfile::tempdir().unwrap();
        Endpoint::discover(RPC_NAMESPACE, directory.path(), None)
            .unwrap()
            .path()
            .to_owned()
    }

    #[tokio::test]
    async fn an_explicit_pipe_is_used_verbatim() {
        let pipe = listener_pipe();
        let endpoint = locate(Some(pipe.clone())).await.unwrap();
        assert_eq!(endpoint.path(), pipe);
    }

    #[tokio::test]
    async fn a_pipe_outside_the_rpc_namespace_is_refused() {
        let error = locate(Some(PathBuf::from(r"\.\pipe\another-app")))
            .await
            .expect_err("a foreign pipe is refused");
        assert!(matches!(error, CliError::Unreachable { .. }), "{error}");
    }
}
