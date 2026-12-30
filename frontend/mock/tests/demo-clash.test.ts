import { describe, expect, it, vi } from 'vitest'
import { createRpcClient } from '@nyanpasu/rpc'
import { createDemoBackend } from '../src'

describe('demo clash handlers and scenarios', () => {
  it('supports default, empty, and error scenarios', async () => {
    const demo = createDemoBackend({ scenario: 'default' })
    const rpc = createRpcClient(demo.transport)

    expect((await rpc.getCoreStatus()).healthy).toBe(true)
    const listing = await rpc.getProfilesListing()
    expect(listing.items.length).toBe(3)
    expect(listing.current).toBe('demo-aurora')

    const proxies = await rpc.getProxies()
    expect(proxies.groups.map((g) => g.name)).toContain('Proxy')

    demo.loadScenario('empty')
    expect((await rpc.getCoreStatus()).healthy).toBe(false)
    expect((await rpc.getProfilesListing()).items).toEqual([])
    expect((await rpc.getProxies()).groups).toEqual([])

    demo.loadScenario('error')
    const failed = await rpc.getCoreStatus()
    expect(failed.healthy).toBe(false)
    expect(failed.state).toEqual({
      Stopped: {
        reason: expect.stringContaining('address already in use'),
      },
    })
  })

  it('switches profiles, selects and pins proxies, and tests delays', async () => {
    const demo = createDemoBackend()
    const rpc = createRpcClient(demo.transport)

    await rpc.selectProxy('Proxy', 'Tokyo 01')
    expect(
      (await rpc.getProxies()).groups.find((g) => g.name === 'Proxy')?.now,
    ).toBe('Tokyo 01')

    await rpc.selectProxy('Auto', 'Singapore 01')
    const pinned = (await rpc.getProxies()).groups.find(
      (g) => g.name === 'Auto',
    )
    expect(pinned?.fixed).toBe('Singapore 01')
    expect(pinned?.now).toBe('Singapore 01')

    await rpc.clearProxyFixed('Auto')
    expect(
      (await rpc.getProxies()).groups.find((g) => g.name === 'Auto')?.fixed,
    ).toBeNull()

    const single = await rpc.clashApiGetProxyDelay(
      'Tokyo 01',
      null,
      null,
      null,
      null,
    )
    expect(single.delay).toBeGreaterThanOrEqual(0)

    const groupDelays = await rpc.clashApiGetGroupDelay('Fallback', null, null)
    expect(Object.keys(groupDelays).length).toBeGreaterThan(0)

    await rpc.activateProfile('demo-home')
    expect((await rpc.getProfilesListing()).current).toBe('demo-home')

    const yaml = await rpc.readProfileFile('demo-home')
    expect(yaml).toContain('Home Gateway')
    await rpc.saveProfileFile('demo-home', `${yaml}# edited\n`)
    expect(await rpc.readProfileFile('demo-home')).toContain('# edited')
  })

  it('queries logs, traffic, rules, and live connection details without missing handlers', async () => {
    vi.useFakeTimers()
    try {
      const demo = createDemoBackend()
      const rpc = createRpcClient(demo.transport)

      const logs = await rpc.queryCoreLogs({
        direction: 'before',
        keyword: '',
        limit: 20,
      })
      expect(logs.rows).toHaveLength(20)
      await rpc.clearCoreLogs()
      expect((await rpc.getCoreLogStatus()).head).toBeNull()

      const files = await rpc.listLogFiles('app')
      expect(files).toHaveLength(1)
      const session = await rpc.openLogSession('app', {
        request_id: 'req-1',
        file: files[0].id,
      })
      const appPage = await rpc.queryLogs('app', {
        session: session.id,
        filter: { levels: [] },
        direction: 'latest',
        limit: 10,
      })
      expect(appPage.rows.length).toBeGreaterThan(0)
      await rpc.closeLogSession('app', session.id)

      expect((await rpc.clashApiGetRules()).rules.length).toBeGreaterThan(0)
      const summary = await rpc.getTrafficSummary()
      expect(summary.active_connections).toBeGreaterThan(0)

      const frames: number[] = []
      const stop = demo.connectionDetails?.listen({
        onOpen: () => {},
        onMessage: (frame) => frames.push(frame.connections.length),
        onError: () => {},
      })
      expect(frames.length).toBe(1)
      vi.advanceTimersByTime(1000)
      expect(frames.length).toBe(2)
      stop?.()

      expect(demo.missing()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})
