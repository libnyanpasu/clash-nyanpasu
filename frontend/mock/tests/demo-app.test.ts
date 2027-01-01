import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createRpcClient } from '@nyanpasu/rpc'
import { loadThemeWasmSync } from '@nyanpasu/theme/wasm'
import { createDemoBackend, createDemoDescribeSnapshot } from '../src'

beforeAll(() => {
  const wasmPath = resolve(
    import.meta.dirname,
    '../../theme/wasm/nyanpasu_theme_wasm_bg.wasm',
  )
  loadThemeWasmSync(readFileSync(wasmPath))
})

describe('demo application handlers', () => {
  it('describes owner capabilities without desktop-only issue or candidate windows', async () => {
    const demo = createDemoBackend()
    const rpc = createRpcClient(demo.transport)

    const snapshot = await rpc.rpcDescribe()
    expect(snapshot).toEqual(createDemoDescribeSnapshot())
    expect(snapshot.role).toBe('owner')
    expect(snapshot.server.host).toBe('generic')
    expect(await rpc.getUsageNoticeRequired()).toBe(false)

    const names = new Set(snapshot.commands.map((c) => c.name))
    expect(names.has('get_activity')).toBe(true)
    expect(names.has('update_core')).toBe(true)
    expect(names.has('list_config_backups')).toBe(true)
    expect(names.has('open_config_backup')).toBe(true)
    expect(names.has('test_stun_server')).toBe(true)
    expect(names.has('report_issue')).toBe(false)
    expect(names.has('open_candidate_config_window')).toBe(false)
  })

  it('reports only stable Mihomo as bundled in the demo catalog', async () => {
    const rpc = createRpcClient(createDemoBackend().transport)
    const slots = await rpc.listCoreSlotsSummary()
    expect(slots.filter((slot) => slot.source === 'bundled')).toMatchObject([
      { core: 'mihomo' },
    ])
  })

  it('computes Material 3 Expressive themes and HCT channels via WASM', async () => {
    const demo = createDemoBackend()
    const rpc = createRpcClient(demo.transport)

    const themes = await rpc.generateThemes([
      {
        source: 0xff3e64a7,
        variant: 'tonal_spot',
        contrastLevel: 0,
        specVersion: '2025',
      },
    ])
    expect(themes).toHaveLength(1)
    expect(themes[0].source).toBe(0xff3e64a7)
    expect(typeof themes[0].schemes.light.primary).toBe('number')
    expect(typeof themes[0].schemes.dark.surface).toBe('number')

    const hct = await rpc.getHctColor(0xff3e64a7)
    expect(hct.hue).toBeGreaterThanOrEqual(0)
    expect(hct.hue).toBeLessThanOrEqual(360)
    const [argb] = await rpc.getColorsFromHct([hct])
    expect(typeof argb).toBe('number')
  })

  it('preserves seeded initialLanguage across scenario resets and patches config', async () => {
    const demo = createDemoBackend({ initialLanguage: 'zh-cn' })
    const rpc = createRpcClient(demo.transport)
    const changes: string[] = []
    await rpc.events.stateChangedEvent.listen((event) => {
      changes.push(event.payload.kind)
    })

    expect((await rpc.getAppSettings()).language).toBe('zh-cn')
    const outcome = await rpc.patchAppConfig({ theme_mode: 'dark' })
    expect(outcome.status).toBe('committed')
    expect((await rpc.getAppConfig()).theme_mode).toBe('dark')
    expect(changes).toContain('nyanpasu_config')

    demo.loadScenario('empty')
    expect((await rpc.getAppSettings()).language).toBe('zh-cn')
  })

  it('stores KV items, manages backups, and transitions the system service', async () => {
    const demo = createDemoBackend()
    const rpc = createRpcClient(demo.transport)

    const rev1 = await rpc.setStorageItem('panel', '{"open":true}')
    expect(rev1).toBe(1)
    expect(await rpc.getStorageItem('panel')).toEqual({
      value: '{"open":true}',
      revision: 1,
    })
    await rpc.removeStorageItem('panel')
    expect((await rpc.getStorageItem('panel')).value).toBeNull()

    const before = await rpc.listConfigBackups()
    const created = await rpc.createConfigBackup()
    expect((await rpc.listConfigBackups()).length).toBe(before.length + 1)
    await rpc.deleteConfigBackup(created.name)
    expect((await rpc.listConfigBackups()).length).toBe(before.length)

    expect((await rpc.statusService()).status).toBe('running')
    await rpc.stopService()
    expect((await rpc.statusService()).status).toBe('stopped')
    await rpc.startService()
    expect((await rpc.statusService()).status).toBe('running')

    expect(demo.missing()).toEqual([])
  })
})
