/**
 * Boot options, container restart, package reinstall and removal checks.
 */

import { LUCI_NET_PAYLOAD } from './checks-net.ts'
import { stagePackages } from './checks-setup.ts'
import {
  expect,
  getPath,
  NETD_CONFIG,
  parseJson,
  pidOf,
  skipUnless,
  sleep,
  startService,
  uciSet,
  waitFor,
  waitForServer,
  type E2eCheck,
  type E2eContext,
} from './helpers.ts'
import { installReinstallCommand, removeCommand } from './podman.ts'

const PENDING_FILE = '/var/run/nyanpasu-boot.pending'
const CRON_TAG = '# nyanpasu-managed:restart'
const CRON_FILE = '/etc/crontabs/root'

async function stopService(ctx: E2eContext) {
  await ctx.container.sh('/etc/init.d/nyanpasu stop')
  await waitFor(
    'nyanpasu-server to stop',
    async () => (await pidOf(ctx, 'nyanpasu-server')).length === 0,
  )
}

async function pending(ctx: E2eContext): Promise<boolean> {
  return (await ctx.container.exec(`[ -e ${PENDING_FILE} ]`)).code === 0
}

async function taggedCronLines(ctx: E2eContext): Promise<string[]> {
  const result = await ctx.container.exec(`grep -F '${CRON_TAG}' ${CRON_FILE}`)
  return result.stdout.split('\n').filter(Boolean)
}

export const BOOT_CHECKS: E2eCheck[] = [
  {
    name: 'boot.start-delay',
    run: async (ctx) => {
      await stopService(ctx)
      await uciSet(ctx, {
        enabled: '1',
        start_delay: '4',
        wait_for_wan: '0',
        restart_cron: '',
      })
      const started = Date.now()
      await ctx.container.sh('/etc/init.d/nyanpasu boot')
      const returned = Date.now() - started
      expect(
        returned < 3_000,
        `boot blocked for ${returned} ms instead of detaching`,
      )
      expect(
        await pending(ctx),
        'no pending marker while the delayed start waits',
      )
      expect(
        (await pidOf(ctx, 'nyanpasu-server')).length === 0,
        'server started before the delay',
      )
      await waitForServer(ctx)
      const elapsed = Date.now() - started
      expect(
        elapsed >= 3_500,
        `server started after only ${elapsed} ms of a 4 s delay`,
      )
      expect(
        !(await pending(ctx)),
        'pending marker left behind after the start',
      )

      // Manual start and restart are never delayed.
      await ctx.container.sh('/etc/init.d/nyanpasu stop')
      const manualStart = Date.now()
      await ctx.container.sh('/etc/init.d/nyanpasu start')
      await waitForServer(ctx)
      expect(
        Date.now() - manualStart < 3_500,
        'a manual start honoured start_delay',
      )
      return `delayed start after ${elapsed} ms`
    },
  },
  {
    name: 'boot.cancel-on-stop',
    run: async (ctx) => {
      await stopService(ctx)
      await uciSet(ctx, { start_delay: '5', wait_for_wan: '0' })
      await ctx.container.sh('/etc/init.d/nyanpasu boot')
      expect(await pending(ctx), 'no pending marker')
      await sleep(1_000)
      await ctx.container.sh('/etc/init.d/nyanpasu stop')
      expect(!(await pending(ctx)), 'stop did not clear the pending marker')
      await sleep(6_500)
      expect(
        (await pidOf(ctx, 'nyanpasu-server')).length === 0,
        'a cancelled boot start still ran',
      )
      await uciSet(ctx, { start_delay: '0' })
    },
  },
  {
    name: 'boot.wait-for-wan',
    run: async (ctx) => {
      const { container } = ctx
      await stopService(ctx)
      const savedV4 = (await container.sh('ip route show default'))
        .split('\n')
        .filter(Boolean)
      const savedV6 = (await container.sh('ip -6 route show default'))
        .split('\n')
        .filter(Boolean)
      const dropDefaults = async () => {
        await container.exec(
          'while ip route del default 2>/dev/null; do :; done; while ip -6 route del default 2>/dev/null; do :; done; true',
        )
      }
      const restoreDefaults = async () => {
        await container.exec(
          'ip route del default dev lo metric 9999 2>/dev/null; true',
        )
        for (const route of savedV4)
          await container.exec(`ip route add ${route}`)
        for (const route of savedV6)
          await container.exec(`ip -6 route add ${route}`)
      }
      try {
        await uciSet(ctx, {
          enabled: '1',
          start_delay: '0',
          wait_for_wan: '1',
          wait_for_wan_timeout: '30',
        })
        await dropDefaults()
        await container.sh('/etc/init.d/nyanpasu boot')
        await sleep(3_000)
        expect(
          (await pidOf(ctx, 'nyanpasu-server')).length === 0,
          'started without a default route',
        )
        expect(
          await pending(ctx),
          'no pending marker while waiting for the WAN',
        )
        // A default route appears (through `lo`; only its presence counts).
        await container.sh('ip route add default dev lo metric 9999')
        await waitFor(
          'start once a default route exists',
          async () => (await pidOf(ctx, 'nyanpasu-server')).length > 0,
          {
            timeoutMs: 6_000,
          },
        )
        await stopService(ctx)

        // Without a route the start happens after the timeout and says so in the log.
        await container.exec('ip route del default dev lo metric 9999')
        await uciSet(ctx, { wait_for_wan_timeout: '4' })
        const started = Date.now()
        await container.sh('/etc/init.d/nyanpasu boot')
        await waitFor(
          'start after the WAN timeout',
          async () => (await pidOf(ctx, 'nyanpasu-server')).length > 0,
          {
            timeoutMs: 12_000,
          },
        )
        const waited = Date.now() - started
        expect(
          waited >= 3_500,
          `started after ${waited} ms despite a 4 s timeout and no route`,
        )
        const log = await container.sh(
          'logread | grep -c "no default route after 4s" || true',
        )
        expect(Number(log) >= 1, 'timeout warning missing from the system log')
      } finally {
        await restoreDefaults()
        await uciSet(ctx, { wait_for_wan: '0' })
      }
    },
  },
  {
    name: 'boot.restart-cron',
    run: async (ctx) => {
      const { container } = ctx
      await uciSet(ctx, {
        enabled: '1',
        start_delay: '0',
        wait_for_wan: '0',
        restart_cron: '15 4 * * *',
      })
      await container.sh(
        `mkdir -p /etc/crontabs; printf '%s\\n' '0 3 * * * /bin/true # e2e-other' > ${CRON_FILE}`,
      )
      await container.sh('/etc/init.d/nyanpasu restart')
      await waitForServer(ctx)
      let lines = await taggedCronLines(ctx)
      expect(
        lines.length === 1,
        `expected one managed cron line, found ${lines.length}`,
      )
      expect(
        lines[0] ===
          `15 4 * * * /etc/init.d/nyanpasu restart >/dev/null 2>&1 ${CRON_TAG}`,
        `unexpected cron line: ${lines[0]}`,
      )
      expect(
        (await container.sh(`cat ${CRON_FILE}`)).includes('# e2e-other'),
        'unrelated cron line was lost',
      )

      // Reconciling again changes nothing, and a restart keeps the entry.
      const before = await container.sh(`md5sum ${CRON_FILE}`)
      await container.sh(
        '/etc/init.d/nyanpasu cron_sync; /etc/init.d/nyanpasu cron_sync',
      )
      expect(
        (await container.sh(`md5sum ${CRON_FILE}`)) === before,
        'cron_sync is not idempotent',
      )
      await container.sh('/etc/init.d/nyanpasu restart')
      await waitForServer(ctx)
      expect(
        (await taggedCronLines(ctx)).length === 1,
        'restart dropped or duplicated the cron entry',
      )

      // Invalid expressions are refused and never reach crontab.
      for (const bad of [
        '@reboot',
        '* * * * * ; touch /tmp/e2e-pwned',
        '*/5 * * *',
        '$(id) * * * *',
      ]) {
        await uciSet(ctx, { restart_cron: bad })
        await container.sh('/etc/init.d/nyanpasu cron_sync')
        lines = await taggedCronLines(ctx)
        expect(
          lines.length === 0,
          `invalid expression \`${bad}\` produced: ${lines.join(' | ')}`,
        )
      }
      expect(
        (await container.exec('[ -e /tmp/e2e-pwned ]')).code !== 0,
        'a cron expression was executed',
      )

      await uciSet(ctx, { restart_cron: '15 4 * * *' })
      await container.sh('/etc/init.d/nyanpasu restart')
      await waitForServer(ctx)
      expect((await taggedCronLines(ctx)).length === 1, 'entry not restored')
      await container.sh('/etc/init.d/nyanpasu stop')
      expect(
        (await taggedCronLines(ctx)).length === 0,
        'stop left the cron entry',
      )
      expect(
        (await container.sh(`cat ${CRON_FILE}`)).includes('# e2e-other'),
        'stop removed an unrelated line',
      )
      expect(
        (await container.exec('pidof crond')).code === 0,
        'crond is not running',
      )
      await container.sh('/etc/init.d/nyanpasu start')
      await waitForServer(ctx)
    },
  },
  {
    name: 'boot.container-restart',
    run: async (ctx) => {
      const { container } = ctx
      await uciSet(ctx, {
        enabled: '1',
        start_delay: '2',
        wait_for_wan: '0',
        restart_cron: '15 4 * * *',
      })
      await container.sh('/etc/init.d/nyanpasu enable')
      await container.restart()
      await waitFor(
        'the container to boot',
        async () => (await container.exec('ubus list service')).code === 0,
        {
          timeoutMs: 90_000,
          intervalMs: 1_000,
        },
      )
      await waitForServer(ctx).catch(() => {
        throw new Error(
          'nyanpasu-server did not come up after a container restart (S99nyanpasu boot)',
        )
      })
      await waitFor(
        'the core to resume',
        async () => (await pidOf(ctx, 'mihomo')).length > 0,
        { timeoutMs: 30_000 },
      ).catch(() => {
        throw new Error(
          'the core did not resume after the restart (persisted run intent)',
        )
      })
      expect(
        (await taggedCronLines(ctx)).length === 1,
        'cron entry missing after reboot',
      )
      const uid = await container.sh(
        `grep '^Uid:' /proc/$(pidof nyanpasu-server)/status`,
      )
      expect(/650\s+650/.test(uid), `server ids after reboot: ${uid}`)
      await container.exec(
        'mkdir -p /tmp/e2e-www; uhttpd -p 127.0.0.1:18080 -h /tmp/e2e-www',
      )
      await uciSet(ctx, { start_delay: '0' })
    },
  },
]

async function stateSnapshot(ctx: E2eContext) {
  const { container } = ctx
  return {
    uci: await container.sh('uci show nyanpasu | sort'),
    profiles: await container.sh('md5sum /etc/nyanpasu/config/profiles.yaml'),
    application: await container.sh(
      'md5sum /etc/nyanpasu/config/application.yaml',
    ),
    identity: await container.sh('id nyanpasu'),
  }
}

export const PACKAGE_CHECKS: E2eCheck[] = [
  {
    name: 'upgrade.reinstall-keeps-state',
    run: async (ctx) => {
      const { container, target } = ctx
      await uciSet(ctx, {
        enabled: '1',
        start_delay: '7',
        restart_cron: '15 4 * * *',
      })
      await container.sh('/etc/init.d/nyanpasu restart')
      await waitForServer(ctx)
      const before = await stateSnapshot(ctx)
      const files = await stagePackages(ctx)
      await container.sh(installReinstallCommand(target.packageFormat, files), {
        timeoutMs: 300_000,
      })
      const after = await stateSnapshot(ctx)
      expect(
        after.uci === before.uci,
        `UCI config changed by the reinstall:\n${before.uci}\n---\n${after.uci}`,
      )
      expect(
        after.profiles === before.profiles,
        'profiles.yaml changed by the reinstall',
      )
      expect(
        after.application === before.application,
        'application.yaml changed by the reinstall',
      )
      expect(
        after.identity === before.identity,
        `service user changed: ${after.identity}`,
      )
      expect(
        (await container.exec('/etc/init.d/nyanpasu enabled')).code === 0,
        'init script no longer enabled',
      )
      expect(
        (await container.exec('/etc/init.d/nyanpasu-netd enabled')).code === 0,
        'netd init script no longer enabled',
      )
      await waitFor(
        'the service to run after the reinstall',
        async () => (await pidOf(ctx, 'nyanpasu-server')).length > 0,
        {
          timeoutMs: 20_000,
        },
      )
      const cron = await container.sh(
        `grep -cF '${CRON_TAG}' ${CRON_FILE} || true`,
      )
      expect(cron === '1', `${cron} managed cron lines after the reinstall`)
      const status = await container.sh('ubus call nyanpasu service_status')
      expect(
        getPath(parseJson(status, 'service_status'), 'running') === true,
        'service_status.running is false',
      )
      await uciSet(ctx, { start_delay: '0' })
    },
  },
  {
    name: 'remove.cleanup',
    run: async (ctx) => {
      const { container, target } = ctx
      await startService(ctx)
      await container.sh(`cat > ${NETD_CONFIG}`, {
        input: JSON.stringify({ ...LUCI_NET_PAYLOAD, mode: 't_proxy' }),
      })
      const applied = await container.exec(
        `/usr/bin/nyanpasu-netd apply --config ${NETD_CONFIG}`,
      )
      skipUnless(
        applied.code === 0,
        `cannot apply the ruleset in this container: ${applied.output.slice(0, 120)}`,
      )
      await uciSet(ctx, { restart_cron: '15 4 * * *' })
      await container.sh('/etc/init.d/nyanpasu cron_sync')
      expect(
        (await taggedCronLines(ctx)).length === 1,
        'precondition: managed cron line missing',
      )

      const names = [
        'luci-app-nyanpasu',
        'nyanpasu-tproxy',
        'nyanpasu-webui',
        'nyanpasu',
      ]
      await container.sh(removeCommand(target.packageFormat, names), {
        timeoutMs: 300_000,
      })

      const leftovers: string[] = []
      for (const process of ['nyanpasu-server', 'mihomo', 'nyanpasu-netd']) {
        if ((await pidOf(ctx, process)).length > 0)
          leftovers.push(`${process} still running`)
      }
      if ((await taggedCronLines(ctx)).length > 0)
        leftovers.push('managed cron line still present')
      if ((await container.exec('nft list table inet nyanpasu')).code === 0) {
        leftovers.push('table inet nyanpasu still present')
      }
      if (/lookup 100\b/.test(await container.sh('ip rule show')))
        leftovers.push('ip rule for table 100 still present')
      for (const file of [
        '/etc/init.d/nyanpasu',
        '/etc/init.d/nyanpasu-netd',
        '/usr/bin/nyanpasu-server',
        '/usr/bin/nyanpasu-netd',
        '/usr/libexec/rpcd/nyanpasu',
        '/usr/share/luci/menu.d/luci-app-nyanpasu.json',
        '/usr/share/rpcd/acl.d/luci-app-nyanpasu.json',
        '/usr/share/nyanpasu/fw4-include.sh',
        '/etc/hotplug.d/iface/99-nyanpasu',
      ]) {
        if ((await container.exec(`[ -e ${file} ]`)).code === 0)
          leftovers.push(`${file} still installed`)
      }
      if ((await container.exec('ls /etc/rc.d/ | grep -q nyanpasu')).code === 0)
        leftovers.push('rc.d links remain')
      if ((await container.exec('uci -q get firewall.nyanpasu')).code === 0)
        leftovers.push('firewall include still registered')
      expect(leftovers.length === 0, leftovers.join('; '))
      const kept = await container.exec('[ -e /etc/config/nyanpasu ]')
      return `/etc/config/nyanpasu ${kept.code === 0 ? 'kept' : 'removed'} on removal`
    },
  },
]
