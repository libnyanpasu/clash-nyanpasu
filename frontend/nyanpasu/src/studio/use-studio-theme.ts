import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { insertStyle } from '@/utils/styled'
import { createTheme, ThemeMode, type ResolvedThemeMode } from '@nyanpasu/theme'
import type { StudioState } from './use-studio-state'

const STUDIO_THEME_STYLE_ID = 'studio-theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

const subscribeToSystemMode = (onChange: () => void) => {
  const query = window.matchMedia(DARK_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** Draws the studio itself in the palette and mode it previews. */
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

  const theme = useMemo(
    () => createTheme(color, { variant, contrastLevel }),
    [color, variant, contrastLevel],
  )

  useEffect(() => {
    insertStyle(STUDIO_THEME_STYLE_ID, theme.cssVars)
  }, [theme])

  useEffect(() => {
    document.documentElement.classList.toggle(
      ThemeMode.DARK,
      resolvedMode === ThemeMode.DARK,
    )
  }, [resolvedMode])

  return { palette: theme.palette, resolvedMode }
}
