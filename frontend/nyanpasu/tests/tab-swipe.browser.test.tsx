import '@/assets/styles/tailwind.css'
import { useEffect, useState, type ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import SystemBackHandler from '@/components/providers/system-back-handler'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import {
  createTabSwipe,
  TabSwipeContext,
  useHeldTab,
} from '@/components/router/tab-swipe'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useRouter,
} from '@tanstack/react-router'

// The outlet freezes the clash streams of a leaving page; none run here.
vi.mock('@nyanpasu/query', () => {
  const Through = ({ children }: { children: ReactNode }) => children
  return {
    ClashWSFreezeBoundary: Through,
    ClashConnectionDetailsFreezeBoundary: Through,
  }
})

const PATHS = ['/a', '/b', '/c']
const WIDTH = 400

function Held() {
  return <output>{useHeldTab() ?? 'none'}</output>
}

function Page({ name }: { name: string }) {
  const [count, setCount] = useState(0)
  return (
    <div data-page={name} style={{ height: 600 }}>
      <button onClick={() => setCount(count + 1)}>{`${name} ${count}`}</button>
      <div data-strip style={{ overflowX: 'auto' }}>
        <div style={{ width: 2000, height: 40 }} />
      </div>
      <div data-drag style={{ touchAction: 'none', height: 40 }} />
    </div>
  )
}

function Layout() {
  const router = useRouter()
  const [tabs] = useState(() =>
    createTabSwipe({ router, paths: PATHS, reducedMotion: () => false }),
  )
  const [container, setContainer] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (container) return tabs.attach(container)
  }, [tabs, container])

  return (
    <PlatformProvider
      platform={{ surface: 'mobile', clientOs: 'unknown' }}
      bridge="none"
    >
      <SystemBackHandler>
        <div
          ref={setContainer}
          className="relative flex h-150 flex-col overflow-clip"
          style={{ width: WIDTH }}
        >
          <AnimatedOutletPreset
            tabs={tabs}
            className="flex flex-1 flex-col"
            data-slot="app-content"
          />
        </div>
        <TabSwipeContext value={tabs}>
          <Held />
        </TabSwipeContext>
      </SystemBackHandler>
    </PlatformProvider>
  )
}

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

async function mount(path: string) {
  const root = createRootRoute({ component: Layout })
  const router = createRouter({
    routeTree: root.addChildren(
      [...PATHS, '/detail'].map((path) =>
        createRoute({
          path,
          getParentRoute: () => root,
          component: () => <Page name={path.slice(1)} />,
        }),
      ),
    ),
    history: await historyAt(path),
  })
  await render(<RouterProvider router={router as never} />)
  await expect.poll(() => shown(path.slice(1))).toBeTruthy()
  return router
}

const shown = (name: string) =>
  document.querySelector<HTMLElement>(`[data-page="${name}"]`)
const outletOf = (name: string) => shown(name)!.parentElement!
const leftOf = (name: string) => shown(name)!.getBoundingClientRect().left
const held = () => document.querySelector('output')!.textContent
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const press = (target: Element, x: number, y = 200) => {
  const send = (type: string, toX: number, toY: number) => {
    const touch = new Touch({
      identifier: 1,
      target,
      clientX: toX,
      clientY: toY,
    })
    return target.dispatchEvent(
      new TouchEvent(type, {
        bubbles: true,
        cancelable: true,
        touches: type === 'touchend' ? [] : [touch],
        changedTouches: [touch],
      }),
    )
  }
  let at = { x, y }
  send('touchstart', x, y)
  return {
    move: (toX: number, toY = y) => {
      at = { x: toX, y: toY }
      return send('touchmove', toX, toY)
    },
    end: () => send('touchend', at.x, at.y),
    cancel: () => send('touchcancel', at.x, at.y),
  }
}

beforeEach(async () => {
  await page.viewport(WIDTH, 800)
})

test('the neighbouring tab follows the finger and stays once it is far enough', async () => {
  const router = await mount('/b')
  const released = vi.fn()
  shown('b')!.addEventListener('pointercancel', released)
  const finger = press(shown('b')!, 350)
  expect(finger.move(340)).toBe(false)
  expect(released).toHaveBeenCalledOnce()
  await expect.poll(() => shown('c')).toBeTruthy()

  finger.move(100)
  expect(leftOf('b')).toBeCloseTo(-240)
  expect(leftOf('c')).toBeCloseTo(WIDTH - 240)
  // The navbar waits for the swipe to be decided.
  await expect.poll(held).toBe('/b')

  // The page that has left is unmounted a render later, and may paint until then.
  const left = outletOf('b')
  const shownAtRest = vi.fn()
  const observer = new MutationObserver(() => {
    if (left.style.translate === '' && left.style.visibility !== 'hidden') {
      shownAtRest()
    }
  })
  observer.observe(left, { attributeFilter: ['style'] })

  // A finger that rested has no speed left.
  await pause(120)
  finger.end()
  await expect.poll(held).toBe('none')
  await expect.poll(() => shown('b')).toBeNull()
  observer.disconnect()
  expect(shownAtRest).not.toHaveBeenCalled()
  expect(router.state.location.pathname).toBe('/c')
  expect(leftOf('c')).toBe(0)
  expect(outletOf('c').style.translate).toBe('')
})

test('a swipe that is given up leaves the page and the history as they were', async () => {
  const router = await mount('/b')
  await page.getByRole('button', { name: 'b 0' }).click()
  const before = shown('b')

  const finger = press(before!, 100)
  finger.move(110)
  finger.move(200)
  await expect.poll(() => shown('a')).toBeTruthy()
  expect(leftOf('a')).toBeCloseTo(90 - WIDTH)
  await pause(120)
  finger.end()

  await expect.poll(() => shown('a')).toBeNull()
  expect(router.state.location.pathname).toBe('/b')
  expect(router.history.location.state.__TSR_index).toBe(0)
  expect(shown('b')).toBe(before)
  expect(before!.textContent).toContain('b 1')
  expect(leftOf('b')).toBe(0)
  await expect.poll(held).toBe('none')
})

test('a flick is enough, and one after another goes on', async () => {
  const router = await mount('/a')
  const flick = async (name: string) => {
    const finger = press(shown(name)!, 300)
    finger.move(290)
    await pause(30)
    finger.move(220)
    finger.end()
  }
  await flick('a')
  await expect.poll(() => shown('b')).toBeTruthy()
  await flick('b')

  await expect.poll(() => router.state.location.pathname).toBe('/c')
  await expect.poll(() => shown('b')).toBeNull()
  expect(shown('a')).toBeNull()
  expect(leftOf('c')).toBe(0)
})

test('a flick back at once returns to the page that was leaving', async () => {
  const router = await mount('/a')
  const flick = async (name: string, from: number, to: number) => {
    const finger = press(shown(name)!, from)
    finger.move(from + Math.sign(to - from) * 10)
    await pause(30)
    finger.move(to)
    finger.end()
  }
  await flick('a', 300, 150)
  await expect.poll(() => shown('b')).toBeTruthy()
  const finger = press(shown('b')!, 100)
  finger.move(110)
  // The page on its way out stays beside the one the finger took.
  expect(leftOf('b') - leftOf('a')).toBeCloseTo(WIDTH)
  expect(getComputedStyle(outletOf('a')).visibility).toBe('visible')
  await expect.poll(() => router.state.location.pathname).toBe('/a')
  finger.move(300)
  finger.end()

  await expect.poll(() => shown('b')).toBeNull()
  expect(router.state.location.pathname).toBe('/a')
  expect(leftOf('a')).toBe(0)
  expect(getComputedStyle(outletOf('a')).visibility).toBe('visible')
})

test('the system taking the touch away gives the swipe up', async () => {
  const router = await mount('/a')
  const finger = press(shown('a')!, 300)
  finger.move(290)
  finger.move(50)
  await expect.poll(() => shown('b')).toBeTruthy()
  finger.cancel()

  await expect.poll(() => shown('b')).toBeNull()
  expect(router.state.location.pathname).toBe('/a')
})

test('other touches are left alone', async () => {
  const router = await mount('/a')
  const target = shown('a')!
  const taken = (
    element: Element,
    from: [number, number],
    to: [number, number],
  ) => {
    const finger = press(element, ...from)
    const passed = finger.move(...to)
    finger.end()
    return !passed
  }
  // Scrolling, the first tab's outer side, and the system's back gesture.
  expect(taken(target, [200, 200], [190, 260])).toBe(false)
  expect(taken(target, [200, 200], [260, 200])).toBe(false)
  expect(taken(target, [390, 200], [300, 200])).toBe(false)
  // What moves sideways itself.
  expect(
    taken(target.querySelector('[data-strip]')!, [300, 200], [200, 200]),
  ).toBe(false)
  expect(
    taken(target.querySelector('[data-drag]')!, [300, 200], [200, 200]),
  ).toBe(false)
  expect(router.state.location.pathname).toBe('/a')

  // A page that is not a tab's.
  await router.navigate({ to: '/detail' as never })
  await expect.poll(() => shown('a')).toBeNull()
  expect(taken(shown('detail')!, [300, 200], [200, 200])).toBe(false)
})

test('a tab tapped slides in from its side, and other pages open as windows', async () => {
  const router = await mount('/b')
  const startOf = (name: string) =>
    outletOf(name)
      .getAnimations()
      .map(
        ({ effect }) => (effect as KeyframeEffect).getKeyframes()[0]?.transform,
      )
      .find((transform) => transform !== undefined)
  const open = async (name: string) => {
    await router.navigate({ to: `/${name}` as never })
    await expect.poll(() => shown(name)).toBeTruthy()
    return startOf(name)
  }

  expect(await open('a')).toBe('translateX(-100%)')
  await expect.poll(() => shown('b')).toBeNull()
  expect(await open('c')).toBe('translateX(100%)')
  await expect.poll(() => shown('a')).toBeNull()
  expect(await open('detail')).toBe('translateX(96px)')
})
