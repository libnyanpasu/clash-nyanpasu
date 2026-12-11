/**
 * Transparent proxy checks: `net_reconcile` to `nyanpasu-netd`, nft and policy routing content,
 * reload hooks, serve-mode lifecycle and cleanup.
 */

import {
  expect,
  getPath,
  NETD_CONFIG,
  parseJson,
  skipUnless,
  ubusCall,
  uciSet,
  waitFor,
  type E2eCheck,
  type E2eContext,
} from './helpers.ts'

/** The payload `network.js` posts to `net_reconcile`. */
export const LUCI_NET_PAYLOAD = {
  enabled: true,
  mode: 'tproxy',
  dns_mode: 'nftables_redirect',
  ipv6_enabled: false,
  block_dot_853: false,
  block_quic: true,
  lan_interfaces: ['br-lan'],
  acl: {
    bypass_macs: [],
    bypass_ipv4: [],
    bypass_dst_ports: [8080],
    allow_macs: ['aa:bb:cc:dd:ee:01'],
    allow_ipv4: ['192.168.99.0/24'],
    allow_ipv6: [],
    proxy_dst_ports: ['80', '443', '1000-2000'],
  },
}

/** A `nyanpasu-netd` config with the same options, spelled the way the netd schema does. */
export function netdConfig(overrides: Record<string, unknown> = {}) {
  return {
    ...LUCI_NET_PAYLOAD,
    mode: 't_proxy',
    ...overrides,
  }
}

/** Collapses runs of whitespace so nft output can be matched without caring about layout. */
export function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

async function writeNetdConfig(
  ctx: E2eContext,
  config: unknown,
): Promise<void> {
  await ctx.container.sh(`cat > ${NETD_CONFIG}`, {
    input: JSON.stringify(config),
  })
}

async function netd(ctx: E2eContext, verb: string) {
  return ctx.container.exec(
    `/usr/bin/nyanpasu-netd ${verb} --config ${NETD_CONFIG}`,
  )
}

async function table(ctx: E2eContext): Promise<string | null> {
  const result = await ctx.container.exec('nft list table inet nyanpasu')
  return result.code === 0 ? squash(result.stdout) : null
}

async function tableAbsent(ctx: E2eContext): Promise<boolean> {
  return (await table(ctx)) === null
}

async function ipRules(ctx: E2eContext, v6 = false): Promise<string> {
  return ctx.container.sh(`ip ${v6 ? '-6' : ''} rule show`)
}

async function expectClean(ctx: E2eContext, what: string) {
  expect(await tableAbsent(ctx), `table inet nyanpasu still present ${what}`)
  const rules = await ipRules(ctx)
  expect(
    !/lookup 100\b/.test(rules),
    `ip rule for table 100 still present ${what}:\n${rules}`,
  )
  const routes = await ctx.container.exec('ip route show table 100')
  expect(
    routes.stdout.trim() === '',
    `routes left in table 100 ${what}: ${routes.stdout}`,
  )
}

async function applyAndRead(ctx: E2eContext, config: unknown): Promise<string> {
  await writeNetdConfig(ctx, config)
  const applied = await netd(ctx, 'apply')
  expect(
    applied.code === 0,
    `netd apply failed: ${applied.output.slice(0, 400)}`,
  )
  const rendered = await table(ctx)
  expect(rendered, 'table inet nyanpasu is missing after apply')
  return rendered
}

function expectRuleset(rendered: string, expected: Array<string | RegExp>) {
  for (const needle of expected) {
    const found =
      typeof needle === 'string'
        ? rendered.includes(needle)
        : needle.test(rendered)
    expect(found, `ruleset lacks \`${needle}\`:\n${rendered.slice(0, 1500)}`)
  }
}

export const NET_CHECKS: E2eCheck[] = [
  {
    name: 'tproxy.reconcile-writes-config',
    run: async (ctx) => {
      await ctx.container.exec(`rm -f ${NETD_CONFIG}`)
      const reply = await ubusCall(ctx, 'net_reconcile', {
        config: LUCI_NET_PAYLOAD,
      })
      const present = await ctx.container.exec(`[ -s ${NETD_CONFIG} ]`)
      let failure = ''
      if (reply.ok === false || present.code !== 0) {
        failure = `net_reconcile with the LuCI payload: ${JSON.stringify(reply).slice(0, 300)}; ${NETD_CONFIG} ${present.code === 0 ? 'present' : 'absent'}`
      } else {
        const written = parseJson<Record<string, unknown>>(
          await ctx.container.sh(`cat ${NETD_CONFIG}`),
          'tproxy.json',
        )
        const fields: Array<[string, unknown]> = [
          ['enabled', true],
          ['block_quic', true],
          ['acl.allow_ipv4', ['192.168.99.0/24']],
          ['acl.allow_macs', ['aa:bb:cc:dd:ee:01']],
          ['acl.proxy_dst_ports', ['80', '443', '1000-2000']],
          ['acl.bypass_dst_ports', [8080]],
        ]
        const wrong = fields.filter(
          ([path, want]) =>
            JSON.stringify(getPath(written, path)) !== JSON.stringify(want),
        )
        if (wrong.length > 0)
          failure = `tproxy.json lacks ${wrong.map(([path]) => path).join(', ')}`
      }
      if (failure) {
        // Later checks still need a netd config; write one by hand.
        await writeNetdConfig(ctx, netdConfig())
        ctx.state.netdConfigWrittenByHand = true
        throw new Error(failure)
      }
    },
  },
  {
    name: 'tproxy.luci-payload-accepted',
    run: async (ctx) => {
      // The payload exactly as the Network page posts it, including `mode: "tproxy"`.
      await writeNetdConfig(ctx, LUCI_NET_PAYLOAD)
      const applied = await netd(ctx, 'apply')
      await netd(ctx, 'cleanup')
      expect(
        applied.code === 0,
        `netd apply rejected the LuCI payload: ${applied.stdout.slice(0, 300)}`,
      )
    },
  },
  {
    name: 'tproxy.apply-tproxy',
    run: async (ctx) => {
      const rendered = await applyAndRead(ctx, netdConfig())
      expectRuleset(rendered, [
        'table inet nyanpasu',
        'tproxy ip to :7894',
        'set mgmt_ports',
        'elements = { 22, 80, 443, 7899 }',
        'set allow_ipv4',
        'elements = { 192.168.99.0/24 }',
        'set proxy_dst_ports',
        'elements = { 80, 443, 1000-2000 }',
        'set bypass_dst_ports',
        'elements = { 8080 }',
        'reject with icmp port-unreachable',
        'redirect to :1053',
      ])
      expectRuleset(rendered, [
        /udp dport 443 reject/,
        /ip saddr != @allow_ipv4 ether saddr != @allow_macs return/,
      ])
      const rules = await ipRules(ctx)
      expect(
        /fwmark 0x40\/0xff lookup 100/.test(rules),
        `no fwmark rule:\n${rules}`,
      )
      const routes = await ctx.container.sh('ip route show table 100')
      expect(
        /local (default|0\.0\.0\.0\/0) dev lo/.test(routes),
        `route table 100: ${routes}`,
      )
      // Re-applying must be idempotent.
      const again = await netd(ctx, 'apply')
      expect(
        again.code === 0,
        `second apply failed: ${again.output.slice(0, 300)}`,
      )
      const count = (await ipRules(ctx))
        .split('\n')
        .filter((l) => /lookup 100\b/.test(l)).length
      expect(count === 1, `${count} fwmark rules after re-apply`)
      const status = parseJson(
        (await netd(ctx, 'status')).stdout,
        'netd status',
      )
      expect(
        getPath(status, 'diagnostics.table_present') === true,
        'status says the table is absent',
      )
      const cleaned = await netd(ctx, 'cleanup')
      expect(
        cleaned.code === 0,
        `cleanup failed: ${cleaned.output.slice(0, 300)}`,
      )
      await expectClean(ctx, 'after cleanup')
    },
  },
  {
    name: 'tproxy.apply-redirect',
    run: async (ctx) => {
      const rendered = await applyAndRead(ctx, netdConfig({ mode: 'redirect' }))
      expectRuleset(rendered, [
        'redirect to :7892',
        'set allow_ipv4',
        'set proxy_dst_ports',
      ])
      await netd(ctx, 'cleanup')
      await expectClean(ctx, 'after redirect cleanup')
    },
  },
  {
    name: 'tproxy.apply-ipv6',
    run: async (ctx) => {
      const v6 = await ctx.container.exec(
        '[ -e /proc/sys/net/ipv6/conf/all/disable_ipv6 ]',
      )
      skipUnless(v6.code === 0, 'IPv6 is not available in the container')
      const rendered = await applyAndRead(
        ctx,
        netdConfig({
          ipv6_enabled: true,
          acl: { ...LUCI_NET_PAYLOAD.acl, allow_ipv6: ['fd00:99::/64'] },
        }),
      )
      expectRuleset(rendered, [
        'set allow_ipv6',
        'fd00:99::/64',
        'tproxy ip6 to :7894',
      ])
      const rules = await ipRules(ctx, true)
      expect(/lookup 100\b/.test(rules), `no IPv6 policy rule:\n${rules}`)
      await netd(ctx, 'cleanup')
      expect(
        !/lookup 100\b/.test(await ipRules(ctx, true)),
        'IPv6 rule left after cleanup',
      )
      await expectClean(ctx, 'after IPv6 cleanup')
    },
  },
  {
    name: 'tproxy.apply-tun',
    run: async (ctx) => {
      const tun = await ctx.container.exec('[ -c /dev/net/tun ]')
      skipUnless(
        tun.code === 0,
        'no /dev/net/tun in the container (kmod-tun cannot be exercised)',
      )
      const rendered = await applyAndRead(ctx, netdConfig({ mode: 'tun' }))
      expectRuleset(rendered, ['table inet nyanpasu'])
      await netd(ctx, 'cleanup')
      await expectClean(ctx, 'after TUN cleanup')
    },
  },
  {
    name: 'tproxy.reload-hooks',
    run: async (ctx) => {
      await applyAndRead(ctx, netdConfig())
      // fw4 reload and interface hotplug both re-apply the table when it vanished.
      await ctx.container.sh('nft delete table inet nyanpasu')
      await ctx.container.sh(
        'ACTION=ifup INTERFACE=wan DEVICE=lo /sbin/hotplug-call iface',
      )
      await waitFor(
        'hotplug to restore the table',
        async () => !(await tableAbsent(ctx)),
        {
          timeoutMs: 10_000,
        },
      )
      await ctx.container.sh('nft delete table inet nyanpasu')
      const fw = await ctx.container.exec('/etc/init.d/firewall reload', {
        timeoutMs: 60_000,
      })
      skipUnless(
        fw.code === 0,
        `fw4 reload does not work in this container: ${fw.output.slice(0, 120)}`,
      )
      await waitFor(
        'fw4 include to restore the table',
        async () => !(await tableAbsent(ctx)),
        {
          timeoutMs: 15_000,
        },
      )
      await netd(ctx, 'cleanup')
    },
  },
  {
    name: 'tproxy.serve-lifecycle',
    run: async (ctx) => {
      await writeNetdConfig(ctx, netdConfig())
      await uciSet(ctx, { network_enabled: '1' })
      await ctx.container.sh('/etc/init.d/nyanpasu-netd restart')
      await waitFor(
        'netd serve to apply the table',
        async () => !(await tableAbsent(ctx)),
        {
          timeoutMs: 10_000,
        },
      )
      const netdPids = await ctx.container.sh('pidof nyanpasu-netd')
      expect(netdPids.split(/\s+/).length === 1, `netd instances: ${netdPids}`)

      // The server going away must tear the data plane down (netd watches its socket).
      await ctx.container.sh('/etc/init.d/nyanpasu stop')
      await waitFor(
        'netd to tear down after the server stopped',
        () => tableAbsent(ctx),
        {
          timeoutMs: 8_000,
        },
      )
      await expectClean(ctx, 'after the server stopped')
      await ctx.container.sh('/etc/init.d/nyanpasu start')
      await waitFor(
        'netd to re-apply after the server returned',
        async () => !(await tableAbsent(ctx)),
        {
          timeoutMs: 20_000,
        },
      )

      await ctx.container.sh('/etc/init.d/nyanpasu-netd stop')
      await expectClean(ctx, 'after nyanpasu-netd stop')
      await uciSet(ctx, { network_enabled: '0' })
    },
  },
  {
    name: 'tproxy.cleanup-with-corrupt-config',
    run: async (ctx) => {
      await applyAndRead(ctx, netdConfig())
      // `net_cleanup` is the emergency exit; it must work even when the config is unusable.
      await ctx.container.sh(`printf '{ not json' > ${NETD_CONFIG}`)
      const reply = await ubusCall(ctx, 'net_cleanup')
      const absent = await tableAbsent(ctx)
      if (!absent) {
        await writeNetdConfig(ctx, netdConfig())
        await netd(ctx, 'cleanup')
      }
      expect(
        absent && reply.ok === true,
        `net_cleanup with a corrupt tproxy.json: ${JSON.stringify(reply).slice(0, 200)}; table ${absent ? 'gone' : 'still present'}`,
      )
      await ctx.container.exec(`rm -f ${NETD_CONFIG}`)
    },
  },
  {
    name: 'tproxy.net-cleanup',
    run: async (ctx) => {
      await applyAndRead(ctx, netdConfig())
      const reply = await ubusCall(ctx, 'net_cleanup')
      expect(
        reply.ok === true,
        `net_cleanup: ${JSON.stringify(reply).slice(0, 200)}`,
      )
      await expectClean(ctx, 'after net_cleanup')
    },
  },
]
