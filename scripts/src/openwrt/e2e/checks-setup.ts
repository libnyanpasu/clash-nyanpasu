/**
 * Install, service-identity and ubus/ACL checks.
 */

import {
  expect,
  getPath,
  parseJson,
  pidOf,
  procStatus,
  startService,
  ubusCall,
  waitFor,
  waitForServer,
  type E2eCheck,
  type E2eContext,
} from './helpers.ts'
import {
  E2E_KMOD_DEPS,
  E2E_PACKAGE_NAMES,
  E2E_RUNTIME_DEPS,
  installFeedCommand,
  installLocalCommand,
  isInstalledCommand,
  shellQuote,
  updateIndexCommand,
} from './podman.ts'

/** Files each package must install. */
export const EXPECTED_FILES: Record<string, string[]> = {
  nyanpasu: [
    '/usr/bin/nyanpasu-server',
    '/usr/bin/nyanpasu-cli',
    '/usr/libexec/rpcd/nyanpasu',
    '/etc/init.d/nyanpasu',
    '/etc/config/nyanpasu',
    '/lib/upgrade/keep.d/nyanpasu',
  ],
  'nyanpasu-webui': ['/usr/share/nyanpasu/webui/index.html.gz'],
  'luci-app-nyanpasu': [
    '/usr/share/luci/menu.d/luci-app-nyanpasu.json',
    '/usr/share/rpcd/acl.d/luci-app-nyanpasu.json',
    '/usr/share/ucode/luci/nyanpasu_app.uc',
    '/www/cgi-bin/nyanpasu-ui',
    '/www/luci-static/resources/nyanpasu/rpc.js',
    '/www/luci-static/resources/nyanpasu/embed.js',
    '/www/luci-static/resources/view/nyanpasu/overview.js',
    '/www/luci-static/resources/view/nyanpasu/network.js',
    '/www/luci-static/resources/view/nyanpasu/access.js',
    '/www/luci-static/resources/view/nyanpasu/system.js',
  ],
  'nyanpasu-tproxy': [
    '/usr/bin/nyanpasu-netd',
    '/etc/init.d/nyanpasu-netd',
    '/usr/share/nyanpasu/fw4-include.sh',
    '/etc/hotplug.d/iface/99-nyanpasu',
  ],
}

async function installDeps(ctx: E2eContext) {
  const { container, target } = ctx
  const format = target.packageFormat
  await container.sh('mkdir -p /var/lock')
  await container.sh(updateIndexCommand(format), { timeoutMs: 300_000 })
  const deps = [...E2E_RUNTIME_DEPS, ...E2E_KMOD_DEPS]
  await container.sh(installFeedCommand(format, deps), { timeoutMs: 600_000 })
  // Images differ in how much of LuCI they ship; the bare snapshot has none.
  await container.sh(
    installFeedCommand(format, ['uhttpd', 'uhttpd-mod-ubus', 'luci-light']),
    { timeoutMs: 600_000 },
  )
  // Optional: lets uhttpd serve HTTPS for the embed gate check. Most images already carry a
  // ustream-ssl backend; only add one when there is none (they conflict with each other).
  await container.exec(
    [
      installFeedCommand(format, ['px5g-mbedtls']),
      `ls /usr/lib/libustream-*.so >/dev/null 2>&1 || ${installFeedCommand(format, ['libustream-mbedtls'])}`,
    ].join(' ; '),
    { timeoutMs: 300_000 },
  )
  await container.sh(
    '/etc/init.d/rpcd enable; /etc/init.d/uhttpd enable; /etc/init.d/rpcd restart; /etc/init.d/uhttpd restart',
  )
}

/** Copies the package files into the container (its `/tmp` is cleared by a restart). */
export async function stagePackages(ctx: E2eContext): Promise<string[]> {
  await ctx.container.sh('rm -rf /tmp/e2e-pkgs; mkdir -p /tmp/e2e-pkgs')
  const paths: string[] = []
  for (const name of E2E_PACKAGE_NAMES) {
    const file = ctx.packageFiles[name]
    expect(file, `missing package file for ${name}`)
    await ctx.container.copyIn(
      `${ctx.packagesDir}/${file}`,
      `/tmp/e2e-pkgs/${file}`,
    )
    paths.push(`/tmp/e2e-pkgs/${file}`)
  }
  return paths
}

async function installPackages(ctx: E2eContext) {
  const { container, target } = ctx
  const paths = await stagePackages(ctx)
  await container.sh(installLocalCommand(target.packageFormat, paths), {
    timeoutMs: 600_000,
  })
  // The core is a separate package in a real deployment; install it as `core_bin`.
  const coreBin =
    (await container.sh(
      'uci -q get nyanpasu.main.core_bin || echo /usr/bin/mihomo',
    )) || '/usr/bin/mihomo'
  await container.copyIn(ctx.coreBinary, coreBin)
  await container.sh(`chmod 0755 ${shellQuote(coreBin)}`)
}

export const SETUP_CHECKS: E2eCheck[] = [
  {
    name: 'install.deps',
    critical: true,
    run: async (ctx) => {
      await installDeps(ctx)
    },
  },
  {
    name: 'install.packages',
    critical: true,
    run: async (ctx) => {
      await installPackages(ctx)
      for (const name of E2E_PACKAGE_NAMES) {
        await ctx.container.sh(
          isInstalledCommand(ctx.target.packageFormat, name),
        )
      }
    },
  },
  {
    name: 'install.files',
    run: async ({ container }) => {
      const missing: string[] = []
      for (const files of Object.values(EXPECTED_FILES)) {
        for (const file of files) {
          const result = await container.exec(`[ -e ${shellQuote(file)} ]`)
          if (result.code !== 0) missing.push(file)
        }
      }
      expect(missing.length === 0, `missing files: ${missing.join(', ')}`)
      for (const file of [
        '/etc/init.d/nyanpasu',
        '/etc/init.d/nyanpasu-netd',
        '/usr/bin/nyanpasu-server',
        '/usr/bin/nyanpasu-cli',
        '/usr/bin/nyanpasu-netd',
        '/usr/libexec/rpcd/nyanpasu',
        '/www/cgi-bin/nyanpasu-ui',
        '/usr/share/nyanpasu/fw4-include.sh',
        '/etc/hotplug.d/iface/99-nyanpasu',
      ]) {
        const result = await container.exec(`[ -x ${file} ]`)
        expect(result.code === 0, `${file} is not executable`)
      }
    },
  },
  {
    name: 'install.user',
    run: async ({ container }) => {
      const identity = await container.sh('id nyanpasu')
      expect(
        /uid=650\(nyanpasu\) gid=650\(nyanpasu\)/.test(identity),
        `unexpected identity: ${identity}`,
      )
      const shell = await container.sh("grep '^nyanpasu:' /etc/passwd")
      expect(
        /\/(false|nologin)$/.test(shell),
        `service user has a login shell: ${shell}`,
      )
    },
  },
  {
    name: 'install.services-enabled',
    run: async ({ container }) => {
      const enabled = await container.exec('/etc/init.d/nyanpasu enabled')
      expect(
        enabled.code === 0,
        'nyanpasu init script is not enabled after install',
      )
      const netd = await container.exec('/etc/init.d/nyanpasu-netd enabled')
      expect(
        netd.code === 0,
        'nyanpasu-netd init script is not enabled after install',
      )
      const include = await container.exec('uci -q get firewall.nyanpasu.path')
      expect(
        include.stdout.trim() === '/usr/share/nyanpasu/fw4-include.sh',
        `firewall include not registered: ${include.output}`,
      )
    },
  },
]

export const PROCD_CHECKS: E2eCheck[] = [
  {
    name: 'procd.uid-650',
    critical: true,
    run: async (ctx) => {
      const pid = await startService(ctx)
      const uid = await procStatus(ctx, pid, 'Uid')
      expect(/Uid:\s+650\s+650\s+650\s+650/.test(uid), `server ids: ${uid}`)
      const gid = await procStatus(ctx, pid, 'Gid')
      expect(/Gid:\s+650\s+650\s+650\s+650/.test(gid), `server gids: ${gid}`)
      const caps = await procStatus(ctx, pid, 'CapEff')
      expect(
        /CapEff:\s+0+$/.test(caps),
        `server has effective capabilities: ${caps}`,
      )
    },
  },
  {
    name: 'procd.single-instance',
    run: async (ctx) => {
      const [before] = await pidOf(ctx, 'nyanpasu-server')
      expect(before !== undefined, 'server not running')
      await ctx.container.exec('/etc/init.d/nyanpasu start')
      expect(
        (await pidOf(ctx, 'nyanpasu-server')).length === 1,
        'start spawned a second server',
      )
      // A second server with the same arguments must refuse to run.
      const cmdline = await ctx.container.sh(
        `tr '\\0' ' ' < /proc/${before}/cmdline`,
      )
      const second = await ctx.container.exec(`timeout 8 ${cmdline}`, {
        user: '650:650',
        timeoutMs: 30_000,
      })
      expect(
        second.code !== 0,
        'a second nyanpasu-server instance kept running',
      )
      const pids = await pidOf(ctx, 'nyanpasu-server')
      expect(
        pids.length === 1 && pids[0] === before,
        `instances after second launch: ${pids.join(',')}`,
      )
    },
  },
  {
    name: 'procd.restart',
    run: async (ctx) => {
      const [before] = await pidOf(ctx, 'nyanpasu-server')
      await ctx.container.sh('/etc/init.d/nyanpasu restart')
      const after = await waitForServer(ctx)
      expect(after !== before, 'restart kept the old process')
      expect(
        (await pidOf(ctx, 'nyanpasu-server')).length === 1,
        'restart left two servers',
      )
      const status = await ubusCall(ctx, 'service_status')
      expect(
        status.running === true,
        'service_status.running is false after restart',
      )
    },
  },
]

const READ_METHODS = [
  'service_status',
  'core_status',
  'tls_info',
  'remote_status',
  'list_local_networks',
]

export const UBUS_CHECKS: E2eCheck[] = [
  {
    name: 'ubus.methods',
    run: async ({ container }) => {
      const listing = await container.sh('ubus -v list nyanpasu')
      const acl = parseJson<Record<string, unknown>>(
        await container.sh('cat /usr/share/rpcd/acl.d/luci-app-nyanpasu.json'),
        'acl json',
      )
      const granted = new Set<string>()
      for (const scope of ['read', 'write']) {
        const list = getPath(acl, `luci-app-nyanpasu.${scope}.ubus.nyanpasu`)
        for (const method of (list as string[] | undefined) ?? [])
          granted.add(method)
      }
      const exposed = [...listing.matchAll(/^\t"([a-z_]+)":/gm)].map(
        (m) => m[1]!,
      )
      expect(exposed.length >= 20, `only ${exposed.length} methods listed`)
      const ungranted = exposed.filter((method) => !granted.has(method))
      expect(
        ungranted.length === 0,
        `methods in no ACL group: ${ungranted.join(', ')}`,
      )
      for (const method of [
        ...READ_METHODS,
        'rpc_call',
        'net_reconcile',
        'diagnostics_bundle',
      ]) {
        expect(exposed.includes(method), `ubus list lacks ${method}`)
      }
    },
  },
  {
    name: 'ubus.read-methods',
    run: async (ctx) => {
      for (const method of READ_METHODS) {
        const reply = await ubusCall(ctx, method)
        expect(
          reply.ok === true,
          `${method} returned ${JSON.stringify(reply).slice(0, 200)}`,
        )
      }
      const status = await ubusCall(ctx, 'service_status')
      expect(
        status.socket_present === true,
        'service_status.socket_present is false',
      )
      expect(
        status.core_bin_present === true,
        'service_status.core_bin_present is false',
      )
      expect(
        status.webui_present === true,
        'service_status.webui_present is false',
      )
    },
  },
  {
    name: 'ubus.acl-sessions',
    run: async ({ container }) => {
      // An unprivileged LuCI user that only has the read ACL group.
      await container.sh(
        [
          "grep -q '^e2ereader:' /etc/passwd || {",
          '  echo "e2ereader:x:1001:1001:r:/var:/bin/false" >> /etc/passwd',
          '  echo "e2ereader:x:1001:" >> /etc/group; }',
          '(echo e2epw2; echo e2epw2) | passwd e2ereader >/dev/null 2>&1',
          '(echo e2epw; echo e2epw) | passwd root >/dev/null 2>&1',
          'HASH=$(cat /etc/shadow /etc/passwd 2>/dev/null | grep "^e2ereader:" | cut -d: -f2 | grep \'^\\$\' | head -1)',
          '[ -n "$HASH" ]',
          'uci -q delete rpcd.e2ereader',
          'uci set rpcd.e2ereader=login',
          'uci set rpcd.e2ereader.username=e2ereader',
          'uci set rpcd.e2ereader.password="$HASH"',
          'uci add_list rpcd.e2ereader.read=luci-app-nyanpasu',
          'uci commit rpcd',
          '/etc/init.d/rpcd restart',
        ].join('\n'),
      )
      await waitFor(
        'rpcd',
        async () => (await container.exec('ubus list nyanpasu')).code === 0,
      )
      const ubusHttp = async (sid: string, method: string, params: unknown) => {
        const body = JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'call',
          params: [sid, 'nyanpasu', method, params],
        })
        const result = await container.sh(
          'curl -s --max-time 20 http://127.0.0.1/ubus -d @-',
          { input: body },
        )
        return parseJson<{
          result?: [number, unknown]
          error?: { code: number }
        }>(result, `/ubus ${method}`)
      }
      const login = async (user: string, password: string) => {
        const body = JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'call',
          params: [
            '00000000000000000000000000000000',
            'session',
            'login',
            { username: user, password },
          ],
        })
        const reply = parseJson<{
          result?: [number, { ubus_rpc_session?: string }]
        }>(
          await container.sh(
            'curl -s --max-time 20 http://127.0.0.1/ubus -d @-',
            {
              input: body,
            },
          ),
          'session login',
        )
        const sid = reply.result?.[1]?.ubus_rpc_session
        expect(sid, `login as ${user} failed: ${JSON.stringify(reply)}`)
        return sid
      }
      const reader = await login('e2ereader', 'e2epw2')
      const writer = await login('root', 'e2epw')
      const none = '00000000000000000000000000000000'

      const readOk = await ubusHttp(reader, 'service_status', {})
      expect(
        readOk.result?.[0] === 0,
        `reader cannot read service_status: ${JSON.stringify(readOk)}`,
      )
      for (const [method, params] of [
        ['service_stop', {}],
        ['diagnostics_bundle', {}],
        ['rpc_call', { method: 'get_core_status_summary', params_json: '{}' }],
        ['net_reconcile', { config: {} }],
        ['create_token', { name: 'x', role: 'viewer' }],
      ] as const) {
        const denied = await ubusHttp(reader, method, params)
        expect(
          denied.error !== undefined,
          `reader was allowed to call ${method}`,
        )
      }
      const anonymous = await ubusHttp(none, 'service_status', {})
      expect(
        anonymous.error !== undefined,
        'anonymous session can read service_status',
      )
      const writeOk = await ubusHttp(writer, 'rpc_call', {
        method: 'get_core_status_summary',
        params_json: '{}',
      })
      expect(
        writeOk.result?.[0] === 0 && getPath(writeOk.result[1], 'ok') === true,
        `writer rpc_call failed: ${JSON.stringify(writeOk).slice(0, 300)}`,
      )
    },
  },
]
