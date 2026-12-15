import { m } from '@/paraglide/messages'

type HotkeyFunction = {
  id: string
  label: () => string
}

export type HotkeySection = {
  id: string
  title?: () => string
  functions: HotkeyFunction[]
}

const FUNCTION_LABELS: Record<string, () => string> = {
  open_or_close_dashboard: m.settings_nyanpasu_hotkey_open_or_close_dashboard,
  clash_mode_rule: m.settings_nyanpasu_hotkey_clash_mode_rule,
  clash_mode_global: m.settings_nyanpasu_hotkey_clash_mode_global,
  clash_mode_direct: m.settings_nyanpasu_hotkey_clash_mode_direct,
  toggle_system_proxy: m.settings_nyanpasu_hotkey_toggle_system_proxy,
  enable_system_proxy: m.settings_nyanpasu_hotkey_enable_system_proxy,
  disable_system_proxy: m.settings_nyanpasu_hotkey_disable_system_proxy,
  toggle_tun_mode: m.settings_nyanpasu_hotkey_toggle_tun_mode,
  enable_tun_mode: m.settings_nyanpasu_hotkey_enable_tun_mode,
  disable_tun_mode: m.settings_nyanpasu_hotkey_disable_tun_mode,
  toggle_transparent_proxy: m.settings_nyanpasu_hotkey_toggle_transparent_proxy,
  enable_transparent_proxy: m.settings_nyanpasu_hotkey_enable_transparent_proxy,
  disable_transparent_proxy:
    m.settings_nyanpasu_hotkey_disable_transparent_proxy,
}

const SECTION_DEFINITIONS = [
  {
    id: 'window',
    title: m.settings_nyanpasu_hotkey_section_window,
    functions: ['open_or_close_dashboard'],
  },
  {
    id: 'proxy_mode',
    title: m.settings_nyanpasu_hotkey_section_proxy_mode,
    functions: ['clash_mode_rule', 'clash_mode_global', 'clash_mode_direct'],
  },
  {
    id: 'system_proxy',
    title: m.settings_nyanpasu_hotkey_section_system_proxy,
    functions: [
      'toggle_system_proxy',
      'enable_system_proxy',
      'disable_system_proxy',
    ],
  },
  {
    id: 'tun_mode',
    title: m.settings_nyanpasu_hotkey_section_tun_mode,
    functions: ['toggle_tun_mode', 'enable_tun_mode', 'disable_tun_mode'],
  },
  {
    id: 'transparent_proxy',
    title: m.settings_nyanpasu_hotkey_section_transparent_proxy,
    functions: [
      'toggle_transparent_proxy',
      'enable_transparent_proxy',
      'disable_transparent_proxy',
    ],
  },
] as const

const KNOWN_FUNCTION_IDS = new Set<string>(
  SECTION_DEFINITIONS.flatMap((section) => section.functions),
)

export function getHotkeyFunctionLabel(func: string): string {
  return FUNCTION_LABELS[func]?.() ?? func
}

export function getHotkeySections(
  supportedFunctions: readonly string[],
): HotkeySection[] {
  const supported = new Set(supportedFunctions)

  const sections: HotkeySection[] = SECTION_DEFINITIONS.map((section) => ({
    id: section.id,
    title: section.title,
    functions: section.functions
      .filter((func) => supported.has(func))
      .map((func) => ({
        id: func,
        label: FUNCTION_LABELS[func] ?? (() => func),
      })),
  })).filter((section) => section.functions.length > 0)

  const unknownFunctions = supportedFunctions
    .filter((func) => !KNOWN_FUNCTION_IDS.has(func))
    .map((func) => ({ id: func, label: () => func }))

  if (unknownFunctions.length > 0) {
    sections.push({ id: 'other', functions: unknownFunctions })
  }

  return sections
}
