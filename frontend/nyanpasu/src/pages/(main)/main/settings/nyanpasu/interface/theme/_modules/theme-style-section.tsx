import {
  ColorSchemeSwatch,
  ColorSchemeSwatchGroup,
} from '@nyanpasu/ui/color-scheme-swatch'
import { m } from '@/paraglide/messages'
import { useThemes } from '@nyanpasu/query'
import type {
  ResolvedThemeMode,
  ThemeRequest,
  ThemeVariant,
} from '@nyanpasu/theme'
import { THEME_STYLE_MESSAGES } from '../../_modules/theme-style-messages'
import { ThemeSection } from './theme-section'
import { themeSwatchColors } from './theme-swatches'

export function ThemeStyleSection({
  className,
  draft,
  swatchMode,
  onChange,
}: {
  className?: string
  draft: ThemeRequest
  swatchMode: ResolvedThemeMode
  onChange: (variant: ThemeVariant) => void
}) {
  // Each style is shown as the scheme it generates from the source color.
  const { source, contrastLevel, specVersion } = draft
  const themes = useThemes(
    THEME_STYLE_MESSAGES.map(({ variant }) => ({
      source,
      variant,
      contrastLevel,
      specVersion,
    })),
  )
  const styles = THEME_STYLE_MESSAGES.map((style, index) => ({
    ...style,
    colors: themes && themeSwatchColors(themes[index], swatchMode),
  }))

  const selected = styles.find((style) => style.variant === draft.variant)

  return (
    <ThemeSection
      data-slot="theme-style-section"
      className={className}
      title={m.settings_user_interface_theme_style_title()}
      description={m.settings_user_interface_theme_style_description()}
    >
      <ColorSchemeSwatchGroup
        aria-label={m.settings_user_interface_theme_style_title()}
        value={draft.variant}
        onValueChange={(variant) => onChange(variant as ThemeVariant)}
      >
        {styles.map(
          (style) =>
            style.colors && (
              <ColorSchemeSwatch
                key={style.variant}
                value={style.variant}
                label={style.label()}
                colors={style.colors}
              />
            ),
        )}
      </ColorSchemeSwatchGroup>

      {selected && (
        <div
          data-slot="theme-style-summary"
          className="bg-surface-container dark:bg-surface-container-high rounded-large flex flex-col gap-0.5 px-4 py-3"
        >
          <span className="text-on-surface text-sm font-medium">
            {selected.label()}
          </span>

          <span className="text-on-surface-variant text-xs leading-5">
            {selected.summary()}
          </span>
        </div>
      )}
    </ThemeSection>
  )
}
