import { afterEach, expect, test, vi } from 'vitest'
import { simulatedRuntime } from '@/demo/runtime'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('desktop platform query values simulate desktop surface with no native bridge', () => {
  for (const os of ['windows', 'macos', 'linux'] as const) {
    expect(simulatedRuntime(`?platform=${os}`)).toEqual({
      platform: { surface: 'desktop', clientOs: os },
      bridge: 'none',
    })
  }
})

test('browser, mobile and absent platform parameters simulate a browser surface', () => {
  vi.stubGlobal('window', { navigator: { userAgent: 'X11; Linux x86_64' } })
  for (const search of [
    '?platform=browser',
    '?platform=mobile',
    '',
    '?platform=other',
  ]) {
    const runtime = simulatedRuntime(search)
    expect(runtime.platform.surface).toBe('browser')
    expect(runtime.bridge).toBe('none')
  }
})
