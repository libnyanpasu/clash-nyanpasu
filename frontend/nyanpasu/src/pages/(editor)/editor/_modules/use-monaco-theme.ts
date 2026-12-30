import * as monaco from 'monaco-editor'
import { useEffect } from 'react'
import { useExperimentalThemeContext } from '@/components/providers/theme-provider'
import { createMonacoTheme, monacoThemeName } from '@/utils/monaco-theme'
import { ThemeMode } from '@nyanpasu/theme'

/**
 * Keeps Monaco drawn in the application theme, following its color and mode,
 * and returns the name to pass to the editor.
 */
export function useMonacoTheme() {
  const { themePalette, currentThemeMode } = useExperimentalThemeContext()
  // Until a theme has arrived, the editor takes Monaco's own for the mode.
  const name = themePalette
    ? monacoThemeName(currentThemeMode)
    : currentThemeMode === ThemeMode.DARK
      ? 'vs-dark'
      : 'vs'

  // The editor asks for the theme by name before this effect has defined it
  // when the mode changes, so the theme is applied again once it exists.
  useEffect(() => {
    if (themePalette) {
      monaco.editor.defineTheme(
        name,
        createMonacoTheme(themePalette, currentThemeMode),
      )
    }

    monaco.editor.setTheme(name)
  }, [name, themePalette, currentThemeMode])

  return name
}
