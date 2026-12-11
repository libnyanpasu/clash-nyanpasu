/**
 * Core lifecycle, diagnostics, resource and write-location checks.
 */

import {
  cliCall,
  curl,
  expect,
  getPath,
  ORIGIN_PORT,
  parseJson,
  pidOf,
  procStatus,
  PROXY_PORT,
  sleep,
  ubusCall,
  uciSet,
  waitFor,
  waitForServer,
  type E2eCheck,
  type E2eContext,
} from './helpers.ts'
import type { ExecResult } from './podman.ts'

export const PROFILE_YAML = [
  `mixed-port: ${PROXY_PORT}`,
  'allow-lan: false',
  'mode: rule',
  'log-level: info',
  'dns:',
  '  enable: false',
  'proxies: []',
  'rules:',
  '  - MATCH,DIRECT',
  '',
].join('\n')

export function createProfileParams(name: string, yaml: string) {
  return {
    request: {
      metadata: { name },
      definition: {
        type: 'config',
        config: {
          type: 'file',
          source: {
            type: 'local',
            binding: { type: 'managed', file: `${name}.yaml` },
          },
        },
      },
    },
    file_data: yaml,
  }
}

/** The JSON outcome the CLI prints, even when it exits non-zero for a degraded commit. */
function parseOutcome(result: ExecResult): { status: string; value: string } {
  const line = `${result.stdout}\n${result.stderr}`
    .split('\n')
    .find((candidate) => candidate.trim().startsWith('{'))
  expect(line, `no JSON outcome from the CLI: ${result.output.slice(0, 400)}`)
  return parseJson(line, 'CLI outcome')
}

async function coreState(ctx: E2eContext): Promise<string> {
  const reply = await ubusCall(ctx, 'core_status')
  const state = getPath(reply, 'result.state')
  if (typeof state === 'string') return state
  return (
    Object.keys((state as Record<string, unknown> | undefined) ?? {})[0] ??
    'unknown'
  )
}

async function waitForCore(ctx: E2eContext, want: 'Running' | 'Stopped') {
  await waitFor(
    `core state ${want}`,
    async () => (await coreState(ctx)) === want,
    { timeoutMs: 30_000 },
  )
  if (want === 'Running') {
    await waitFor(
      'mihomo process',
      async () => (await pidOf(ctx, 'mihomo')).length > 0,
    )
  } else {
    await waitFor(
      'mihomo to exit',
      async () => (await pidOf(ctx, 'mihomo')).length === 0,
    )
  }
}

async function proxyGet(ctx: E2eContext) {
  return curl(
    ctx,
    `-x http://127.0.0.1:${PROXY_PORT} http://127.0.0.1:${ORIGIN_PORT}/`,
  )
}

export const CORE_CHECKS: E2eCheck[] = [
  {
    name: 'core.import-profile',
    run: async (ctx) => {
      await ctx.container.sh(
        `mkdir -p /tmp/e2e-www && echo e2e-origin-ok > /tmp/e2e-www/index.html && (uhttpd -p 127.0.0.1:${ORIGIN_PORT} -h /tmp/e2e-www || true)`,
      )
      const created = await cliCall(
        ctx,
        'create_profile',
        createProfileParams('e2e-local', PROFILE_YAML),
      )
      const outcome = parseOutcome(created)
      // A local profile is activated on creation. With the default OpenWrt policy (scripts
      // disabled) that must still work.
      const listing = await cliCall(ctx, 'get_profiles_listing')
      const current = getPath(
        parseJson(listing.stdout, 'profiles listing'),
        'current',
      )
      if (outcome.status !== 'committed' || current !== outcome.value) {
        // Keep going with a workaround so the later checks still exercise the core.
        const patched = await cliCall(ctx, 'patch_app_config', {
          patch: { enable_builtin_enhanced: false },
        })
        const activated = await cliCall(ctx, 'activate_profile', {
          uid: outcome.value,
        })
        ctx.state.workarounds.push('enable_builtin_enhanced=false')
        throw new Error(
          `profile ${outcome.value} was not activated (status ${outcome.status}); ` +
            `workaround patch exit ${patched.code}, activation exit ${activated.code}`,
        )
      }
    },
  },
  {
    name: 'core.start',
    run: async (ctx) => {
      const stopped = await coreState(ctx)
      if (stopped !== 'Running') {
        const started = await ubusCall(ctx, 'core_start')
        expect(
          started.ok !== false,
          `core_start failed: ${JSON.stringify(started).slice(0, 300)}`,
        )
      }
      await waitForCore(ctx, 'Running')
      const [pid] = await pidOf(ctx, 'mihomo')
      const uid = await procStatus(ctx, pid!, 'Uid')
      expect(/Uid:\s+650\s+650/.test(uid), `mihomo ids: ${uid}`)
      const cmdline = await ctx.container.sh(
        `tr '\\0' ' ' < /proc/${pid}/cmdline`,
      )
      expect(
        cmdline.includes('/tmp/nyanpasu/run/core'),
        `mihomo working dir not on tmpfs: ${cmdline}`,
      )
    },
  },
  {
    name: 'core.proxy-request',
    run: async (ctx) => {
      await waitFor(
        `mixed port ${PROXY_PORT}`,
        async () =>
          (await ctx.container.exec(`netstat -ltn | grep -q ':${PROXY_PORT} '`))
            .code === 0,
      )
      const direct = await curl(
        ctx,
        `--noproxy '*' http://127.0.0.1:${ORIGIN_PORT}/`,
      )
      expect(
        direct.status === 200,
        `origin server not reachable directly: ${direct.status}`,
      )
      const proxied = await proxyGet(ctx)
      expect(
        proxied.status === 200,
        `proxied request returned ${proxied.status}`,
      )
      expect(
        proxied.body.includes('e2e-origin-ok'),
        `proxied body: ${proxied.body.slice(0, 80)}`,
      )
    },
  },
  {
    name: 'core.stop',
    run: async (ctx) => {
      const stopped = await ubusCall(ctx, 'core_stop')
      expect(
        stopped.ok !== false,
        `core_stop failed: ${JSON.stringify(stopped).slice(0, 300)}`,
      )
      await waitForCore(ctx, 'Stopped')
      const listening = await ctx.container.exec(
        `netstat -ltn | grep -q ':${PROXY_PORT} '`,
      )
      expect(listening.code !== 0, 'proxy port still listening after core_stop')
      await ubusCall(ctx, 'core_start')
      await waitForCore(ctx, 'Running')
    },
  },
  {
    name: 'core.dies-with-server',
    run: async (ctx) => {
      const [core] = await pidOf(ctx, 'mihomo')
      const [server] = await pidOf(ctx, 'nyanpasu-server')
      expect(
        core !== undefined && server !== undefined,
        'core or server not running',
      )
      await ctx.container.sh(`kill -9 ${server}`)
      await waitFor(
        'mihomo to die with the server',
        async () => (await pidOf(ctx, 'mihomo')).length === 0,
        { timeoutMs: 5_000, intervalMs: 200 },
      ).catch(() => {
        throw new Error(`mihomo (pid ${core}) outlived kill -9 of the server`)
      })
      // procd respawns after the configured 5 s timeout; the persisted intent restarts the core.
      await waitFor(
        'procd to respawn the server',
        async () => {
          const pids = await pidOf(ctx, 'nyanpasu-server')
          return pids.length === 1 && pids[0] !== server
        },
        { timeoutMs: 30_000 },
      )
      await waitForServer(ctx)
      await waitForCore(ctx, 'Running')
      const proxied = await proxyGet(ctx)
      expect(
        proxied.status === 200,
        `proxy broken after respawn: ${proxied.status}`,
      )
    },
  },
]

const FAKE_SECRETS = {
  sub_url:
    'https://sub.e2e.example/api/v1/client/subscribe?token=E2ESECRETTOKEN123',
  api_password: 'e2e-hunter2-password',
  secret: 'e2e-topsecret-value',
}

const BUNDLE_SECTIONS = [
  'OpenWrt release',
  'Kernel',
  'Packages',
  'Service',
  'Server version',
  'Core version',
  'Core status',
  'UCI nyanpasu',
  'Transparent proxy',
  'System log',
  'Core log status',
  'Core log tail',
]

export const DIAGNOSTICS_CHECKS: E2eCheck[] = [
  {
    name: 'diag.bundle',
    run: async (ctx) => {
      await uciSet(ctx, FAKE_SECRETS)
      const reply = await ubusCall(ctx, 'diagnostics_bundle')
      expect(
        reply.ok === true,
        `diagnostics_bundle: ${JSON.stringify(reply).slice(0, 300)}`,
      )
      const text = String(reply.text ?? '')
      expect(text.length > 500, `bundle is only ${text.length} bytes`)
      expect(
        text.length <= 256 * 1024,
        `bundle exceeds 256 KiB: ${text.length}`,
      )
      const missing = BUNDLE_SECTIONS.filter(
        (section) => !text.includes(`== ${section}`),
      )
      expect(missing.length === 0, `missing sections: ${missing.join(', ')}`)
      expect(
        /nyanpasu(-webui)? - |nyanpasu-\d|nyanpasu /.test(
          sectionBody(text, 'Packages'),
        ),
        `Packages section lists no nyanpasu package:\n${sectionBody(text, 'Packages').slice(0, 300)}`,
      )
      const unavailable = [...text.matchAll(/\(unavailable: [^)]*\)/g)].map(
        (m) => m[0],
      )
      expect(
        unavailable.length === 0,
        `unavailable sections: ${unavailable.join(' | ')}`,
      )
      // Root-only facts: the netd report and the unprivileged server/core versions.
      expect(
        sectionBody(text, 'Transparent proxy').includes(
          'nyanpasu-netd diagnostics',
        ),
        'no netd diagnostics in the bundle',
      )
      expect(
        /\d+\.\d+/.test(sectionBody(text, 'Core version')),
        `no core version: ${sectionBody(text, 'Core version').slice(0, 200)}`,
      )
    },
  },
  {
    name: 'diag.redaction',
    run: async (ctx) => {
      const reply = await ubusCall(ctx, 'diagnostics_bundle')
      const text = String(reply.text ?? '')
      for (const secret of [
        'E2ESECRETTOKEN123',
        'e2e-hunter2-password',
        'e2e-topsecret-value',
        'sub.e2e.example',
      ]) {
        expect(!text.includes(secret), `bundle leaks \`${secret}\``)
      }
      expect(text.includes('<redacted'), 'bundle has no redaction markers')
      const uci = sectionBody(text, 'UCI nyanpasu')
      expect(
        uci.includes('nyanpasu.main.enabled'),
        'UCI section lacks the real options',
      )
    },
  },
]

/** Text between `== <title>` and the next `== ` heading. */
export function sectionBody(text: string, title: string): string {
  const start = text.indexOf(`== ${title}`)
  if (start < 0) return ''
  const next = text.indexOf('\n== ', start + 1)
  return text.slice(start, next < 0 ? undefined : next)
}

const RSS_LIMITS_KIB = { 'nyanpasu-server': 96 * 1024, mihomo: 160 * 1024 }

async function rssKib(ctx: E2eContext, name: string): Promise<number> {
  const [pid] = await pidOf(ctx, name)
  expect(pid !== undefined, `${name} is not running`)
  const line = await procStatus(ctx, pid, 'VmRSS')
  return Number(/(\d+)/.exec(line)?.[1] ?? 0)
}

export const RESOURCE_CHECKS: E2eCheck[] = [
  {
    name: 'resources.rss',
    run: async (ctx) => {
      const notes: string[] = []
      for (const [name, limit] of Object.entries(RSS_LIMITS_KIB)) {
        const kib = await rssKib(ctx, name)
        notes.push(`${name} RSS ${(kib / 1024).toFixed(1)} MiB`)
        expect(
          kib > 0 && kib <= limit,
          `${name} RSS ${kib} KiB exceeds ${limit} KiB`,
        )
      }
      return notes.join(', ')
    },
  },
  {
    name: 'resources.tmpfs-writes',
    run: async (ctx) => {
      // Logs, cache and runtime state live under /tmp/nyanpasu, which must be tmpfs-backed.
      const fstype = await ctx.container.sh(
        'awk \'$2=="/tmp" {print $3}\' /proc/mounts | tail -1',
      )
      const tree = await ctx.container.sh(
        'find /tmp/nyanpasu -maxdepth 2 | sort',
      )
      for (const dir of [
        '/tmp/nyanpasu/run',
        '/tmp/nyanpasu/logs',
        '/tmp/nyanpasu/cache',
      ]) {
        expect(tree.includes(dir), `${dir} missing`)
      }
      // Idle: with the core running, nothing under /etc may change.
      await ctx.container.sh('touch /tmp/e2e-idle-marker')
      await sleep(10_000)
      const changed = await ctx.container.sh(
        "find /etc -xdev -newer /tmp/e2e-idle-marker \\( -type f -o -type d \\) 2>/dev/null | grep -v '^/etc/crontabs' || true",
      )
      expect(changed === '', `files under /etc changed while idle:\n${changed}`)
      // Nothing that looks like logs, caches or sockets is persisted in the config/data dirs.
      const stray = await ctx.container.sh(
        "find /etc/nyanpasu -type f \\( -name '*.log' -o -name '*.sock' -o -name '*.pid' -o -name '*.lock' -o -name '*.sig' \\) | head",
      )
      expect(
        stray === '',
        `runtime files persisted under /etc/nyanpasu:\n${stray}`,
      )
      return `/tmp is ${fstype || 'unknown'}`
    },
  },
]
