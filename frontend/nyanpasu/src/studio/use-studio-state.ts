import { useEffect, useState } from 'react'
import { SIMULATED_PLATFORMS, type SimulatedPlatform } from '@/demo/runtime'
import type { ThemeMode } from '@nyanpasu/rpc/types'
import {
  DEFAULT_CONTRAST_LEVEL,
  DEFAULT_THEME_VARIANT,
  type ThemeVariant,
} from '@nyanpasu/theme'
import { THEME_PRESET_SEEDS, THEME_VARIANT_SPECS } from '@nyanpasu/theme/spec'
import {
  PREVIEW_SIZES,
  STARTER_CSS,
  STUDIO_ROUTES,
  type PreviewSize,
  type StudioRoute,
} from './constants'

/** Everything Theme Studio edits; replayed into each previewed version on `ready`. */
export interface StudioState {
  css: string
  presets: string[]
  platform: SimulatedPlatform
  size: PreviewSize
  mode: ThemeMode
  color: string
  variant: ThemeVariant
  contrastLevel: number
  route: StudioRoute
}

export const DEFAULT_STUDIO_STATE: StudioState = {
  css: STARTER_CSS,
  presets: [],
  platform: 'windows',
  size: 'desktop',
  mode: 'light',
  color: THEME_PRESET_SEEDS[0].hex,
  variant: DEFAULT_THEME_VARIANT,
  contrastLevel: DEFAULT_CONTRAST_LEVEL,
  route: '/main/dashboard',
}

const STORAGE_KEY = 'nyanpasu-theme-studio'

function isValidMode(value: unknown): value is ThemeMode {
  return value === 'light' || value === 'dark' || value === 'system'
}

function readSaved(): StudioState {
  try {
    const saved: Partial<StudioState> = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? '{}',
    )
    const state = { ...DEFAULT_STUDIO_STATE, ...saved }
    const valid =
      typeof state.css === 'string' &&
      /^#[0-9a-f]{6}$/i.test(state.color) &&
      typeof state.contrastLevel === 'number' &&
      Array.isArray(state.presets) &&
      isValidMode(state.mode) &&
      SIMULATED_PLATFORMS.includes(state.platform) &&
      state.size in PREVIEW_SIZES &&
      THEME_VARIANT_SPECS.some((spec) => spec.id === state.variant) &&
      STUDIO_ROUTES.some((route) => route.path === state.route)
    return valid ? state : DEFAULT_STUDIO_STATE
  } catch {
    return DEFAULT_STUDIO_STATE
  }
}

export function useStudioState() {
  const [state, setState] = useState(readSaved)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // Without storage the draft lasts until the page closes.
    }
  }, [state])

  const update = (patch: Partial<StudioState>) =>
    setState((current) => ({ ...current, ...patch }))

  return { state, update, reset: () => setState(DEFAULT_STUDIO_STATE) }
}
