//! The mobile composition root: the headless server's application graph, in the app process.

use std::{path::PathBuf, sync::Arc};

use anyhow::Context as _;
use nyanpasu_contracts::{net::OutboundPolicy, service::ServiceHostManagement};
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_core_manager::HostTun;
use nyanpasu_paths::{PathOverrides, PathResolver};
use nyanpasu_rpc::events::EventBus;
use nyanpasu_rpc_protocol::{ServerInfo, ShellCapability, permission::HostTransportPolicy};
use nyanpasu_runtime_values::core_status::ServicePhase;
use nyanpasu_server::{
    compose::{HostProfile, Server, ServerSetupArgs, TrafficDbMode},
    ipc_service::IpcServiceProcessControl,
    logging, run,
};
use tauri::Manager as _;

use crate::{events::WebviewEvents, ipc::Ipc, root_service::RootServiceControl};

/// Composes and activates the application, then manages the webview's binding to it.
pub(crate) fn setup(app: &tauri::App) -> anyhow::Result<()> {
    let executable = native_library().context("locate the application's native library")?;
    let paths = paths(app, &executable)?;
    #[cfg(target_os = "android")]
    let host_tun: Option<Arc<dyn HostTun>> = Some(crate::vpn::VpnTun::new(
        app,
        utf8(executable.with_file_name("libmihomo_vpn.so"))?,
    ));
    #[cfg(not(target_os = "android"))]
    let host_tun: Option<Arc<dyn HostTun>> = None;
    let library_dir = executable
        .parent()
        .context("locate the native library directory")?
        .to_owned();
    let service_control = RootServiceControl::new(
        IpcServiceProcessControl::new(
            nyanpasu_ipc::client::Client::new(nyanpasu_ipc::SERVICE_PLACEHOLDER)
                .context("build the service's IPC client")?,
        ),
        library_dir,
        app.path().app_data_dir()?.join("root-service-deployed"),
    );
    paths.create_base_dirs()?;
    let jobs_capture = nyanpasu_core::client::jobs::capture();
    let (logger, _) = logging::start(&paths, jobs_capture.clone(), |_| {})?;
    let args = ServerSetupArgs {
        paths,
        bundle_metadata: nyanpasu_server::bundle_metadata(),
        executable,
        logger: Arc::new(logger),
        jobs_capture,
        events: EventBus::new_with_native(Arc::new(WebviewEvents(app.handle().clone()))),
        server_info: ServerInfo::desktop(app.package_info().version.to_string()),
        shell_capabilities: vec![ShellCapability::CallerWebview, ShellCapability::Elevation],
        enable_http_server: false,
        frontend: None,
        traffic_db: TrafficDbMode::File,
        min_tls_clock_unix_ms: None,
        transport_policy: HostTransportPolicy::default(),
        allow_external_profiles: true,
        outbound_policy: OutboundPolicy::Unrestricted,
        service_management: ServiceHostManagement::Shared,
        service_control: Some(Arc::new(service_control)),
        host_tun,
        enable_os_proxy: false,
        host_profile: HostProfile::Android,
        announced_host: None,
        http_port: None,
        scripts_enabled: true,
    };
    let ipc = tauri::async_runtime::block_on(async {
        let server = Server::try_new(args).await?;
        // The client tracks them until shutdown.
        run::spawn_forwarders(&server).detach_all();
        run::activate(server.client()).await?;
        anyhow::Ok(Ipc::new(server.rpc().clone(), server.client().clone()))
    })?;
    #[cfg(target_os = "android")]
    crate::vpn::follow_revocation(app, ipc.client.clone())?;
    resume_service(&ipc.client);
    app.manage(ipc);
    Ok(())
}

/// Starts the daemon that service mode left stopped. Nothing else does after a reboot unless the
/// root module is installed. The core runs in the app until the daemon answers.
fn resume_service(client: &NyanpasuClient) {
    if !client.app_config_snapshot().enable_service_mode
        || client.service_status().phase != ServicePhase::DaemonStopped
    {
        return;
    }
    let task = client.clone();
    let token = client.shutdown_child_token();
    tauri::async_runtime::spawn(client.track_until_shutdown(&token, async move {
        if let Err(error) = task.start_service().await {
            tracing::warn!(%error, "failed to start the root service again");
        }
    }));
}

fn paths(app: &tauri::App, library: &std::path::Path) -> anyhow::Result<PathResolver> {
    let data = app.path().app_data_dir()?;
    // Android runs a packaged executable only from the app's native library directory.
    let core = library.with_file_name("libmihomo.so");
    let overrides = PathOverrides {
        cache_dir: Some(utf8(app.path().app_cache_dir()?)?),
        default_core_binary: core.exists().then(|| utf8(core)).transpose()?,
        ..Default::default()
    };
    Ok(
        PathResolver::with_base_dirs(utf8(data.join("config"))?, utf8(data.join("data"))?)
            .with_overrides(overrides),
    )
}

fn utf8(path: PathBuf) -> anyhow::Result<camino::Utf8PathBuf> {
    path.try_into()
        .map_err(|_| anyhow::anyhow!("an application directory is not UTF-8"))
}

/// The loaded path of this library. Its process is `app_process`, so `current_exe` would name
/// a system directory instead of the app's.
fn native_library() -> anyhow::Result<PathBuf> {
    use std::os::unix::ffi::OsStrExt as _;

    let mut info = std::mem::MaybeUninit::<libc::Dl_info>::uninit();
    // SAFETY: the address is a function of this library and `info` is written on success.
    let found = unsafe { libc::dladdr(native_library as *const libc::c_void, info.as_mut_ptr()) };
    anyhow::ensure!(found != 0, "dladdr found no object");
    // SAFETY: a successful call fills `dli_fname` with a NUL-terminated path that lives as
    // long as the object stays loaded.
    let name = unsafe { std::ffi::CStr::from_ptr(info.assume_init().dli_fname) };
    Ok(std::ffi::OsStr::from_bytes(name.to_bytes()).into())
}
