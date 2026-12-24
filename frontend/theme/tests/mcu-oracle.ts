// What `nyanpasu-theme` has to compute, written on the official
// `@material/material-color-utilities` package. The vector files the Rust tests
// read and the comparison with the WebAssembly build both come from here.
import {
  argbFromHex,
  Blend,
  Hct,
  SchemeContent,
  SchemeExpressive,
  SchemeFidelity,
  SchemeFruitSalad,
  SchemeMonochrome,
  SchemeNeutral,
  SchemeRainbow,
  SchemeTonalSpot,
  SchemeVibrant,
  type DynamicScheme,
} from '@material/material-color-utilities'
import { THEME_COLOR_ROLES, type ThemeColorRole } from '../src'
import type {
  WasmSyntaxColors,
  WasmTheme,
  WasmThemeOptions,
  WasmThemeVariant,
} from '../src/wasm'

/** `DEFAULT_SOURCE` of `nyanpasu-theme`. */
const DEFAULT_SOURCE = argbFromHex('#1867c0')

const SCHEMES: Record<WasmThemeVariant, typeof SchemeTonalSpot> = {
  tonal_spot: SchemeTonalSpot,
  expressive: SchemeExpressive,
  fidelity: SchemeFidelity,
  content: SchemeContent,
  neutral: SchemeNeutral,
  monochrome: SchemeMonochrome,
  vibrant: SchemeVibrant,
  rainbow: SchemeRainbow,
  fruit_salad: SchemeFruitSalad,
}

export const VARIANTS = Object.keys(SCHEMES) as WasmThemeVariant[]

/** A seeded generator, so that a failure can be reproduced. */
export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const roles = (scheme: DynamicScheme) =>
  Object.fromEntries(
    THEME_COLOR_ROLES.map((role) => [role, scheme[role]]),
  ) as Record<ThemeColorRole, number>

// The hues the Material roles lack, at the tones of the `primary` role.
function syntax(
  source: number,
  scheme: Record<ThemeColorRole, number>,
  tone: number,
): WasmSyntaxColors {
  const harmonized = (color: string) => {
    const { hue, chroma } = Hct.fromInt(
      Blend.harmonize(argbFromHex(color), source),
    )

    return Hct.from(hue, Math.min(chroma, 48), tone).toInt()
  }

  const green = harmonized('#4caf50')
  const orange = harmonized('#ff9800')

  return {
    foreground: scheme.onSurface,
    comment: scheme.outline,
    keyword: scheme.primary,
    function: scheme.tertiary,
    constant: orange,
    string: green,
    stringExpression: green,
    parameter: scheme.secondary,
    punctuation: scheme.onSurfaceVariant,
    link: scheme.primary,
    inserted: green,
    deleted: scheme.error,
    changed: orange,
  }
}

export function oracleTheme({
  source = null,
  variant = 'tonal_spot',
  contrastLevel = 0,
  specVersion = '2025',
}: Partial<WasmThemeOptions> = {}): WasmTheme {
  const argb = source ?? DEFAULT_SOURCE
  const hct = Hct.fromInt(argb)
  const scheme = (isDark: boolean) =>
    roles(new SCHEMES[variant](hct, isDark, contrastLevel, specVersion))
  const schemes = { light: scheme(false), dark: scheme(true) }

  return {
    source: argb,
    schemes,
    syntax: {
      light: syntax(argb, schemes.light, 40),
      dark: syntax(argb, schemes.dark, 80),
    },
  }
}
