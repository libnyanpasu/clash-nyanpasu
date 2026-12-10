import { parseHotkey } from '@/utils/parse-hotkey'
import type { ClientOs } from '@nyanpasu/platform'

export type HotkeyMap = Record<string, string[]>

export function parseHotkeyLine(
  line: string,
): { func: string; keys: string[] } | null {
  const [func, key] = line.split(',').map((part) => part.trim())

  if (!func || !key) {
    return null
  }

  return {
    func,
    keys: key.split('+').map((part) => {
      const normalized = parseHotkey(part)

      return normalized === 'PLUS' ? '+' : normalized
    }),
  }
}

export function parseHotkeyList(lines: readonly string[]): HotkeyMap {
  const hotkeys: HotkeyMap = {}

  for (const line of lines) {
    const parsed = parseHotkeyLine(line)

    if (parsed) {
      hotkeys[parsed.func] = parsed.keys
    }
  }

  return hotkeys
}

export function serializeHotkeyMap(hotkeys: HotkeyMap): string[] {
  return Object.entries(hotkeys)
    .filter(([, keys]) => keys.length > 0)
    .map(([func, keys]) => {
      const key = keys.map((part) => (part === '+' ? 'PLUS' : part)).join('+')

      return `${func},${key}`
    })
}

export function formatHotkeyKey(key: string, clientOs: ClientOs): string {
  const mac = clientOs === 'macos'

  switch (key) {
    case 'CTRL':
      return mac ? '⌃' : 'Ctrl'
    case 'ALT':
      return mac ? '⌥' : 'Alt'
    case 'SHIFT':
      return mac ? '⇧' : 'Shift'
    case 'CMD':
      return mac ? '⌘' : clientOs === 'windows' ? 'Win' : 'Super'
    case 'PLUS':
      return '+'
    default:
      return key
  }
}

export function isSameHotkey(
  left: readonly string[],
  right: readonly string[],
): boolean {
  // The OS matches modifiers regardless of the order they were stored in.
  return (
    left.length === right.length && left.every((key) => right.includes(key))
  )
}

export function findHotkeyConflict(
  hotkeys: HotkeyMap,
  func: string,
  keys: readonly string[],
): string | null {
  if (keys.length === 0) {
    return null
  }

  for (const [otherFunc, binding] of Object.entries(hotkeys)) {
    if (otherFunc !== func && isSameHotkey(binding, keys)) {
      return otherFunc
    }
  }

  return null
}
