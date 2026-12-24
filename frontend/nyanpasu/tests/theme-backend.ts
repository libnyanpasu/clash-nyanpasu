// The theme queries of the backend, answered by the same Rust generator built as
// WebAssembly, for tests that replace `@nyanpasu/query`.
import { useMemo } from 'react'
import {
  argbFromHex,
  DEFAULT_CONTRAST_LEVEL,
  DEFAULT_THEME_SPEC_VERSION,
  DEFAULT_THEME_VARIANT,
  generateThemeCssVars,
  type ThemeRequest,
} from '@nyanpasu/theme'
import {
  argbOf,
  generateTheme,
  hctOf,
  loadThemeWasm,
  type HctColor,
} from '@nyanpasu/theme/wasm'

await loadThemeWasm()

/** The theme of `color` with the default options, except those in `options`. */
export const themeOf = (color: string, options?: Partial<ThemeRequest>) =>
  generateTheme({
    source: argbFromHex(color),
    variant: DEFAULT_THEME_VARIANT,
    contrastLevel: DEFAULT_CONTRAST_LEVEL,
    specVersion: DEFAULT_THEME_SPEC_VERSION,
    ...options,
  })

export const themeCssOf = (color: string, options?: Partial<ThemeRequest>) =>
  generateThemeCssVars(themeOf(color, options))

export const useThemes = (requests: ThemeRequest[] | undefined) => {
  const key = JSON.stringify(requests)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => requests?.map(generateTheme), [key])
}

/** The color math the picker asks the backend for. */
export const colorRpc = {
  getHctColor: async (argb: number) => hctOf(argb),
  getColorsFromHct: async (channels: HctColor[]) => channels.map(argbOf),
}
