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
  /** The plate's second look, for art that has a variant per bar. */
  alt?: { src: string; bar: IconPreviewBar }
}

interface PresetBase {
  id: string
  label: () => string
  hint?: () => string
  /** The bars the artwork is made for; both when omitted. */
  bars?: IconPreviewBar[]
  /** One per state, in the order of `ICON_SET_MODES`. */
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

/** Every bundled cat icon, which share the logo's shape. */
export const CAT_ART: string[] = [...Object.values(CAT_ICONS), catNormalBlack]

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
  hint: m.settings_nyanpasu_tray_icon_preset_mascot_hint,
  previews: [
    { src: mascotNormal, bar: 'dark' },
    { src: mascotTun, bar: 'dark' },
    { src: mascotSystemProxy, bar: 'dark' },
  ],
  icons: MASCOT_ICONS,
}

const proxyPreviews = (bar: IconPreviewBar): IconPreview[] => [
  { src: catTun, bar },
  { src: catSystemProxy, bar },
]

export const TRAY_ICON_PRESETS: IconSetPreset[] = [
  {
    kind: 'tone',
    id: 'cat_auto',
    tone: 'auto',
    label: m.settings_nyanpasu_tray_icon_preset_cat_auto,
    hint: m.settings_nyanpasu_tray_icon_preset_cat_auto_hint,
    // The black and white cat shares one plate that alternates between the cat
    // made for each bar. The colored cats read on either bar.
    previews: [
      {
        src: catNormal,
        bar: 'dark',
        alt: { src: catNormalBlack, bar: 'light' },
      },
      ...proxyPreviews('dark'),
    ],
  },
  {
    kind: 'tone',
    id: 'cat_white',
    tone: 'white',
    label: m.settings_nyanpasu_tray_icon_preset_cat_white,
    hint: m.settings_nyanpasu_tray_icon_preset_cat_white_hint,
    bars: ['dark'],
    previews: [{ src: catNormal, bar: 'dark' }, ...proxyPreviews('dark')],
  },
  {
    kind: 'tone',
    id: 'cat_black',
    tone: 'black',
    label: m.settings_nyanpasu_tray_icon_preset_cat_black,
    hint: m.settings_nyanpasu_tray_icon_preset_cat_black_hint,
    bars: ['light'],
    previews: [
      { src: catNormalBlack, bar: 'light' },
      ...proxyPreviews('light'),
    ],
  },
  MASCOT_PRESET,
]

export const MACOS_TRAY_ICON_PRESETS: IconSetPreset[] = [
  {
    kind: 'tone',
    id: 'cat_white',
    tone: 'white',
    label: m.settings_nyanpasu_tray_icon_preset_cat,
    bars: ['dark'],
    previews: [{ src: catNormal, bar: 'dark' }, ...proxyPreviews('dark')],
  },
  MASCOT_PRESET,
]

export const WIDGET_ICON_PRESETS: IconSetPreset[] = [
  {
    kind: 'upload',
    id: 'cat',
    label: m.settings_nyanpasu_tray_icon_preset_cat,
    previews: [{ src: catNormal, bar: 'dark' }, ...proxyPreviews('dark')],
    icons: CAT_ICONS,
  },
  MASCOT_PRESET,
]

export type IconLibraryGroup = 'cat' | 'mascot'

export interface IconLibraryItem {
  id: string
  src: string
  bar: IconPreviewBar
  group: IconLibraryGroup
  family: () => string
  mode: TrayIconStateMode
}

/** The order and headings of the library's groups. */
export const ICON_LIBRARY_GROUPS: {
  id: IconLibraryGroup
  title: () => string
}[] = [
  { id: 'cat', title: m.settings_nyanpasu_tray_icon_preset_cat },
  { id: 'mascot', title: m.settings_nyanpasu_tray_icon_preset_mascot },
]

/** The bundled artwork a custom set can take, for the states in `modes`. */
export const iconLibrary = (
  modes: TrayIconStateMode[],
  options?: { includeBlackCat?: boolean },
): IconLibraryItem[] => [
  ...modes.map((mode) => ({
    id: `cat-${mode}`,
    src: CAT_ICONS[mode],
    bar: 'dark' as const,
    group: 'cat' as const,
    family: m.settings_nyanpasu_tray_icon_preset_cat,
    mode,
  })),
  ...(options?.includeBlackCat === false
    ? []
    : [
        {
          id: 'cat-normal_black',
          src: catNormalBlack,
          bar: 'light' as const,
          group: 'cat' as const,
          family: m.settings_nyanpasu_tray_icon_preset_cat_black,
          mode: 'normal' as const,
        },
      ]),
  // The mascot's transparent proxy artwork is its TUN one.
  ...ICON_SET_MODES.map((mode) => ({
    id: `mascot-${mode}`,
    src: MASCOT_ICONS[mode],
    bar: 'dark' as const,
    group: 'mascot' as const,
    family: m.settings_nyanpasu_tray_icon_preset_mascot,
    mode,
  })),
]

/** The plate a preset's artwork sits on for one state. */
export const presetStateIcon = (
  preset: IconSetPreset,
  mode: TrayIconStateMode,
): IconPreview => {
  const bar = preset.bars?.length === 1 ? preset.bars[0] : 'dark'

  if (preset.kind === 'upload') {
    return { src: preset.icons[mode], bar }
  }

  if (mode !== 'normal') {
    return { src: CAT_ICONS[mode], bar }
  }

  if (preset.tone === 'black') {
    return { src: catNormalBlack, bar: 'light' }
  }

  return preset.tone === 'white'
    ? { src: catNormal, bar: 'dark' }
    : preset.previews[0]
}

/** The artwork a preset shows on one bar, for the preview of that bar. */
export const presetBarIcon = (
  preset: IconSetPreset,
  mode: TrayIconStateMode,
  bar: IconPreviewBar,
) => {
  const icon = presetStateIcon(preset, mode)

  return icon.alt?.bar === bar ? icon.alt.src : icon.src
}

export const stateLabels = (): Record<TrayIconStateMode, string> => ({
  normal: m.settings_nyanpasu_tray_icon_normal(),
  tun: m.settings_nyanpasu_tray_icon_tun(),
  system_proxy: m.settings_nyanpasu_tray_icon_system_proxy(),
  transparent_proxy: m.settings_nyanpasu_tray_icon_transparent_proxy(),
})
