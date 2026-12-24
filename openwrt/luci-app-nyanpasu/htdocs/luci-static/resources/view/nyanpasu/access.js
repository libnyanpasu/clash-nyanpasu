'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require nyanpasu.rpc as nrpc';

const DEFAULT_PORT = 7899;

// LuCI's own catalog wins for shared strings, and it translates "Operator" as a
// mobile carrier, so the labels avoid that word.
const ROLE_LABELS = {
  viewer: _('Read-only'),
  operator: _('Read and control'),
};

// What a token of each role can reach, shown before one is created.
const ROLE_DESCRIPTIONS = {
  viewer: _(
    'Can read nodes, profiles including subscription links, the merged configuration, stored app data, logs and connection history.',
  ),
  operator: _(
    'Everything read-only access allows, and also switching nodes, editing profiles, closing connections and changing non-system settings.',
  ),
};

function notifyError(err) {
  ui.addNotification(null, E('p', String(err.message || err)), 'error');
}

function resultOf(response, fallback) {
  return response && response.ok ? response.result : fallback;
}

function roleLabel(entry) {
  const role = entry.grant && entry.grant.role;
  return ROLE_LABELS[role] || role || _('Custom');
}

// Lets the browser wrap the fingerprint without theme-specific styles.
function wrappable(fingerprint) {
  return E(
    'code',
    {},
    fingerprint.split(':').reduce(function (nodes, part) {
      return nodes.concat(nodes.length ? [':', E('wbr'), part] : [part]);
    }, []),
  );
}

return view.extend({
  load: function () {
    const reads = [
      nrpc.remoteStatus(),
      nrpc.tlsInfo(),
      nrpc.listLocalNetworks(),
    ];
    if (L.hasViewPermission()) {
      reads.push(nrpc.listTokens(), nrpc.listSessions());
    }
    return Promise.all(
      [uci.load('nyanpasu')].concat(
        reads.map(function (read) {
          return read.catch(function (err) {
            return { ok: false, error: err.message };
          });
        }),
      ),
    );
  },

  // Runs a request and reloads the page to show its effect.
  handleAction: function (promise) {
    return promise
      .then(function (res) {
        nrpc.unwrap(res);
        window.location.reload();
      })
      .catch(notifyError);
  },

  handleDownloadCa: function () {
    return nrpc
      .exportCaPem()
      .then(function (res) {
        const pem = nrpc.unwrap(res);
        if (!pem || typeof pem !== 'string') {
          throw new Error(
            _(
              'There is no certificate yet. Enable remote access and check the router clock.',
            ),
          );
        }
        nrpc.downloadTextFile(
          'nyanpasu-ca.crt',
          pem,
          'application/x-x509-ca-cert',
        );
      })
      .catch(notifyError);
  },

  handleResetTls: function () {
    const self = this;
    ui.showModal(_('Reset certificate'), [
      E(
        'p',
        _('Every device has to install and trust the new certificate again.'),
      ),
      E('div', { class: 'right' }, [
        E('button', { class: 'btn', click: ui.hideModal }, _('Cancel')),
        ' ',
        E(
          'button',
          {
            class: 'btn cbi-button-negative important',
            click: ui.createHandlerFn(self, function () {
              return self.handleAction(nrpc.resetTls()).then(ui.hideModal);
            }),
          },
          _('Reset'),
        ),
      ]),
    ]);
  },

  handleOpenWebui: function (origin) {
    // The single-use launch code must not travel in plaintext.
    if (window.location.protocol !== 'https:') {
      notifyError(_('Open LuCI over HTTPS first.'));
      return;
    }
    const popup = window.open('', '_blank');
    if (!popup) {
      notifyError(
        _('The browser blocked the new tab. Allow popups for LuCI and retry.'),
      );
      return;
    }
    popup.opener = null;
    return nrpc
      .webuiLaunch('operator')
      .then(function (res) {
        const issued = nrpc.unwrap(res);
        if (!issued || !issued.code) {
          throw new Error(_('Remote access is not running.'));
        }
        popup.location.replace(
          origin + '/?code=' + encodeURIComponent(issued.code),
        );
      })
      .catch(function (err) {
        popup.close();
        notifyError(err);
      });
  },

  handleCreateToken: function () {
    const nameInput = E('input', {
      id: 'nyanpasu-token-name',
      type: 'text',
      class: 'cbi-input-text',
      placeholder: 'my-laptop',
    });
    const roleDescription = E(
      'div',
      { class: 'cbi-value-description' },
      ROLE_DESCRIPTIONS.viewer,
    );
    const roleSelect = E(
      'select',
      {
        id: 'nyanpasu-token-role',
        class: 'cbi-input-select',
        change: function (ev) {
          roleDescription.textContent = ROLE_DESCRIPTIONS[ev.target.value];
        },
      },
      ['viewer', 'operator'].map(function (role) {
        return E('option', { value: role }, ROLE_LABELS[role]);
      }),
    );

    ui.showModal(_('New token'), [
      E('div', { class: 'cbi-value' }, [
        E(
          'label',
          { class: 'cbi-value-title', for: 'nyanpasu-token-name' },
          _('Name'),
        ),
        E('div', { class: 'cbi-value-field' }, nameInput),
      ]),
      E('div', { class: 'cbi-value' }, [
        E(
          'label',
          { class: 'cbi-value-title', for: 'nyanpasu-token-role' },
          _('Role'),
        ),
        E('div', { class: 'cbi-value-field' }, [roleSelect, roleDescription]),
      ]),
      E('div', { class: 'right' }, [
        E('button', { class: 'btn', click: ui.hideModal }, _('Cancel')),
        ' ',
        E(
          'button',
          {
            class: 'btn cbi-button-positive important',
            click: ui.createHandlerFn(this, function () {
              const name = nameInput.value.trim();
              if (!name) {
                nameInput.focus();
                return;
              }
              return nrpc
                .createToken(name, roleSelect.value, null)
                .then(function (res) {
                  ui.showModal(_('Token created'), [
                    E('p', _('Copy it now. It will not be shown again.')),
                    E('pre', {}, String(nrpc.unwrap(res).token || '')),
                    E('div', { class: 'right' }, [
                      E(
                        'button',
                        {
                          class: 'btn',
                          click: function () {
                            window.location.reload();
                          },
                        },
                        _('Close'),
                      ),
                    ]),
                  ]);
                })
                .catch(notifyError);
            }),
          },
          _('Create'),
        ),
      ]),
    ]);
    nameInput.focus();
  },

  handleSave: function () {
    const self = this;
    return self.map
      .save(null, true)
      .then(function () {
        const access = self.map.data.data.access;
        return nrpc.setRemoteAccess(
          access.enabled === '1',
          access.listen || 'lan',
          parseInt(access.port, 10) || DEFAULT_PORT,
          access.serve_webui === '1',
          L.toArray(access.lan_allow),
        );
      })
      .then(function (res) {
        nrpc.unwrap(res);
        window.location.reload();
      })
      .catch(notifyError);
  },

  renderSettings: function (remote, networks) {
    const detected = networks.filter(function (n) {
      return n.network;
    });
    const m = new form.JSONMap(
      {
        access: {
          enabled: remote.enabled ? '1' : '0',
          listen: remote.listen === 'local' ? 'local' : 'lan',
          port: String(remote.port || DEFAULT_PORT),
          serve_webui: remote.serve_webui === false ? '0' : '1',
          lan_allow:
            remote.lan_allow && remote.lan_allow.length
              ? remote.lan_allow
              : detected.map(function (n) {
                  return n.network;
                }),
        },
      },
      _('Remote access'),
      _(
        'Use Clash Nyanpasu from a browser or another client without LuCI. Leave it off if you do not need it.',
      ),
    );
    this.map = m;

    const s = m.section(form.NamedSection, 'access', 'access');
    let o;

    o = s.option(form.Flag, 'enabled', _('Enable'));
    o.rmempty = false;

    // Only offered to installations that already use it: a listener on the
    // router itself is of no use to other devices.
    if (remote.listen === 'local') {
      o = s.option(form.ListValue, 'listen', _('Accept connections from'));
      o.value('local', _('This router only'));
      o.value('lan', _('Local network'));
    }

    o = s.option(form.Value, 'port', _('Port'));
    o.datatype = 'port';
    o.rmempty = false;

    o = s.option(
      form.DynamicList,
      'lan_allow',
      _('Allowed networks'),
      detected.length
        ? _('Detected: %s').format(
            detected
              .map(function (n) {
                return n.interface + ' (' + n.network + ')';
              })
              .join(', '),
          )
        : _('No local network detected.'),
    );
    o.datatype = 'cidr';

    o = s.option(
      form.Flag,
      'serve_webui',
      _('Serve the web interface'),
      _('When off, only clients with a token can connect.'),
    );
    o.rmempty = false;

    return m.render();
  },

  render: function (data) {
    const canWrite = L.hasViewPermission();
    const announcedHost = uci.get('nyanpasu', 'main', 'announced_host') || '';
    const remote = resultOf(data[1], null);
    const tls = resultOf(data[2], null);
    const networks = L.toArray(resultOf(data[3], []));
    const tokens = L.toArray(resultOf(data[4], []));
    const sessions = L.toArray(resultOf(data[5], []));

    if (!canWrite || !remote) {
      this.handleSave = null;
      this.handleReset = null;
      return E('div', { class: 'cbi-map' }, [
        E('h2', {}, _('Remote access')),
        E(
          'div',
          { class: 'alert-message ' + (canWrite ? 'warning' : 'notice') },
          canWrite
            ? _('Start the service to manage remote access.')
            : _('Sign in with write access to manage remote access.'),
        ),
        remote
          ? E('div', { class: 'cbi-section' }, [
              nrpc.table([
                [
                  _('Remote access'),
                  remote.enabled ? _('Enabled') : _('Disabled'),
                ],
                [_('Port'), String(remote.port || DEFAULT_PORT)],
              ]),
            ])
          : '',
      ]);
    }

    const origin = nrpc.resolveWebuiOrigin(remote, announcedHost);
    const authority = (tls && tls.authority) || {};
    const fingerprint =
      authority.sha256 ||
      authority.fingerprint ||
      (remote.tls && remote.tls.fingerprint);

    const connect = [];
    if (remote.enabled && remote.serve_webui !== false && origin) {
      connect.push([
        _('Web interface'),
        origin,
        E(
          'button',
          {
            class: 'btn cbi-button-action',
            click: ui.createHandlerFn(this, 'handleOpenWebui', origin),
          },
          _('Open'),
        ),
      ]);
    }
    connect.push(
      [
        _('Certificate'),
        _('Install and trust it on each device before the first visit.'),
        E(
          'button',
          {
            class: 'btn cbi-button-action',
            click: ui.createHandlerFn(this, 'handleDownloadCa'),
          },
          _('Download'),
        ),
      ],
      [
        _('SHA-256 fingerprint'),
        fingerprint ? wrappable(fingerprint) : _('Not generated yet'),
        fingerprint
          ? E(
              'button',
              {
                class: 'btn cbi-button-negative',
                click: ui.createHandlerFn(this, 'handleResetTls'),
              },
              _('Reset'),
            )
          : '',
      ],
    );

    const revokeButton = function (revoke, id) {
      return E(
        'button',
        {
          class: 'btn cbi-button-negative',
          click: ui.createHandlerFn(this, function () {
            return this.handleAction(revoke(id));
          }),
        },
        _('Revoke'),
      );
    }.bind(this);
    const credentials = tokens
      .map(function (token) {
        return [
          token.name || token.id,
          _('Token, %s').format(roleLabel(token)),
          revokeButton(nrpc.revokeToken, token.id),
        ];
      })
      .concat(
        sessions.map(function (session) {
          return [
            _('Browser session'),
            roleLabel(session),
            revokeButton(nrpc.revokeSession, session.id),
          ];
        }),
      );

    return this.renderSettings(remote, networks).then(
      function (settings) {
        return E(
          [],
          [
            settings,
            E('div', { class: 'cbi-section' }, [
              E('h3', {}, _('Connect a device')),
              nrpc.table(connect),
            ]),
            E('div', { class: 'cbi-section' }, [
              E('h3', {}, _('Tokens and sessions')),
              credentials.length
                ? nrpc.table(credentials)
                : E('p', {}, _('No tokens or sessions.')),
              E(
                'p',
                {},
                E(
                  'button',
                  {
                    class: 'btn cbi-button-add',
                    click: ui.createHandlerFn(this, 'handleCreateToken'),
                  },
                  _('New token'),
                ),
              ),
            ]),
          ],
        );
      }.bind(this),
    );
  },

  handleSaveApply: null,
});
