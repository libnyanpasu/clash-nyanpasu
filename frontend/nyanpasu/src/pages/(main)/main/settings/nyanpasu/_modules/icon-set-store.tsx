import { createContext, useContext, type ComponentType } from 'react'
import type { LazyImageProps } from '@nyanpasu/ui/lazy-image'
import { TrayImage } from '@/components/ui/image'
import { m } from '@/paraglide/messages'
import { mutations, queries } from '@/services/rpc'
import { useTrayIcon } from '@nyanpasu/query'
import type { TrayIcon } from '@nyanpasu/rpc/types'
import {
  ICON_SET_MODES,
  TRAY_ICON_PRESETS,
  type IconSetPreset,
  type TrayIconStateMode,
} from './icon-set-presets'

/**
 * Where an icon set with an icon per proxy state is stored: the tray's, or the
 * statistic widget's own. The icon set editor reads and writes through it, so
 * one editor serves both.
 */
export interface IconSetStore {
  useIcon: (mode: TrayIcon, version?: number) => string | undefined
  Image: ComponentType<
    Omit<LazyImageProps, 'src'> & { mode: TrayIcon; version?: number }
  >
  isSetQuery: typeof queries.isTrayIconSet
  setIcon: ReturnType<typeof mutations.setTrayIcon>
  setIconFromBytes: ReturnType<typeof mutations.setTrayIconFromBytes>
  /** Identifies the icon set in preset detection. */
  kind: 'tray' | 'widget'
  isSetKey: string
  /** The states the set has an icon for. */
  modes: TrayIconStateMode[]
  presets: IconSetPreset[]
  /** Whether the custom icon library offers the black normal cat. */
  includeBlackCat?: boolean
  messages: {
    label: () => string
    presetTitle: () => string
    setSuccess: () => string
    setFailed: () => string
  }
}

export const TRAY_ICON_STORE: IconSetStore = {
  useIcon: useTrayIcon,
  Image: TrayImage,
  isSetQuery: (mode) => queries.isTrayIconSet(mode),
  setIcon: mutations.setTrayIcon(),
  setIconFromBytes: mutations.setTrayIconFromBytes(),
  kind: 'tray',
  isSetKey: 'isTrayIconSet',
  modes: ICON_SET_MODES,
  presets: TRAY_ICON_PRESETS,
  messages: {
    label: m.settings_nyanpasu_tray_icon,
    presetTitle: m.settings_nyanpasu_tray_icon_preset_title,
    setSuccess: m.settings_nyanpasu_tray_icon_set_success,
    setFailed: m.settings_nyanpasu_tray_icon_set_failed,
  },
}

const IconSetStoreContext = createContext<IconSetStore>(TRAY_ICON_STORE)

export const IconSetStoreProvider = IconSetStoreContext.Provider

export const useIconSetStore = () => useContext(IconSetStoreContext)
