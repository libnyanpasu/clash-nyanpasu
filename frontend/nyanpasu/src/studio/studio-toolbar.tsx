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
import { Button } from '@nyanpasu/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@nyanpasu/ui/button-group'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import {
  HctColorPicker,
  HctColorPickerHexField,
  HctColorPickerPreset,
  HctColorPickerPresets,
  HctColorPickerSlider,
  HctColorPickerSliders,
  type HctColorEngine,
} from '@nyanpasu/ui/hct-color-picker'
import { Popover, PopoverContent, PopoverTrigger } from '@nyanpasu/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { Slider } from '@nyanpasu/ui/slider'
import { SwitchItem } from '@nyanpasu/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { CUSTOM_CSS_PRESETS } from '@/assets/custom-css-presets'
import { SIMULATED_PLATFORMS, type SimulatedPlatform } from '@/demo/runtime'
import { formatDemoVersionLabel, type DemoVersionEntry } from '@/demo/versions'
import { m } from '@/paraglide/messages'
import type { ThemeMode } from '@nyanpasu/rpc/types'
import type { ThemeVariant } from '@nyanpasu/theme'
import { THEME_PRESET_SEEDS, THEME_VARIANT_SPECS } from '@nyanpasu/theme/spec'
import { argbOf, hctOf } from '@nyanpasu/theme/wasm'
import { cn } from '@nyanpasu/utils'
import { STUDIO_ROUTES, type PreviewSize, type StudioRoute } from './constants'
import type { StudioState } from './use-studio-state'

const STUDIO_HCT_ENGINE: HctColorEngine = {
  toHct: async (argb) => hctOf(argb),
  fromHct: async (channels) => channels.map(argbOf),
}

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
    icon: <FitScreenRounded className="size-4" aria-hidden="true" />,
  },
  {
    value: 'desktop',
    label: () => m.studio_size_desktop(),
    icon: <DesktopWindowsRounded className="size-4" aria-hidden="true" />,
  },
  {
    value: 'compact',
    label: () => m.studio_size_compact(),
    icon: <LaptopWindowsRounded className="size-4" aria-hidden="true" />,
  },
  {
    value: 'mobile',
    label: () => m.studio_size_mobile(),
    icon: <PhoneAndroidRounded className="size-4" aria-hidden="true" />,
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
    icon: <LightModeRounded className="size-4" aria-hidden="true" />,
  },
  {
    value: 'dark',
    label: () => m.settings_user_interface_theme_mode_dark(),
    icon: <DarkModeRounded className="size-4" aria-hidden="true" />,
  },
  {
    value: 'system',
    label: () => m.settings_user_interface_theme_mode_system(),
    icon: <BrightnessAutoRounded className="size-4" aria-hidden="true" />,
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
            <PaletteRounded className="size-4" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
      </IconTooltip>

      <PopoverContent
        align="start"
        className="flex w-88 max-w-[calc(100vw-2rem)] flex-col gap-4 p-4"
        data-slot="studio-palette"
      >
        <HctColorPicker
          engine={STUDIO_HCT_ENGINE}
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
            <StyleOutlineRounded className="size-4" aria-hidden="true" />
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
  versions,
  activeVersionId,
  onVersionChange,
  update,
  onReset,
  demoHref,
}: {
  state: StudioState
  versions: readonly DemoVersionEntry[]
  activeVersionId: string
  onVersionChange: (versionId: string) => void
  update: (patch: Partial<StudioState>) => void
  onReset: () => void
  /** Standalone demo link for the currently previewed version, platform, and route. */
  demoHref: string
}) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([state.css], { type: 'text/css' }))
    try {
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'nyanpasu-theme.less'
      anchor.click()
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }

  return (
    <header
      role="toolbar"
      aria-label={m.studio_title()}
      className={cn(
        'bg-secondary-container text-on-secondary-container',
        'flex flex-wrap items-center gap-2 px-4 py-2',
      )}
      data-slot="studio-toolbar"
    >
      {/* Unlayered @csstools/normalize.css sets `:where(h1)` font-size/margin,
          which beats `@layer utilities` unless overridden with `!`. */}
      <h1
        className="m-0! mr-1 text-base! font-semibold tracking-tight"
        data-slot="studio-title"
      >
        {m.studio_title()}
      </h1>

      <Select
        variant="chip"
        value={activeVersionId}
        disabled={versions.length <= 1}
        onValueChange={onVersionChange}
      >
        <SelectTrigger
          className="h-9 min-w-30"
          aria-label={m.studio_version()}
          data-slot="studio-version"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {versions.map((entry) => (
            <SelectItem key={entry.id} value={entry.id}>
              {formatDemoVersionLabel(entry)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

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

      <ConnectedButtonGroup
        type="single"
        size="xs"
        color="primary"
        aria-label={m.studio_size()}
        value={state.size}
        onValueChange={(size) => size && update({ size: size as PreviewSize })}
        data-slot="studio-size"
      >
        {SIZE_OPTIONS.map((option) => (
          <ConnectedButtonGroupItem
            key={option.value}
            value={option.value}
            aria-label={option.label()}
            title={option.label()}
            className="min-w-9 px-2.5"
          >
            {option.icon}
          </ConnectedButtonGroupItem>
        ))}
      </ConnectedButtonGroup>

      <ConnectedButtonGroup
        type="single"
        size="xs"
        color="primary"
        aria-label={m.studio_mode()}
        value={state.mode}
        onValueChange={(mode) => mode && update({ mode: mode as ThemeMode })}
        data-slot="studio-mode"
      >
        {MODE_OPTIONS.map((option) => (
          <ConnectedButtonGroupItem
            key={option.value}
            value={option.value}
            aria-label={option.label()}
            title={option.label()}
            className="min-w-9 px-2.5"
          >
            {option.icon}
          </ConnectedButtonGroupItem>
        ))}
      </ConnectedButtonGroup>

      <PalettePopover state={state} update={update} />

      <PresetsPopover
        presets={state.presets}
        onChange={(presets) => update({ presets })}
      />

      <div className="min-w-2 flex-1" />

      <div
        role="group"
        aria-label={m.studio_actions()}
        className="flex items-center gap-1"
        data-slot="studio-actions"
      >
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
            <DownloadRounded className="size-4" aria-hidden="true" />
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
              <OpenInNewRounded className="size-4" aria-hidden="true" />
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
            <RestartAltRounded className="size-4" aria-hidden="true" />
          </Button>
        </IconTooltip>
      </div>
    </header>
  )
}
