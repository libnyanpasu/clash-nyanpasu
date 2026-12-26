import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Dialog, DialogContent, DialogTitle } from '@nyanpasu/ui/dialog'
import {
  ActivityProvider,
  useActivity,
  usePublish,
} from '@/components/activity/activity-provider'
import SystemBackHandler from '@/components/providers/system-back-handler'
import SystemBarsSync from '@/components/providers/system-bars-sync'
import { m } from '@/paraglide/messages'
import {
  SHELL_BACK_EVENT,
  SHELL_INSETS_EVENT,
  SHELL_SYSTEM_BARS_GLOBAL,
  SHELL_WINDOW_GLOBAL,
} from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import Header from '../src/pages/(editor)/editor/_modules/header'
import AppActions from '../src/pages/(main)/_modules/app-actions'
import { MobileNavbar } from '../src/pages/(main)/_modules/navbar'

vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({ hasNewVersion: false, isReady: false }),
}))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashProxies: () => ({ proxies: { data: undefined } }),
  useLogoEasterEgg: () => ({ query: { data: undefined } }),
}))

vi.mock('../src/pages/(main)/main/profiles/$type/index', () => ({
  Action: { ImportLocalProfile: 'import-local-profile' },
}))

const ActivityProbe = () => {
  const publish = usePublish()
  const { open } = useActivity()

  return (
    <>
      <button
        onClick={() =>
          publish({
            type: 'upsert',
            notice: {
              key: 'probe',
              source: 'config',
              severity: 'warning',
              title: { key: 'activity_title' },
              detail: 'detail',
              actions: [],
            },
          })
        }
      >
        notify
      </button>

      <span data-testid="panel">{open ? 'open' : 'closed'}</span>
    </>
  )
}

const renderMobileApp = (children: React.ReactNode) => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <PlatformProvider
          platform={{ surface: 'mobile', clientOs: 'unknown' }}
          bridge="none"
        >
          <ActivityProvider>
            {children}
            <ActivityProbe />
          </ActivityProvider>
        </PlatformProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })

  return render(<RouterProvider router={router} />)
}

const offerBack = () =>
  window.dispatchEvent(new Event(SHELL_BACK_EVENT, { cancelable: true }))

beforeEach(async () => {
  await page.viewport(412, 915)
})

test('the More button marks unread activity', async () => {
  const view = await renderMobileApp(<MobileNavbar />)
  const dot = () => view.container.querySelector('[data-slot="badge-dot"]')

  await expect
    .poll(() => view.container.querySelector('[data-slot="navbar-more-icon"]'))
    .not.toBeNull()
  expect(dot()).toBeNull()

  await page.getByRole('button', { name: 'notify' }).click()
  await expect.poll(dot).not.toBeNull()
})

test('the app actions offer the titlebar menu and open the activity panel', async () => {
  await renderMobileApp(<AppActions />)

  await expect
    .element(page.getByRole('button', { name: /Clash Nyanpasu/ }))
    .toBeVisible()

  await page
    .getByRole('button', {
      name: m.activity_entry({ attention: 0, running: 0 }),
    })
    .click()
  await expect.element(page.getByTestId('panel')).toHaveTextContent('open')

  // The layout owns the drawer, so the entry adds none of its own.
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('the editor bar leads back once leaving is confirmed', async () => {
  const beforeClose = vi.fn(async () => false)
  const onClose = vi.fn()
  const view = await renderMobileApp(
    <Header title="config.yaml" beforeClose={beforeClose} onClose={onClose} />,
  )

  const back = page.getByRole('button', { name: m.profile_back() })
  await back.click()
  await expect.poll(() => beforeClose.mock.calls.length).toBe(1)
  expect(onClose).not.toHaveBeenCalled()

  beforeClose.mockResolvedValue(true)
  await back.click()
  await expect.poll(() => onClose.mock.calls.length).toBe(1)
  expect(view.container.querySelector('[data-tauri-drag-region]')).toBeNull()
})

test('the back gesture asks before it drops unsaved changes', async ({
  onTestFinished,
}) => {
  const setBackEnabled = vi.fn()
  const setTitle = vi.fn()
  vi.stubGlobal(SHELL_WINDOW_GLOBAL, { setBackEnabled, setTitle })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const beforeClose = vi.fn(async () => false)
  const onClose = vi.fn()
  const editor = (dirty: boolean) => (
    <SystemBackHandler>
      <Header
        title="config.yaml"
        dirty={dirty}
        beforeClose={beforeClose}
        onClose={onClose}
      />
    </SystemBackHandler>
  )
  const view = await renderMobileApp(editor(false))
  await expect
    .element(page.getByRole('button', { name: m.profile_back() }))
    .toBeVisible()
  expect(setTitle).toHaveBeenCalledWith('config.yaml')
  // Nothing to lose: the system closes the window.
  expect(setBackEnabled).toHaveBeenLastCalledWith(false)
  expect(offerBack()).toBe(true)
  await view.unmount()

  await renderMobileApp(editor(true))
  await expect.poll(() => setBackEnabled.mock.lastCall).toEqual([true])
  expect(offerBack()).toBe(false)
  await expect.poll(() => beforeClose.mock.calls.length).toBe(1)
  expect(onClose).not.toHaveBeenCalled()

  beforeClose.mockResolvedValue(true)
  expect(offerBack()).toBe(false)
  await expect.poll(() => onClose.mock.calls.length).toBe(1)
})

test('the back gesture closes an open overlay before it leaves the page', async () => {
  await renderMobileApp(
    <SystemBackHandler>
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>overlay</DialogTitle>
        </DialogContent>
      </Dialog>
    </SystemBackHandler>,
  )
  await expect.element(page.getByRole('dialog')).toBeVisible()
  expect(offerBack()).toBe(false)
  await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull()
  expect(offerBack()).toBe(true)
})

test('the shell is told the theme mode and supplies the safe areas', async ({
  onTestFinished,
}) => {
  let insets = '32,0,24,0'
  const setDarkTheme = vi.fn()
  vi.stubGlobal(SHELL_SYSTEM_BARS_GLOBAL, {
    safeArea: () => insets,
    setDarkTheme,
  })
  const root = document.documentElement
  onTestFinished(() => {
    vi.unstubAllGlobals()
    root.classList.remove('dark')
    root.removeAttribute('data-system-bars')
    root.removeAttribute('style')
  })
  const safeArea = (edge: string) =>
    getComputedStyle(root).getPropertyValue(`--safe-area-${edge}`)

  await render(<SystemBarsSync />)
  expect(safeArea('top')).toBe('32px')
  expect(safeArea('bottom')).toBe('24px')
  expect(setDarkTheme).toHaveBeenLastCalledWith(false)

  root.classList.add('dark')
  await expect.poll(() => setDarkTheme.mock.lastCall?.[0]).toBe(true)

  // The keyboard covers the navigation bar.
  insets = '32,0,0,0'
  window.dispatchEvent(new Event(SHELL_INSETS_EVENT))
  expect(safeArea('bottom')).toBe('0px')
})
