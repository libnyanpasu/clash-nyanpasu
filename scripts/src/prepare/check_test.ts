import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeRetryDelayMs,
  filterTasks,
  manifestCommand,
  manifestTasks,
  runTask,
  type Task,
} from './check.ts'
import { ProgressRenderer } from './progress.ts'

function noopProgress(names: string[]): ProgressRenderer {
  const logger = {
    start() {},
    info() {},
    warn() {},
    success() {},
  }
  return new ProgressRenderer(names, logger, false, () => {})
}

function stubTask(name: string, extra: Partial<Task> = {}): Task {
  return {
    name,
    retry: 3,
    func: async () => ({ file: name, cached: false }),
    ...extra,
  }
}

test('computeRetryDelayMs grows exponentially with jitter and caps at 30s', () => {
  assert.strictEqual(
    computeRetryDelayMs(0, () => 0),
    1000,
  )
  assert.strictEqual(
    computeRetryDelayMs(0, () => 1),
    2000,
  )
  assert.strictEqual(
    computeRetryDelayMs(1, () => 1),
    4000,
  )
  assert.strictEqual(
    computeRetryDelayMs(2, () => 1),
    8000,
  )
  assert.strictEqual(
    computeRetryDelayMs(3, () => 1),
    16000,
  )
  assert.strictEqual(
    computeRetryDelayMs(5, () => 1),
    30000,
  )
  assert.strictEqual(
    computeRetryDelayMs(5, () => 0),
    15000,
  )
})

test('filterTasks handles platform, --skip-alpha, --nsis, and --only', () => {
  const tasks = [
    stubTask('mihomo'),
    stubTask('mihomo-alpha', { alpha: true }),
    stubTask('wintun', { winOnly: true }),
    stubTask('vc-redist', { winOnly: true, nsisOnly: true }),
    stubTask('fixed-webview', { winOnly: true, fixedWebviewOnly: true }),
  ]

  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'linux' }).map((t) => t.name),
    ['mihomo', 'mihomo-alpha'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'linux', nsis: true }).map((t) => t.name),
    ['mihomo', 'mihomo-alpha'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'linux', skipAlpha: true }).map(
      (t) => t.name,
    ),
    ['mihomo'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'win32' }).map((t) => t.name),
    ['mihomo', 'mihomo-alpha', 'wintun'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'win32', nsis: true }).map((t) => t.name),
    ['mihomo', 'mihomo-alpha', 'wintun', 'vc-redist'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'win32', only: 'vc-redist' }).map(
      (t) => t.name,
    ),
    ['vc-redist'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'win32', only: 'fixed-webview' }).map(
      (t) => t.name,
    ),
    ['fixed-webview'],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'linux', only: 'fixed-webview' }).map(
      (t) => t.name,
    ),
    [],
  )
  assert.deepStrictEqual(
    filterTasks(tasks, { platform: 'win32', only: 'wintun, mihomo' }).map(
      (t) => t.name,
    ),
    ['mihomo', 'wintun'],
  )
  assert.throws(
    () => filterTasks(tasks, { platform: 'linux', only: 'nonexistent' }),
    { message: /unknown --only task/ },
  )
})

test('runTask backs off between retries', async () => {
  const sleeps: number[] = []
  let calls = 0

  const task = stubTask('mihomo-alpha', {
    retry: 3,
    func: async () => {
      calls++
      if (calls < 3) {
        throw new Error('download failed: (404)')
      }
      return { file: 'mihomo-alpha', version: 'v1.19.35', cached: false }
    },
  })

  await runTask([task], noopProgress(['mihomo-alpha']), {
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    random: () => 1,
  })

  assert.strictEqual(calls, 3)
  assert.deepStrictEqual(sleeps, [2000, 4000])
})

test('one host invocation prepares only the requested target assets', () => {
  const host = 'x86_64-pc-windows-msvc'
  const target = 'aarch64-pc-windows-msvc'
  const tasks = manifestTasks(
    { sidecarDir: 'sidecar', resourcesDir: 'resources' },
    target,
  )
  const fixed = stubTask('fixed-webview', {
    winOnly: true,
    fixedWebviewOnly: true,
  })
  const only = filterTasks([...tasks, fixed], {
    platform: 'win32',
    only: 'fixed-webview',
  })
  assert.equal(manifestCommand(only, host, 'win32', 'arm64'), undefined)
  const full = manifestCommand(tasks, host, 'win32', 'arm64', true)
  assert.ok(full)
  assert.equal(full.filter((arg) => arg === '--asset').length, 9)
  assert.equal(full[full.indexOf('--target') + 1], host)
  assert.equal(full[full.indexOf('--platform') + 1], 'windows-arm64')
  assert.ok(full.includes('--force') && full.includes('--locked'))
  assert.ok(
    full.some(
      (arg) => arg.startsWith('country_mmdb=') && arg.endsWith('Country.mmdb'),
    ),
  )
  assert.ok(full.some((arg) => arg.endsWith('mihomo-alpha-' + target + '.exe')))
  const subset = filterTasks(tasks, {
    platform: 'win32',
    only: 'clash-rs,meow-alpha,geoip',
    skipAlpha: true,
  })
  assert.deepEqual(
    subset.map((task) => task.name),
    ['clash-rs', 'geoip'],
  )
})
