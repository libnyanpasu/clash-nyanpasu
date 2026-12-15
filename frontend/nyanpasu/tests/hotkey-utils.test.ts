import { expect, test } from 'vitest'
import {
  findHotkeyConflict,
  formatHotkeyKey,
  parseHotkeyList,
  serializeHotkeyMap,
} from '../src/pages/(main)/main/settings/nyanpasu/shortcuts/_modules/hotkey-utils'

test('parses stored hotkey lines and preserves the plus key', () => {
  expect(
    parseHotkeyList([
      'toggle_tun_mode,CTRL+ALT+T',
      'toggle_system_proxy,SHIFT+PLUS',
      'open_or_close_dashboard,Control+Q',
      'invalid',
    ]),
  ).toEqual({
    toggle_tun_mode: ['CTRL', 'ALT', 'T'],
    toggle_system_proxy: ['SHIFT', '+'],
    open_or_close_dashboard: ['CTRL', 'Q'],
  })
})

test('serializes hotkeys in the stored format and skips unset bindings', () => {
  expect(
    serializeHotkeyMap({
      toggle_tun_mode: ['CTRL', 'ALT', 'T'],
      plus_key: ['+'],
      unset: [],
    }),
  ).toEqual(['toggle_tun_mode,CTRL+ALT+T', 'plus_key,PLUS'])
})

test('formats modifiers for macOS and other platforms', () => {
  expect(formatHotkeyKey('CTRL', 'macos')).toBe('⌃')
  expect(formatHotkeyKey('ALT', 'macos')).toBe('⌥')
  expect(formatHotkeyKey('SHIFT', 'macos')).toBe('⇧')
  expect(formatHotkeyKey('CMD', 'macos')).toBe('⌘')
  expect(formatHotkeyKey('CTRL', 'windows')).toBe('Ctrl')
  expect(formatHotkeyKey('CMD', 'windows')).toBe('Win')
  expect(formatHotkeyKey('CMD', 'linux')).toBe('Super')
  expect(formatHotkeyKey('PLUS', 'linux')).toBe('+')
  expect(formatHotkeyKey('Q', 'linux')).toBe('Q')
})

test('finds conflicts with another saved binding only', () => {
  const hotkeys = {
    toggle_tun_mode: ['CTRL', 'Q'],
    toggle_system_proxy: ['CTRL', 'W'],
  }

  expect(
    findHotkeyConflict(hotkeys, 'toggle_system_proxy', ['CTRL', 'Q']),
  ).toBe('toggle_tun_mode')
  expect(findHotkeyConflict(hotkeys, 'toggle_tun_mode', ['CTRL', 'Q'])).toBe(
    null,
  )
  expect(findHotkeyConflict(hotkeys, 'toggle_system_proxy', [])).toBe(null)
})

test('treats bindings with reordered modifiers as the same hotkey', () => {
  const hotkeys = { toggle_tun_mode: ['ALT', 'CTRL', 'X'] }

  expect(
    findHotkeyConflict(hotkeys, 'toggle_system_proxy', ['CTRL', 'ALT', 'X']),
  ).toBe('toggle_tun_mode')
})
