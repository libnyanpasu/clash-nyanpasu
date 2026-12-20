'use strict';
'require view';
'require ui';
'require nyanpasu.rpc as nrpc';

return view.extend({
  load: function () {
    return Promise.all([
      nrpc.netDiagnostics().catch(function (err) {
        return { ok: false, error: err.message };
      }),
      nrpc.listLocalNetworks().catch(function (err) {
        return { ok: false, error: err.message };
      }),
    ]);
  },

  render: function (data) {
    const canWrite = L.hasViewPermission();
    const diag = data[0] && data[0].ok ? data[0].result : null;
    const networks =
      data[1] && data[1].ok && Array.isArray(data[1].result)
        ? data[1].result
        : [];

    const sections = [
      E('h2', {}, _('Clash Nyanpasu — Transparent Proxy & DNS (Network)')),
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Kernel & Conflict Diagnostics')),
        E(
          'p',
          { class: 'cbi-section-descr' },
          _(
            'Transparent proxy settings are stored in nyanpasu-core (single source of truth) and executed by the isolated nyanpasu-netd helper in table inet nyanpasu. Management ports (SSH/LuCI/WebUI) are hardcoded exempt.',
          ),
        ),
        E(
          'pre',
          { style: 'max-height:260px;overflow:auto;' },
          diag
            ? JSON.stringify(diag, null, 2)
            : _(
                'Diagnostics unavailable (ensure nyanpasu-server and nyanpasu-tproxy are running).',
              ),
        ),
      ]),
    ];

    if (!canWrite) {
      sections.push(
        E(
          'div',
          { class: 'alert-message notice' },
          _(
            'Read-only LuCI session: diagnostics summary only. Sign in with write permissions to configure transparent proxy or trigger emergency cleanup.',
          ),
        ),
      );
      return E('div', { class: 'cbi-map' }, sections);
    }

    const enabledInput = E('input', { type: 'checkbox' });
    const modeSelect = E('select', { class: 'cbi-input-select' }, [
      E(
        'option',
        { value: 'tproxy' },
        _('TProxy (IPv4 TCP+UDP — recommended default)'),
      ),
      E('option', { value: 'redirect' }, _('Redirect (TCP NAT redirect)')),
      E(
        'option',
        { value: 'tun' },
        _('TUN (requires hardware flow offloading disabled)'),
      ),
    ]);
    const dnsModeSelect = E('select', { class: 'cbi-input-select' }, [
      E(
        'option',
        { value: 'nftables_redirect' },
        _(
          'Mode B: nftables port 53 hijack (zero dnsmasq edits, .lan/PTR via 127.0.0.1:53)',
        ),
      ),
      E(
        'option',
        { value: 'dnsmasq_ram_fragment' },
        _('Mode A: dnsmasq RAM fragment (/tmp/dnsmasq.*.d, zero Flash writes)'),
      ),
    ]);
    const ipv6Input = E('input', { type: 'checkbox' });
    const dotInput = E('input', { type: 'checkbox' });
    const quicInput = E('input', { type: 'checkbox' });
    const lanIfInput = E('input', {
      type: 'text',
      class: 'cbi-input-text',
      value: 'br-lan',
    });
    const bypassMacInput = E('textarea', {
      rows: '3',
      class: 'cbi-input-textarea',
      placeholder: 'aa:bb:cc:dd:ee:ff',
    });
    const bypassIpInput = E('textarea', {
      rows: '3',
      class: 'cbi-input-textarea',
      placeholder: '192.168.1.50/32',
    });
    const bypassPortInput = E('input', {
      type: 'text',
      class: 'cbi-input-text',
      placeholder: '22, 443, 51820',
    });
    const allowMacInput = E('textarea', {
      rows: '3',
      class: 'cbi-input-textarea',
      placeholder: 'aa:bb:cc:dd:ee:ff',
    });
    const allowIpv4Input = E('textarea', {
      rows: '3',
      class: 'cbi-input-textarea',
      placeholder: '192.168.1.0/24',
    });
    const allowIpv6Input = E('textarea', {
      rows: '3',
      class: 'cbi-input-textarea',
      placeholder: 'fd00:1::/64',
    });
    const proxyPortInput = E('input', {
      type: 'text',
      class: 'cbi-input-text',
      placeholder: '80, 443, 8080, 1000-2000',
    });

    const detectedIfs = networks
      .map(function (n) {
        return n.interface + ' (' + n.network + ')';
      })
      .join(', ');

    sections.push(
      E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Transparent Proxy Policy')),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Enable Transparent Capture'),
          ),
          E('div', { class: 'cbi-value-field' }, [enabledInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('Capture Mode')),
          E('div', { class: 'cbi-value-field' }, [modeSelect]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, _('DNS Capture Mode')),
          E('div', { class: 'cbi-value-field' }, [dnsModeSelect]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Capture IPv6 Traffic & DNS ([::]:1053)'),
          ),
          E('div', { class: 'cbi-value-field' }, [ipv6Input]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Block LAN DNS-over-TLS (TCP 853)'),
          ),
          E('div', { class: 'cbi-value-field' }, [dotInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Block QUIC (UDP 443) so browsers fall back to TCP'),
          ),
          E('div', { class: 'cbi-value-field' }, [quicInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('LAN Interfaces (comma-separated)'),
          ),
          E('div', { class: 'cbi-value-field' }, [
            lanIfInput,
            E(
              'div',
              { class: 'cbi-value-description' },
              detectedIfs || _('Default: br-lan'),
            ),
          ]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Bypass Client MACs (one per line)'),
          ),
          E('div', { class: 'cbi-value-field' }, [bypassMacInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Bypass Client CIDRs (one per line)'),
          ),
          E('div', { class: 'cbi-value-field' }, [bypassIpInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Bypass Destination Ports (comma-separated)'),
          ),
          E('div', { class: 'cbi-value-field' }, [bypassPortInput]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Allow-only Client MACs (one per line)'),
          ),
          E('div', { class: 'cbi-value-field' }, [
            allowMacInput,
            E(
              'div',
              { class: 'cbi-value-description' },
              _(
                'When any Allow-only list is set, only matching clients are proxied. Bypass lists still win.',
              ),
            ),
          ]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Allow-only Client IPv4 CIDRs (one per line)'),
          ),
          E('div', { class: 'cbi-value-field' }, [allowIpv4Input]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Allow-only Client IPv6 CIDRs (one per line)'),
          ),
          E('div', { class: 'cbi-value-field' }, [allowIpv6Input]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E(
            'label',
            { class: 'cbi-value-title' },
            _('Proxy Only Destination Ports (comma-separated)'),
          ),
          E('div', { class: 'cbi-value-field' }, [
            proxyPortInput,
            E(
              'div',
              { class: 'cbi-value-description' },
              _(
                'Ports or ranges such as 1000-2000. Empty proxies every port. Bypass Destination Ports win; management ports are never intercepted.',
              ),
            ),
          ]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title' }, ''),
          E(
            'div',
            {
              class: 'cbi-value-field',
              style: 'display:flex;gap:8px;flex-wrap:wrap;',
            },
            [
              E(
                'button',
                {
                  class: 'btn cbi-button-apply',
                  click: ui.createHandlerFn(this, function () {
                    const splitLines = function (text) {
                      return text
                        .split(/[\s,;]+/)
                        .map(function (s) {
                          return s.trim();
                        })
                        .filter(Boolean);
                    };
                    const ports = splitLines(bypassPortInput.value)
                      .map(function (p) {
                        return parseInt(p, 10);
                      })
                      .filter(function (n) {
                        return n > 0 && n <= 65535;
                      });
                    const macRe = /^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$/;
                    const v4Re = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/;
                    const v6Re = /^[0-9a-fA-F]*:[0-9a-fA-F:.]*(\/\d{1,3})?$/;
                    const portRe = /^\d{1,5}(-\d{1,5})?$/;
                    const validPortSpec = function (p) {
                      if (!portRe.test(p)) return false;
                      const bounds = p.split('-').map(function (n) {
                        return parseInt(n, 10);
                      });
                      return (
                        bounds[0] >= 1 &&
                        bounds[bounds.length - 1] <= 65535 &&
                        bounds[0] <= bounds[bounds.length - 1]
                      );
                    };
                    const allowMacs = splitLines(allowMacInput.value);
                    const allowIpv4 = splitLines(allowIpv4Input.value);
                    const allowIpv6 = splitLines(allowIpv6Input.value);
                    const proxyPorts = splitLines(proxyPortInput.value);
                    const problems = [].concat(
                      allowMacs.filter(function (m) {
                        return !macRe.test(m);
                      }),
                      allowIpv4.filter(function (c) {
                        return !v4Re.test(c);
                      }),
                      allowIpv6.filter(function (c) {
                        return !v6Re.test(c);
                      }),
                      proxyPorts.filter(function (p) {
                        return !validPortSpec(p);
                      }),
                    );
                    if (problems.length > 0) {
                      ui.addNotification(
                        null,
                        E('p', _('Invalid entries: ') + problems.join(', ')),
                        'error',
                      );
                      return;
                    }
                    const payload = {
                      enabled: Boolean(enabledInput.checked),
                      mode: modeSelect.value,
                      dns_mode: dnsModeSelect.value,
                      ipv6_enabled: Boolean(ipv6Input.checked),
                      block_dot_853: Boolean(dotInput.checked),
                      block_quic: Boolean(quicInput.checked),
                      lan_interfaces: splitLines(lanIfInput.value),
                      acl: {
                        bypass_macs: splitLines(bypassMacInput.value),
                        bypass_ipv4: splitLines(bypassIpInput.value),
                        bypass_dst_ports: ports,
                        allow_macs: allowMacs,
                        allow_ipv4: allowIpv4,
                        allow_ipv6: allowIpv6,
                        proxy_dst_ports: proxyPorts,
                      },
                    };
                    return nrpc
                      .netReconcile(payload)
                      .then(function (res) {
                        nrpc.unwrap(res);
                        ui.addNotification(
                          null,
                          E(
                            'p',
                            _('Transparent proxy configuration reconciled.'),
                          ),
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
                _('Apply Transparent Proxy Policy'),
              ),
              E(
                'button',
                {
                  class: 'btn cbi-button-negative',
                  click: ui.createHandlerFn(this, function () {
                    if (
                      !window.confirm(
                        _(
                          'Immediately remove table inet nyanpasu, policy routing, and RAM dnsmasq fragments to restore direct LAN connectivity?',
                        ),
                      )
                    ) {
                      return;
                    }
                    return nrpc
                      .netCleanup()
                      .then(function (res) {
                        nrpc.unwrap(res);
                        ui.addNotification(
                          null,
                          E(
                            'p',
                            _(
                              'Emergency cleanup complete. Direct LAN routing and native DNS restored.',
                            ),
                          ),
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
                _('Emergency Cleanup (Restore Direct LAN)'),
              ),
            ],
          ),
        ]),
      ]),
    );

    return E('div', { class: 'cbi-map' }, sections);
  },

  handleSaveApply: null,
  handleSave: null,
  handleReset: null,
});
