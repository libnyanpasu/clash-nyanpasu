import { describe, expect, test } from 'vitest'
import {
  DEFAULT_SECTION_OPEN_SETTINGS,
  NAVIGATION_SECTIONS,
  navigationTarget,
  sectionOfPath,
  sectionOpenMode,
} from '@/utils/sections'
import type { SectionOpenSettings } from '@nyanpasu/rpc/types'

test.each([
  ['/main/settings', 'settings'],
  ['/main/settings/nyanpasu/tray', 'settings'],
  ['/main/connections/list?search=a%2Fb', 'connections'],
  ['/main/logs#end', 'logs'],
  ['/main/proxies/group/$name', 'proxies'],
  ['/main/more', null],
  ['/main', null],
  ['/main/settings-other', null],
  ['/editor/profile', null],
])('the page of %j is %j', (path, section) => {
  expect(sectionOfPath(path)).toBe(section)
})

test('a page follows the global behavior until it sets its own', () => {
  const settings: SectionOpenSettings = {
    ...DEFAULT_SECTION_OPEN_SETTINGS,
    global: 'last',
    settings: 'window',
  }

  expect(sectionOpenMode(settings, 'rules')).toBe('last')
  expect(sectionOpenMode(settings, 'settings')).toBe('window')
})

describe('navigationTarget', () => {
  const inMain = {
    next: 'settings',
    current: 'dashboard',
    windowSection: null,
    detached: [],
    settings: DEFAULT_SECTION_OPEN_SETTINGS,
    inPlace: null,
  } satisfies Parameters<typeof navigationTarget>[0]
  const settingsInWindow: SectionOpenSettings = {
    ...DEFAULT_SECTION_OPEN_SETTINGS,
    settings: 'window',
  }

  test('the main window opens a page itself by default', () => {
    expect(navigationTarget(inMain)).toBe('here')
  })

  test('a detached page is opened where it is, even when asked for here', () => {
    expect(navigationTarget({ ...inMain, detached: ['settings'] })).toBe(
      'section-window',
    )
    expect(
      navigationTarget({
        ...inMain,
        detached: ['settings'],
        inPlace: 'settings',
      }),
    ).toBe('section-window')
  })

  test('a page that defaults to a window gets one, unless it is asked for here', () => {
    const settings = settingsInWindow
    expect(navigationTarget({ ...inMain, settings })).toBe('section-window')
    expect(navigationTarget({ ...inMain, settings, inPlace: 'settings' })).toBe(
      'here',
    )
  })

  test('moving inside a page that is open here stays here', () => {
    expect(
      navigationTarget({
        ...inMain,
        settings: settingsInWindow,
        current: 'settings',
      }),
    ).toBe('here')
  })

  test('the last page of the main window never moves out by itself', () => {
    expect(
      navigationTarget({
        ...inMain,
        settings: settingsInWindow,
        current: null,
        detached: NAVIGATION_SECTIONS.filter((page) => page !== 'settings'),
      }),
    ).toBe('here')
  })

  test('a page window shows only its own page', () => {
    const inLogs = {
      ...inMain,
      current: 'logs',
      windowSection: 'logs',
      detached: ['logs'],
    } satisfies Parameters<typeof navigationTarget>[0]

    expect(navigationTarget({ ...inLogs, next: 'logs' })).toBe('here')
    expect(navigationTarget(inLogs)).toBe('main-window')
    expect(navigationTarget({ ...inLogs, settings: settingsInWindow })).toBe(
      'section-window',
    )
    expect(
      navigationTarget({ ...inLogs, detached: ['logs', 'settings'] }),
    ).toBe('section-window')
  })
})
