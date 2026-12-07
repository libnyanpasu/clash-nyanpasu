import type { ComponentType } from 'react'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { m } from '@/paraglide/messages'
import { usePlatform } from '@nyanpasu/platform/react'
import { cn } from '@nyanpasu/utils'
import { IconPlate } from '../../../_modules/icon-plate'
import {
  presetBarIcon,
  presetStateIcon,
  stateLabels,
  type IconPreviewBar,
} from '../../../_modules/icon-set-presets'
import { useIconSetSelection } from '../../../_modules/icon-set-selection'
import { useIconSetStore } from '../../../_modules/icon-set-store'
import type { TrayBarPreview, TrayBarPreviewProps } from './tray-bar-preview'
import { TrayBarPreviewLinux } from './tray-bar-preview-linux'
import { TrayBarPreviewMacos } from './tray-bar-preview-macos'
import { TrayBarPreviewWindows } from './tray-bar-preview-windows'

const ALL_BARS: IconPreviewBar[] = ['dark', 'light']

// Each OS draws its tray in its own place, so each has its own preview. An
// unidentified client gets the Windows one.
const previewByOs: Record<
  'windows' | 'macos' | 'linux',
  { Preview: ComponentType<TrayBarPreviewProps>; title: () => string }
> = {
  windows: {
    Preview: TrayBarPreviewWindows,
    title: m.settings_nyanpasu_tray_icon_preview_windows,
  },
  macos: {
    Preview: TrayBarPreviewMacos,
    title: m.settings_nyanpasu_tray_icon_preview_macos,
  },
  linux: {
    Preview: TrayBarPreviewLinux,
    title: m.settings_nyanpasu_tray_icon_preview_linux,
  },
}

/**
 * The icon of the inspected state, on a large plate and on the bars the
 * selected preset is made for. Reads the editor it is rendered inside.
 */
export function TrayIconPreview() {
  const store = useIconSetStore()

  const { clientOs } = usePlatform()

  const { activeMode, selectedState, revisions } = useIconSetSelection()

  const preset = store.presets.find(({ id }) => id === activeMode)

  const { Preview, title } =
    previewByOs[
      clientOs === 'macos' || clientOs === 'linux' ? clientOs : 'windows'
    ]

  // A custom set has no preset art: show the icons as saved.
  const savedIcon = (
    <store.Image
      className="size-6"
      mode={selectedState}
      version={revisions[selectedState]}
    />
  )

  const bars: TrayBarPreview[] = (preset?.bars ?? ALL_BARS).map((bar) => ({
    bar,
    icon: preset ? (
      <img
        src={presetBarIcon(preset, selectedState, bar)}
        alt=""
        className="size-6"
      />
    ) : (
      savedIcon
    ),
  }))

  const plate = preset ? presetStateIcon(preset, selectedState) : null

  return (
    <section
      data-slot="tray-icon-preview"
      aria-label={title()}
      className={cn(
        'rounded-extra-large-increased flex flex-wrap items-center gap-x-8 gap-y-4 p-5 sm:p-6',
        'bg-surface-container-lowest dark:bg-surface-container',
      )}
    >
      <div className="relative mx-auto size-30 shrink-0 sm:size-46">
        <MaterialShape
          aria-hidden
          className="bg-primary-container absolute inset-0"
        />

        <IconPlate
          bar={plate?.bar}
          splitBar={plate?.split?.bar}
          className="absolute inset-[6.5%] size-auto"
          icon={
            plate ? (
              <img src={plate.src} alt="" className="size-1/2" />
            ) : (
              <store.Image
                className="size-1/2"
                mode={selectedState}
                version={revisions[selectedState]}
              />
            )
          }
          splitIcon={
            plate?.split && (
              <img src={plate.split.src} alt="" className="size-1/2" />
            )
          }
        />
      </div>

      <div className="flex min-w-0 flex-1 basis-80 flex-col gap-3.5">
        <div className="flex flex-col">
          <span className="text-primary text-xs font-semibold tracking-wide">
            {title()}
          </span>

          <span className="text-xl leading-7 font-semibold">
            {preset ? preset.label() : m.settings_nyanpasu_tray_icon_custom()}
            {' · '}
            {stateLabels()[selectedState]}
          </span>
        </div>

        <Preview bars={bars} mode={selectedState} />
      </div>
    </section>
  )
}
