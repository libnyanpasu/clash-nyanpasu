import { expect, test } from 'vitest'
import { createRpcClient, type RpcClient } from '@nyanpasu/rpc'
import { createDemoBackend } from '../src'

function setup(scenario?: 'default' | 'empty' | 'error') {
  const backend = createDemoBackend({ scenario })
  const rpc = createRpcClient(backend.transport)
  return { backend, rpc }
}

async function listen<K extends keyof RpcClient['events']>(
  rpc: RpcClient,
  name: K,
) {
  const received: unknown[] = []
  await (rpc.events[name] as RpcClient['events']['stateChangedEvent']).listen(
    ({ payload }) => received.push(payload),
  )
  return received
}

test('a storage write is read back and published under the web key', async () => {
  const { rpc } = setup()
  const changes = await listen(rpc, 'storageValueChangedEvent')

  const first = await rpc.setStorageItem('custom-css-items', '["a"]')
  const second = await rpc.setStorageItem('custom-css-items', '["a","b"]')

  expect(second).toBeGreaterThan(first)
  await expect(rpc.getStorageItem('custom-css-items')).resolves.toEqual({
    value: '["a","b"]',
    revision: second,
  })
  expect(changes).toEqual([
    {
      key: 'web:custom-css-items',
      value: JSON.stringify('["a"]'),
      revision: first,
    },
    {
      key: 'web:custom-css-items',
      value: JSON.stringify('["a","b"]'),
      revision: second,
    },
  ])
})

test('removing a key publishes a null value and clears the read', async () => {
  const { rpc } = setup()
  await rpc.setStorageItem('k', '1')
  const changes = await listen(rpc, 'storageValueChangedEvent')

  const revision = await rpc.removeStorageItem('k')

  expect(changes).toEqual([{ key: 'web:k', value: null, revision }])
  await expect(rpc.getStorageItem('k')).resolves.toEqual({
    value: null,
    revision,
  })
})

test('listing and clearing storage covers every frontend key', async () => {
  const { rpc } = setup()
  await rpc.setStorageItem('a', '1')
  await rpc.setStorageItem('b', '2')
  await expect(rpc.getAllStorageItems()).resolves.toEqual([
    { key: 'a', value: '"1"' },
    { key: 'b', value: '"2"' },
  ])

  await rpc.clearStorage()
  await expect(rpc.getAllStorageItems()).resolves.toEqual([])
})

test('default settings carry a valid theme', async () => {
  const { rpc } = setup()
  const settings = await rpc.getAppSettings()
  expect(settings.theme_color).toBe('#3e64a7')
  expect(settings.language).toBe('en')
  expect(settings.theme_mode).toBe('system')
})

test('a settings patch is committed, announced and read back', async () => {
  const { rpc } = setup()
  const changes = await listen(rpc, 'stateChangedEvent')

  const outcome = await rpc.patchAppConfig({
    theme_color: '#aa3355',
    theme_mode: 'dark',
    release_channel: 'beta',
    language: null,
  })

  expect(outcome.status).toBe('committed')
  expect(changes).toEqual([{ kind: 'nyanpasu_config' }])
  const settings = await rpc.getAppSettings()
  expect(settings).toMatchObject({
    theme_color: '#aa3355',
    theme_mode: 'dark',
    release_channel: 'beta',
    language: 'en',
  })
  await expect(rpc.getAppConfig()).resolves.toMatchObject({
    theme_color: '#aa3355',
  })
})

test('a null release channel clears it while other nulls change nothing', async () => {
  const { rpc } = setup()
  await rpc.patchAppConfig({ release_channel: 'nightly' })
  await rpc.patchAppConfig({ release_channel: null })
  await expect(rpc.getAppSettings()).resolves.toMatchObject({
    release_channel: null,
  })
})

test('a system proxy patch shows in the proxy status', async () => {
  const { rpc } = setup()
  await rpc.patchSystemSettings({ enable_system_proxy: false })
  await expect(rpc.getSysProxy()).resolves.toMatchObject({ enable: false })
})

test('a clash patch announces the clash config and merges nested fields', async () => {
  const { rpc } = setup()
  const changes = await listen(rpc, 'stateChangedEvent')

  await rpc.patchClashConfig({ break_connection: { on_mode_change: true } })
  await rpc.patchRuntimeOverrides({ 'log-level': 'debug' })

  expect(changes).toEqual([{ kind: 'clash_config' }, { kind: 'clash_config' }])
  const config = await rpc.getClashConfig()
  expect(config.break_connection).toEqual({
    on_proxy_change: 'proxy_group',
    on_profile_change: true,
    on_mode_change: true,
  })
  expect(config.overrides['log-level']).toBe('debug')
})

test('the service follows its lifecycle and announces each state', async () => {
  const { rpc } = setup('empty')
  const changes = await listen(rpc, 'serviceStatusChangedEvent')
  expect((await rpc.statusService()).status).toBe('not_installed')

  await rpc.installService()
  await rpc.startService()

  expect((await rpc.statusService()).status).toBe('running')
  expect(changes).toHaveLength(2)
})

test('the error scenario reports a failed update check', async () => {
  const { rpc } = setup('error')
  const update = await rpc.getAppUpdateState()
  expect(update.phase).toBe('failed')
})

test('native commands a click can trigger resolve', async () => {
  const { rpc, backend } = setup()
  await expect(rpc.openLogsDir()).resolves.toBeNull()
  await expect(rpc.openWebUrl('https://example.com')).resolves.toBeNull()
  await expect(
    rpc.reportFrontendEvents({ events: [] } as never),
  ).resolves.toBeNull()
  expect(backend.missing()).toEqual([])
})

test('direct egress probe reflects local probe and TUN settings', async () => {
  const { rpc } = setup()
  await expect(rpc.probeDirectEgress()).resolves.toMatchObject({
    kind: 'probed',
    ipv4: { address: '203.0.113.42', country: 'JP' },
  })
  await rpc.patchClashSystemConfig({ enable_tun_mode: true })
  await expect(rpc.probeDirectEgress()).resolves.toEqual({
    kind: 'tun_enabled',
  })
})
