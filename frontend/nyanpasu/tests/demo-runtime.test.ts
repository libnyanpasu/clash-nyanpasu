import { describe, expect, it } from 'vitest'
import {
  parseSimulatedPlatform,
  SIMULATED_PLATFORMS,
  simulatedRuntime,
  type SimulatedPlatform,
} from '@/demo/runtime'
import { hasDesktopNativeBridge } from '@/services/runtime'

describe('simulated demo runtime', () => {
  it('maps desktop OS parameters to desktop surface with bridge none', () => {
    for (const os of ['windows', 'macos', 'linux'] as const) {
      const runtime = simulatedRuntime(`?platform=${os}`)
      expect(runtime).toEqual({
        platform: { surface: 'desktop', clientOs: os },
        bridge: 'none',
      })
      expect(hasDesktopNativeBridge(runtime)).toBe(false)
    }
  })

  it('maps mobile to mobile surface with bridge none', () => {
    const runtime = simulatedRuntime('?platform=mobile')
    expect(runtime).toEqual({
      platform: { surface: 'mobile', clientOs: 'unknown' },
      bridge: 'none',
    })
    expect(hasDesktopNativeBridge(runtime)).toBe(false)
  })

  it('falls back to browser surface for browser, empty, or unknown values', () => {
    expect(SIMULATED_PLATFORMS).toContain('mobile' satisfies SimulatedPlatform)
    for (const search of ['', '?platform=browser', '?platform=invalid']) {
      expect(parseSimulatedPlatform(search)).toBe('browser')
      const runtime = simulatedRuntime(search)
      expect(runtime.platform.surface).toBe('browser')
      expect(runtime.bridge).toBe('none')
    }
  })

  it('recognizes only desktop + tauri as having a desktop native bridge', () => {
    expect(
      hasDesktopNativeBridge({
        platform: { surface: 'desktop', clientOs: 'windows' },
        bridge: 'tauri',
      }),
    ).toBe(true)
    expect(
      hasDesktopNativeBridge({
        platform: { surface: 'mobile', clientOs: 'unknown' },
        bridge: 'tauri',
      }),
    ).toBe(false)
    expect(
      hasDesktopNativeBridge({
        platform: { surface: 'browser', clientOs: 'linux' },
        bridge: 'luci',
      }),
    ).toBe(false)
  })
})
