import { describe, expect, it, vi } from 'vitest'
import { createDemoApi, STUDIO_CSS_ITEM_ID } from '@/demo/install'
import { CUSTOM_CSS_KV_KEY } from '@/hooks/use-custom-css'
import type { CustomCssState } from '@/utils/custom-css-items'
import { createDemoBackend } from '@nyanpasu/mock'
import { createRpcClient } from '@nyanpasu/rpc'

describe('createDemoApi control surface', () => {
  it('serializes concurrent setCss and setPresets writes without clobbering either', async () => {
    const backend = createDemoBackend()
    const client = createRpcClient(backend.transport)
    const navigate = vi.fn()
    let pathname = '/main/dashboard'

    const api = createDemoApi({
      backend,
      client,
      currentPathname: () => pathname,
      navigate,
      versionId: 'v2.0.2',
    })

    // Fire setCss (which compiles LESS asynchronously) and setPresets concurrently
    await Promise.all([
      api.theme.setCss('app-navbar { border-radius: 12px; }'),
      api.theme.setPresets(['preset-a', 'preset-b']),
    ])

    const raw = (await client.getStorageItem(CUSTOM_CSS_KV_KEY)) as {
      value: string | null
    }
    const saved = JSON.parse(raw.value ?? '{}') as CustomCssState
    expect(saved.enabledPresets).toEqual(['preset-a', 'preset-b'])
    const studioItem = saved.items.find(
      (item) => item.id === STUDIO_CSS_ITEM_ID,
    )
    expect(studioItem?.enabled).toBe(true)
    expect(studioItem?.compiled).toContain('[data-slot="app-navbar"]')

    // Navigating to the current pathname is a no-op
    api.router.navigate('/main/dashboard')
    expect(navigate).not.toHaveBeenCalled()
    api.router.navigate('/main/proxies')
    expect(navigate).toHaveBeenCalledWith('/main/proxies')
    pathname = '/main/proxies'

    // Scenario switching and version metadata
    expect(api.versions.current()).toBe('v2.0.2')
    api.scenario.load('empty')
    expect((await client.getProfilesListing()).items).toEqual([])
  })
})
