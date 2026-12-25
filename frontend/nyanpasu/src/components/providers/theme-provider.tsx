import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  applyThemeStyle,
  getCachedTheme,
  getCachedThemeMode,
  setCachedTheme,
  setCachedThemeMode,
} from '@/utils/theme-cache'
import { createShellWindowAdapter } from '@nyanpasu/platform'
import { useMatchesPlatform, useWindowAdapter } from '@nyanpasu/platform/react'
import {
  useSetting,
  useSettings,
  useSystemAccentColor,
  useThemes,
} from '@nyanpasu/query'
import {
  argbFromHex,
  DEFAULT_CONTRAST_LEVEL,
  DEFAULT_THEME_SPEC_VERSION,
  DEFAULT_THEME_VARIANT,
  generateThemeCssVars,
  getThemeScheme,
  hexFromArgb,
  ThemeMode,
  type ResolvedThemeMode,
  type Theme,
  type ThemeRequest,
  type ThemeSpecVersion,
  type ThemeVariant,
} from '@nyanpasu/theme'

const changeHtmlThemeMode = (mode: Omit<ThemeMode, 'system'>) => {
  const root = document.documentElement

  if (mode === ThemeMode.DARK) {
    root.classList.add(ThemeMode.DARK)
  } else {
    root.classList.remove(ThemeMode.DARK)
  }

  if (mode === ThemeMode.LIGHT) {
    root.classList.add(ThemeMode.LIGHT)
  } else {
    root.classList.remove(ThemeMode.LIGHT)
  }
}

const getSystemThemeMode = () => {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? ThemeMode.DARK
    : ThemeMode.LIGHT
}

const applyRootThemeClass = (mode: ResolvedThemeMode) => {
  const reactRootDom = document.getElementById('root')
  const isDarkMode = mode === ThemeMode.DARK

  if (reactRootDom) {
    reactRootDom.classList.toggle(ThemeMode.DARK, isDarkMode)
    reactRootDom.classList.toggle(ThemeMode.LIGHT, !isDarkMode)
  }
}

/** The saved values every color role is generated from. */
export type ThemeOptions = {
  /** `null` follows the system accent color. */
  color: string | null
  variant: ThemeVariant
  contrastLevel: number
  specVersion: ThemeSpecVersion
}

/**
 * The theme to ask the backend for while the host reports `accent`. It takes
 * its default color when the settings follow a system with none.
 */
export const toThemeRequest = (
  { color, variant, contrastLevel, specVersion }: ThemeOptions,
  accent: string | null | undefined,
): ThemeRequest => {
  const source = color ?? accent

  return {
    source: source ? argbFromHex(source) : null,
    variant,
    contrastLevel,
    specVersion,
  }
}

const ThemeContext = createContext<{
  /** Undefined until a theme has arrived, with none cached. */
  themePalette: Theme | undefined
  themeCssVars: string
  themeOptions: ThemeOptions
  /** The color the current theme is built from. */
  sourceColor: string | undefined
  setThemeOptions: (options: ThemeOptions) => Promise<void>
  themeMode: ThemeMode
  currentThemeMode: ResolvedThemeMode
  setThemeMode: (mode: ThemeMode) => Promise<void>
} | null>(null)

export function useExperimentalThemeContext() {
  const context = useContext(ThemeContext)

  if (!context) {
    throw new Error(
      'useExperimentalThemeContext must be used within a ExperimentalThemeProvider',
    )
  }

  return context
}

export function ExperimentalThemeProvider({
  enabled = true,
  children,
}: PropsWithChildren<{ enabled?: boolean }>) {
  const windowAdapter = useWindowAdapter()
  // Android does not report its theme through the Tauri window; the webview follows it.
  const appWindow = useMatchesPlatform('mobile') ? null : windowAdapter
  const themeMode = useSetting('theme_mode', { enabled })

  const themeColor = useSetting('theme_color', { enabled })
  const themeVariant = useSetting('theme_variant', { enabled })
  const themeContrastLevel = useSetting('theme_contrast_level', { enabled })
  const themeSpecVersion = useSetting('theme_spec_version', { enabled })
  const { upsert: patchSettings } = useSettings({ enabled })

  const [resolvedThemeMode, setResolvedThemeMode] =
    useState<ResolvedThemeMode>(getSystemThemeMode())

  // The last known mode stands in until the setting loads.
  const [initialMode] = useState(getCachedThemeMode)
  const savedMode = themeMode.value as ThemeMode | undefined
  const effectiveMode = savedMode ?? initialMode

  useEffect(() => {
    if (savedMode) {
      setCachedThemeMode(savedMode)
    }
  }, [savedMode])

  const savedColor = themeColor.value
  const { systemAccentColor, isFetched } = useSystemAccentColor({
    enabled: enabled && savedColor === null,
  })
  const variant = themeVariant.value ?? DEFAULT_THEME_VARIANT
  const contrastLevel = themeContrastLevel.value ?? DEFAULT_CONTRAST_LEVEL
  const specVersion = themeSpecVersion.value ?? DEFAULT_THEME_SPEC_VERSION

  const themeOptions = useMemo<ThemeOptions>(
    () => ({
      color: savedColor ?? null,
      variant,
      contrastLevel,
      specVersion,
    }),
    [savedColor, variant, contrastLevel, specVersion],
  )

  // Nothing is asked until the settings and, if followed, the accent are
  // known; the cached theme, which the shell refreshes for a new window,
  // paints until then.
  const isKnown = savedColor !== undefined && (savedColor !== null || isFetched)
  const themes = useThemes(
    isKnown ? [toThemeRequest(themeOptions, systemAccentColor)] : undefined,
  )
  const theme = themes?.[0]
  const [initialPalette] = useState(getCachedTheme)
  const palette: Theme | undefined = theme ?? initialPalette
  const cssVars = useMemo(
    () => (palette ? generateThemeCssVars(palette) : ''),
    [palette],
  )

  // Written before any passive effect runs, so the window is never reported
  // ready ahead of its stylesheet.
  useLayoutEffect(() => {
    applyThemeStyle(palette)
  }, [palette])

  useEffect(() => {
    if (theme) {
      setCachedTheme(theme)
    }
  }, [theme])

  // The mobile shell opens its next windows in the theme of this one.
  useEffect(() => {
    if (!theme || savedMode === undefined) {
      return
    }

    createShellWindowAdapter()?.setTheme(
      savedMode,
      hexFromArgb(getThemeScheme(theme, ThemeMode.LIGHT).surface),
      hexFromArgb(getThemeScheme(theme, ThemeMode.DARK).surface),
    )
  }, [theme, savedMode])

  // The setting hooks return new objects every render; the setters read
  // them through refs so the context value stays stable.
  const themeOptionsRef = useRef(themeOptions)
  themeOptionsRef.current = themeOptions

  const patchSettingsRef = useRef(patchSettings)
  patchSettingsRef.current = patchSettings

  const themeModeRef = useRef(themeMode)
  themeModeRef.current = themeMode

  // One patch saves every changed option, so the theme never rebuilds from
  // a half-applied set.
  const setThemeOptions = useCallback(async (next: ThemeOptions) => {
    const saved = themeOptionsRef.current
    const patch: Parameters<typeof patchSettings.mutateAsync>[0] = {}

    if (next.color?.toLowerCase() !== saved.color?.toLowerCase()) {
      patch.theme_color = next.color
    }

    if (next.variant !== saved.variant) {
      patch.theme_variant = next.variant
    }

    if (next.contrastLevel !== saved.contrastLevel) {
      patch.theme_contrast_level = next.contrastLevel
    }

    if (next.specVersion !== saved.specVersion) {
      patch.theme_spec_version = next.specVersion
    }

    if (Object.keys(patch).length > 0) {
      await patchSettingsRef.current.mutateAsync(patch)
    }
  }, [])

  const applyThemeMode = useCallback((mode: ResolvedThemeMode) => {
    changeHtmlThemeMode(mode)
    setResolvedThemeMode(mode)
  }, [])

  // initialize theme mode on mount
  useEffect(() => {
    const initializeTheme = async () => {
      if (effectiveMode === ThemeMode.SYSTEM) {
        // Apply a synchronous system fallback first to avoid a light flash.
        applyThemeMode(getSystemThemeMode())

        if (!appWindow) return
        const systemTheme = await appWindow.theme()
        applyThemeMode(
          systemTheme === ThemeMode.DARK ? ThemeMode.DARK : ThemeMode.LIGHT,
        )
      } else if (
        effectiveMode === ThemeMode.LIGHT ||
        effectiveMode === ThemeMode.DARK
      ) {
        applyThemeMode(effectiveMode as ResolvedThemeMode)
      } else {
        // Setting value may still be loading; keep current class to avoid visual flicker.
      }
    }

    initializeTheme()
  }, [appWindow, applyThemeMode, effectiveMode])

  // listen to theme changed event and change html theme mode
  useEffect(() => {
    if (!appWindow) {
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      const update = () => {
        if (effectiveMode === ThemeMode.SYSTEM)
          applyThemeMode(getSystemThemeMode())
      }
      media.addEventListener('change', update)
      return () => media.removeEventListener('change', update)
    }
    const unlisten = appWindow.onThemeChanged((theme) => {
      if (effectiveMode === ThemeMode.SYSTEM) {
        applyThemeMode(
          theme === ThemeMode.DARK ? ThemeMode.DARK : ThemeMode.LIGHT,
        )
      }
    })

    return () => {
      unlisten.then((fn) => fn())
    }
  }, [appWindow, applyThemeMode, effectiveMode])

  const setThemeMode = useCallback(
    async (mode: ThemeMode) => {
      // if theme mode is not system, change html theme mode
      if (mode !== ThemeMode.SYSTEM) {
        applyThemeMode(mode)
      }

      if (mode !== themeModeRef.current.value) {
        await themeModeRef.current.upsert(mode)
      }
    },
    [applyThemeMode],
  )

  const currentThemeMode = useMemo<ResolvedThemeMode>(() => {
    if (effectiveMode === ThemeMode.DARK) {
      return ThemeMode.DARK
    }

    if (effectiveMode === ThemeMode.LIGHT) {
      return ThemeMode.LIGHT
    }

    return resolvedThemeMode
  }, [resolvedThemeMode, effectiveMode])

  useEffect(() => {
    applyRootThemeClass(currentThemeMode)
  }, [currentThemeMode])

  const value = useMemo(
    () => ({
      themePalette: palette,
      themeCssVars: cssVars,
      themeOptions,
      sourceColor: palette && hexFromArgb(palette.source),
      setThemeOptions,
      themeMode: themeMode.value as ThemeMode,
      currentThemeMode,
      setThemeMode,
    }),
    [
      palette,
      cssVars,
      themeOptions,
      setThemeOptions,
      themeMode.value,
      currentThemeMode,
      setThemeMode,
    ],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
