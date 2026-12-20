'use strict';
'require baseclass';
'require rpc';

const callServiceStatus = rpc.declare({
  object: 'nyanpasu',
  method: 'service_status',
});

const callServiceStart = rpc.declare({
  object: 'nyanpasu',
  method: 'service_start',
});

const callServiceStop = rpc.declare({
  object: 'nyanpasu',
  method: 'service_stop',
});

const callServiceRestart = rpc.declare({
  object: 'nyanpasu',
  method: 'service_restart',
});

const callServiceEnable = rpc.declare({
  object: 'nyanpasu',
  method: 'service_enable',
});

const callServiceDisable = rpc.declare({
  object: 'nyanpasu',
  method: 'service_disable',
});

const callCoreStatus = rpc.declare({
  object: 'nyanpasu',
  method: 'core_status',
});

const callCoreStart = rpc.declare({
  object: 'nyanpasu',
  method: 'core_start',
});

const callCoreStop = rpc.declare({
  object: 'nyanpasu',
  method: 'core_stop',
});

const callCoreSwitch = rpc.declare({
  object: 'nyanpasu',
  method: 'core_switch',
  params: ['clash_core'],
});

const callRemoteStatus = rpc.declare({
  object: 'nyanpasu',
  method: 'remote_status',
});

const callSetRemoteAccess = rpc.declare({
  object: 'nyanpasu',
  method: 'set_remote_access',
  params: ['enabled', 'listen', 'port', 'serve_webui', 'lan_allow'],
});

const callTlsInfo = rpc.declare({
  object: 'nyanpasu',
  method: 'tls_info',
});

const callResetTls = rpc.declare({
  object: 'nyanpasu',
  method: 'reset_tls',
});

const callExportCaPem = rpc.declare({
  object: 'nyanpasu',
  method: 'export_ca_pem',
});

const callWebuiLaunch = rpc.declare({
  object: 'nyanpasu',
  method: 'webui_launch',
  params: ['role'],
});

const callListTokens = rpc.declare({
  object: 'nyanpasu',
  method: 'list_tokens',
});

const callCreateToken = rpc.declare({
  object: 'nyanpasu',
  method: 'create_token',
  params: ['name', 'role', 'expires_at_ms'],
});

const callRevokeToken = rpc.declare({
  object: 'nyanpasu',
  method: 'revoke_token',
  params: ['id'],
});

const callListSessions = rpc.declare({
  object: 'nyanpasu',
  method: 'list_sessions',
});

const callRevokeSession = rpc.declare({
  object: 'nyanpasu',
  method: 'revoke_session',
  params: ['id'],
});

const callListLocalNetworks = rpc.declare({
  object: 'nyanpasu',
  method: 'list_local_networks',
});

const callClearCoreLogs = rpc.declare({
  object: 'nyanpasu',
  method: 'clear_core_logs',
});

const callNetDiagnostics = rpc.declare({
  object: 'nyanpasu',
  method: 'net_diagnostics',
});

const callNetReconcile = rpc.declare({
  object: 'nyanpasu',
  method: 'net_reconcile',
  params: ['config'],
});

const callNetCleanup = rpc.declare({
  object: 'nyanpasu',
  method: 'net_cleanup',
});

const callDiagnosticsBundle = rpc.declare({
  object: 'nyanpasu',
  method: 'diagnostics_bundle',
});

/**
 * Sensitive commands reachable under the OpenWrt HTTP transport allowlist for each
 * grantable role (disclosed before minting tokens per Q5 / security policy).
 */
const ROLE_SENSITIVE_COMMANDS = {
  viewer: [
    'get_profiles (read profile definitions & subscription URLs)',
    'read_profile_file (read profile YAML contents)',
    'get_runtime_yaml / inspect_runtime (read merged Clash config)',
    'get_all_storage_items / get_storage_item (read WebUI storage)',
    'query_logs / query_core_logs / get_core_log (read core & app logs)',
    'query_traffic_closed_connections (read connection history)',
  ],
  operator: [
    'All viewer sensitive reads above',
    'create_profile / import_profile / update_profile / save_profile_file',
    'select_proxy / set_proxy_mode / clash_api_delete_connections',
    'patch_app_config / patch_clash_config (non-system safe keys only)',
  ],
};

function unwrap(response) {
  if (!response || response.ok === false) {
    throw new Error((response && response.error) || _('Unknown rpcd error'));
  }
  return response.result !== undefined ? response.result : response;
}

function resolveWebuiOrigin(remoteStatus, announcedHost) {
  if (!remoteStatus || !remoteStatus.port) {
    return null;
  }
  let host =
    announcedHost && announcedHost.trim()
      ? announcedHost.trim()
      : window.location.hostname;
  if (host.indexOf(':') !== -1 && host.charAt(0) !== '[') {
    host = '[' + host + ']';
  }
  return 'https://' + host + ':' + String(remoteStatus.port);
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], {
    type: mimeType || 'application/x-pem-file',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 1000);
}

return baseclass.extend({
  serviceStatus: callServiceStatus,
  serviceStart: callServiceStart,
  serviceStop: callServiceStop,
  serviceRestart: callServiceRestart,
  serviceEnable: callServiceEnable,
  serviceDisable: callServiceDisable,
  coreStatus: callCoreStatus,
  coreStart: callCoreStart,
  coreStop: callCoreStop,
  coreSwitch: callCoreSwitch,
  remoteStatus: callRemoteStatus,
  setRemoteAccess: callSetRemoteAccess,
  tlsInfo: callTlsInfo,
  resetTls: callResetTls,
  exportCaPem: callExportCaPem,
  webuiLaunch: callWebuiLaunch,
  listTokens: callListTokens,
  createToken: callCreateToken,
  revokeToken: callRevokeToken,
  listSessions: callListSessions,
  revokeSession: callRevokeSession,
  listLocalNetworks: callListLocalNetworks,
  clearCoreLogs: callClearCoreLogs,
  netDiagnostics: callNetDiagnostics,
  netReconcile: callNetReconcile,
  netCleanup: callNetCleanup,
  diagnosticsBundle: callDiagnosticsBundle,
  roleSensitiveCommands: ROLE_SENSITIVE_COMMANDS,
  unwrap: unwrap,
  resolveWebuiOrigin: resolveWebuiOrigin,
  downloadTextFile: downloadTextFile,
});
