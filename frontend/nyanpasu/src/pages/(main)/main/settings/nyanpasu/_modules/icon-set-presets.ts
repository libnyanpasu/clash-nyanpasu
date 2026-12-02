import { m } from '@/paraglide/messages'
import type { TrayNormalIconTone } from '@nyanpasu/rpc/types'
import catNormalBlack from '@root/backend/tauri/icons/tray/cat/normal-dark.png'
import catNormal from '@root/backend/tauri/icons/tray/cat/normal.png'
import catSystemProxy from '@root/backend/tauri/icons/tray/cat/system-proxy.png'
import catTransparentProxy from '@root/backend/tauri/icons/tray/cat/transparent-proxy.png'
import catTun from '@root/backend/tauri/icons/tray/cat/tun.png'
import mascotNormal from '@root/backend/tauri/icons/tray/mascot/normal.png'
import mascotSystemProxy from '@root/backend/tauri/icons/tray/mascot/system-proxy.png'
import mascotTun from '@root/backend/tauri/icons/tray/mascot/tun.png'

export type TrayIconStateMode =
  'normal' | 'tun' | 'system_proxy' | 'transparent_proxy'

/** The states every icon set has; Linux trays add the transparent proxy. */
export const ICON_SET_MODES: TrayIconStateMode[] = [
  'normal',
  'tun',
  'system_proxy',
]

/** The bar an icon preview sits on, for the cats that suit one bar color. */
export type IconPreviewBar = 'dark' | 'light'

export interface IconPreview {
  src: string
  bar?: IconPreviewBar
}

interface PresetBase {
  id: string
  label: () => string
  previews: IconPreview[]
}

/**
 * A preset that removes the stored icons so the bundled cats show, with the
 * normal cat in `tone`.
 */
export interface TonePreset extends PresetBase {
  kind: 'tone'
  tone: TrayNormalIconTone
}

/** A preset that uploads its artwork into every state. */
export interface UploadPreset extends PresetBase {
  kind: 'upload'
  icons: Record<TrayIconStateMode, string>
}

export type IconSetPreset = TonePreset | UploadPreset

const CAT_ICONS: Record<TrayIconStateMode, string> = {
  normal: catNormal,
  tun: catTun,
  system_proxy: catSystemProxy,
  transparent_proxy: catTransparentProxy,
}

// The mascot has no transparent proxy artwork of its own.
const MASCOT_ICONS: Record<TrayIconStateMode, string> = {
  normal: mascotNormal,
  tun: mascotTun,
  system_proxy: mascotSystemProxy,
  transparent_proxy: mascotTun,
}

const MASCOT_PRESET: UploadPreset = {
  kind: 'upload',
  id: 'mascot',
  label: m.settings_nyanpasu_tray_icon_preset_mascot,
  previews: [
    { src: mascotNormal },
    { src: mascotTun },
    { src: mascotSystemProxy },
  ],
  icons: MASCOT_ICONS,
}

const PROXY_PREVIEWS: IconPreview[] = [{ src: catSystemProxy }, { src: catTun }]

export const TRAY_ICON_PRESETS: IconSetPreset[] = [
  {
    kind: 'tone',
    id: 'cat_auto',
    tone: 'auto',
    label: m.settings_nyanpasu_tray_icon_preset_cat_auto,
    previews: [
      { src: catNormal, bar: 'dark' },
      { src: catNormalBlack, bar: 'light' },
      ...PROXY_PREVIEWS,
    ],
  },
  {
    kind: 'tone',
    id: 'cat_white',
    tone: 'white',
    label: m.settings_nyanpasu_tray_icon_preset_cat_white,
    previews: [{ src: catNormal, bar: 'dark' }, ...PROXY_PREVIEWS],
  },
  {
    kind: 'tone',
    id: 'cat_black',
    tone: 'black',
    label: m.settings_nyanpasu_tray_icon_preset_cat_black,
    previews: [{ src: catNormalBlack, bar: 'light' }, ...PROXY_PREVIEWS],
  },
  MASCOT_PRESET,
]

export const WIDGET_ICON_PRESETS: IconSetPreset[] = [
  {
    kind: 'upload',
    id: 'cat',
    label: m.settings_nyanpasu_tray_icon_preset_cat,
    previews: [{ src: catNormal, bar: 'dark' }, ...PROXY_PREVIEWS],
    icons: CAT_ICONS,
  },
  MASCOT_PRESET,
]

export interface IconLibraryItem {
  id: string
  src: string
  family: () => string
  mode: TrayIconStateMode
}

/** The bundled artwork a custom set can take, for the states in `modes`. */
export const iconLibrary = (modes: TrayIconStateMode[]): IconLibraryItem[] => [
  ...modes.map((mode) => ({
    id: `cat-${mode}`,
    src: CAT_ICONS[mode],
    family: m.settings_nyanpasu_tray_icon_preset_cat,
    mode,
  })),
  {
    id: 'cat-normal_black',
    src: catNormalBlack,
    family: m.settings_nyanpasu_tray_icon_preset_cat_black,
    mode: 'normal',
  },
  // The mascot's transparent proxy artwork is its TUN one.
  ...ICON_SET_MODES.map((mode) => ({
    id: `mascot-${mode}`,
    src: MASCOT_ICONS[mode],
    family: m.settings_nyanpasu_tray_icon_preset_mascot,
    mode,
  })),
]
