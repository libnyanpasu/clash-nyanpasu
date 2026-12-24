/**
 * The Rust theme generator as WebAssembly, for pages with no backend such as the
 * gallery. The application asks its backend over RPC instead, so it never loads
 * this module. `pnpm run ops gen theme-wasm` builds what it imports.
 */
import type { Theme, ThemeRequest } from '.'
import init, {
  argb_of,
  contrast_ratio,
  hct_of,
  initSync,
  theme,
  type SyncInitInput,
} from '../wasm/nyanpasu_theme_wasm'

export type HctColor = {
  hue: number
  chroma: number
  tone: number
}

/** Fetches and compiles the module. Call it before the functions below. */
export async function loadThemeWasm() {
  await init()
}

/** `loadThemeWasm` from the module's own bytes, for tests that have no server. */
export function loadThemeWasmSync(module: SyncInitInput) {
  initSync({ module })
}

export function generateTheme(request: ThemeRequest): Theme {
  return JSON.parse(theme(JSON.stringify(request))) as Theme
}

export function hctOf(argb: number): HctColor {
  const [hue, chroma, tone] = hct_of(argb)

  return { hue, chroma, tone }
}

export function argbOf({ hue, chroma, tone }: HctColor): number {
  return argb_of(hue, chroma, tone) >>> 0
}

export function contrastRatio(argbA: number, argbB: number): number {
  return contrast_ratio(argbA, argbB)
}
