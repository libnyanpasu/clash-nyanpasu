import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { MotionGlobalConfig } from 'motion/react'
import { use, useEffect, useState, type ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Dialog, DialogContent, DialogTitle } from '@nyanpasu/ui/dialog'
import SystemBackHandler from '@/components/providers/system-back-handler'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { PageBackGestureContext } from '@/components/router/page-back-gesture'
import {
  SHELL_BACK_CANCEL_EVENT,
  SHELL_BACK_EVENT,
  SHELL_BACK_PROGRESS_EVENT,
  SHELL_BACK_START_EVENT,
  SHELL_WINDOW_GLOBAL,
} from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useBlocker,
} from '@tanstack/react-router'

// The outlet freezes the clash streams of a leaving page; none run here.
vi.mock('@nyanpasu/query', () => {
  const Through = ({ children }: { children: ReactNode }) => children
  return {
    ClashWSFreezeBoundary: Through,
    ClashConnectionDetailsFreezeBoundary: Through,
  }
})

const unmounted = vi.fn()

function Page({ name, height }: { name: string; height: number }) {
  const [count, setCount] = useState(0)
  const pageBack = use(PageBackGestureContext)
  useEffect(() => () => unmounted(name), [name])

  return (
    <div data-page={name} style={{ height }}>
      <button onClick={() => setCount(count + 1)}>{`${name} ${count}`}</button>
      <button onClick={() => pageBack?.leavePage()}>{`delete ${name}`}</button>
      <button onClick={() => pageBack?.returnTo('/hub')}>{`up ${name}`}</button>
    </div>
  )
}

function Guarded() {
  useBlocker({ shouldBlockFn: () => true, enableBeforeUnload: false })
  return <Page name="guarded" height={100} />
}

const setBackEnabled = vi.fn()

const scrims = () =>
  Array.from(document.body.children).filter((element) =>
    element.matches(':popover-open'),
  )

/** The history of a frame, which steps asynchronously like the app's own. */
async function historyAt(path: string) {
  const frame = document.createElement('iframe')
  frame.src = '/favicon.ico'
  frame.hidden = true
  document.body.append(frame)
  await new Promise((resolve) => (frame.onload = resolve))
  const { contentWindow } = frame
  contentWindow!.history.replaceState(null, '', path)
  return createBrowserHistory({ window: contentWindow })
}

async function mount({
  children,
  delay,
}: {
  children?: ReactNode
  delay?: Promise<void>
} = {}) {
  const root = createRootRoute({
    component: () => (
      <PlatformProvider
        platform={{ surface: 'mobile', clientOs: 'unknown' }}
        bridge="none"
      >
        <SystemBackHandler>
          <div
            data-slot="scroll-area-viewport"
            className="bg-surface h-[500px] w-[400px] overflow-y-auto"
          >
            <div className="relative flex min-h-full flex-col overflow-clip">
              <AnimatedOutletPreset className="flex flex-1 flex-col" />
            </div>
          </div>
          {children}
        </SystemBackHandler>
      </PlatformProvider>
    ),
  })
  let visits = 0
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        path: '/hub',
        getParentRoute: () => root,
        loader: () => (visits++ > 0 ? delay : undefined),
        staleTime: 0,
        component: () => <Page name="hub" height={600} />,
      }),
      createRoute({
        path: '/sub',
        getParentRoute: () => root,
        component: () => <Page name="sub" height={2000} />,
      }),
      createRoute({
        path: '/last',
        getParentRoute: () => root,
        component: () => <Page name="last" height={600} />,
      }),
      ...['/main/dashboard', '/main/settings', '/main/settings/about'].map(
        (path) =>
          createRoute({
            path,
            getParentRoute: () => root,
            component: () => <Page name={path} height={600} />,
          }),
      ),
      createRoute({
        path: '/guarded',
        getParentRoute: () => root,
        component: Guarded,
      }),
    ]),
    history: await historyAt('/hub'),
  })
  await render(<RouterProvider router={router as never} />)
  await expect.poll(() => shown('hub')).toBeTruthy()

  const open = async (name: string) => {
    await router.navigate({ to: `/${name}` as never })
    await expect.poll(() => shown(name)).toBeTruthy()
    await expect.poll(() => shown('hub')).toBeNull()
  }
  return { router, open }
}

const shown = (name: string) =>
  document.querySelector<HTMLElement>(`[data-page="${name}"]`)
const outletOf = (name: string) => shown(name)!.parentElement!

const layer = (name: string) => getComputedStyle(outletOf(name))
const scaleOf = (name: string) => parseFloat(layer(name).scale)

const atRest = (name: string) => {
  const { opacity, visibility, transform, translate, scale } = layer(name)
  return (
    opacity === '1' &&
    visibility === 'visible' &&
    transform === 'none' &&
    translate === 'none' &&
    scale === 'none'
  )
}

const send = (name: string, progress?: number, touchY = 400) =>
  window.dispatchEvent(
    new CustomEvent(name, {
      cancelable: true,
      detail: { progress, edge: 'left', touchY, cornerRadius: 30 },
    }),
  )

beforeEach(async ({ onTestFinished }) => {
  await page.viewport(412, 915)
  unmounted.mockClear()
  setBackEnabled.mockClear()
  vi.stubGlobal(SHELL_WINDOW_GLOBAL, { setBackEnabled })
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
})

test('the page follows the finger and is the same page when the gesture is given up', async () => {
  const { router, open } = await mount()
  await open('sub')
  await page.getByRole('button', { name: 'sub 0' }).click()
  const viewport = document.querySelector('[data-slot="scroll-area-viewport"]')!
  viewport.scrollTop = 900
  const before = shown('sub')
  const top = before!.getBoundingClientRect().top

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('hub')).toBeTruthy()
  // The shorter page behind has scrolled up, and the leaving one has not moved.
  expect(viewport.scrollTop).toBeLessThan(900)
  expect(shown('sub')!.getBoundingClientRect().top).toBeCloseTo(top, 0)
  expect(outletOf('sub').matches(':popover-open')).toBe(true)

  // The pages catch up with the finger, which did not wait for them.
  send(SHELL_BACK_PROGRESS_EVENT, 1)
  await expect.poll(() => scaleOf('sub')).toBeCloseTo(0.85, 6)
  // The previous page shrinks along, under a scrim.
  expect(scaleOf('hub')).toBeLessThan(0.85)
  expect(scrims()).toHaveLength(1)

  // Both follow the finger down.
  const y = shown('hub')!.getBoundingClientRect().top
  const leavingY = shown('sub')!.getBoundingClientRect().top
  send(SHELL_BACK_PROGRESS_EVENT, 1, 500)
  const moved = shown('hub')!.getBoundingClientRect().top - y
  expect(moved).toBeGreaterThan(0)
  expect(shown('sub')!.getBoundingClientRect().top - leavingY).toBeCloseTo(
    moved,
  )

  send(SHELL_BACK_CANCEL_EVENT)
  await expect.poll(() => shown('hub')).toBeNull()
  expect(router.state.location.pathname).toBe('/sub')
  expect(shown('sub')).toBe(before)
  expect(before!.textContent).toContain('sub 1')
  expect(viewport.scrollTop).toBe(900)
  expect(outletOf('sub').getAnimations()).toEqual([])
  expect(outletOf('sub').style.clipPath).toBe('')
  expect(outletOf('sub').popover).toBeNull()
  expect(scrims()).toHaveLength(0)
  expect(unmounted).not.toHaveBeenCalledWith('sub')

  // Motion animates again.
  await expect.poll(() => MotionGlobalConfig.skipAnimations).toBe(false)

  // Another gesture works the same way.
  send(SHELL_BACK_START_EVENT, 0.2)
  await expect.poll(() => shown('hub')).toBeTruthy()
  expect(send(SHELL_BACK_EVENT)).toBe(false)
  await expect.poll(() => shown('sub')).toBeNull()
})

test('a completed gesture leaves the previous page at rest', async () => {
  const { router, open } = await mount()
  await open('sub')

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('hub')).toBeTruthy()
  send(SHELL_BACK_PROGRESS_EVENT, 0.6)
  expect(shown('sub')).toBeTruthy()
  expect(send(SHELL_BACK_EVENT)).toBe(false)

  await expect.poll(() => shown('sub')).toBeNull()
  expect(router.state.location.pathname).toBe('/hub')
  await expect.poll(() => outletOf('hub').getAnimations()).toEqual([])
  expect(outletOf('hub').style.scale).toBe('')
  expect(scrims()).toHaveLength(0)

  // A later page change slides again.
  await expect.poll(() => MotionGlobalConfig.skipAnimations).toBe(false)
  await router.navigate({ to: '/sub' as never })
  await expect.poll(() => shown('sub')).toBeTruthy()
  expect(outletOf('sub').getAnimations().length).toBeGreaterThan(0)
  await expect.poll(() => shown('hub')).toBeNull()
})

test('a gesture made while the page still opens moves the whole of it', async () => {
  const { router } = await mount()
  await router.navigate({ to: '/sub' as never })
  await expect.poll(() => shown('sub')).toBeTruthy()
  expect(layer('sub').transform).not.toBe('none')
  const viewport = document
    .querySelector('[data-slot="scroll-area-viewport"]')!
    .getBoundingClientRect()

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => scrims().length).toBe(1)
  const scrim = scrims()[0]!.getBoundingClientRect()
  expect(scrim.left).toBeCloseTo(viewport.left)
  expect(scrim.width).toBeCloseTo(viewport.width)
  expect(outletOf('sub').getBoundingClientRect().left).toBeCloseTo(
    viewport.left,
  )
  expect(layer('sub').opacity).toBe('1')
  expect(layer('hub').opacity).toBe('1')

  send(SHELL_BACK_CANCEL_EVENT)
  await expect.poll(() => shown('hub')).toBeNull()
  await expect.poll(() => layer('sub').transform).toBe('none')
})

test('a page opened while the gesture completes slides in, and cuts nothing off', async () => {
  const { router, open } = await mount()
  await open('sub')

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('hub')).toBeTruthy()
  send(SHELL_BACK_PROGRESS_EVENT, 1)
  send(SHELL_BACK_EVENT)
  await expect.poll(() => MotionGlobalConfig.skipAnimations).toBe(false)
  expect(scrims()).toHaveLength(1)

  await router.navigate({ to: '/last' as never })
  await expect.poll(() => shown('last')).toBeTruthy()
  expect(outletOf('last').getAnimations().length).toBeGreaterThan(0)
  expect(scrims()).toHaveLength(1)

  await expect.poll(() => scrims()).toHaveLength(0)
  await expect.poll(() => shown('hub')).toBeNull()
  expect(shown('sub')).toBeNull()
})

test('a page opened again while it is still on its way out shows', async () => {
  const { router, open } = await mount()
  await open('sub')

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('hub')).toBeTruthy()
  send(SHELL_BACK_PROGRESS_EVENT, 1)
  send(SHELL_BACK_EVENT)
  await router.navigate({ to: '/sub' as never })
  await expect.poll(() => shown('sub')).toBeTruthy()

  await expect.poll(() => shown('hub')).toBeNull()
  await expect.poll(() => scrims()).toHaveLength(0)
  await expect.poll(() => outletOf('sub').getAnimations()).toEqual([])
  expect(atRest('sub')).toBe(true)

  // And so does the page behind it.
  router.history.back()
  await expect.poll(() => shown('sub')).toBeNull()
  await expect.poll(() => atRest('hub')).toBe(true)
})

test('a gesture made while the last one completes steps back once more', async () => {
  const { router, open } = await mount()
  await open('sub')
  await open('last')
  await expect.poll(() => shown('sub')).toBeNull()

  const swipe = () => {
    send(SHELL_BACK_START_EVENT, 0)
    send(SHELL_BACK_PROGRESS_EVENT, 1)
    expect(send(SHELL_BACK_EVENT)).toBe(false)
  }
  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('sub')).toBeTruthy()
  send(SHELL_BACK_EVENT)
  swipe()
  // The step that completes keeps its scrim until it is over.
  expect(scrims()).toHaveLength(1)
  expect(shown('last')).toBeTruthy()

  await expect.poll(() => shown('hub')).toBeTruthy()
  await expect.poll(() => shown('sub')).toBeNull()
  expect(router.state.location.pathname).toBe('/hub')
  expect(scrims()).toHaveLength(0)
  await expect.poll(() => setBackEnabled.mock.lastCall).toEqual([false])
})

test('a gesture given up before the previous page has loaded changes nothing', async () => {
  let load = () => {}
  const delay = new Promise<void>((resolve) => (load = resolve))
  const { router, open } = await mount({ delay })
  await open('sub')
  const before = shown('sub')

  send(SHELL_BACK_START_EVENT, 0)
  send(SHELL_BACK_PROGRESS_EVENT, 0.5)
  send(SHELL_BACK_CANCEL_EVENT)
  load()

  await expect.poll(() => router.state.status).toBe('idle')
  expect(router.state.location.pathname).toBe('/sub')
  await expect.poll(() => shown('hub')).toBeNull()
  expect(shown('sub')).toBe(before)
  await expect.poll(() => setBackEnabled.mock.lastCall).toEqual([true])
})

test('gestures given up at once leave the next one working', async () => {
  const { router, open } = await mount()
  await open('sub')

  for (let i = 0; i < 3; i++) {
    send(SHELL_BACK_START_EVENT, 0)
    send(SHELL_BACK_CANCEL_EVENT)
  }
  await expect.poll(() => MotionGlobalConfig.skipAnimations).toBe(false)
  await expect.poll(() => atRest('sub')).toBe(true)
  expect(router.state.location.pathname).toBe('/sub')

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => scrims().length).toBe(1)
  expect(send(SHELL_BACK_EVENT)).toBe(false)
  await expect.poll(() => shown('sub')).toBeNull()
  expect(router.state.location.pathname).toBe('/hub')
})

test('a gesture completed before the previous page has loaded still moves both', async () => {
  let load = () => {}
  const delay = new Promise<void>((resolve) => (load = resolve))
  const { open } = await mount({ delay })
  await open('sub')

  send(SHELL_BACK_START_EVENT, 0)
  send(SHELL_BACK_PROGRESS_EVENT, 0.5)
  expect(send(SHELL_BACK_EVENT)).toBe(false)
  load()

  await expect.poll(() => scrims().length).toBe(1)
  expect(outletOf('hub').getAnimations().length).toBeGreaterThan(0)
  await expect.poll(() => shown('sub')).toBeNull()
  expect(scrims()).toHaveLength(0)
})

test('the previous page is where it was scrolled to', async () => {
  const { open } = await mount()
  const viewport = document.querySelector('[data-slot="scroll-area-viewport"]')!
  viewport.scrollTop = 60
  await open('sub')
  viewport.scrollTop = 0

  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('hub')).toBeTruthy()
  expect(viewport.scrollTop).toBe(60)
  expect(shown('sub')!.getBoundingClientRect().top).toBeCloseTo(0, 0)
  send(SHELL_BACK_EVENT)
  await expect.poll(() => shown('sub')).toBeNull()
  expect(viewport.scrollTop).toBe(60)
})

test('the page that opens or closes is the upper one', async ({
  onTestFinished,
}) => {
  const { router, open } = await mount()
  // Which page was raised, however long the change is watched for.
  const raised: string[] = []
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      const { style, firstElementChild } = target as HTMLElement
      const name = firstElementChild?.getAttribute('data-page')
      if (name && style.zIndex === '1' && raised.at(-1) !== name) {
        raised.push(name)
      }
    }
  })
  observer.observe(document.body, { attributeFilter: ['style'], subtree: true })
  onTestFinished(() => observer.disconnect())

  await open('sub')
  expect(raised).toEqual(['sub'])
  await expect.poll(() => outletOf('sub').style.zIndex).toBe('')

  raised.length = 0
  router.history.back()
  await expect.poll(() => shown('sub')).toBeNull()
  expect(raised).toEqual(['sub'])
  await expect
    .poll(() => getComputedStyle(outletOf('hub')).transform)
    .toBe('none')
})

test('a page that asks before it is left does not go back early', async () => {
  const { router, open } = await mount()
  await open('guarded')

  send(SHELL_BACK_START_EVENT, 0)
  send(SHELL_BACK_PROGRESS_EVENT, 0.8)
  expect(router.history.location.pathname).toBe('/guarded')
  expect(shown('hub')).toBeNull()

  expect(send(SHELL_BACK_EVENT)).toBe(false)
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(router.history.location.pathname).toBe('/guarded')
})

test('the shell asks the page only while it has something to go back from', async () => {
  const { open } = await mount()
  await expect.poll(() => setBackEnabled.mock.lastCall).toEqual([false])
  expect(send(SHELL_BACK_EVENT)).toBe(true)

  await open('sub')
  expect(setBackEnabled).toHaveBeenLastCalledWith(true)

  // The callback stays for the whole gesture, though the history has none left.
  setBackEnabled.mockClear()
  send(SHELL_BACK_START_EVENT, 0)
  await expect.poll(() => shown('hub')).toBeTruthy()
  expect(setBackEnabled).not.toHaveBeenCalledWith(false)
  send(SHELL_BACK_EVENT)
  expect(setBackEnabled).toHaveBeenLastCalledWith(false)
})

test('the tabs of the navbar leave the app instead of leading to each other', async () => {
  const { router } = await mount()
  const go = async (to: string, state?: object) => {
    await router.navigate({ to: to as never, state: state as never })
    await expect.poll(() => shown(to)).toBeTruthy()
  }

  await go('/main/dashboard')
  await go('/main/settings')
  expect(setBackEnabled).toHaveBeenLastCalledWith(false)
  expect(send(SHELL_BACK_EVENT)).toBe(true)
  expect(router.history.location.pathname).toBe('/main/settings')

  // A page opened from a tab leads back to it, and no further.
  await go('/main/settings/about')
  expect(setBackEnabled).toHaveBeenLastCalledWith(true)
  expect(send(SHELL_BACK_EVENT)).toBe(false)
  await expect.poll(() => router.state.location.pathname).toBe('/main/settings')
  await expect.poll(() => setBackEnabled.mock.lastCall).toEqual([false])

  // A jump leads back to where it was made.
  await go('/main/dashboard', {
    returnTo: { page: 'traffic', href: '/main/settings', index: 2 },
  })
  expect(setBackEnabled).toHaveBeenLastCalledWith(true)
})

test('an open overlay takes the gesture instead of the page', async () => {
  const { router, open } = await mount({
    children: (
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>overlay</DialogTitle>
        </DialogContent>
      </Dialog>
    ),
  })
  await open('sub')

  send(SHELL_BACK_START_EVENT, 0)
  send(SHELL_BACK_PROGRESS_EVENT, 0.5)
  expect(send(SHELL_BACK_EVENT)).toBe(false)

  await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull()
  expect(router.state.location.pathname).toBe('/sub')
})

test('returning to a parent goes back to its entry', async () => {
  const { router, open } = await mount()
  await open('sub')
  await page.getByRole('button', { name: 'up sub' }).click()

  await expect.poll(() => router.state.location.pathname).toBe('/hub')
  expect(router.history.location.state.__TSR_index).toBe(0)
  await expect.poll(() => setBackEnabled.mock.lastCall).toEqual([false])
})

test('leaving a deleted page skips every entry of it', async () => {
  const { router, open } = await mount()
  await open('sub')
  await router.navigate({ to: '/sub' as never, search: { panel: 1 } as never })
  expect(router.history.location.state.__TSR_index).toBe(2)

  await page.getByRole('button', { name: 'delete sub' }).click()

  await expect.poll(() => router.state.location.pathname).toBe('/hub')
  expect(router.history.location.state.__TSR_index).toBe(0)
  await expect.poll(() => shown('sub')).toBeNull()
})
