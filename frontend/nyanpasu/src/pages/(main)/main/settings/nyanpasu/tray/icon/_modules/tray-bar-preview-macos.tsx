import BatteryFullRounded from '~icons/material-symbols/battery-full-rounded'
import WifiRounded from '~icons/material-symbols/wifi-rounded'
import { cva } from 'class-variance-authority'
import { useSetting } from '@nyanpasu/query'
import type { TrayIconStateMode } from '../../../_modules/icon-set-presets'
import { TrayBarPreviewRow, type TrayBarPreviewProps } from './tray-bar-preview'

// The menu bar draws its own colors, whatever the app theme is.
const menuBarVariants = cva(
  [
    'flex h-8 items-center justify-end gap-3.5 rounded-lg px-3',
    '[&_svg]:size-4.5',
  ],
  {
    variants: {
      bar: {
        dark: 'bg-[#2b2b2f] text-[#ececf0]',
        light: 'bg-[#e9e9ee] text-[#1c1c1f]',
      },
    },
  },
)

const trayItemVariants = cva(
  'flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium',
  {
    variants: {
      bar: { dark: 'bg-white/14', light: 'bg-black/9' },
    },
  },
)

// The word macOS shows beside the icon when the status text is on.
const statusWord = (mode: TrayIconStateMode) => {
  if (mode === 'tun') return 'TUN'

  return mode === 'system_proxy' ? 'SYS' : null
}

/** The status items of the macOS menu bar. */
export function TrayBarPreviewMacos({ bars, mode }: TrayBarPreviewProps) {
  const { value: trayText } = useSetting('enable_tray_text')

  const word = trayText ? statusWord(mode) : null

  return (
    <div data-slot="tray-bar-preview-macos" className="flex flex-col gap-3">
      {bars.map(({ bar, icon }) => (
        <TrayBarPreviewRow key={bar} bar={bar}>
          <div aria-hidden className={menuBarVariants({ bar })}>
            <span className={trayItemVariants({ bar })}>
              <span className="flex size-5 items-center justify-center">
                {icon}
              </span>

              {word && <span>{word}</span>}
            </span>

            <WifiRounded />

            <BatteryFullRounded />

            <span className="text-xs font-medium">12:30</span>
          </div>
        </TrayBarPreviewRow>
      ))}
    </div>
  )
}
