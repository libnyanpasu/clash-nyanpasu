'use strict';
'require view';
'require ui';
'require nyanpasu.rpc as nrpc';

return view.extend({
  load: function () {
    const canWrite = L.hasViewPermission();
    const tasks = [
      nrpc.remoteStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.tlsInfo().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.listLocalNetworks().catch(function (err) {
        return { ok: false, error: err.message };
      }),
    ];
    if (canWrite) {
      tasks.push(
        nrpc.listTokens().catch(function (err) {
          return { ok: false, error: err.message };
        }),
      );
      tasks.push(
        nrpc.listSessions().catch(function (err) {
          return { ok: false, error: err.message };
        }),
      );
    }
    return Promise.all(tasks);
  },

  render: function (data) {
    const canWrite = L.hasViewPermission();
    const remote = data[0] && data[0].ok ? data[0].result : null;
    const tls = data[1] && data[1].ok ? data[1].result : null;
    const networks =
      data[2] && data[2].ok && Array.isArray(data[2].result)
        ? data[2].result
        : [];
    const tokens =
      canWrite && data[3] && data[3].ok && Array.isArray(data[3].result)
        ? data[3].result
        : [];
    const sessions =
      canWrite && data[4] && data[4].ok && Array.isArray(data[4].result)
        ? data[4].result
        : [];

    const sections = [
      E('h2', {}, _('Clash Nyanpasu — Remote Access & Credentials')),
    ];

    if (!canWrite) {
      sections.push(
        E(
          'div',
          { class: 'alert-message notice' },
          _(
            'Read-only LuCI session: remote access summary only. Token and session administration require write access.',
          ),
        ),
      );
      sections.push(
        E('div', { class: 'cbi-section' }, [
          E(
            'p',
            {},
            _('LAN HTTPS: %s (Port %s)').format(
              remote && remote.enabled ? _('Enabled') : _('Disabled'),
              remote && remote.port ? String(remote.port) : '7899',
            ),
          ),
          E(
            'p',
            {},
            _('CA Fingerprint: %s').format(
              (tls &&
                tls.authority &&
                (tls.authority.sha256 || tls.authority.fingerprint)) ||
                (remote && remote.tls && remote.tls.fingerprint) ||
                _('Not generated'),
            ),
          ),
        ]),
      );
      return E('div', { class: 'cbi-map' }, sections);
    }

    // --- Remote Access Listener Form (direct rpcd -> nyanpasu-core single source of truth) ---
    const enabledInput = E('input', {
      type: 'checkbox',
      checked: remote && remote.enabled ? 'checked' : null,
    });
    const listenSelect = E('select', { class: 'cbi-input-select' }, [
      E(
        'option',
        {
          value: 'lan',
          selected: !remote || remote.listen !== 'local' ? 'selected' : null,
        },
        _('LAN (self-signed HTTPS + CIDR allowlist)'),
      ),
      E(
        'option',
        {
          value: 'local',
          selected: remote && remote.listen === 'local' ? 'selected' : null,
        },
        _('Loopback only (127.0.0.1 / ::1)'),
      ),
    ]);
    const portInput = E('input', {
      type: 'number',
      min: '1',
      max: '65535',
      class: 'cbi-input-text',
      value: String((remote && remote.port) || 7899),
    });
    const webuiInput = E('input', {
      type: 'checkbox',
      checked: !remote || remote.serve_webui !== false ? 'checked' : null,
    });
    const initialAllow =
      remote && Array.isArray(remote.lan_allow) && remote.lan_allow.length
        ? remote.lan_allow
        : networks
            .map(function (n) {
              return n.network;
            })
            .filter(Boolean);
    const lanAllowInput = E(
      'textarea',
      {
        rows: '4',
        class: 'cbi-input-textarea',
        placeholder: '192.168.1.0/24\nfd00::/64',
      },
      initialAllow.join('\n'),
    );

    const detectedHint = networks.length
      ? _('Detected local subnets: %s').format(
          networks
            .map(function (n) {
              return n.interface + ' (' + n.network + ')';
            })
            .join(', '),
        )
      : _('No active non-link-local LAN subnet detected.');

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('HTTP / WebUI Listener Policy')),
        E(
          'p',
          { class: 'cbi-section-descr' },
          _(
            'OpenWrt enforces self-signed TLS, mandatory authentication, and an always-on local management socket. Changes apply directly to nyanpasu-core.',
          ),
        ),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Enable LAN HTTPS Listener'),
          ),
          E('div', { class: 'cbi-value-field' }, [enabledInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('Listen Scope')),
          E('div', { class: 'cbi-value-field' }, [listenSelect]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('HTTPS Port')),
          E('div', { class: 'cbi-value-field' }, [portInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('Serve React WebUI')),
          E('div', { class: 'cbi-value-field' }, [webuiInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Allowed LAN CIDRs (one per line)'),
          ),
          E('div', { class: 'cbi-value-field' }, [
            lanAllowInput,
            E('div', { class: 'cbi-value-description' }, detectedHint),
          ]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, ''),
          E('div', { class: 'cbi-value-field' }, [
            E(
              'button',
              {
                class: 'btn cbi-button-apply',
                click: ui.createHandlerFn(this, function () {
                  const cidrs = lanAllowInput.value
                    .split(/[\s,;]+/)
                    .map(function (s) {
                      return s.trim();
                    })
                    .filter(Boolean);
                  return nrpc
                    .setRemoteAccess(
                      Boolean(enabledInput.checked),
                      listenSelect.value,
                      parseInt(portInput.value, 10) || 7899,
                      Boolean(webuiInput.checked),
                      cidrs,
                    )
                    .then(function (res) {
                      nrpc.unwrap(res);
                      ui.addNotification(
                        null,
                        E('p', _('Remote access settings saved.')),
                        'info',
                      );
                      window.location.reload();
                    })
                    .catch(function (err) {
                      ui.addNotification(
                        null,
                        E('p', String(err.message || err)),
                        'error',
                      );
                    });
                }),
              },
              _('Apply Remote Access Policy'),
            ),
          ]),
        ]),
      ]),
    );

    // --- TLS Authority ---
    const caFp =
      (tls &&
        tls.authority &&
        (tls.authority.sha256 || tls.authority.fingerprint)) ||
      (remote && remote.tls && remote.tls.fingerprint) ||
      _('Not generated');
    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Self-Signed TLS Certificate Authority')),
        E('p', {}, [E('strong', {}, _('CA SHA-256: ')), E('code', {}, caFp)]),
        E('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [
          E(
            'button',
            {
              class: 'btn cbi-button-action',
              click: ui.createHandlerFn(this, function () {
                return nrpc
                  .exportCaPem()
                  .then(function (res) {
                    const pem = nrpc.unwrap(res);
                    if (!pem)
                      throw new Error(
                        _('CA certificate is not available yet.'),
                      );
                    nrpc.downloadTextFile(
                      'nyanpasu-ca.crt',
                      pem,
                      'application/x-x509-ca-cert',
                    );
                  })
                  .catch(function (err) {
                    ui.addNotification(
                      null,
                      E('p', String(err.message || err)),
                      'error',
                    );
                  });
              }),
            },
            _('Download CA PEM (.crt)'),
          ),
          E(
            'button',
            {
              class: 'btn cbi-button-negative',
              click: ui.createHandlerFn(this, function () {
                if (
                  !window.confirm(
                    _(
                      'Reset TLS certificate? Existing browsers and pinned clients will need to trust the new CA.',
                    ),
                  )
                ) {
                  return;
                }
                return nrpc
                  .resetTls()
                  .then(function (res) {
                    nrpc.unwrap(res);
                    ui.addNotification(
                      null,
                      E('p', _('TLS certificate rotated.')),
                      'info',
                    );
                    window.location.reload();
                  })
                  .catch(function (err) {
                    ui.addNotification(
                      null,
                      E('p', String(err.message || err)),
                      'error',
                    );
                  });
              }),
            },
            _('Rotate / Reset TLS CA'),
          ),
        ]),
      ]),
    );

    // --- Access Tokens (viewer / operator ONLY per Q5, with sensitive command disclosure) ---
    const tokenNameInput = E('input', {
      type: 'text',
      class: 'cbi-input-text',
      placeholder: 'my-laptop',
    });
    const tokenRoleSelect = E('select', { class: 'cbi-input-select' }, [
      E(
        'option',
        { value: 'operator' },
        _('operator (proxy/profile operations, no host/system/remote admin)'),
      ),
      E(
        'option',
        { value: 'viewer' },
        _('viewer (read-only proxy/profile/log observations)'),
      ),
    ]);
    const sensitiveListEl = E('ul', { style: 'margin:4px 0 0 18px;' });
    const renderSensitivePreview = function (role) {
      while (sensitiveListEl.firstChild)
        sensitiveListEl.removeChild(sensitiveListEl.firstChild);
      (nrpc.roleSensitiveCommands[role] || []).forEach(function (item) {
        sensitiveListEl.appendChild(E('li', {}, item));
      });
    };
    renderSensitivePreview(tokenRoleSelect.value);
    tokenRoleSelect.addEventListener('change', function () {
      renderSensitivePreview(tokenRoleSelect.value);
    });

    const mintedBox = E('div', { style: 'margin-top:8px;' });
    const tokenRows = tokens.map(function (tok) {
      return E('tr', { class: 'tr' }, [
        E('td', { class: 'td' }, tok.name || tok.id),
        E('td', { class: 'td' }, (tok.grant && tok.grant.role) || 'custom'),
        E('td', { class: 'td' }, String(tok.status || 'active')),
        E('td', { class: 'td right' }, [
          E(
            'button',
            {
              class: 'btn cbi-button-negative',
              click: ui.createHandlerFn(this, function () {
                return nrpc
                  .revokeToken(tok.id)
                  .then(function (res) {
                    nrpc.unwrap(res);
                    window.location.reload();
                  })
                  .catch(function (err) {
                    ui.addNotification(
                      null,
                      E('p', String(err.message || err)),
                      'error',
                    );
                  });
              }),
            },
            _('Revoke'),
          ),
        ]),
      ]);
    }, this);

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Access Tokens (Viewer / Operator Only)')),
        E(
          'p',
          { class: 'cbi-section-descr' },
          _(
            'OpenWrt restricts HTTP tokens to viewer or operator roles. All HTTP tokens remain capped by the server OpenWrt allowlist.',
          ),
        ),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('Token Name')),
          E('div', { class: 'cbi-value-field' }, [tokenNameInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('Role')),
          E('div', { class: 'cbi-value-field' }, [
            tokenRoleSelect,
            E('div', { class: 'cbi-value-description' }, [
              E('strong', {}, _('Reachable sensitive commands:')),
              sensitiveListEl,
            ]),
          ]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, ''),
          E('div', { class: 'cbi-value-field' }, [
            E(
              'button',
              {
                class: 'btn cbi-button-positive',
                click: ui.createHandlerFn(this, function () {
                  const name = tokenNameInput.value.trim();
                  if (!name) {
                    ui.addNotification(
                      null,
                      E('p', _('Enter a token name first.')),
                      'error',
                    );
                    return;
                  }
                  return nrpc
                    .createToken(name, tokenRoleSelect.value, null)
                    .then(function (res) {
                      const created = nrpc.unwrap(res);
                      mintedBox.innerHTML = '';
                      mintedBox.appendChild(
                        E('div', { class: 'alert-message warning' }, [
                          E(
                            'p',
                            {},
                            _(
                              'Copy this token now; it will not be shown again:',
                            ),
                          ),
                          E(
                            'pre',
                            { style: 'user-select:all;' },
                            String(created.token || ''),
                          ),
                        ]),
                      );
                    })
                    .catch(function (err) {
                      ui.addNotification(
                        null,
                        E('p', String(err.message || err)),
                        'error',
                      );
                    });
                }),
              },
              _('Create Token'),
            ),
            mintedBox,
          ]),
        ]),
        E(
          'table',
          { class: 'table', style: 'margin-top:12px;' },
          [
            E('tr', { class: 'tr table-titles' }, [
              E('th', { class: 'th' }, _('Name')),
              E('th', { class: 'th' }, _('Role')),
              E('th', { class: 'th' }, _('Status')),
              E('th', { class: 'th right' }, _('Action')),
            ]),
          ].concat(
            tokenRows.length
              ? tokenRows
              : [
                  E('tr', { class: 'tr' }, [
                    E(
                      'td',
                      { class: 'td', colspan: '4' },
                      _('No access tokens issued.'),
                    ),
                  ]),
                ],
          ),
        ),
      ]),
    );

    // --- Active Browser Sessions ---
    const sessionRows = sessions.map(function (sess) {
      return E('tr', { class: 'tr' }, [
        E('td', { class: 'td' }, String(sess.id || '')),
        E('td', { class: 'td' }, (sess.grant && sess.grant.role) || 'operator'),
        E('td', { class: 'td right' }, [
          E(
            'button',
            {
              class: 'btn cbi-button-negative',
              click: ui.createHandlerFn(this, function () {
                return nrpc
                  .revokeSession(sess.id)
                  .then(function (res) {
                    nrpc.unwrap(res);
                    window.location.reload();
                  })
                  .catch(function (err) {
                    ui.addNotification(
                      null,
                      E('p', String(err.message || err)),
                      'error',
                    );
                  });
              }),
            },
            _('Revoke'),
          ),
        ]),
      ]);
    }, this);

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Active Browser Sessions')),
        E(
          'table',
          { class: 'table' },
          [
            E('tr', { class: 'tr table-titles' }, [
              E('th', { class: 'th' }, _('Session ID')),
              E('th', { class: 'th' }, _('Role')),
              E('th', { class: 'th right' }, _('Action')),
            ]),
          ].concat(
            sessionRows.length
              ? sessionRows
              : [
                  E('tr', { class: 'tr' }, [
                    E(
                      'td',
                      { class: 'td', colspan: '3' },
                      _('No active WebUI browser sessions.'),
                    ),
                  ]),
                ],
          ),
        ),
      ]),
    );

    return E('div', { class: 'cbi-map' }, sections);
  },

  handleSaveApply: null,
  handleSave: null,
  handleReset: null,
});
