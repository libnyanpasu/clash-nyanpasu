//! The TUN device of an unprivileged core: Android's `VpnService`, reached through a Tauri plugin.

use std::{
    os::fd::{AsRawFd as _, FromRawFd as _, OwnedFd},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use camino::{Utf8Path, Utf8PathBuf};
use nyanpasu_config::clash::config::ClashConfigPatch;
use nyanpasu_core::client::NyanpasuClient;
use nyanpasu_core_manager::{
    HostTun, HostTunError, HostTunRequest,
    host_tun::{INET4_PREFIX, INET6_ADDRESS, INET6_PREFIX},
    runtime::BoxFuture,
};
use serde::{Deserialize, Serialize};
use tauri::{
    Manager as _,
    ipc::Channel,
    plugin::{PluginHandle, TauriPlugin},
};

/// The Kotlin half, `VpnPlugin`.
#[derive(Clone)]
struct VpnPlugin(PluginHandle<tauri::Wry>);

pub(crate) fn plugin() -> TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("vpn")
        .setup(|app, api| {
            let handle = api.register_android_plugin("moe.elaina.clash.nyanpasu", "VpnPlugin")?;
            app.manage(VpnPlugin(handle));
            Ok(())
        })
        .build()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenArgs {
    address: String,
    prefix: u8,
    dns: String,
    address6: Option<&'static str>,
    prefix6: u8,
    mtu: u32,
}

#[derive(Deserialize)]
struct Opened {
    fd: i32,
}

#[derive(Serialize)]
struct WatchArgs {
    channel: Channel<serde_json::Value>,
}

pub(crate) struct VpnTun {
    plugin: VpnPlugin,
    core_binary: Utf8PathBuf,
    open: Mutex<Option<(HostTunRequest, OwnedFd)>>,
}

/// Whether the app holds the VPN.
pub(crate) fn is_open(app: &tauri::AppHandle) -> bool {
    app.try_state::<Arc<VpnTun>>()
        .is_some_and(|tun| tun.device().is_some())
}

impl VpnTun {
    pub(crate) fn new(app: &tauri::App, core_binary: Utf8PathBuf) -> Arc<Self> {
        let tun = Arc::new(Self {
            plugin: app.state::<VpnPlugin>().inner().clone(),
            core_binary,
            open: Mutex::new(None),
        });
        app.manage(tun.clone());
        tun
    }

    /// The manager serializes the calls, so nothing changes the device between two locks.
    fn device(&self) -> MutexGuard<'_, Option<(HostTunRequest, OwnedFd)>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl HostTun for VpnTun {
    fn core_binary(&self) -> Option<&Utf8Path> {
        Some(&self.core_binary)
    }

    fn open<'a>(&'a self, request: &'a HostTunRequest) -> BoxFuture<'a, Result<i32, HostTunError>> {
        Box::pin(async move {
            if let Some((current, device)) = self.device().as_ref()
                && current == request
            {
                return Ok(device.as_raw_fd());
            }
            let args = OpenArgs {
                address: request.inet4.to_string(),
                prefix: INET4_PREFIX,
                // The core answers queries to any address behind the device.
                dns: std::net::Ipv4Addr::from(u32::from(request.inet4) + 1).to_string(),
                address6: request.inet6.then_some(INET6_ADDRESS),
                prefix6: INET6_PREFIX,
                mtu: request.mtu,
            };
            let Opened { fd } = self
                .plugin
                .0
                .run_mobile_plugin_async("open", args)
                .await
                .map_err(|error| HostTunError(error.to_string()))?;
            // SAFETY: the plugin detached the descriptor, so nothing else owns it.
            let device = unsafe { OwnedFd::from_raw_fd(fd) };
            // The previous device closes only now, so the new one has another number.
            *self.device() = Some((request.clone(), device));
            Ok(fd)
        })
    }

    fn set_inheritable(&self, inheritable: bool) {
        let open = self.device();
        let Some((_, device)) = open.as_ref() else {
            return;
        };
        let flags = if inheritable { 0 } else { libc::FD_CLOEXEC };
        // SAFETY: changes only the flags of a descriptor owned here.
        if unsafe { libc::fcntl(device.as_raw_fd(), libc::F_SETFD, flags) } == -1 {
            let error = std::io::Error::last_os_error();
            tracing::error!(%error, inheritable, "failed to change who inherits the VPN device");
        }
    }

    fn close(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if self.device().take().is_none() {
                return;
            }
            if let Err(error) = self
                .plugin
                .0
                .run_mobile_plugin_async::<serde_json::Value>("close", ())
                .await
            {
                tracing::warn!(%error, "failed to stop the VPN service");
            }
        })
    }
}

/// Turns TUN mode off when the user disconnects the VPN outside the page, as from the system
/// settings or by starting another VPN.
pub(crate) fn follow_revocation(app: &tauri::App, client: NyanpasuClient) -> anyhow::Result<()> {
    let channel = Channel::new(move |_| {
        let task = client.clone();
        let token = client.shutdown_child_token();
        tauri::async_runtime::spawn(client.track_until_shutdown(&token, async move {
            let patch = ClashConfigPatch {
                enable_tun_mode: Some(false),
                ..Default::default()
            };
            if let Err(error) = task.patch_clash_config(patch).await {
                tracing::error!(%error, "failed to turn TUN mode off after the VPN ended");
            }
        }));
        Ok(())
    });
    app.state::<VpnPlugin>()
        .0
        .run_mobile_plugin::<serde_json::Value>("watch", WatchArgs { channel })?;
    Ok(())
}
