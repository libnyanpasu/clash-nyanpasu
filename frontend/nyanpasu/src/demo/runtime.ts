import {
  detectRuntime,
  type ClientOs,
  type RuntimeInfo,
} from '@nyanpasu/platform'

/** What the `platform` URL parameter may ask the demo to look like. */
export const SIMULATED_PLATFORMS = [
  'windows',
  'macos',
  'linux',
  'browser',
  'mobile',
] as const

export type SimulatedPlatform = (typeof SIMULATED_PLATFORMS)[number]

export const SIMULATED_PLATFORM_PARAM = 'platform'

/** `?embed=studio` marks a demo framed by the theme studio. */
export const EMBED_PARAM = 'embed'

const isSimulatedPlatform = (
  value: string | null,
): value is SimulatedPlatform =>
  SIMULATED_PLATFORMS.includes(value as SimulatedPlatform)

/**
 * A desktop platform keeps the desktop chrome but has no native bridge, so
 * native adapters stay unavailable. The mobile view is a narrow browser.
 */
export function simulatedRuntime(search: string): RuntimeInfo {
  const requested = new URLSearchParams(search).get(SIMULATED_PLATFORM_PARAM)
  const platform = isSimulatedPlatform(requested) ? requested : 'browser'
  if (platform === 'browser' || platform === 'mobile') return detectRuntime()

  return {
    platform: { surface: 'desktop', clientOs: platform satisfies ClientOs },
    bridge: 'none',
  }
}
