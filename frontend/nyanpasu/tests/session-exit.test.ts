import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { navigateToLogin, reloadPage } from '@/components/auth/session-exit'
import type { EmbedHostAdapter } from '@nyanpasu/platform'

const host = vi.hoisted(() => ({ adapter: null as EmbedHostAdapter | null }))
vi.mock('@nyanpasu/platform', () => ({
  createEmbedHostAdapter: () => host.adapter,
}))

const location = { replace: vi.fn(), reload: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { location })
})
afterEach(() => {
  host.adapter = null
  vi.unstubAllGlobals()
})

test('a LuCI dialog hands a lost session to its host instead of navigating', () => {
  const notifySessionExpired = vi.fn()
  host.adapter = { notifySessionExpired } as unknown as EmbedHostAdapter

  navigateToLogin()
  reloadPage()

  expect(notifySessionExpired).toHaveBeenCalledTimes(2)
  expect(location.replace).not.toHaveBeenCalled()
  expect(location.reload).not.toHaveBeenCalled()
})

test('a browser tab goes to the login page or reloads', () => {
  navigateToLogin()
  reloadPage()

  expect(location.replace).toHaveBeenCalledWith('/login')
  expect(location.reload).toHaveBeenCalledOnce()
})
