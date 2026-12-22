import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computeRetryDelayMs,
  filterTasks,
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

test('runTask backs off between retries and enables allowFallback only on the final attempt', async () => {
  const sleeps: number[] = []
  const fallbackFlags: boolean[] = []
  let calls = 0

  const task = stubTask('mihomo-alpha', {
    retry: 3,
    func: async ({ allowFallback }) => {
      calls++
      fallbackFlags.push(allowFallback)
      if (!allowFallback) {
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
  assert.deepStrictEqual(fallbackFlags, [false, false, true])
  assert.deepStrictEqual(sleeps, [2000, 4000])
})
