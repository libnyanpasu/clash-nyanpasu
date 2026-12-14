import BrightnessAutoRounded from '~icons/material-symbols/brightness-auto-rounded'
import DarkModeRounded from '~icons/material-symbols/dark-mode-rounded'
import DesktopWindowsRounded from '~icons/material-symbols/desktop-windows-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import FitScreenRounded from '~icons/material-symbols/fit-screen-rounded'
import LaptopWindowsRounded from '~icons/material-symbols/laptop-windows-rounded'
import LightModeRounded from '~icons/material-symbols/light-mode-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import PaletteRounded from '~icons/material-symbols/palette-rounded'
import PhoneAndroidRounded from '~icons/material-symbols/phone-android-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import StyleOutlineRounded from '~icons/material-symbols/style-outline-rounded'
import type { ReactNode } from 'react'
import { CUSTOM_CSS_PRESETS } from '@/assets/custom-css-presets'
import { SIMULATED_PLATFORMS, type SimulatedPlatform } from '@/demo/runtime'
import { m } from '@/paraglide/messages'
import type { ThemeMode } from '@nyanpasu/rpc/types'
import type { ThemeVariant } from '@nyanpasu/theme'
import { THEME_PRESET_SEEDS, THEME_VARIANT_SPECS } from '@nyanpasu/theme/spec'
import {
  Button,
  CopyButton,
  HctColorPicker,
  HctColorPickerHexField,
  HctColorPickerPreset,
  HctColorPickerPresets,
  HctColorPickerSlider,
  HctColorPickerSliders,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedButton,
  SegmentedButtonItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  SwitchItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { STUDIO_ROUTES, type PreviewSize, type StudioRoute } from './constants'
import type { StudioState } from './use-studio-state'

const PLATFORM_LABELS: Record<SimulatedPlatform, () => string> = {
  windows: () => 'Windows',
  macos: () => 'macOS',
  linux: () => 'Linux',
  browser: () => m.studio_platform_browser(),
  mobile: () => m.studio_platform_mobile(),
}

const SIZE_OPTIONS: {
  value: PreviewSize
  label: () => string
  icon: ReactNode
}[] = [
  {
    value: 'fit',
    label: () => m.studio_size_fit(),
    icon: <FitScreenRounded className="size-4" />,
  },
  {
    value: 'desktop',
    label: () => m.studio_size_desktop(),
    icon: <DesktopWindowsRounded className="size-4" />,
  },
  {
    value: 'compact',
    label: () => m.studio_size_compact(),
    icon: <LaptopWindowsRounded className="size-4" />,
  },
  {
    value: 'mobile',
    label: () => m.studio_size_mobile(),
    icon: <PhoneAndroidRounded className="size-4" />,
  },
]

const MODE_OPTIONS: {
  value: ThemeMode
  label: () => string
  icon: ReactNode
}[] = [
  {
    value: 'light',
    label: () => m.settings_user_interface_theme_mode_light(),
    icon: <LightModeRounded className="size-4" />,
  },
  {
    value: 'dark',
    label: () => m.settings_user_interface_theme_mode_dark(),
    icon: <DarkModeRounded className="size-4" />,
  },
  {
    value: 'system',
    label: () => m.settings_user_interface_theme_mode_system(),
    icon: <BrightnessAutoRounded className="size-4" />,
  },
]

function IconTooltip({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function PalettePopover({
  state,
  update,
}: {
  state: StudioState
  update: (patch: Partial<StudioState>) => void
}) {
  return (
    <Popover>
      <IconTooltip label={m.studio_palette()}>
        <PopoverTrigger asChild>
          <Button
            variant="basic"
            size="xs"
            className="gap-2"
            aria-label={m.studio_palette()}
            data-slot="studio-palette-trigger"
          >
            <span
              className="border-outline-variant size-3.5 shrink-0 rounded-full border"
              style={{ backgroundColor: state.color }}
            />
            <PaletteRounded className="size-4" />
          </Button>
        </PopoverTrigger>
      </IconTooltip>

      <PopoverContent
        align="start"
        className="flex w-88 max-w-[calc(100vw-2rem)] flex-col gap-4 p-4"
        data-slot="studio-palette"
      >
        <HctColorPicker
          value={state.color}
          onValueChange={(color) => update({ color })}
        >
          <HctColorPickerPresets className="flex flex-wrap gap-2">
            {THEME_PRESET_SEEDS.map((preset) => (
              <HctColorPickerPreset
                key={preset.hex}
                value={preset.hex}
                label={preset.name}
              />
            ))}
          </HctColorPickerPresets>
          <HctColorPickerSliders className="mt-3 flex flex-col gap-2">
            <HctColorPickerSlider
              channel="hue"
              label={m.studio_palette_hue()}
            />
            <HctColorPickerSlider
              channel="chroma"
              label={m.studio_palette_chroma()}
            />
            <HctColorPickerSlider
              channel="tone"
              label={m.studio_palette_tone()}
            />
          </HctColorPickerSliders>
          <div className="mt-3">
            <HctColorPickerHexField label={m.studio_palette_seed()} />
          </div>
        </HctColorPicker>

        <Select
          variant="outlined"
          value={state.variant}
          onValueChange={(variant) =>
            update({ variant: variant as ThemeVariant })
          }
        >
          <SelectTrigger className="h-11">
            <SelectValue placeholder={m.studio_palette_variant()} />
          </SelectTrigger>
          <SelectContent>
            {THEME_VARIANT_SPECS.map((variant) => (
              <SelectItem key={variant.id} value={variant.id}>
                {variant.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="flex flex-col gap-1.5">
          <div className="text-on-surface-variant flex justify-between text-xs">
            <span>{m.studio_palette_contrast()}</span>
            <span className="font-mono tabular-nums">
              {state.contrastLevel.toFixed(1)}
            </span>
          </div>
          <Slider
            aria-label={m.studio_palette_contrast()}
            min={-1}
            max={1}
            step={0.5}
            value={state.contrastLevel}
            onValueChange={(contrastLevel) => update({ contrastLevel })}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

function PresetsPopover({
  presets,
  onChange,
}: {
  presets: string[]
  onChange: (presets: string[]) => void
}) {
  return (
    <Popover>
      <IconTooltip label={m.studio_presets()}>
        <PopoverTrigger asChild>
          <Button
            variant="basic"
            size="xs"
            icon
            aria-label={m.studio_presets()}
            data-slot="studio-presets-trigger"
          >
            <StyleOutlineRounded className="size-4" />
          </Button>
        </PopoverTrigger>
      </IconTooltip>

      <PopoverContent
        align="start"
        className="flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2 p-3"
        data-slot="studio-presets"
      >
        {CUSTOM_CSS_PRESETS.map((preset) => (
          <SwitchItem
            key={preset.id}
            checked={presets.includes(preset.id)}
            onCheckedChange={(checked) =>
              onChange(
                checked
                  ? [...presets, preset.id]
                  : presets.filter((id) => id !== preset.id),
              )
            }
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-on-surface text-sm">{preset.name()}</span>
              <span className="text-on-surface-variant text-xs">
                {preset.description()}
              </span>
            </div>
          </SwitchItem>
        ))}
      </PopoverContent>
    </Popover>
  )
}

export function StudioToolbar({
  state,
  update,
  onReset,
  demoHref,
}: {
  state: StudioState
  update: (patch: Partial<StudioState>) => void
  onReset: () => void
  /** The demo alone, at the previewed page and platform. */
  demoHref: string
}) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([state.css], { type: 'text/css' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'nyanpasu-theme.less'
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <header
      className={cn(
        'bg-surface-container text-on-surface border-outline-variant/40 border-b',
        'flex flex-wrap items-center gap-2 px-4 py-2',
      )}
      data-slot="studio-toolbar"
    >
      <h1
        className="mr-1 text-base font-medium tracking-tight"
        data-slot="studio-title"
      >
        {m.studio_title()}
      </h1>

      <Select
        variant="chip"
        value={state.platform}
        onValueChange={(value) => {
          const platform = value as SimulatedPlatform
          const size =
            platform === 'mobile'
              ? 'mobile'
              : state.size === 'mobile'
                ? platform === 'browser'
                  ? 'fit'
                  : 'desktop'
                : state.size
          update({ platform, size })
        }}
      >
        <SelectTrigger
          className="h-9 min-w-28"
          aria-label={m.studio_platform()}
          data-slot="studio-platform"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SIMULATED_PLATFORMS.map((platform) => (
            <SelectItem key={platform} value={platform}>
              {PLATFORM_LABELS[platform]()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        variant="chip"
        value={state.route}
        onValueChange={(route) => update({ route: route as StudioRoute })}
      >
        <SelectTrigger
          className="h-9 min-w-32"
          aria-label={m.studio_page()}
          data-slot="studio-route"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STUDIO_ROUTES.map((route) => (
            <SelectItem key={route.path} value={route.path}>
              {route.label()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <SegmentedButton
        size="sm"
        className="w-auto shrink-0"
        value={state.size}
        onValueChange={(size) => size && update({ size: size as PreviewSize })}
        data-slot="studio-size"
      >
        {SIZE_OPTIONS.map((option) => (
          <SegmentedButtonItem
            key={option.value}
            value={option.value}
            aria-label={option.label()}
            title={option.label()}
            className="flex-none px-2.5"
          >
            {option.icon}
          </SegmentedButtonItem>
        ))}
      </SegmentedButton>

      <SegmentedButton
        size="sm"
        className="w-auto shrink-0"
        value={state.mode}
        onValueChange={(mode) => mode && update({ mode: mode as ThemeMode })}
        data-slot="studio-mode"
      >
        {MODE_OPTIONS.map((option) => (
          <SegmentedButtonItem
            key={option.value}
            value={option.value}
            aria-label={option.label()}
            title={option.label()}
            className="flex-none px-2.5"
          >
            {option.icon}
          </SegmentedButtonItem>
        ))}
      </SegmentedButton>

      <PalettePopover state={state} update={update} />

      <PresetsPopover
        presets={state.presets}
        onChange={(presets) => update({ presets })}
      />

      <div className="flex-1" />

      <IconTooltip label={m.common_copy()}>
        <CopyButton
          variant="basic"
          size="xs"
          icon
          value={state.css}
          copyLabel={m.common_copy()}
          data-slot="studio-copy"
        />
      </IconTooltip>

      <IconTooltip label={m.studio_download()}>
        <Button
          variant="basic"
          size="xs"
          icon
          aria-label={m.studio_download()}
          onClick={download}
          data-slot="studio-download"
        >
          <DownloadRounded className="size-4" />
        </Button>
      </IconTooltip>

      <IconTooltip label={m.studio_open_demo()}>
        <Button
          variant="basic"
          size="xs"
          icon
          asChild
          data-slot="studio-open-demo"
        >
          <a
            href={demoHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={m.studio_open_demo()}
          >
            <OpenInNewRounded className="size-4" />
          </a>
        </Button>
      </IconTooltip>

      <IconTooltip label={m.common_reset()}>
        <Button
          variant="basic"
          size="xs"
          icon
          aria-label={m.common_reset()}
          onClick={onReset}
          data-slot="studio-reset"
        >
          <RestartAltRounded className="size-4" />
        </Button>
      </IconTooltip>
    </header>
  )
}
