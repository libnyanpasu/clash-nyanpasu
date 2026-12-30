import {
  detectRuntime,
  type ClientOs,
  type RuntimeInfo,
} from '@nyanpasu/platform'

export const SIMULATED_PLATFORMS = [
  'windows',
  'macos',
  'linux',
  'browser',
  'mobile',
] as const

export type SimulatedPlatform = (typeof SIMULATED_PLATFORMS)[number]

export const SIMULATED_PLATFORM_PARAM = 'platform'
export const EMBED_PARAM = 'embed'

export function parseSimulatedPlatform(search: string): SimulatedPlatform {
  const raw = new URLSearchParams(search)
    .get(SIMULATED_PLATFORM_PARAM)
    ?.toLowerCase()
  return SIMULATED_PLATFORMS.find((candidate) => candidate === raw) ?? 'browser'
}

/**
 * Resolves the simulated `RuntimeInfo` for `?platform=` in the static web demo.
 * `bridge` is always `'none'` so native Tauri IPC is never invoked.
 */
export function simulatedRuntime(search: string): RuntimeInfo {
  const selected = parseSimulatedPlatform(search)
  if (selected === 'mobile') {
    return {
      platform: { surface: 'mobile', clientOs: 'unknown' },
      bridge: 'none',
    }
  }
  if (selected === 'browser') {
    return {
      platform: {
        surface: 'browser',
        clientOs: detectRuntime().platform.clientOs,
      },
      bridge: 'none',
    }
  }
  const clientOs: ClientOs = selected
  return {
    platform: { surface: 'desktop', clientOs },
    bridge: 'none',
  }
}
