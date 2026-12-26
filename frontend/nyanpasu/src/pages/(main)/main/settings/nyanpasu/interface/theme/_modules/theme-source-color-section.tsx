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
import {
  toThemeRequest,
  type ThemeOptions,
} from '@/components/providers/theme-provider'
import { m } from '@/paraglide/messages'
import { useThemes } from '@nyanpasu/query'
import {
  argbFromHex,
  hexFromArgb,
  type ResolvedThemeMode,
} from '@nyanpasu/theme'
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
  /** The color "follow the system" currently stands for, once known. */
  systemColor: string | undefined
  swatchMode: ResolvedThemeMode
  onChange: (color: string | null) => void
}) {
  const hctColorEngine = useHctColorEngine()
  // A saved color may carry an alpha, which themes ignore and the picker does
  // not take.
  const sourceColor = draft.color
    ? hexFromArgb(argbFromHex(draft.color))
    : systemColor

  const presets = [
    ...PRESETS.map((color) => ({ value: color, color, label: color })),
    {
      value: SYSTEM_PRESET,
      color: null,
      label: m.settings_user_interface_theme_color_system_accent(),
    },
  ]
  // Each preset is shown as the scheme it generates with the other options.
  const themes = useThemes(
    presets.map(({ color }) =>
      toThemeRequest({ ...draft, color }, systemColor),
    ),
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
        {themes &&
          presets.map((preset, index) => (
            <ColorSchemeSwatch
              key={preset.value}
              value={preset.value}
              label={preset.label}
              colors={themeSwatchColors(themes[index], swatchMode)}
            />
          ))}
      </ColorSchemeSwatchGroup>

      {sourceColor && (
        <HctColorPicker
          engine={hctColorEngine}
          className="gap-3"
          value={sourceColor}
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
      )}
    </ThemeSection>
  )
}
