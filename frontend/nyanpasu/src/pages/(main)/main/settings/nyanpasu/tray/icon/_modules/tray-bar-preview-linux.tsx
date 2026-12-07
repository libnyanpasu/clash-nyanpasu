import PowerSettingsNewRounded from '~icons/material-symbols/power-settings-new-rounded'
import VolumeUpRounded from '~icons/material-symbols/volume-up-rounded'
import WifiRounded from '~icons/material-symbols/wifi-rounded'
import { cva } from 'class-variance-authority'
import { TrayBarPreviewRow, type TrayBarPreviewProps } from './tray-bar-preview'

// The panel draws its own colors, whatever the app theme is.
const panelVariants = cva(
  [
    'flex h-10 items-center justify-between gap-3 rounded-full border px-1.5',
    '[&_svg]:size-4',
  ],
  {
    variants: {
      bar: {
        dark: 'border-[#2e2e33] bg-[#1d1d20] text-[#e8e8ec]',
        light: 'border-[#d9d9de] bg-[#f5f5f7] text-[#26262b]',
      },
    },
  },
)

const statusAreaVariants = cva(
  'flex h-7.5 items-center gap-2.5 rounded-full px-3',
  {
    variants: {
      bar: { dark: 'bg-white/10', light: 'bg-black/7' },
    },
  },
)

/** The top panel of a Linux desktop, with its status area on the right. */
export function TrayBarPreviewLinux({ bars }: TrayBarPreviewProps) {
  return (
    <div data-slot="tray-bar-preview-linux" className="flex flex-col gap-3">
      {bars.map(({ bar, icon }) => (
        <TrayBarPreviewRow key={bar} bar={bar}>
          <div aria-hidden className={panelVariants({ bar })}>
            <span className="pl-3 text-xs font-semibold">12:30</span>

            <span className={statusAreaVariants({ bar })}>
              <span className="flex size-5 items-center justify-center">
                {icon}
              </span>

              <WifiRounded />

              <VolumeUpRounded />

              <PowerSettingsNewRounded />
            </span>
          </div>
        </TrayBarPreviewRow>
      ))}
    </div>
  )
}
