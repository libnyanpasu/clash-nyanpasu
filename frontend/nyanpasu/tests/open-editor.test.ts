import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { registerInAppNavigator } from '@/utils/in-app-navigation'
import { closeEditorWindow, openEditorWindow } from '@/utils/open-editor'
import type { WindowAdapter } from '@nyanpasu/platform'

const mocks = vi.hoisted(() => ({
  bridge: 'luci' as 'tauri' | 'luci' | 'none',
  surface: 'browser' as 'desktop' | 'mobile' | 'browser',
  createEditorWindow: vi.fn(),
  openExternal: vi.fn(),
  shell: { open: vi.fn(), close: vi.fn() },
}))

vi.mock('@/services/rpc', () => ({
  rpc: { createEditorWindow: mocks.createEditorWindow },
}))
vi.mock('@nyanpasu/platform', () => ({
  detectRuntime: () => ({
    bridge: mocks.bridge,
    platform: { surface: mocks.surface },
  }),
  createShellWindowAdapter: () =>
    mocks.surface === 'mobile' ? mocks.shell : null,
  createBrowserAdapter: () =>
    mocks.surface === 'desktop' ? null : { openExternal: mocks.openExternal },
}))

const navigator = {
  push: vi.fn(),
  back: vi.fn(),
  currentPath: vi.fn(() => '/main/profiles'),
}
let unregister = () => {}

beforeEach(() => {
  vi.clearAllMocks()
  unregister = registerInAppNavigator(navigator)
})
afterEach(() => {
  unregister()
  mocks.bridge = 'luci'
  mocks.surface = 'browser'
  vi.unstubAllGlobals()
})

test('the LuCI dialog opens an editor as a page of its own history', async () => {
  await openEditorWindow('profile', 'p/1?a=b')
  await openEditorWindow('css-editor', 'theme_1')

  expect(navigator.push.mock.calls).toEqual([
    ['/editor/profile?uid=p%2F1%3Fa%3Db'],
    ['/editor/css?uid=theme_1'],
  ])
  expect(mocks.openExternal).not.toHaveBeenCalled()
  expect(mocks.createEditorWindow).not.toHaveBeenCalled()
})

test('closing an editor in the LuCI dialog goes back and never closes the dialog', async () => {
  const close = vi.fn()
  vi.stubGlobal('window', { close })

  await closeEditorWindow(null)

  expect(navigator.back).toHaveBeenCalledWith('/main/profiles')
  expect(close).not.toHaveBeenCalled()
})

test('a browser tab still opens and closes editors as tabs', async () => {
  mocks.bridge = 'none'
  const close = vi.fn()
  vi.stubGlobal('window', { close })

  await openEditorWindow('profile', 'p1')
  await closeEditorWindow(null)

  expect(mocks.openExternal).toHaveBeenCalledWith('/editor/profile?uid=p1')
  expect(close).toHaveBeenCalledOnce()
  expect(navigator.push).not.toHaveBeenCalled()
  expect(navigator.back).not.toHaveBeenCalled()
})

test('the desktop app opens an editor window and closes through it', async () => {
  mocks.bridge = 'tauri'
  mocks.surface = 'desktop'
  const currentWindow = {
    close: vi.fn(async () => {}),
  } as unknown as WindowAdapter

  await openEditorWindow('profile', 'p1')
  await closeEditorWindow(currentWindow)

  expect(mocks.createEditorWindow).toHaveBeenCalledWith('profile', 'p1')
  expect(currentWindow.close).toHaveBeenCalledOnce()
  expect(navigator.push).not.toHaveBeenCalled()
})

test('the mobile app edits in a window of the shell and closes that one', async () => {
  mocks.bridge = 'tauri'
  mocks.surface = 'mobile'
  const currentWindow = {
    close: vi.fn(async () => {}),
  } as unknown as WindowAdapter

  await openEditorWindow('profile', 'p1')
  await closeEditorWindow(currentWindow)

  expect(mocks.shell.open).toHaveBeenCalledWith('/editor/profile?uid=p1')
  expect(mocks.shell.close).toHaveBeenCalledOnce()
  expect(navigator.push).not.toHaveBeenCalled()
  expect(navigator.back).not.toHaveBeenCalled()
  expect(currentWindow.close).not.toHaveBeenCalled()
  expect(mocks.createEditorWindow).not.toHaveBeenCalled()
  expect(mocks.openExternal).not.toHaveBeenCalled()
})
