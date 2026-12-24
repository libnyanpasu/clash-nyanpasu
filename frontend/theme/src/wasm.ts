/**
 * The Rust theme generator as WebAssembly, for pages with no backend such as the
 * gallery. The application asks its backend over RPC instead, so it never loads
 * this module. `pnpm run ops gen theme-wasm` builds what it imports.
 */
import type { ThemeColorRole, ThemeSpecVersion } from '.'
import init, {
  argb_of,
  contrast_ratio,
  hct_of,
  initSync,
  theme,
  type SyncInitInput,
} from '../wasm/nyanpasu_theme_wasm'

export type WasmThemeVariant =
  | 'tonal_spot'
  | 'expressive'
  | 'fidelity'
  | 'content'
  | 'neutral'
  | 'monochrome'
  | 'vibrant'
  | 'rainbow'
  | 'fruit_salad'

export type WasmThemeOptions = {
  /** `null` takes the generator's default source color. */
  source: number | null
  variant: WasmThemeVariant
  contrastLevel: number
  specVersion: ThemeSpecVersion
}

export type WasmSyntaxColors = Record<
  | 'foreground'
  | 'comment'
  | 'keyword'
  | 'function'
  | 'constant'
  | 'string'
  | 'stringExpression'
  | 'parameter'
  | 'punctuation'
  | 'link'
  | 'inserted'
  | 'deleted'
  | 'changed',
  number
>

export type WasmTheme = {
  source: number
  schemes: Record<'light' | 'dark', Record<ThemeColorRole, number>>
  syntax: Record<'light' | 'dark', WasmSyntaxColors>
}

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

export function generateTheme(options: WasmThemeOptions): WasmTheme {
  return JSON.parse(theme(JSON.stringify(options))) as WasmTheme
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
