import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  openRepositoryIssues,
  openWiki,
} from '../src/pages/(main)/_modules/help-links'

const mocks = vi.hoisted(() => ({
  bridge: 'luci' as 'tauri' | 'luci' | 'none',
  openExternal: vi.fn(),
  navigate: vi.fn(),
  openThat: vi.fn(),
}))

vi.mock('@/services/rpc', () => ({ rpc: { openThat: mocks.openThat } }))
vi.mock('@/utils/webview-capabilities', () => ({
  probeWebviewCapabilities: vi.fn(),
}))
vi.mock('@nyanpasu/platform', () => ({
  detectRuntime: () => ({ bridge: mocks.bridge }),
  createBrowserAdapter: () =>
    mocks.bridge === 'tauri'
      ? null
      : { openExternal: mocks.openExternal, navigate: mocks.navigate },
}))

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  mocks.bridge = 'luci'
})

test.each(['luci', 'none'] as const)(
  'a %s page opens help links in a new tab instead of navigating away',
  async (bridge) => {
    mocks.bridge = bridge

    await openWiki()
    await openRepositoryIssues()

    expect(mocks.openExternal.mock.calls).toEqual([
      ['https://nyanpasu.org'],
      ['https://github.com/libnyanpasu/clash-nyanpasu/issues/new/choose'],
    ])
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(mocks.openThat).not.toHaveBeenCalled()
  },
)

test('the desktop app opens help links through the backend', async () => {
  mocks.bridge = 'tauri'

  await openWiki()

  expect(mocks.openThat).toHaveBeenCalledWith('https://nyanpasu.org')
  expect(mocks.openExternal).not.toHaveBeenCalled()
})
