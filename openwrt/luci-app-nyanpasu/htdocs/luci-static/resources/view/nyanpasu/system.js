'use strict';
'require view';
'require form';
'require uci';
'require nyanpasu.rpc as nrpc';

const GEODATA_FILES = ['geoip.dat', 'geosite.dat', 'country.mmdb'];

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
    const svc = data[1] || {};
    const geodata = svc.geodata || {};
    const missingGeodata = GEODATA_FILES.filter(function (name) {
      return !geodata[name] || !geodata[name].present;
    });

    const m = new form.Map(
      'nyanpasu',
      _('Settings'),
      _('How the service starts on this router, and where its files are.'),
    );

    let s;
    let o;

    s = m.section(form.NamedSection, 'main', 'nyanpasu', _('Startup'));

    o = s.option(
      form.Flag,
      'enabled',
      _('Enable service'),
      _('Start automatically at boot.'),
    );
    o.rmempty = false;

    o = s.option(
      form.Value,
      'start_delay',
      _('Boot delay (seconds)'),
      _('0 to 600. Does not affect starting by hand.'),
    );
    o.datatype = 'range(0,600)';
    o.placeholder = '0';
    o.optional = true;

    o = s.option(
      form.Flag,
      'wait_for_wan',
      _('Wait for the internet connection'),
      _('At boot, wait up to 60 seconds, then start anyway.'),
    );
    o.default = '0';
    o.rmempty = false;

    o = s.option(
      form.Value,
      'restart_cron',
      _('Scheduled restart'),
      _(
        'Cron expression: minute, hour, day, month, weekday. Leave empty for no scheduled restart.',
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

    s = m.section(form.NamedSection, 'main', 'nyanpasu', _('Files'));

    o = s.option(
      form.Value,
      'core_bin',
      _('Core program'),
      svc.core_bin_present
        ? _('Found.')
        : _('Not found. Install the mihomo package or set another path.'),
    );
    o.default = '/usr/bin/mihomo';

    o = s.option(
      form.Value,
      'geodata_dir',
      _('Geodata directory'),
      missingGeodata.length
        ? _('Missing files: %s').format(missingGeodata.join(', '))
        : _('All files found.'),
    );
    o.default = '/usr/share/nyanpasu/geodata';

    o = s.option(
      form.ListValue,
      'traffic_db',
      _('Traffic history'),
      _('Neither option writes to flash storage.'),
    );
    o.value('off', _('Off, live data only'));
    o.value('memory', _('In memory, lost on restart'));
    o.default = 'off';

    o = s.option(
      form.Value,
      'announced_host',
      _('Extra certificate hostname'),
      _('Set this to use another hostname for remote access.'),
    );
    o.placeholder = 'router.lan';
    o.optional = true;

    s = m.section(form.NamedSection, 'main', 'nyanpasu', _('Security'));

    o = s.option(
      form.Flag,
      'scripts_enabled',
      _('Allow transform scripts'),
      _('Run JavaScript and Lua from profiles in a sandbox.'),
    );
    o.default = '0';
    o.rmempty = false;

    o = s.option(
      form.Flag,
      'allow_insecure_http_embed',
      _('Allow opening the app over HTTP'),
      _(
        'For testing only. Your LuCI session and subscription links are sent unencrypted.',
      ),
    );
    o.default = '0';
    o.rmempty = false;

    return m.render();
  },
});
