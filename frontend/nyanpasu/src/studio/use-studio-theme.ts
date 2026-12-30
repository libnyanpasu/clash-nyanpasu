import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { insertStyle } from '@/utils/styled'
import {
  argbFromHex,
  DEFAULT_THEME_SPEC_VERSION,
  generateThemeCssVars,
  ThemeMode,
  type ResolvedThemeMode,
} from '@nyanpasu/theme'
import { generateTheme } from '@nyanpasu/theme/wasm'
import type { StudioState } from './use-studio-state'

const STUDIO_THEME_STYLE_ID = 'studio-theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

const subscribeToSystemMode = (onChange: () => void) => {
  const query = window.matchMedia(DARK_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/**
 * Computes and applies Theme Studio's own M3E dynamic palette using the shared
 * Rust `nyanpasu-theme-wasm` module preloaded in `src/studio/main.tsx`.
 */
export function useStudioTheme({
  color,
  variant,
  contrastLevel,
  mode,
}: Pick<StudioState, 'color' | 'variant' | 'contrastLevel' | 'mode'>) {
  const systemDark = useSyncExternalStore(
    subscribeToSystemMode,
    () => window.matchMedia(DARK_QUERY).matches,
  )
  const resolvedMode: ResolvedThemeMode =
    mode === 'dark' || (mode === 'system' && systemDark)
      ? ThemeMode.DARK
      : ThemeMode.LIGHT

  const palette = useMemo(
    () =>
      generateTheme({
        source: argbFromHex(color),
        variant,
        contrastLevel,
        specVersion: DEFAULT_THEME_SPEC_VERSION,
      }),
    [color, variant, contrastLevel],
  )
  const cssVars = useMemo(() => generateThemeCssVars(palette), [palette])

  useEffect(() => {
    insertStyle(STUDIO_THEME_STYLE_ID, cssVars)
  }, [cssVars])

  useEffect(() => {
    document.documentElement.classList.toggle(
      ThemeMode.DARK,
      resolvedMode === ThemeMode.DARK,
    )
  }, [resolvedMode])

  return { palette, resolvedMode }
}
