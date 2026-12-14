import { expect, test, vi } from 'vitest'
import { createDemoApi, STUDIO_CSS_ITEM_ID } from '@/demo/install'
import { CUSTOM_CSS_KV_KEY } from '@/hooks/use-custom-css'
import type { CustomCssState } from '@/utils/custom-css-items'
import { createDemoBackend } from '@nyanpasu/mock'
import { createRpcClient } from '@nyanpasu/rpc'

function setup() {
  const backend = createDemoBackend()
  const client = createRpcClient(backend.transport)
  const navigate = vi.fn()
  const api = createDemoApi({ backend, client, navigate })
  return { backend, client, navigate, api }
}

test('theme.setCss compiles LESS, stores the studio item and emits a storage event', async () => {
  const { client, api, backend } = setup()
  const events: unknown[] = []
  await client.events.storageValueChangedEvent.listen(({ payload }) =>
    events.push(payload),
  )

  await api.theme.setCss('app-navbar { background: red; }')

  const { value } = (await client.getStorageItem(CUSTOM_CSS_KV_KEY)) as {
    value: string | null
  }
  expect(value).not.toBeNull()
  const parsed = JSON.parse(value!) as CustomCssState
  const item = parsed.items.find((entry) => entry.id === STUDIO_CSS_ITEM_ID)
  expect(item).toMatchObject({
    id: STUDIO_CSS_ITEM_ID,
    enabled: true,
    source: 'app-navbar { background: red; }',
  })
  expect(item?.compiled).toContain('[data-slot="app-navbar"]')
  expect(events).toHaveLength(1)

  // Invalid LESS rejects without overwriting the last good item.
  await expect(api.theme.setCss('app-navbar {')).rejects.toThrow()
  const after = (await client.getStorageItem(CUSTOM_CSS_KV_KEY)) as {
    value: string
  }
  expect(after.value).toBe(value)
  backend.dispose()
})

test('theme palette/mode, scenario switching and router navigation round-trip', async () => {
  const { client, navigate, api, backend } = setup()

  await api.theme.setMode('dark')
  await api.theme.setPalette({
    theme_color: '#112233',
    theme_variant: 'expressive',
  })
  await expect(client.getAppSettings()).resolves.toMatchObject({
    theme_mode: 'dark',
    theme_color: '#112233',
    theme_variant: 'expressive',
  })

  api.scenario.load('empty')
  expect((await client.getProfilesListing()).items).toEqual([])

  api.router.navigate('/main/proxies')
  expect(navigate).toHaveBeenCalledWith('/main/proxies')
  backend.dispose()
})
