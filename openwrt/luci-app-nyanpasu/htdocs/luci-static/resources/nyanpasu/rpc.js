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

const callCoreStatus = rpc.declare({
  object: 'nyanpasu',
  method: 'core_status',
});

const callCoreSwitch = rpc.declare({
  object: 'nyanpasu',
  method: 'core_switch',
  params: ['clash_core'],
});

const callNetCleanup = rpc.declare({
  object: 'nyanpasu',
  method: 'net_cleanup',
});

const callDiagnosticsBundle = rpc.declare({
  object: 'nyanpasu',
  method: 'diagnostics_bundle',
});

function unwrap(response) {
  if (!response || response.ok === false) {
    throw new Error(
      (response && response.error) ||
        _('The router did not return a valid answer.'),
    );
  }
  return response.result !== undefined ? response.result : response;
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

// A headerless table of `[label, value, buttons?]` rows in the theme's own style.
function table(rows) {
  return E(
    'table',
    { class: 'table' },
    rows.map(function (row) {
      return E('tr', { class: 'tr' }, [
        E('td', { class: 'td left', width: '25%' }, row[0]),
        E('td', { class: 'td left' }, row[1]),
        // Some themes shrink this cell until button labels break apart.
        E(
          'td',
          { class: 'td right', style: 'word-break:keep-all' },
          row[2] || '',
        ),
      ]);
    }),
  );
}

return baseclass.extend({
  serviceStatus: callServiceStatus,
  serviceStart: callServiceStart,
  serviceStop: callServiceStop,
  serviceRestart: callServiceRestart,
  serviceEnable: callServiceEnable,
  coreStatus: callCoreStatus,
  coreSwitch: callCoreSwitch,
  netCleanup: callNetCleanup,
  diagnosticsBundle: callDiagnosticsBundle,
  unwrap: unwrap,
  downloadTextFile: downloadTextFile,
  table: table,
});
