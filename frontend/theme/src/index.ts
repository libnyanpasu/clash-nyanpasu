import { kebabCase } from 'es-toolkit'

/**
 * The application theme as `nyanpasu-theme` computes it. The application asks
 * its backend for one over RPC and a page without a backend loads the same code
 * from `./wasm`; nothing here computes a color.
 */

/** The opaque `0xAARRGGBB` color of `#rrggbb`; an alpha pair is ignored. */
export function argbFromHex(hex: string): number {
  return (0xff000000 | Number.parseInt(hex.slice(1, 7), 16)) >>> 0
}

/** `#rrggbb` of a `0xAARRGGBB` color. Its alpha is dropped. */
export function hexFromArgb(argb: number): string {
  return `#${(argb & 0xffffff).toString(16).padStart(6, '0')}`
}

export type ThemeVariant =
  | 'tonal_spot'
  | 'expressive'
  | 'fidelity'
  | 'content'
  | 'neutral'
  | 'monochrome'
  | 'vibrant'
  | 'rainbow'
  | 'fruit_salad'

export type ThemeSpecVersion = '2025' | '2021'

/** The settings a theme is built from. */
export type ThemeRequest = {
  /** `null` takes the generator's default source color. */
  source: number | null
  variant: ThemeVariant
  /** From -1 to 1, with 0 as the standard contrast. */
  contrastLevel: number
  specVersion: ThemeSpecVersion
}

export const DEFAULT_THEME_VARIANT: ThemeVariant = 'tonal_spot'
export const DEFAULT_THEME_SPEC_VERSION: ThemeSpecVersion = '2025'
export const DEFAULT_CONTRAST_LEVEL = 0

export const THEME_COLOR_ROLES = [
  'primary',
  'onPrimary',
  'primaryContainer',
  'onPrimaryContainer',
  'secondary',
  'onSecondary',
  'secondaryContainer',
  'onSecondaryContainer',
  'tertiary',
  'onTertiary',
  'tertiaryContainer',
  'onTertiaryContainer',
  'error',
  'onError',
  'errorContainer',
  'onErrorContainer',
  'background',
  'onBackground',
  'surface',
  'onSurface',
  'surfaceDim',
  'surfaceBright',
  'surfaceContainerLowest',
  'surfaceContainerLow',
  'surfaceContainer',
  'surfaceContainerHigh',
  'surfaceContainerHighest',
  'surfaceVariant',
  'onSurfaceVariant',
  'surfaceTint',
  'outline',
  'outlineVariant',
  'shadow',
  'scrim',
  'inverseSurface',
  'inverseOnSurface',
  'inversePrimary',
  'primaryFixed',
  'primaryFixedDim',
  'onPrimaryFixed',
  'onPrimaryFixedVariant',
  'secondaryFixed',
  'secondaryFixedDim',
  'onSecondaryFixed',
  'onSecondaryFixedVariant',
  'tertiaryFixed',
  'tertiaryFixedDim',
  'onTertiaryFixed',
  'onTertiaryFixedVariant',
] as const

export type ThemeColorRole = (typeof THEME_COLOR_ROLES)[number]
export type ThemeScheme = Record<ThemeColorRole, number>

export const SYNTAX_ROLES = [
  'foreground',
  'comment',
  'keyword',
  'function',
  'constant',
  'string',
  'stringExpression',
  'parameter',
  'punctuation',
  'link',
  'inserted',
  'deleted',
  'changed',
] as const

export type SyntaxRole = (typeof SYNTAX_ROLES)[number]
export type SyntaxScheme = Record<SyntaxRole, number>

export type Theme = {
  /** The color the theme is built from, with the default filled in. */
  source: number
  schemes: {
    light: ThemeScheme
    dark: ThemeScheme
  }
  syntax: {
    light: SyntaxScheme
    dark: SyntaxScheme
  }
}

const hasColors = (value: unknown, keys: readonly string[]) =>
  typeof value === 'object' &&
  value !== null &&
  keys.every(
    (key) => typeof (value as Record<string, unknown>)[key] === 'number',
  )

export function isValidThemePalette(value: unknown): value is Theme {
  if (!value || typeof value !== 'object') {
    return false
  }

  const candidate = value as Partial<Theme>

  return (
    typeof candidate.source === 'number' &&
    (['light', 'dark'] as const).every(
      (mode) =>
        hasColors(candidate.schemes?.[mode], THEME_COLOR_ROLES) &&
        hasColors(candidate.syntax?.[mode], SYNTAX_ROLES),
    )
  )
}

export enum ThemeMode {
  LIGHT = 'light',
  DARK = 'dark',
  SYSTEM = 'system',
}

export type ResolvedThemeMode = ThemeMode.LIGHT | ThemeMode.DARK

export const alpha = (color: string, value: number) => {
  return `color-mix(in srgb, ${color} ${(value * 100).toFixed(2)}%, transparent ${((1 - value) * 100).toFixed(2)}%)`
}

export const lighten = (color: string, value: number) => {
  return `color-mix(in lch, ${color} ${((1 - value) * 100).toFixed(2)}%, white ${(value * 100).toFixed(2)}%)`
}

export const darken = (color: string, value: number) => {
  return `color-mix(in lch, ${color} ${((1 - value) * 100).toFixed(2)}%, black ${(value * 100).toFixed(2)}%)`
}

/** The prefix of the CSS variables that carry the syntax colors. */
export const SYNTAX_CSS_VARIABLE_PREFIX = '--syntax-'

/**
 * The colors code is highlighted in. Every highlighter draws from them, so an
 * editor and a read-only code block show the same token in the same color.
 */
export type SyntaxColors = Record<SyntaxRole, string>

export function getSyntaxColors(
  theme: Theme,
  mode: ResolvedThemeMode,
): SyntaxColors {
  return Object.fromEntries(
    SYNTAX_ROLES.map((role) => [role, hexFromArgb(theme.syntax[mode][role])]),
  ) as SyntaxColors
}

const syntaxCssVars = (theme: Theme, mode: ResolvedThemeMode) =>
  Object.entries(getSyntaxColors(theme, mode))
    .map(([key, color]) => {
      const name = key === 'foreground' ? key : `token-${kebabCase(key)}`

      return `${SYNTAX_CSS_VARIABLE_PREFIX}${name}: ${color};`
    })
    .join('')

export function generateThemeCssVarsForMode(
  theme: Theme,
  mode: ResolvedThemeMode,
): string {
  const scheme = getThemeScheme(theme, mode)
  let vars = ''

  for (const [key, value] of Object.entries(scheme)) {
    vars += `--color-md-${kebabCase(key)}: ${hexFromArgb(value)};`
  }

  vars += `${SYNTAX_CSS_VARIABLE_PREFIX}background: transparent;`
  vars += syntaxCssVars(theme, mode)

  return vars
}

export function generateScopedThemeCssVars(
  theme: Theme,
  scopeSelector: string,
  mode: ResolvedThemeMode,
): string {
  const scheme = getThemeScheme(theme, mode)
  let vars = generateThemeCssVarsForMode(theme, mode)

  // Tailwind v4 `@theme` resolves `--color-*: var(--color-md-*)` on `:root`,
  // so scoped light/dark preview subtrees must also re-bind `--color-*`
  // directly to prevent inheriting the root mode's computed values.
  for (const [key, value] of Object.entries(scheme)) {
    vars += `--color-${kebabCase(key)}: ${hexFromArgb(value)};`
  }

  return `${scopeSelector}{${vars}}`
}

export function generateThemeCssVars(theme: Theme): string {
  const lightCssVars = `:root{${generateThemeCssVarsForMode(theme, ThemeMode.LIGHT)}}`
  const darkCssVars = `:root.dark{${generateThemeCssVarsForMode(theme, ThemeMode.DARK)}}`

  return lightCssVars + darkCssVars
}

export function getThemeScheme(
  theme: Theme,
  mode: ResolvedThemeMode,
): ThemeScheme {
  const scheme = theme.schemes[mode] as ThemeScheme & {
    toJSON?: () => ThemeScheme
  }

  return typeof scheme.toJSON === 'function' ? scheme.toJSON() : scheme
}
