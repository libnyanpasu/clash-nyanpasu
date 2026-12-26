// The gallery has no backend, so its colors come from the WebAssembly theme
// generator, which `main.tsx` loads before anything renders.
import {
  argbFromHex,
  DEFAULT_CONTRAST_LEVEL,
  DEFAULT_THEME_SPEC_VERSION,
  DEFAULT_THEME_VARIANT,
  type ThemeRequest,
} from '@nyanpasu/theme'
import { generateTheme, hctOf } from '@nyanpasu/theme/wasm'

/**
 * The theme of the `seed` color, or of the generator's default for `null`,
 * with the default settings for what `options` leaves out.
 */
export const buildTheme = (
  seed: string | null,
  options: Partial<Omit<ThemeRequest, 'source'>> = {},
) =>
  generateTheme({
    source: seed === null ? null : argbFromHex(seed),
    variant: DEFAULT_THEME_VARIANT,
    contrastLevel: DEFAULT_CONTRAST_LEVEL,
    specVersion: DEFAULT_THEME_SPEC_VERSION,
    ...options,
  })

export const getHctTone = (argb: number) => hctOf(argb).tone
