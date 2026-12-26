import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { AuthBootstrapGate } from '@/components/auth/auth-bootstrap-gate'
import {
  PRINCIPAL_MARKER_KEY,
  principalKey,
} from '@/components/auth/principal-marker'
import { getLocale, setLocale } from '@/paraglide/runtime'
import { queries, queryClient } from '@/services/rpc'
import { applyWindowBoot } from '@/services/window-boot'
import {
  CACHED_LANGUAGE_STORAGE_KEY,
  getCachedLanguage,
} from '@/utils/language'
import {
  clearThemeCache,
  getCachedTheme,
  getCachedThemeMode,
  setCachedTheme,
} from '@/utils/theme-cache'
import { takeWindowBoot } from '@/utils/window-boot'
import type { WindowBoot_Serialize } from '@nyanpasu/rpc/types'
import { themeOf } from './theme-backend'

const boot = {
  constants: {
    describe: {
      protocol: 2,
      server: { kind: 'desktop', version: '2.0.0' },
      transport: 'desktop',
      principal: { kind: 'desktop', window: 'main' },
      role: 'owner',
      permissions: { settings: 'write' },
      commands: [],
    },
    is_appimage: true,
  },
  state: {
    settings: { language: 'ja', theme_mode: 'dark' },
    first_run: { notice: { kind: 'required', revision: 1, previous: null } },
    usage_notice_required: true,
    palette: themeOf('#00ff00'),
  },
} as unknown as WindowBoot_Serialize

const reset = () => {
  vi.restoreAllMocks()
  delete window.__NYANPASU_BOOT__
  clearThemeCache()
  setLocale('en', { reload: false })
  localStorage.clear()
  sessionStorage.clear()
  queryClient.clear()
  document.documentElement.classList.remove('dark')
}
beforeEach(reset)
afterEach(reset)

const expectApplied = () => {
  expect(queryClient.getQueryData(queries.isAppimage().queryKey)).toBe(true)
  expect(queryClient.getQueryData(queries.getAppSettings().queryKey)).toBe(
    boot.state.settings,
  )
  expect(queryClient.getQueryData(queries.getFirstRunStatus().queryKey)).toBe(
    boot.state.first_run,
  )
  expect(
    queryClient.getQueryData(queries.getUsageNoticeRequired().queryKey),
  ).toBe(true)
  expect(getLocale()).toBe('ja')
  expect(document.documentElement.lang).toBe('ja')
  expect(getCachedThemeMode()).toBe('dark')
  expect(getCachedTheme()).toEqual(themeOf('#00ff00'))
}

const refuseWrites = () =>
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })

test('a reload keeps the constants and drops the state', () => {
  window.__NYANPASU_BOOT__ = boot

  expect(takeWindowBoot()).toEqual(boot)
  // A reload runs the shell's script again.
  expect(takeWindowBoot()).toEqual({
    constants: boot.constants,
    state: undefined,
  })
})

test('state that cannot be marked as taken is not used', () => {
  window.__NYANPASU_BOOT__ = boot
  refuseWrites()

  expect(takeWindowBoot()).toEqual({
    constants: boot.constants,
    state: undefined,
  })
})

test('a page the shell did not build has neither', () => {
  expect(takeWindowBoot()).toEqual({ constants: undefined, state: undefined })
})

test("another principal's state is cleared before the window's is applied", () => {
  localStorage.setItem(PRINCIPAL_MARKER_KEY, 'someone-else')
  localStorage.setItem(CACHED_LANGUAGE_STORAGE_KEY, 'ru')
  setCachedTheme(themeOf('#ff0000'))
  queryClient.setQueryData(['profiles'], [1])

  applyWindowBoot(boot)

  expect(queryClient.getQueryData(['profiles'])).toBeUndefined()
  expect(getCachedLanguage()).toBe('ja')
  expect(localStorage.getItem(PRINCIPAL_MARKER_KEY)).toBe(
    principalKey(boot.constants.describe),
  )
  expectApplied()
})

test('a palette that is not known yet leaves the cached one', () => {
  localStorage.setItem(
    PRINCIPAL_MARKER_KEY,
    principalKey(boot.constants.describe),
  )
  setCachedTheme(themeOf('#ff0000'))

  applyWindowBoot({ ...boot, state: { ...boot.state, palette: null } })

  expect(getCachedTheme()).toEqual(themeOf('#ff0000'))
  expect(getCachedThemeMode()).toBe('dark')
})

test('the gate renders at once and keeps what was applied', async () => {
  // The marker cannot be kept, so reconciling once more would clear it all.
  refuseWrites()
  applyWindowBoot(boot)
  const describe = vi.fn(() => new Promise<never>(() => {}))
  let renderedFirst = false

  const screen = await render(
    <AuthBootstrapGate
      initialSnapshot={boot.constants.describe}
      describe={describe}
      queryClient={queryClient}
      pending={<PendingProbe onRender={() => (renderedFirst = true)} />}
    >
      <p>app</p>
    </AuthBootstrapGate>,
  )

  await expect.element(screen.getByText('app')).toBeInTheDocument()
  expect(renderedFirst).toBe(false)
  expect(describe).not.toHaveBeenCalled()
  expectApplied()
})

function PendingProbe({ onRender }: { onRender: () => void }) {
  onRender()
  return null
}
