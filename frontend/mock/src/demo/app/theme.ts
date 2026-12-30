import {
  argbOf,
  generateTheme,
  hctOf,
  loadThemeWasm,
} from '@nyanpasu/theme/wasm'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

/**
 * Answers the backend theme and HCT color-picker queries using the real Rust
 * `nyanpasu-theme` engine compiled to WebAssembly (`@nyanpasu/theme/wasm`).
 */
export const themeHandlers: MockHandlers<DemoWorld> = {
  generateThemes: async (_context, requests) => {
    await loadThemeWasm()
    return requests.map((request) =>
      generateTheme({
        source: request.source ?? null,
        variant: request.variant,
        contrastLevel: request.contrastLevel ?? 0,
        specVersion: request.specVersion,
      }),
    )
  },
  getHctColor: async (_context, color) => {
    await loadThemeWasm()
    return hctOf(color)
  },
  getColorsFromHct: async (_context, channels) => {
    await loadThemeWasm()
    return channels.map(({ hue, chroma, tone }) =>
      argbOf({ hue: hue ?? 0, chroma: chroma ?? 0, tone: tone ?? 0 }),
    )
  },
}
