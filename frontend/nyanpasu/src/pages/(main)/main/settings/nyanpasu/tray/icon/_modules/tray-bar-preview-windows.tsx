import BatteryFullRounded from '~icons/material-symbols/battery-full-rounded'
import KeyboardArrowUpRounded from '~icons/material-symbols/keyboard-arrow-up-rounded'
import VolumeUpRounded from '~icons/material-symbols/volume-up-rounded'
import WifiRounded from '~icons/material-symbols/wifi-rounded'
import { cva } from 'class-variance-authority'
import { TrayBarPreviewRow, type TrayBarPreviewProps } from './tray-bar-preview'

// The taskbar draws its own colors, whatever the app theme is.
const taskbarVariants = cva(
  [
    'flex h-12 items-center justify-end gap-3 rounded-lg border px-3',
    '[&_svg]:size-4.5',
  ],
  {
    variants: {
      bar: {
        dark: 'border-[#303036] bg-[#1f1f23] text-[#d7d8e0]',
        light: 'border-[#d6d6dc] bg-[#f3f3f5] text-[#4a4c55]',
      },
    },
  },
)

const trayIconVariants = cva(
  'flex size-8 items-center justify-center rounded-md',
  {
    variants: {
      bar: { dark: 'bg-white/12', light: 'bg-black/8' },
    },
  },
)

/** The notification area of a Windows taskbar. */
export function TrayBarPreviewWindows({ bars }: TrayBarPreviewProps) {
  return (
    <div data-slot="tray-bar-preview-windows" className="flex flex-col gap-3">
      {bars.map(({ bar, icon }) => (
        <TrayBarPreviewRow key={bar} bar={bar}>
          <div aria-hidden className={taskbarVariants({ bar })}>
            <KeyboardArrowUpRounded />

            <span className={trayIconVariants({ bar })}>{icon}</span>

            <WifiRounded />

            <VolumeUpRounded />

            <BatteryFullRounded />

            <span className="flex flex-col items-end px-1 text-[11px] leading-3.5 font-medium">
              <span>12:30</span>
              <span>2026/12/7</span>
            </span>
          </div>
        </TrayBarPreviewRow>
      ))}
    </div>
  )
}
