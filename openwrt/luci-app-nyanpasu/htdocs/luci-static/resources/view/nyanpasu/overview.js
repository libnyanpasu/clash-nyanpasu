'use strict';
'require view';
'require uci';
'require ui';
'require nyanpasu.rpc as nrpc';
'require nyanpasu.embed as embed';

return view.extend({
  load: function () {
    // A refresh must see the configuration the toggles just applied.
    uci.unload('nyanpasu');
    return Promise.all([
      uci.load('nyanpasu'),
      nrpc.serviceStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.coreStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.remoteStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.tlsInfo().catch(function (err) {
        return { ok: false, error: err.message };
      }),
    ]);
  },

  handleAction: function (promise, successMessage) {
    return promise
      .then(function (res) {
        nrpc.unwrap(res);
        ui.addNotification(null, E('p', successMessage), 'info');
        window.location.reload();
      })
      .catch(function (err) {
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  // Persist `enabled` through UCI, the switch procd's `service_start` reads.
  handleSetUciEnabled: function (enable, startAfter) {
    const self = this;
    uci.set('nyanpasu', 'main', 'enabled', enable ? '1' : '0');
    return uci
      .save()
      .then(function () {
        return uci.apply();
      })
      .then(function () {
        return startAfter ? nrpc.serviceStart() : { ok: true };
      })
      .then(function (res) {
        nrpc.unwrap(res);
        ui.addNotification(
          null,
          E(
            'p',
            enable
              ? startAfter
                ? _('Nyanpasu service enabled and started.')
                : _('Nyanpasu service enabled.')
              : _('Nyanpasu service disabled.'),
          ),
          'info',
        );
        return self.refresh();
      })
      .catch(function (err) {
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  handleNetCleanup: function () {
    const self = this;
    ui.showModal(_('Emergency network cleanup'), [
      E(
        'p',
        _(
          'This removes the transparent proxy firewall, routing and DNS rules Nyanpasu installed. Use it when the router lost connectivity because the proxy is not running. Rules come back the next time the transparent proxy is reconciled.',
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
              ui.hideModal();
              return self.handleAction(
                nrpc.netCleanup(),
                _('Transparent proxy rules removed.'),
              );
            }),
          },
          _('Remove rules'),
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
          throw new Error(
            _('The router returned an empty diagnostics bundle.'),
          );
        }
        nrpc.downloadTextFile(
          bundle.filename || 'nyanpasu-diagnostics.txt',
          bundle.text,
          'text/plain',
        );
        ui.addNotification(
          null,
          E(
            'p',
            _(
              'Downloaded %s. URLs, secrets, tokens and passwords are redacted; core logs may still contain domain names, so review the file before sharing it.',
            ).format(bundle.filename || 'nyanpasu-diagnostics.txt'),
          ),
          'info',
        );
      })
      .catch(function (err) {
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  // Re-reads the status and swaps the rendered page in place.
  refresh: function () {
    const self = this;
    return Promise.resolve(self.load()).then(function (data) {
      const prev = self.rootEl;
      const next = self.render(data);
      if (prev && prev.parentNode) {
        prev.parentNode.replaceChild(next, prev);
      }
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

  handleDownloadCa: function () {
    return nrpc
      .exportCaPem()
      .then(function (res) {
        const pem = nrpc.unwrap(res);
        if (!pem || typeof pem !== 'string') {
          throw new Error(
            _(
              'CA certificate has not been generated yet. Ensure HTTPS remote access is enabled and system clock is synced.',
            ),
          );
        }
        nrpc.downloadTextFile(
          'nyanpasu-ca.crt',
          pem,
          'application/x-x509-ca-cert',
        );
        ui.addNotification(
          null,
          E(
            'p',
            _(
              'Downloaded public CA certificate (nyanpasu-ca.crt). Install and trust it in your OS/browser before opening WebUI.',
            ),
          ),
          'info',
        );
      })
      .catch(function (err) {
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  handleTestTrust: function (origin, statusEl) {
    statusEl.textContent = _('Checking HTTPS trust for %s...').format(origin);
    return fetch(origin + '/', { mode: 'no-cors', cache: 'no-store' })
      .then(function () {
        statusEl.textContent = _(
          'TLS handshake succeeded for %s. You may now open WebUI.',
        ).format(origin);
      })
      .catch(function () {
        statusEl.textContent = _(
          'TLS check failed for %s. Download and trust the CA certificate first, and verify LAN allowlist.',
        ).format(origin);
      });
  },

  handleOpenWebui: function (origin) {
    if (window.location.protocol !== 'https:') {
      ui.addNotification(
        null,
        E(
          'p',
          _(
            'Opening WebUI requires accessing LuCI over HTTPS so the single-use launch code is never exposed in plaintext.',
          ),
        ),
        'error',
      );
      return;
    }
    const popup = window.open('', '_blank');
    if (!popup) {
      ui.addNotification(
        null,
        E(
          'p',
          _('Popup blocked by browser. Allow popups for LuCI and try again.'),
        ),
        'error',
      );
      return;
    }
    popup.opener = null;
    nrpc
      .webuiLaunch('operator')
      .then(function (res) {
        const issued = nrpc.unwrap(res);
        if (!issued || !issued.code) {
          throw new Error(
            _(
              'HTTP listener is disabled or unavailable; unable to mint launch code.',
            ),
          );
        }
        popup.location.replace(
          origin + '/?code=' + encodeURIComponent(issued.code),
        );
      })
      .catch(function (err) {
        try {
          popup.close();
        } catch (_e) {}
        ui.addNotification(null, E('p', String(err.message || err)), 'error');
      });
  },

  render: function (data) {
    const canWrite = L.hasViewPermission();
    const isHttpsLuci = window.location.protocol === 'https:';
    const announcedHost = uci.get('nyanpasu', 'main', 'announced_host') || '';
    const uciEnabled = uci.get('nyanpasu', 'main', 'enabled') === '1';
    const allowInsecureHttpEmbed =
      uci.get('nyanpasu', 'main', 'allow_insecure_http_embed') === '1';
    const svc = data[1] || {};
    const core = data[2] && data[2].ok ? data[2].result : null;
    const remote = data[3] && data[3].ok ? data[3].result : null;
    const tls = data[4] && data[4].ok ? data[4].result : null;
    const origin = nrpc.resolveWebuiOrigin(remote, announcedHost);

    const trustStatusEl = E('span', { class: 'cbi-value-description' }, '');

    const formatCoreState = function (state) {
      if (!state) return _('Unknown');
      if (typeof state === 'string') return state;
      if (typeof state === 'object') {
        const keys = Object.keys(state);
        if (keys.length) return keys[0];
      }
      return String(state);
    };

    const serviceRows = [
      [_('Daemon Status'), svc.running ? _('Running') : _('Stopped')],
      [_('Service Enabled (UCI)'), uciEnabled ? _('Yes') : _('No')],
      [_('Boot Autostart'), svc.enabled ? _('Enabled') : _('Disabled')],
      [
        _('Local Management Socket'),
        svc.socket_present
          ? svc.socket_path || '/tmp/nyanpasu/run/rpc.sock'
          : _('Not connected'),
      ],
      [
        _('Core State'),
        core
          ? formatCoreState(core.state || core.status)
          : _('Unavailable (daemon stopped)'),
      ],
      [
        _('LAN HTTPS WebUI'),
        remote && remote.enabled && origin ? origin : _('Disabled'),
      ],
    ];

    const rows = serviceRows.map(function (row) {
      return E('tr', { class: 'tr' }, [
        E('td', { class: 'td left', width: '33%' }, row[0]),
        E('td', { class: 'td left' }, row[1]),
      ]);
    });

    const sections = [
      E('h2', {}, _('Clash Nyanpasu — Overview')),
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Service & Core Status')),
        E('table', { class: 'table' }, rows),
      ]),
    ];

    // Read-only ACL users see status summary only (Q2: no write controls, no WebUI launch).
    if (!canWrite) {
      sections.push(
        E(
          'div',
          { class: 'alert-message notice' },
          _(
            'Read-only LuCI session: status summary only. Sign in with write permissions to manage the service or open WebUI.',
          ),
        ),
      );
      this.rootEl = E('div', { class: 'cbi-map' }, sections);
      return this.rootEl;
    }

    // Why the app cannot be opened right now, or null when it can.
    let appBlocker = null;
    if (!svc.running) {
      appBlocker = uciEnabled
        ? _(
            'The Nyanpasu daemon is stopped. Start the service to open the app.',
          )
        : _(
            'The Nyanpasu service is disabled. Enable and start it to open the app.',
          );
    } else if (svc.webui_present === false) {
      appBlocker = _(
        'The web UI files are missing. Install the nyanpasu-webui package.',
      );
    } else if (!isHttpsLuci && !allowInsecureHttpEmbed) {
      appBlocker = _(
        'LuCI is open over plain HTTP. Switch to HTTPS LuCI to open the app, or set nyanpasu.main.allow_insecure_http_embed to 1 for local testing.',
      );
    }

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Clash Nyanpasu App')),
        E(
          'p',
          { class: 'cbi-section-descr' },
          _(
            'Opens the full Clash Nyanpasu interface inside LuCI, signed in with your LuCI session.',
          ),
        ),
        E(
          'button',
          {
            class: 'btn cbi-button-positive important',
            disabled: appBlocker ? 'disabled' : null,
            click: ui.createHandlerFn(this, 'handleOpenApp'),
          },
          _('Open Clash Nyanpasu'),
        ),
        appBlocker
          ? E('div', { class: 'alert-message warning' }, appBlocker)
          : E('span'),
      ]),
    );

    const startButtons = uciEnabled
      ? [
          E(
            'button',
            {
              class: 'btn cbi-button-apply',
              click: ui.createHandlerFn(this, function () {
                return this.handleAction(
                  nrpc.serviceStart(),
                  _('Nyanpasu service started.'),
                );
              }),
            },
            _('Start Service'),
          ),
        ]
      : [
          E(
            'button',
            {
              class: 'btn cbi-button-apply',
              click: ui.createHandlerFn(this, function () {
                return this.handleSetUciEnabled(true, true);
              }),
            },
            _('Enable & Start Service'),
          ),
        ];

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Service & Core Controls')),
        uciEnabled
          ? E('span')
          : E(
              'div',
              { class: 'alert-message warning' },
              _(
                'The service is disabled in the configuration (enabled = 0), so it does not run until it is enabled.',
              ),
            ),
        E(
          'div',
          { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;' },
          startButtons.concat([
            E(
              'button',
              {
                class: 'btn cbi-button-reset',
                click: ui.createHandlerFn(this, function () {
                  return this.handleAction(
                    nrpc.serviceStop(),
                    _('Nyanpasu service stopped.'),
                  );
                }),
              },
              _('Stop Service'),
            ),
            E(
              'button',
              {
                class: 'btn cbi-button-action',
                click: ui.createHandlerFn(this, function () {
                  return this.handleAction(
                    nrpc.serviceRestart(),
                    _('Nyanpasu service restarted.'),
                  );
                }),
              },
              _('Restart Service'),
            ),
            E(
              'button',
              {
                class: 'btn',
                click: ui.createHandlerFn(this, function () {
                  return svc.enabled
                    ? this.handleAction(
                        nrpc.serviceDisable(),
                        _('Boot autostart disabled.'),
                      )
                    : this.handleAction(
                        nrpc.serviceEnable(),
                        _('Boot autostart enabled.'),
                      );
                }),
              },
              svc.enabled ? _('Disable Autostart') : _('Enable Autostart'),
            ),
            E(
              'button',
              {
                class: 'btn cbi-button-action',
                disabled: !svc.running ? 'disabled' : null,
                click: ui.createHandlerFn(this, function () {
                  return this.handleAction(
                    nrpc.coreStart(),
                    _('Proxy core reconciled / started.'),
                  );
                }),
              },
              _('Start / Apply Core'),
            ),
            E(
              'button',
              {
                class: 'btn cbi-button-negative',
                disabled: !svc.running ? 'disabled' : null,
                click: ui.createHandlerFn(this, function () {
                  return this.handleAction(
                    nrpc.coreStop(),
                    _('Proxy core stopped (intent persisted).'),
                  );
                }),
              },
              _('Stop Core'),
            ),
            uciEnabled
              ? E(
                  'button',
                  {
                    class: 'btn cbi-button-negative',
                    click: ui.createHandlerFn(this, function () {
                      return this.handleSetUciEnabled(false, false);
                    }),
                  },
                  _('Disable Service'),
                )
              : E('span'),
          ]),
        ),
      ]),
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Emergency')),
        E(
          'p',
          { class: 'cbi-section-descr' },
          _(
            'If the router lost connectivity because the transparent proxy rules outlived the proxy, remove them here.',
          ),
        ),
        E(
          'button',
          {
            class: 'btn cbi-button-negative',
            click: ui.createHandlerFn(this, 'handleNetCleanup'),
          },
          _('Remove Transparent Proxy Rules'),
        ),
      ]),
    );

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Diagnostics')),
        E(
          'p',
          { class: 'cbi-section-descr' },
          _(
            'Download a redacted text report with versions, service and core state, transparent proxy rules, routing and recent logs for bug reports.',
          ),
        ),
        E(
          'button',
          {
            class: 'btn cbi-button-action',
            click: ui.createHandlerFn(this, 'handleDownloadDiagnostics'),
          },
          _('Download Diagnostics'),
        ),
      ]),
    );

    const fingerprint =
      (tls &&
        tls.authority &&
        (tls.authority.sha256 || tls.authority.fingerprint)) ||
      (remote && remote.tls && remote.tls.fingerprint) ||
      _('Not generated yet');

    const lanCard = E('div', { class: 'cbi-section' }, [
      E('h3', {}, _('LAN HTTPS Trust & WebUI')),
      E('p', {}, [
        E('strong', {}, _('CA SHA-256 Fingerprint: ')),
        E('code', {}, fingerprint),
      ]),
      !isHttpsLuci
        ? E(
            'div',
            { class: 'alert-message warning' },
            _(
              'LuCI is currently open over plain HTTP. Switch to HTTPS LuCI before launching WebUI so single-use launch codes stay encrypted in transit.',
            ),
          )
        : E('span'),
      E(
        'div',
        { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;' },
        [
          E(
            'button',
            {
              class: 'btn cbi-button-action',
              disabled: !svc.running ? 'disabled' : null,
              click: ui.createHandlerFn(this, 'handleDownloadCa'),
            },
            _('1. Download CA Certificate (.crt)'),
          ),
          E(
            'button',
            {
              class: 'btn',
              disabled: !svc.running || !origin ? 'disabled' : null,
              click: ui.createHandlerFn(this, function () {
                return this.handleTestTrust(origin, trustStatusEl);
              }),
            },
            _('2. Verify Browser Trust'),
          ),
          E(
            'button',
            {
              class: 'btn cbi-button-positive',
              disabled:
                !svc.running ||
                !remote ||
                !remote.enabled ||
                !origin ||
                !isHttpsLuci
                  ? 'disabled'
                  : null,
              click: ui.createHandlerFn(this, function () {
                return this.handleOpenWebui(origin);
              }),
            },
            _('3. Open WebUI (Operator)'),
          ),
        ],
      ),
      E('div', { style: 'margin-top:8px;' }, [trustStatusEl]),
    ]);

    // The embedded app above is the primary way in; the standalone LAN HTTPS
    // WebUI stays available, expanded only while its listener is on.
    sections.push(
      E(
        'details',
        {
          class: 'cbi-section',
          open: remote && remote.enabled ? 'open' : null,
        },
        [
          E(
            'summary',
            {},
            _('Standalone LAN HTTPS WebUI (optional, port %s)').format(
              (remote && remote.port) || '7899',
            ),
          ),
          lanCard,
        ],
      ),
    );

    this.rootEl = E('div', { class: 'cbi-map' }, sections);
    return this.rootEl;
  },

  handleSaveApply: null,
  handleSave: null,
  handleReset: null,
});
