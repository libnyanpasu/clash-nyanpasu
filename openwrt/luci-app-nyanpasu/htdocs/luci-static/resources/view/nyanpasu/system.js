'use strict';
'require view';
'require form';
'require uci';
'require ui';
'require nyanpasu.rpc as nrpc';

return view.extend({
  load: function () {
    return Promise.all([
      uci.load('nyanpasu'),
      nrpc.serviceStatus().catch(function (err) {
        return { ok: false, error: err.message };
      }),
    ]);
  },

  render: function (data) {
    const canWrite = L.hasViewPermission();
    const svc = data[1] || {};
    const geodata = svc.geodata || {};

    const m = new form.Map(
      'nyanpasu',
      _('Clash Nyanpasu — System & Storage'),
      _(
        'Bootstrap paths, core binary, geodata readiness, and security policies. Runtime, logs, cache, jobs, and Mihomo working_dir reside on tmpfs to protect router Flash.',
      ),
    );

    const s = m.section(
      form.NamedSection,
      'main',
      'nyanpasu',
      _('Host Bootstrap Settings (UCI)'),
    );
    s.addremove = false;

    let o;
    o = s.option(
      form.Flag,
      'enabled',
      _('Enable Service'),
      _('Start nyanpasu-server automatically via procd.'),
    );
    o.rmempty = false;

    o = s.option(
      form.Value,
      'core_bin',
      _('Core Binary Path'),
      _('Explicit path to the proxy core binary (default /usr/bin/mihomo).'),
    );
    o.default = '/usr/bin/mihomo';

    o = s.option(
      form.Value,
      'geodata_dir',
      _('Geodata Directory'),
      _(
        'Read-only directory containing geoip.dat, geosite.dat, and country.mmdb.',
      ),
    );
    o.default = '/usr/share/nyanpasu/geodata';

    o = s.option(
      form.Value,
      'announced_host',
      _('Announced Hostname (Optional)'),
      _(
        'Extra router hostname or FQDN included in dynamic TLS certificate SANs.',
      ),
    );
    o.optional = true;

    o = s.option(
      form.ListValue,
      'traffic_db',
      _('Traffic TSDB Persistence'),
      _('Keep off or memory on internal Flash routers to prevent write wear.'),
    );
    o.value('off', _('Off (real-time stream only — recommended for Flash)'));
    o.value('memory', _('Memory (volatile RAM, lost on restart)'));
    o.default = 'off';

    o = s.option(
      form.Value,
      'start_delay',
      _('Start Delay at Boot (seconds)'),
      _(
        'Wait this many seconds after boot before starting the service. The wait runs in the background and never delays other services. Manual starts are not delayed. 0 starts immediately.',
      ),
    );
    o.datatype = 'range(0,600)';
    o.placeholder = '0';
    o.optional = true;

    o = s.option(
      form.Flag,
      'wait_for_wan',
      _('Wait for WAN at Boot'),
      _(
        'At boot, hold the start until the router has a default route, up to 60 seconds (then start anyway). Useful when subscriptions must be fetched right away.',
      ),
    );
    o.default = '0';
    o.rmempty = false;

    o = s.option(
      form.Value,
      'restart_cron',
      _('Scheduled Restart (cron)'),
      _(
        "Optional five-field cron expression (minute hour day month weekday), for example 0 4 * * *. The service then restarts on that schedule through one entry in root's crontab, which is removed when this is empty or the service is disabled or stopped.",
      ),
    );
    o.placeholder = '0 4 * * *';
    o.optional = true;
    o.validate = function (section_id, value) {
      if (value == null || value === '') return true;
      if (!/^[0-9*/,-]+( +[0-9*/,-]+){4}$/.test(value.trim())) {
        return _(
          'Expected five fields of digits, *, /, , and - separated by spaces.',
        );
      }
      return true;
    };

    o = s.option(
      form.Flag,
      'scripts_enabled',
      _('Enable Profile Transform Scripts (JS/Lua)'),
      _(
        'Disabled by default on OpenWrt for defense-in-depth. When enabled, Lua/JS run inside hardened sandboxes with memory/instruction caps.',
      ),
    );
    o.default = '0';
    o.rmempty = false;

    o = s.option(
      form.Flag,
      'allow_insecure_http_embed',
      _('Allow Embedded App over Plain HTTP'),
      _(
        'Warning: only enable this for local development or testing without TLS. Over plain HTTP the embedded app transmits your LuCI session, subscription links and configuration unencrypted, and browser features that need a secure context are limited. Keep it off and open LuCI over HTTPS.',
      ),
    );
    o.default = '0';
    o.rmempty = false;

    return m.render().then(function (mapEl) {
      const geoRows = ['geoip.dat', 'geosite.dat', 'country.mmdb'].map(
        function (name) {
          const info = geodata[name] || { present: false, size_bytes: 0 };
          return E('tr', { class: 'tr' }, [
            E('td', { class: 'td' }, name),
            E(
              'td',
              { class: 'td' },
              info.present ? _('Present') : _('Missing'),
            ),
            E(
              'td',
              { class: 'td' },
              info.present ? String(info.size_bytes) + ' B' : '-',
            ),
          ]);
        },
      );

      const diagSection = E('div', { class: 'cbi-section' }, [
        E('h3', {}, _('Core & Geodata Readiness')),
        E('p', {}, [
          E('strong', {}, _('Core Binary: ')),
          E('code', {}, svc.core_bin || '/usr/bin/mihomo'),
          ' — ',
          svc.core_bin_present
            ? _('Found')
            : _('Missing (install mihomo package or set core_bin)'),
        ]),
        E(
          'table',
          { class: 'table' },
          [
            E('tr', { class: 'tr table-titles' }, [
              E('th', { class: 'th' }, _('Geodata File')),
              E('th', { class: 'th' }, _('Status')),
              E('th', { class: 'th' }, _('Size')),
            ]),
          ].concat(geoRows),
        ),
      ]);

      mapEl.appendChild(diagSection);

      if (canWrite) {
        mapEl.appendChild(
          E('div', { class: 'cbi-section' }, [
            E('h3', {}, _('Maintenance')),
            E(
              'button',
              {
                class: 'btn cbi-button-reset',
                disabled: !svc.running ? 'disabled' : null,
                click: ui.createHandlerFn(this, function () {
                  return nrpc
                    .clearCoreLogs()
                    .then(function (res) {
                      nrpc.unwrap(res);
                      ui.addNotification(
                        null,
                        E('p', _('Core logs cleared.')),
                        'info',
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
              _('Clear Core Logs'),
            ),
          ]),
        );
      }

      return mapEl;
    });
  },
});
