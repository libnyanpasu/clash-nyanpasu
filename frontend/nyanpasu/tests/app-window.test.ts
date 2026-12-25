import { describe, expect, test, vi } from 'vitest'
import {
  isEditorWindowKind,
  matchAppWindow,
  matchesAppWindow,
  resolveAppWindowKind,
  type AppWindowKind,
  type EditorWindowKind,
} from '@/utils/app-window'

describe('resolveAppWindowKind', () => {
  test.each<[string | null, AppWindowKind | null]>([
    [null, null],
    ['main', 'main'],
    ['first-run', 'first-run'],
    ['tray-menu', 'tray-menu'],
    ['section-settings', 'section'],
    ['section-other', 'unknown'],
    ['section', 'unknown'],
    ['editor-dns-hosts', 'editor-dns-hosts'],
    ['editor-dns-hosts-extra', 'editor'],
    ['editor-profile', 'editor-profile'],
    ['editor-profile-abc-123', 'editor-profile'],
    ['editor-css', 'editor-css'],
    ['editor-css-custom', 'editor-css'],
    ['editor', 'editor'],
    ['editor-', 'editor'],
    ['editor-other', 'editor'],
    ['editor-settings', 'editor'],
    ['unknown', 'unknown'],
    ['settings', 'unknown'],
    ['main-extra', 'unknown'],
    ['', 'unknown'],
  ])('resolves %j to %j', (label, expected) => {
    expect(resolveAppWindowKind(label)).toBe(expected)
  })
})

describe('isEditorWindowKind', () => {
  test.each<[AppWindowKind | null, boolean]>([
    [null, false],
    ['main', false],
    ['first-run', false],
    ['tray-menu', false],
    ['unknown', false],
    ['editor', true],
    ['editor-profile', true],
    ['editor-css', true],
    ['editor-dns-hosts', true],
  ])('classifies %j as %s', (kind, expected) => {
    expect(isEditorWindowKind(kind)).toBe(expected)
  })
})

describe('matchesAppWindow', () => {
  test('rejects a missing window kind', () => {
    expect(matchesAppWindow(null, 'main')).toBe(false)
    expect(matchesAppWindow(null, ['main', 'editor'])).toBe(false)
  })

  test('matches non-editor kinds strictly', () => {
    expect(matchesAppWindow('main', 'main')).toBe(true)
    expect(matchesAppWindow('main', 'first-run')).toBe(false)
    expect(matchesAppWindow('tray-menu', 'tray-menu')).toBe(true)
    expect(matchesAppWindow('unknown', 'unknown')).toBe(true)
  })

  test('matches editor subtypes against the coarse editor kind', () => {
    for (const subtype of [
      'editor',
      'editor-profile',
      'editor-css',
      'editor-dns-hosts',
    ] as const) {
      expect(matchesAppWindow(subtype, 'editor')).toBe(true)
    }
    expect(matchesAppWindow('editor-profile', 'editor-profile')).toBe(true)
    expect(matchesAppWindow('editor-profile', 'editor-css')).toBe(false)
    expect(matchesAppWindow('editor', 'editor-profile')).toBe(false)
    expect(matchesAppWindow('main', 'editor')).toBe(false)
  })

  test('treats condition arrays as OR', () => {
    expect(matchesAppWindow('editor-profile', ['main', 'editor'])).toBe(true)
    expect(matchesAppWindow('first-run', ['main', 'tray-menu'])).toBe(false)
    expect(
      matchesAppWindow('editor-css', ['editor-css', 'editor-profile']),
    ).toBe(true)
  })
})

describe('matchAppWindow', () => {
  test('uses ordered cases and falls back to default', () => {
    const first = vi.fn(() => 'first')
    const second = vi.fn(() => 'second')
    const fallback = vi.fn(() => 'default')

    expect(
      matchAppWindow('editor-profile', {
        cases: [
          { when: 'editor', run: first },
          { when: 'editor-profile', run: second },
          { when: 'main', run: () => 'main' },
        ],
        default: fallback,
      }),
    ).toBe('first')
    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
    expect(fallback).not.toHaveBeenCalled()

    expect(
      matchAppWindow('tray-menu', {
        cases: [{ when: 'main', run: first }],
        default: fallback,
      }),
    ).toBe('default')
    expect(fallback).toHaveBeenCalledOnce()
  })

  test('selects specific editor handlers before the editor fallback and default', () => {
    const profile = vi.fn(() => 'profile')
    const editor = vi.fn(() => 'editor')
    const fallback = vi.fn(() => 'default')
    const calls = {
      editor,
      'editor-profile': profile,
      default: fallback,
    }

    expect(matchAppWindow('editor-profile', calls)).toBe('profile')
    expect(profile).toHaveBeenCalledOnce()
    expect(editor).not.toHaveBeenCalled()
    expect(fallback).not.toHaveBeenCalled()

    expect(matchAppWindow('editor-css', calls)).toBe('editor')
    expect(editor).toHaveBeenCalledOnce()
    expect(fallback).not.toHaveBeenCalled()

    expect(matchAppWindow('editor-dns-hosts', { default: fallback })).toBe(
      'default',
    )
    expect(fallback).toHaveBeenCalledOnce()
  })

  test('selects non-editor handlers strictly and defaults for null and unknown', () => {
    const main = vi.fn(() => 'main')
    const unknown = vi.fn(() => 'unknown')
    const fallback = vi.fn(() => 'default')
    const calls = { main, unknown, default: fallback }

    expect(matchAppWindow('main', calls)).toBe('main')
    expect(matchAppWindow('unknown', calls)).toBe('unknown')
    expect(matchAppWindow('first-run', calls)).toBe('default')
    expect(matchAppWindow(null, calls)).toBe('default')
    expect(main).toHaveBeenCalledOnce()
    expect(unknown).toHaveBeenCalledOnce()
    expect(fallback).toHaveBeenCalledTimes(2)
  })

  test('preserves undefined selected results without retrying a fallback', () => {
    const selected = vi.fn(() => undefined)
    const fallback = vi.fn(() => 'fallback')

    expect(
      matchAppWindow('main', { main: selected, default: fallback }),
    ).toBeUndefined()
    expect(selected).toHaveBeenCalledOnce()
    expect(fallback).not.toHaveBeenCalled()
  })

  test('does not retry a fallback when the selected handler throws', () => {
    const failure = new Error('handler failed')
    const editor = vi.fn(() => {
      throw failure
    })
    const fallback = vi.fn(() => 'default')

    expect(() =>
      matchAppWindow('editor-css', {
        editor,
        default: fallback,
      }),
    ).toThrow(failure)
    expect(editor).toHaveBeenCalledOnce()
    expect(fallback).not.toHaveBeenCalled()
  })

  test('preserves editor handlers keyed by each subtype', () => {
    const handlers: Record<EditorWindowKind, () => string> = {
      'editor-profile': () => 'profile',
      'editor-css': () => 'css',
      'editor-dns-hosts': () => 'dns-hosts',
    }
    expect(matchAppWindow('editor-profile', handlers)).toBe('profile')
    expect(matchAppWindow('editor-css', handlers)).toBe('css')
    expect(matchAppWindow('editor-dns-hosts', handlers)).toBe('dns-hosts')
  })
})
