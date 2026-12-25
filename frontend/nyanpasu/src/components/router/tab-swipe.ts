import { createContext, use, useSyncExternalStore } from 'react'
import type { AnyRouter, RouterHistory } from '@tanstack/react-router'

/**
 * Moves between the pages of a tab bar with a sideways swipe. The history steps
 * to the neighbouring tab as the swipe starts, so the page beside the current
 * one is the real one, and steps back if the swipe is given up; the outlet
 * keeps the page that leaves mounted until then.
 */
export interface TabSwipe {
  /** The pages of the tabs, from left to right. */
  paths: readonly string[]
  /** Listens for swipes on the element that holds the pages. */
  attach: (container: HTMLElement) => () => void
  /** The tab to show as the current one while a swipe is undecided. */
  held: () => string | undefined
  subscribe: (listener: () => void) => () => void
  /** How a page change shows, if a swipe makes it. */
  transitionMode: () => 'swipe' | 'none' | undefined
  /** Called by the outlet for the page a swipe brings, before it paints. */
  enter: (page: HTMLElement) => void
  /** Called by the outlet for the page a swipe takes away. */
  leave: (remove: () => void) => void
  /** Called by the outlet when a page that left is back, before it paints. */
  restore: (page: HTMLElement) => void
}

export const TabSwipeContext = createContext<TabSwipe | null>(null)

const subscribeNothing = () => () => {}

export function useHeldTab() {
  const tabs = use(TabSwipeContext)
  return useSyncExternalStore(
    tabs?.subscribe ?? subscribeNothing,
    () => tabs?.held(),
    () => undefined,
  )
}

type Swipe = {
  phase: 'following' | 'completing' | 'returning'
  from: string
  to: string
  /** 1 towards the tab at the right, -1 towards the one at the left. */
  direction: 1 | -1
  width: number
  /** Where the page that leaves was as the finger took it. */
  start: number
  offset: number
  leaving: HTMLElement
  entering?: HTMLElement
  remove?: () => void
  /** The page the last swipe took away, still partly in sight. */
  trailing?: { element: HTMLElement; beside: number; remove?: () => void }
  /** The end of the swipe, once the finger is up. */
  settle?: { at: number; from: number; to: number; duration: number }
  animations: Animation[]
}

type Touch = {
  id: number
  x: number
  y: number
  at: number
  trail: { at: number; x: number }[]
}

// The system's back gesture starts here.
const EDGE_PX = 40

// A finger that rested this long holds what is under it.
const LONG_PRESS_MS = 400

const SPEED_WINDOW_MS = 100
const FLING_PX_PER_MS = 0.4

const SETTLE_MS = { min: 150, max: 350 }
const SETTLE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

/** Whether something between the target and the pages moves sideways itself. */
const movesSideways = (
  target: EventTarget | null,
  container: HTMLElement,
  direction: 1 | -1,
) => {
  let element = target instanceof Element ? target : null
  while (element && element !== container) {
    const { overflowX, touchAction } = getComputedStyle(element)
    if (touchAction === 'none' || touchAction === 'pan-y') return true

    const room = element.scrollWidth - element.clientWidth
    if (
      room > 1 &&
      (overflowX === 'auto' || overflowX === 'scroll') &&
      (direction === 1 ? element.scrollLeft < room - 1 : element.scrollLeft > 1)
    ) {
      return true
    }
    element = element.parentElement
  }
  return false
}

export function createTabSwipe({
  router,
  paths,
  reducedMotion,
}: {
  router: AnyRouter
  paths: readonly string[]
  reducedMotion: () => boolean
}): TabSwipe {
  const history: RouterHistory = router.history
  const listeners = new Set<() => void>()

  let swipe: Swipe | null = null

  const notify = () => listeners.forEach((listener) => listener())

  /** Whether both pages only have to come to rest where the swipe took them. */
  const isSettling = ({ phase, entering }: Swipe) =>
    phase === 'completing' && entering !== undefined

  const surfaces = ({
    leaving,
    entering,
    trailing,
    direction,
    width,
  }: Swipe) => [
    { element: leaving, beside: 0 },
    ...(trailing ? [trailing] : []),
    ...(entering ? [{ element: entering, beside: direction * width }] : []),
  ]

  const place = (current: Swipe) => {
    for (const { element, beside } of surfaces(current)) {
      element.style.willChange = 'translate'
      element.style.translate = `${current.offset + beside}px 0px`
    }
  }

  /**
   * Unmounts a page that has left. That takes until the next render, and the
   * page would show in its old place until then.
   */
  const unmount = (page: HTMLElement, remove?: () => void) => {
    if (!remove) return
    page.style.visibility = 'hidden'
    remove()
  }

  const clear = (current: Swipe) => {
    const { animations, trailing } = current
    if (trailing) unmount(trailing.element, trailing.remove)
    for (const animation of animations) animation.cancel()
    for (const { element } of surfaces(current)) {
      element.style.translate = ''
      element.style.willChange = ''
    }
    swipe = null
    notify()
  }

  /** Ends a swipe where the history is by now. */
  const finish = (current: Swipe) => {
    unmount(current.leaving, current.remove)
    clear(current)
  }

  const animate = (
    current: Swipe,
    { element, beside }: ReturnType<typeof surfaces>[number],
  ) => {
    const { settle } = current
    if (!settle) return

    const animation = element.animate(
      {
        translate: [settle.from, settle.to].map(
          (offset) => `${offset + beside}px 0px`,
        ),
      },
      { duration: settle.duration, easing: SETTLE_EASING, fill: 'forwards' },
    )
    animation.currentTime = performance.now() - settle.at
    current.animations.push(animation)
    // Cancelled if something else ended the swipe.
    animation.finished.then(
      () => settled(current),
      () => {},
    )
  }

  const settled = (current: Swipe) => {
    if (
      swipe !== current ||
      current.animations.some(({ playState }) => playState !== 'finished')
    ) {
      return
    }
    if (current.phase === 'completing') {
      // A page that still loads finds the swipe over as it comes in.
      if (current.entering) finish(current)
      return
    }
    history.back()
    // Nothing came in, so the page that stays never left.
    if (!current.entering) clear(current)
  }

  const release = (current: Swipe, speed: number) => {
    const { direction, width, offset } = current
    const completes =
      Math.abs(speed) > FLING_PX_PER_MS
        ? Math.sign(speed) === -direction
        : -offset * direction > width / 2
    const to = completes ? -direction * width : 0
    const duration = reducedMotion()
      ? 0
      : Math.min(
          SETTLE_MS.max,
          Math.max(
            SETTLE_MS.min,
            (4 * Math.abs(to - offset)) / Math.max(Math.abs(speed), 0.01),
          ),
        )
    current.phase = completes ? 'completing' : 'returning'
    current.settle = { at: performance.now(), from: offset, to, duration }
    for (const surface of surfaces(current)) animate(current, surface)
    notify()
  }

  const attach = (container: HTMLElement) => {
    let touch: Touch | null = null
    let pointerId = 0

    const currentPage = () =>
      Array.from(container.children).find(
        (page): page is HTMLElement =>
          page instanceof HTMLElement &&
          page.dataset.slot === 'app-content' &&
          page.dataset.outletLeaving === undefined,
      )

    const begin = (direction: 1 | -1) => {
      const from = history.location.pathname
      const to = paths[paths.indexOf(from) + direction]
      const leaving = currentPage()
      if (!to || !leaving || history._getBlockers().length > 0) return false

      const { width } = container.getBoundingClientRect()
      // The finger takes a page that is still coming in from where it is.
      const start = parseFloat(getComputedStyle(leaving).translate) || 0
      const last = swipe
      if (last) {
        for (const animation of last.animations) animation.cancel()
        if (last.trailing) unmount(last.trailing.element, last.trailing.remove)
      }

      swipe = {
        phase: 'following',
        from,
        to,
        direction,
        width,
        start,
        offset: start,
        leaving,
        trailing: last
          ? {
              element: last.leaving,
              beside: -last.direction * width,
              remove: last.remove,
            }
          : undefined,
        animations: [],
      }
      place(swipe)
      notify()
      router.navigate({ to })
      return true
    }

    const move = (current: Swipe, by: number) => {
      const { direction, width, start } = current
      const ends = [
        -direction * width,
        direction * Math.max(0, start * direction),
      ]
      current.offset = Math.min(
        Math.max(...ends),
        Math.max(Math.min(...ends), start + by),
      )
      place(current)
    }

    const onStart = (event: TouchEvent) => {
      const first = event.changedTouches[0]
      if (touch || !first || event.touches.length > 1) return
      if (
        (swipe && !isSettling(swipe)) ||
        !paths.includes(history.location.pathname) ||
        first.clientX < EDGE_PX ||
        first.clientX > innerWidth - EDGE_PX
      ) {
        return
      }
      const { identifier: id, clientX: x, clientY: y, target } = first
      touch = { id, x, y, at: event.timeStamp, trail: [] }

      // The target gets the end of the touch even if it is unmounted by then.
      const stop = new AbortController()
      const { signal } = stop
      const end = (ended: Event) => {
        const { changedTouches } = ended as TouchEvent
        if (
          !Array.from(changedTouches).some(
            ({ identifier }) => identifier === id,
          )
        )
          return
        stop.abort()
        const { trail } = touch!
        touch = null
        if (swipe?.phase !== 'following') return

        const recent = trail.filter(
          ({ at }) => ended.timeStamp - at < SPEED_WINDOW_MS,
        )
        const [oldest, latest] = [recent[0], recent.at(-1)]
        const speed =
          oldest && latest && latest.at > oldest.at
            ? (latest.x - oldest.x) / (latest.at - oldest.at)
            : 0
        // What takes the touch away, such as the system, gives the swipe up.
        release(
          swipe,
          ended.type === 'touchcancel'
            ? swipe.direction * FLING_PX_PER_MS * 2
            : speed,
        )
      }
      target.addEventListener('touchend', end, { signal })
      target.addEventListener('touchcancel', end, { signal })
    }

    const onMove = (event: TouchEvent) => {
      const moved = Array.from(event.changedTouches).find(
        ({ identifier }) => identifier === touch?.id,
      )
      // A trail tells that the finger moves the pages.
      if (!touch || !moved || touch.y === Infinity) return

      const x = moved.clientX
      if (swipe?.phase !== 'following') {
        const dx = x - touch.x
        const dy = moved.clientY - touch.y
        if (Math.hypot(dx, dy) < 4) return

        const direction = dx < 0 ? 1 : -1
        const takes =
          !event.defaultPrevented &&
          event.cancelable &&
          event.touches.length === 1 &&
          Math.abs(dx) > Math.abs(dy) &&
          event.timeStamp - touch.at < LONG_PRESS_MS &&
          !movesSideways(event.target, container, direction) &&
          begin(direction)
        if (!takes) {
          touch.y = Infinity
          return
        }
        touch.x = x
        // As when the page scrolls, what the finger pressed lets go.
        event.target?.dispatchEvent(
          new PointerEvent('pointercancel', {
            bubbles: true,
            pointerId,
            pointerType: 'touch',
          }),
        )
      }
      event.preventDefault()
      touch.trail.push({ at: event.timeStamp, x })
      if (swipe) move(swipe, x - touch.x)
    }

    const onPress = (event: PointerEvent) => {
      if (event.isPrimary) pointerId = event.pointerId
    }

    container.addEventListener('pointerdown', onPress)
    container.addEventListener('touchstart', onStart, { passive: true })
    container.addEventListener('touchmove', onMove, { passive: false })
    const stopHistory = history.subscribe(({ location: { pathname } }) => {
      if (!swipe || pathname === swipe.to) return
      if (swipe.phase === 'returning' && pathname === swipe.from) return
      // A page opened from the one that settles does not cut it off.
      if (isSettling(swipe) && pathname !== swipe.from) return
      // Something else changed the page.
      finish(swipe)
    })

    return () => {
      container.removeEventListener('pointerdown', onPress)
      container.removeEventListener('touchstart', onStart)
      container.removeEventListener('touchmove', onMove)
      stopHistory()
      if (swipe) finish(swipe)
    }
  }

  return {
    paths,
    attach,
    held: () =>
      swipe && swipe.phase !== 'completing' ? swipe.from : undefined,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    transitionMode: () => {
      if (!swipe || isSettling(swipe)) return undefined
      return history.location.pathname === swipe.from ? 'none' : 'swipe'
    },

    enter: (page) => {
      if (!swipe || swipe.entering) return
      swipe.entering = page
      // The finger turned back to the page it had just left.
      if (swipe.trailing?.element === page) swipe.trailing = undefined
      place(swipe)
      if (swipe.settle) {
        const { direction, width } = swipe
        animate(swipe, { element: page, beside: direction * width })
      }
    },

    leave: (remove) => {
      if (swipe) swipe.remove = remove
      else remove()
    },

    restore: (page) => {
      page.style.visibility = ''
      if (swipe?.leaving !== page) return
      const { entering, phase } = swipe
      clear(swipe)
      // The page going away again stays hidden until it is unmounted.
      if (entering && phase === 'returning') {
        entering.style.visibility = 'hidden'
      }
    },
  }
}
