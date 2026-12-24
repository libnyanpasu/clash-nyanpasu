import { useDeferredValue, useMemo } from 'react'
import {
  ColorSchemeSwatch,
  ColorSchemeSwatchGroup,
} from '@nyanpasu/ui/color-scheme-swatch'
import {
  HctColorPicker,
  HctColorPickerHexField,
  HctColorPickerSlider,
  HctColorPickerSliders,
} from '@nyanpasu/ui/hct-color-picker'
import type { ThemeOptions } from '@/components/providers/theme-provider'
import { m } from '@/paraglide/messages'
import type { ResolvedThemeMode } from '@nyanpasu/theme'
import { ThemeSection } from './theme-section'
import { themeSwatchColors } from './theme-swatches'
import { useHctColorEngine } from './use-hct-color-engine'

const PRESETS = [
  '#fa89af',
  '#ff8998',
  '#f585d3',
  '#d490ff',
  '#b89cff',
  '#3d009e',
  '#00089e',
  '#066b9e',
  '#3e64a7',
  '#4cc4e1',
  '#33ccbb',
  '#61cb93',
  '#f3a81e',
  '#ff9565',
]

// The swatch value of "follow the system"; every other value is a hex color.
const SYSTEM_PRESET = 'system'

export function ThemeSourceColorSection({
  className,
  draft,
  systemColor,
  swatchMode,
  onChange,
}: {
  className?: string
  draft: ThemeOptions
  /** The color "follow the system" currently stands for. */
  systemColor: string
  swatchMode: ResolvedThemeMode
  onChange: (color: string | null) => void
}) {
  // Each preset is shown as the scheme it generates with the other options.
  const { variant, contrastLevel, specVersion } = useDeferredValue(draft)
  const hctColorEngine = useHctColorEngine()

  const presets = useMemo(
    () =>
      [
        ...PRESETS.map((color) => ({ value: color, color, label: color })),
        {
          value: SYSTEM_PRESET,
          color: systemColor,
          label: m.settings_user_interface_theme_color_system_accent(),
        },
      ].map((preset) => ({
        ...preset,
        colors: themeSwatchColors(
          { color: preset.color, variant, contrastLevel, specVersion },
          swatchMode,
        ),
      })),
    [systemColor, variant, contrastLevel, specVersion, swatchMode],
  )

  const selectedPreset =
    draft.color === null
      ? SYSTEM_PRESET
      : (PRESETS.find((color) => color === draft.color?.toLowerCase()) ?? '')

  return (
    <ThemeSection
      data-slot="theme-source-color-section"
      span="tall"
      className={className}
      title={m.settings_user_interface_theme_source_title()}
      description={m.settings_user_interface_theme_source_description()}
    >
      <ColorSchemeSwatchGroup
        aria-label={m.settings_user_interface_theme_color_presets()}
        value={selectedPreset}
        onValueChange={(value) =>
          onChange(value === SYSTEM_PRESET ? null : value)
        }
      >
        {presets.map((preset) => (
          <ColorSchemeSwatch
            key={preset.value}
            value={preset.value}
            label={preset.label}
            colors={preset.colors}
          />
        ))}
      </ColorSchemeSwatchGroup>

      <HctColorPicker
        engine={hctColorEngine}
        className="gap-3"
        value={draft.color ?? systemColor}
        onValueChange={onChange}
      >
        <HctColorPickerHexField
          label={m.settings_user_interface_theme_color_hex_source()}
        />

        <HctColorPickerSliders>
          <HctColorPickerSlider
            channel="hue"
            label={m.settings_user_interface_theme_color_hue()}
          />

          <HctColorPickerSlider
            channel="chroma"
            label={m.settings_user_interface_theme_color_chroma()}
          />

          <HctColorPickerSlider
            channel="tone"
            label={m.settings_user_interface_theme_color_tone()}
          />
        </HctColorPickerSliders>
      </HctColorPicker>
    </ThemeSection>
  )
}
