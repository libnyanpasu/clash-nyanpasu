import type { ReactNode } from 'react'
import { m } from '@/paraglide/messages'
import type {
  IconPreviewBar,
  TrayIconStateMode,
} from '../../../_modules/icon-set-presets'

export interface TrayBarPreview {
  bar: IconPreviewBar
  /** The tray icon as the bar shows it. */
  icon: ReactNode
}

export interface TrayBarPreviewProps {
  bars: TrayBarPreview[]
  mode: TrayIconStateMode
}

/** One bar of a preview, captioned with its brightness. */
export function TrayBarPreviewRow({
  bar,
  children,
}: {
  bar: IconPreviewBar
  children: ReactNode
}) {
  return (
    <figure
      data-slot="tray-bar-preview"
      data-bar={bar}
      className="m-0 flex min-w-0 flex-col gap-1.5"
    >
      <figcaption className="text-on-surface-variant px-1 text-xs">
        {bar === 'dark'
          ? m.settings_nyanpasu_tray_icon_preview_dark()
          : m.settings_nyanpasu_tray_icon_preview_light()}
      </figcaption>

      {children}
    </figure>
  )
}
