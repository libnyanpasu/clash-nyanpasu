'use strict';
'require view';
'require poll';
'require uci';
'require ui';
'require nyanpasu.rpc as nrpc';
'require nyanpasu.embed as embed';

const POLL_INTERVAL_SECONDS = 5;

function coreStateLabel(core) {
  const state = core && (core.state || core.status);
  // The state is a plain string or an externally tagged object such as
  // `{ Running: { pid: 1 } }`.
  const name = typeof state === 'string' ? state : Object.keys(state || {})[0];
  switch (name) {
    case 'Running':
      return _('Running');
    case 'Starting':
    case 'Restarting':
    case 'Switching':
      return _('Starting');
    case 'Stopping':
    case 'Stopped':
      return _('Stopped');
    default:
      return _('Unknown');
  }
}

return view.extend({
  load: function () {
    // A refresh must see the configuration the start button just applied.
    uci.unload('nyanpasu');
    return Promise.all([
      uci.load('nyanpasu'),
      nrpc.serviceStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.coreStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
    ]);
  },

  // Re-reads the status and swaps the page only when something changed, so the
  // poll never takes the focus away from a button.
  refresh: function () {
    const self = this;
    return Promise.resolve(self.load()).then(function (data) {
      if (JSON.stringify(data.slice(1)) === self.renderedStatus) return;
      const prev = self.rootEl;
      const next = self.renderPage(data);
      if (prev && prev.parentNode) prev.parentNode.replaceChild(next, prev);
    });
  },

  handleAction: function (promise, successMessage) {
    const self = this;
    return promise
      .then(function (res) {
        nrpc.unwrap(res);
        ui.addNotification(null, E('p', successMessage), 'info');
        return self.refresh();
      })
      .catch(function (err) {
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  // procd's `start_service` returns early while `enabled` is 0 in UCI, and the
  // boot start also needs the init script link, so starting settles both.
  handleStart: function (svc) {
    const enable =
      uci.get('nyanpasu', 'main', 'enabled') === '1'
        ? Promise.resolve()
        : (uci.set('nyanpasu', 'main', 'enabled', '1'),
          uci.save().then(function () {
            return uci.apply();
          }));
    return this.handleAction(
      enable
        .then(function () {
          return svc.enabled ? null : nrpc.serviceEnable().then(nrpc.unwrap);
        })
        .then(function () {
          return nrpc.serviceStart();
        }),
      _('Service started.'),
    );
  },

  handleNetCleanup: function () {
    const self = this;
    ui.showModal(_('Remove transparent proxy rules'), [
      E(
        'p',
        _(
          'All devices will connect directly. The rules come back the next time the transparent proxy is applied.',
        ),
      ),
      E('div', { class: 'right' }, [
        E('button', { class: 'btn', click: ui.hideModal }, _('Cancel')),
        ' ',
        E(
          'button',
          {
            class: 'btn cbi-button-negative important',
            click: ui.createHandlerFn(self, function () {
              return self
                .handleAction(nrpc.netCleanup(), _('Rules removed.'))
                .then(ui.hideModal);
            }),
          },
          _('Remove'),
        ),
      ]),
    ]);
  },

  handleDownloadDiagnostics: function () {
    return nrpc
      .diagnosticsBundle()
      .then(function (res) {
        const bundle = nrpc.unwrap(res);
        if (!bundle || typeof bundle.text !== 'string') {
          throw new Error(_('The router returned an empty report.'));
        }
        nrpc.downloadTextFile(
          bundle.filename || 'nyanpasu-diagnostics.txt',
          bundle.text,
          'text/plain',
        );
      })
      .catch(function (err) {
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  handleOpenApp: function () {
    const self = this;
    if (self.embedded) return;
    self.embedded = embed.open({
      appPath: L.url('admin/services/nyanpasu/app'),
      sessionId: L.env.sessionid,
      closeLabel: _('Close'),
      onClose: function () {
        self.embedded = null;
        self.refresh();
      },
      onSessionExpired: function () {
        self.embedded = null;
        window.location.reload();
      },
    });
  },

  render: function (data) {
    const self = this;
    poll.add(function () {
      return self.embedded ? null : self.refresh();
    }, POLL_INTERVAL_SECONDS);
    return self.renderPage(data);
  },

  renderPage: function (data) {
    const canWrite = L.hasViewPermission();
    const isHttpsLuci = window.location.protocol === 'https:';
    const allowInsecureHttpEmbed =
      uci.get('nyanpasu', 'main', 'allow_insecure_http_embed') === '1';
    const svc = data[1] || {};
    const core = data[2] && data[2].ok ? data[2].result : null;
    this.renderedStatus = JSON.stringify(data.slice(1));

    const status = [
      [_('Service'), svc.running ? _('Running') : _('Stopped')],
      [_('Proxy core'), svc.running ? coreStateLabel(core) : _('Stopped')],
    ];
    const title = E('h2', {}, 'Clash Nyanpasu');
    const description = E(
      'div',
      { class: 'cbi-map-descr' },
      _('Nodes, subscriptions, rules and proxy settings are in the app.'),
    );

    if (!canWrite) {
      this.rootEl = E('div', { class: 'cbi-map' }, [
        title,
        description,
        E(
          'div',
          { class: 'alert-message notice' },
          _('Sign in with write access to open the app.'),
        ),
        E('div', { class: 'cbi-section' }, [
          E('h3', {}, _('Status')),
          nrpc.table(status),
        ]),
      ]);
      return this.rootEl;
    }

    // Why the app cannot be opened right now, or null when it can.
    let appBlocker = null;
    if (!svc.running) {
      appBlocker = _('Start the service to open the app.');
    } else if (svc.webui_present === false) {
      appBlocker = _(
        'The app files are missing. Install the nyanpasu-webui package.',
      );
    } else if (!isHttpsLuci && !allowInsecureHttpEmbed) {
      appBlocker = _('Open LuCI over HTTPS to use the app.');
    }

    status[0].push(
      svc.running
        ? [
            E(
              'button',
              {
                class: 'btn cbi-button-action',
                click: ui.createHandlerFn(this, function () {
                  return this.handleAction(
                    nrpc.serviceRestart(),
                    _('Service restarted.'),
                  );
                }),
              },
              _('Restart'),
            ),
            ' ',
            E(
              'button',
              {
                class: 'btn cbi-button-reset',
                click: ui.createHandlerFn(this, function () {
                  return this.handleAction(
                    nrpc.serviceStop(),
                    _('Service stopped.'),
                  );
                }),
              },
              _('Stop'),
            ),
          ]
        : E(
            'button',
            {
              class: 'btn cbi-button-apply',
              click: ui.createHandlerFn(this, 'handleStart', svc),
            },
            _('Start'),
          ),
    );

    this.rootEl = E('div', { class: 'cbi-map' }, [
      title,
      E(
        'div',
        {
          style:
            'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between',
        },
        [
          description,
          E(
            'button',
            {
              class: 'btn cbi-button-positive important',
              style: 'margin-left:auto',
              disabled: appBlocker ? 'disabled' : null,
              click: ui.createHandlerFn(this, 'handleOpenApp'),
            },
            _('Open Clash Nyanpasu'),
          ),
        ],
      ),
      appBlocker
        ? E('div', { class: 'alert-message warning' }, appBlocker)
        : '',
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Status')),
        nrpc.table(status),
      ]),
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Troubleshooting')),
        nrpc.table([
          [
            _('Diagnostic report'),
            _(
              'Attach it to bug reports. Links and passwords are removed, but logs may still contain domain names.',
            ),
            E(
              'button',
              {
                class: 'btn cbi-button-action',
                click: ui.createHandlerFn(this, 'handleDownloadDiagnostics'),
              },
              _('Download'),
            ),
          ],
          [
            _('Transparent proxy rules'),
            _(
              'Remove leftover rules if devices are still offline after the proxy stopped.',
            ),
            E(
              'button',
              {
                class: 'btn cbi-button-negative',
                click: ui.createHandlerFn(this, 'handleNetCleanup'),
              },
              _('Remove'),
            ),
          ],
        ]),
      ]),
    ]);
    return this.rootEl;
  },

  handleSaveApply: null,
  handleSave: null,
  handleReset: null,
});
