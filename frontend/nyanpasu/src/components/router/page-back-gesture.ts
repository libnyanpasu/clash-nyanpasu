import { MotionGlobalConfig } from 'motion/react'
import { createContext } from 'react'
import type { ShellBackProgress } from '@nyanpasu/platform'
import type { AnyRouter, RouterHistory } from '@tanstack/react-router'
import {
  completeFrames,
  followed,
  followPose,
  scrimOpacity,
  type Pose,
} from './page-back-motion'

/**
 * How a page change shows: `slide` by itself, `follow` the back gesture's
 * finger, or `none` because a given up gesture has already put it in place.
 */
export type PageTransitionMode = 'slide' | 'follow' | 'none'

/**
 * Shows the previous page under the current one while the back gesture is in
 * progress. The history steps back as the gesture starts, so the previous page
 * is the real one, and steps forward again if the gesture is given up; the
 * outlet keeps the leaving page mounted until then.
 */
export interface PageBackGesture {
  /** Follows the router's history; the returned function stops. */
  attach: () => () => void
  /** Whether the previous history entry is another page that can show already. */
  canPreview: () => boolean
  start: (gesture: ShellBackProgress) => void
  progress: (gesture: ShellBackProgress) => void
  cancel: () => void
  /** Completes the step back; false if no preview was started. */
  commit: () => boolean
  /** Whether the history is a step back that may still be undone. */
  isPending: () => boolean
  transitionMode: () => PageTransitionMode
  /**
   * Called by the outlet for the page that comes in, before it paints. A page
   * returned to is scrolled to where it was left.
   */
  enter: (page: HTMLElement) => void
  /**
   * Called by the outlet for the page that leaves, before it paints. `remove`
   * unmounts it.
   */
  leave: (page: HTMLElement, remove: () => void) => void
  /** Called by the outlet when a page that left is back, before it paints. */
  restore: (page: HTMLElement) => void
  /** Steps back past every entry of the current page; false if there is none. */
  leavePage: () => boolean
  /** Steps back to the latest entry at a path; false if there is none. */
  returnTo: (path: string) => boolean
}

/** Null where no shell reports the back gesture's progress. */
export const PageBackGestureContext = createContext<PageBackGesture | null>(
  null,
)

/** A step of history the finger is over, from the gesture to its end. */
type Preview = {
  phase: 'following' | 'restoring' | 'completing'
  /** Where the history was when the gesture started. */
  index: number
  gesture: ShellBackProgress
  startY: number
  /** How far the pages were lately, for the speed the finger leaves with. */
  trail: { at: number; followed: number }[]
  scrolls: Scrolls
  titles: FrozenTitle[]
  navbar?: FrozenNavbar
  entering?: HTMLElement
  /** The step back has loaded. */
  resolved?: boolean
  stage?: Stage
}

type Scrolls = Map<Element, number>

type FrozenTitle = {
  element: HTMLElement
  top: number
  parts: { element: HTMLElement; property: string; value: string }[]
}

type FrozenNavbar = {
  element: HTMLElement
  /** Its look as the gesture started; absent if it was out of sight. */
  copy?: { element: HTMLElement; rect: DOMRect }
}

type Rect = Pick<DOMRect, 'top' | 'left' | 'width' | 'height'>

/** An element the gesture moves. */
type Surface = {
  element: HTMLElement
  /** From where the layout puts it to where it rests. */
  base: { x: number; y: number }
}

/** What the finger moves once both pages are there. */
type Stage = {
  page: HTMLElement
  remove: () => void
  window: Rect
  leaving: Surface[]
  entering: Surface
  scrim: HTMLElement
  shownAt: number
  /** Puts everything back but the leaving page. */
  clear: () => void
  /** Takes back what `leave` did to the page. */
  release: () => void
}

const SPEED_WINDOW_MS = 100

// The previous page takes a moment to come in, and the finger is on its way by
// then: the pages catch up with it instead of jumping there.
const CATCH_UP_MS = 120

const NAVBAR_SELECTOR = '[data-slot="app-navbar-mobile"]'

const surfaceStyles = [
  'translate',
  'scale',
  'transformOrigin',
  'clipPath',
  'willChange',
] as const

const clearStyles = (
  element: HTMLElement,
  properties: readonly (keyof CSSStyleDeclaration)[],
) => {
  for (const property of properties) {
    element.style[property as 'translate'] = ''
  }
}

const translateOf = ({ base }: Surface, pose: Pose) =>
  `${base.x + pose.x}px ${base.y + pose.y}px`

const pose = (surface: Surface, at: Pose) => {
  surface.element.style.translate = translateOf(surface, at)
  surface.element.style.scale = String(at.scale)
}

/**
 * Prepares an element that rests at `rect` to move as a part of the window,
 * with the window's corners.
 */
const createSurface = (
  element: HTMLElement,
  rect: Rect,
  window: Rect,
  cornerRadius: number,
  base = { x: 0, y: 0 },
): Surface => {
  const top = window.top - rect.top
  const left = window.left - rect.left
  const right = rect.width - left - window.width
  const bottom = rect.height - top - window.height
  Object.assign(element.style, {
    transformOrigin: `${left + window.width / 2}px ${top + window.height / 2}px`,
    clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${cornerRadius}px)`,
    willChange: 'translate, scale, opacity',
  })
  return { element, base }
}

/** Shows an element above everything, whatever clips or stacks it. */
const showOnTop = (element: HTMLElement) => {
  element.popover = 'manual'
  element.showPopover()
}

const visibleRect = (element: HTMLElement): Rect => {
  let { top, right, bottom, left } = element.getBoundingClientRect()
  let parent = element.parentElement
  while (parent) {
    if (getComputedStyle(parent).overflowY !== 'visible') {
      const clip = parent.getBoundingClientRect()
      top = Math.max(top, clip.top)
      right = Math.min(right, clip.right)
      bottom = Math.min(bottom, clip.bottom)
      left = Math.max(left, clip.left)
    }
    parent = parent.parentElement
  }
  return { top, left, width: right - left, height: bottom - top }
}

const toPixels = ({ top, left, width, height }: Rect) => ({
  top: `${top}px`,
  left: `${left}px`,
  width: `${width}px`,
  height: `${height}px`,
})

/** Puts a page that is still sliding in or out where it will rest. */
const settle = (page: HTMLElement) => {
  for (const animation of page.getAnimations()) animation.finish()
  // Motion leaves the value it stopped at.
  Object.assign(page.style, { transform: 'none', opacity: '1' })
}

const viewportsIn = (root: ParentNode) =>
  Array.from(root.querySelectorAll('[data-slot="scroll-area-viewport"]'))

const readScrolls = (): Scrolls =>
  new Map(
    viewportsIn(document).map((viewport) => [viewport, viewport.scrollTop]),
  )

// A page that comes back has new elements, so its viewports are told apart by
// the slot of their scroll area.
const scrollKey = (viewport: Element) =>
  viewport.parentElement?.dataset.slot ?? ''

/** The colour behind an element, which the pages themselves do not paint. */
export const backgroundBehind = (element: HTMLElement) => {
  let parent = element.parentElement
  while (parent) {
    const { backgroundColor } = getComputedStyle(parent)
    if (backgroundColor !== 'rgba(0, 0, 0, 0)') return backgroundColor
    parent = parent.parentElement
  }
  return 'Canvas'
}

/** What a collapsing page title shows, which follows the layout's scrolling. */
const freezeTitles = (): FrozenTitle[] =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[data-slot="page-title"]'),
    (element) => ({
      element,
      top: element.getBoundingClientRect().top,
      parts: (
        [
          ['page-title-heading', 'transform'],
          ['page-title-backdrop', 'opacity'],
        ] as const
      ).flatMap(([slot, property]) => {
        const part = element.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
        return part
          ? [
              {
                element: part,
                property,
                value: getComputedStyle(part).getPropertyValue(property),
              },
            ]
          : []
      }),
    }),
  )

/**
 * The navbar belongs to the window, so the previous page's is there at once
 * and the leaving page takes a copy of its own along.
 */
const freezeNavbar = (): FrozenNavbar | undefined => {
  const element = document.querySelector<HTMLElement>(NAVBAR_SELECTOR)
  if (!element) return undefined

  element.style.transition = 'none'
  if (element.dataset.hidden !== undefined) return { element }

  const copy = element.cloneNode(true) as HTMLElement
  delete copy.dataset.slot
  copy.inert = true
  return {
    element,
    copy: { element: copy, rect: element.getBoundingClientRect() },
  }
}

const releaseNavbar = ({ element }: FrozenNavbar) => {
  // Reading the layout settles what it shows now, before it may slide again.
  element.getBoundingClientRect()
  element.style.transition = ''
}

export function createPageBackGesture({
  router,
  onSettled,
}: {
  router: AnyRouter
  /** Called when a preview has ended, however it ended. */
  onSettled: () => void
}): PageBackGesture {
  const history: RouterHistory = router.history

  // The browser does not tell what its earlier entries are.
  const entries = new Map<
    number,
    { path: string; scrolls?: Map<string, number> }
  >()

  const indexOf = () => history.location.state.__TSR_index

  let preview: Preview | null = null

  // A gesture that started while the last one was still coming to its end.
  let queued: { gesture: ShellBackProgress; committed: boolean } | null = null

  const hasPrevious = () => {
    const previous = entries.get(indexOf() - 1)
    return (
      previous !== undefined &&
      previous.path !== history.location.pathname &&
      history._getBlockers().length === 0
    )
  }

  const resumeMotion = () =>
    // Motion starts what the last change of page set off with the next frame.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!preview || preview.phase === 'completing') {
          MotionGlobalConfig.skipAnimations = false
        }
      }),
    )

  const end = () => {
    if (preview?.navbar) releaseNavbar(preview.navbar)
    preview = null
    resumeMotion()

    const next = queued
    queued = null
    if (next && hasPrevious()) {
      begin(next.gesture)
      if (next.committed) commit()
      return
    }
    if (next?.committed) history.back()
    onSettled()
  }

  /** How far the pages are, which trails the finger until they caught up. */
  const followedBy = ({ gesture, stage }: Preview) => {
    const caughtUp = stage
      ? Math.min(1, (performance.now() - stage.shownAt) / CATCH_UP_MS)
      : 0
    return followed(gesture.progress) * (1 - (1 - caughtUp) ** 2)
  }

  const posesOf = (
    { gesture, startY }: Preview,
    { window }: Stage,
    amount: number,
  ) =>
    followPose(
      { ...window, cornerRadius: gesture.cornerRadius },
      {
        followed: amount,
        edge: gesture.edge,
        movedY: gesture.touchY - startY,
      },
    )

  const follow = (current: Preview) => {
    const { stage } = current
    if (!stage) return

    const poses = posesOf(current, stage, followedBy(current))
    for (const surface of stage.leaving) pose(surface, poses.leaving)
    pose(stage.entering, poses.entering)
  }

  const record = (current: Preview) => {
    const at = performance.now()
    current.trail = [
      ...current.trail.filter((point) => at - point.at < SPEED_WINDOW_MS),
      { at, followed: followed(current.gesture.progress) },
    ]
  }

  const speedOf = ({ trail }: Preview) => {
    const first = trail[0]
    const last = trail.at(-1)
    if (!first || !last || first.at === last.at) return 0
    return ((last.followed - first.followed) / (last.at - first.at)) * 1000
  }

  const complete = (current: Preview) => {
    current.phase = 'completing'
    const { stage } = current
    if (!stage) {
      // A previous page that is still loading completes as it comes in.
      if (current.resolved) end()
      return
    }

    // Both pages show what they rest at now, so what comes next may move while
    // they still do.
    if (current.navbar) releaseNavbar(current.navbar)
    current.navbar = undefined
    resumeMotion()

    const amount = followedBy(current)
    const { duration, frames } = completeFrames({
      width: stage.window.width,
      from: posesOf(current, stage, amount),
      scrim: Number(stage.scrim.style.opacity),
      followed: amount,
      speed: speedOf(current),
    })
    const timing = { duration, fill: 'forwards' } as const
    const move = (surface: Surface, at: 'leaving' | 'entering') => ({
      translate: frames.map((frame) => translateOf(surface, frame[at])),
      scale: frames.map((frame) => String(frame[at].scale)),
    })
    const animations = [
      ...stage.leaving.map((surface) =>
        surface.element.animate(
          {
            ...move(surface, 'leaving'),
            opacity: frames.map(({ leavingOpacity }) => leavingOpacity),
          },
          timing,
        ),
      ),
      stage.entering.element.animate(move(stage.entering, 'entering'), timing),
      stage.scrim.animate(
        { opacity: frames.map((frame) => frame.scrimOpacity) },
        timing,
      ),
    ]
    const clear = stage.clear
    stage.clear = () => {
      clear()
      for (const animation of animations) {
        // The leaving page keeps its last frame until it is unmounted.
        const { target } = animation.effect as KeyframeEffect
        if (target !== stage.page) animation.cancel()
      }
    }
    const release = stage.release
    stage.release = () => {
      release()
      for (const animation of animations) animation.cancel()
    }

    Promise.allSettled(animations.map(({ finished }) => finished)).then(() => {
      if (preview === current) finishNow(current)
    })
  }

  const isCompleting = ({ phase, stage }: Preview) =>
    phase === 'completing' && stage !== undefined

  const unmount = (stage: Stage) => {
    stage.page.style.visibility = 'hidden'
    stage.remove()
    stage.remove = () => {}
  }

  /** Ends a completing preview, whose steps in history are all made. */
  const finishNow = ({ stage }: Preview) => {
    stage?.clear()
    if (stage) unmount(stage)
    end()
  }

  const attach = () => {
    entries.set(indexOf(), { path: history.location.pathname })

    const stopHistory = history.subscribe(({ location, action }) => {
      const index = location.state.__TSR_index
      if (action.type === 'PUSH') {
        for (const key of entries.keys()) if (key > index) entries.delete(key)
        // The entry the gesture could return to is gone. A step that is
        // completing has left it already, and plays on, but without the page
        // it left: opened again, that one comes in anew.
        if (preview?.stage && isCompleting(preview)) {
          unmount(preview.stage)
        } else if (preview) {
          finishNow(preview)
        }
        const left = entries.get(index - 1)
        if (left) {
          left.scrolls = new Map(
            viewportsIn(document).map((viewport) => [
              scrollKey(viewport),
              viewport.scrollTop,
            ]),
          )
        }
      }
      const known = action.type === 'PUSH' ? undefined : entries.get(index)
      entries.set(index, { ...known, path: location.pathname })
      if (preview?.phase === 'restoring' && index === preview.index - 1) {
        history.forward()
      }
    })
    const stopRouter = router.subscribe('onResolved', () => {
      const current = preview
      // A gesture given up before the previous page came in restores nothing.
      if (current?.phase === 'restoring' && current.index === indexOf()) end()
      setTimeout(() => {
        if (!current || preview !== current || current.stage) return
        // No other page came in, so completing moves nothing.
        current.resolved = true
        if (current.phase === 'completing') end()
      })
    })

    return () => {
      stopHistory()
      stopRouter()
    }
  }

  const hold = (
    current: Preview | null,
    page: HTMLElement,
    remove: () => void,
  ) => {
    if (!current?.entering || preview !== current || current.stage) {
      remove()
      return
    }

    settle(page)
    settle(current.entering)

    // The previous page scrolls a shared viewport to its own position.
    let scrolledBy = 0
    for (const [viewport, scrollTop] of current.scrolls) {
      if (viewport.contains(page)) {
        scrolledBy += viewport.scrollTop - scrollTop
      }
    }
    page.style.translate = `0px ${scrolledBy}px`
    const { top, left, width, height } = page.getBoundingClientRect()
    const rest = { top, left, width, height }
    const visible = visibleRect(page)
    // A page that fills the window takes the window's own parts along; one
    // beside a sidebar only changes places with the previous page. The window
    // that has the navbar at its bottom has nothing beside the page, which may
    // end above the system's bar.
    const fillsWindow =
      visible.width >= innerWidth - 1 &&
      (visible.height >= innerHeight - 1 || current.navbar !== undefined)
    const window = fillsWindow
      ? { top: 0, left: 0, width: innerWidth, height: innerHeight }
      : visible
    const { cornerRadius } = current.gesture

    const scrim = document.createElement('div')
    const { documentElement } = document
    Object.assign(scrim.style, {
      position: 'fixed',
      ...toPixels(window),
      margin: '0',
      border: '0',
      background: 'black',
      opacity: scrimOpacity(
        documentElement.classList.contains('dark') ? 'dark' : 'light',
      ),
      pointerEvents: 'none',
    })
    document.body.append(scrim)
    showOnTop(scrim)

    const background = backgroundBehind(page)
    const style = {
      backgroundColor: background,
      // Reaches the edges of the window where the page does not.
      boxShadow: `0 0 0 ${window.height}px ${background}`,
      // What a popover would otherwise change.
      color: getComputedStyle(page).color,
      overflow: getComputedStyle(page).overflow,
      pointerEvents: 'none',
    }
    Object.assign(page.style, style, { translate: '0px 0px' })
    showOnTop(page)
    const shown = page.getBoundingClientRect()
    const leaving = [
      createSurface(page, rest, window, cornerRadius, {
        x: left - shown.left,
        y: top - shown.top,
      }),
    ]
    pose(leaving[0]!, { x: 0, y: 0, scale: 1 })

    // They compose above the title's own scroll-driven animations.
    const held: Animation[] = []
    const titles = current.titles.filter(({ element }) =>
      page.contains(element),
    )
    for (const { element, top, parts } of titles) {
      const moved = top - element.getBoundingClientRect().top
      if (moved) element.style.translate = `0px ${moved}px`
      for (const { element: part, property, value } of parts) {
        const animation = part.animate(
          [{ [property]: value }, { [property]: value }],
          { duration: 1, fill: 'both' },
        )
        animation.pause()
        held.push(animation)
      }
    }

    const behind =
      (fillsWindow && page.closest<HTMLElement>('[data-slot="app-root"]')) ||
      current.entering
    const entering = createSurface(
      behind,
      behind.getBoundingClientRect(),
      window,
      cornerRadius,
    )

    const copy = fillsWindow ? current.navbar?.copy : undefined
    if (copy) {
      Object.assign(copy.element.style, {
        position: 'fixed',
        ...toPixels(copy.rect),
        maxWidth: 'none',
        margin: '0',
        overflow: 'visible',
        pointerEvents: 'none',
      })
      document.body.append(copy.element)
      showOnTop(copy.element)
      const surface = createSurface(
        copy.element,
        copy.rect,
        window,
        cornerRadius,
      )
      // Its shadow reaches out of its box, and the window's corners do not cut it.
      copy.element.style.clipPath = ''
      leaving.push(surface)
    }

    current.stage = {
      page,
      remove,
      window,
      leaving,
      entering,
      scrim,
      shownAt: performance.now(),
      clear: () => {
        scrim.remove()
        copy?.element.remove()
        clearStyles(behind, surfaceStyles)
      },
      release: () => {
        for (const animation of held) animation.cancel()
        for (const { element } of titles) element.style.translate = ''
        page.popover = null
        clearStyles(page, [
          ...surfaceStyles,
          ...(Object.keys(style) as (keyof typeof style)[]),
        ])
      },
    }
    if (current.phase === 'completing') complete(current)
    else catchUp(current, current.stage)
  }

  const catchUp = (current: Preview, stage: Stage) => {
    if (preview !== current || current.phase !== 'following') return
    follow(current)
    if (performance.now() - stage.shownAt < CATCH_UP_MS) {
      requestAnimationFrame(() => catchUp(current, stage))
    }
  }

  const begin = (gesture: ShellBackProgress) => {
    preview = {
      phase: 'following',
      index: indexOf(),
      gesture,
      startY: gesture.touchY,
      trail: [],
      scrolls: readScrolls(),
      titles: freezeTitles(),
      navbar: freezeNavbar(),
    }
    record(preview)
    // Behind the finger the previous page is as it was left, and so is the
    // current one if it stays: nothing slides or fades in.
    MotionGlobalConfig.skipAnimations = true
    history.back()
  }

  const commit = () => {
    if (queued) {
      queued.committed = true
      return true
    }
    if (preview?.phase !== 'following') return false
    complete(preview)
    return true
  }

  return {
    attach,

    canPreview: () =>
      queued === null &&
      (preview?.phase === 'restoring' ||
        ((!preview || isCompleting(preview)) && hasPrevious())),

    start: (gesture) => {
      // As in Android, the step that comes to its end is not cut short.
      if (preview) queued = { gesture, committed: false }
      else begin(gesture)
    },

    progress: (gesture) => {
      if (queued) {
        queued.gesture = gesture
        return
      }
      if (preview?.phase !== 'following') return
      preview.gesture = { ...gesture, edge: preview.gesture.edge }
      record(preview)
      follow(preview)
    },

    // Android has moved the progress back to 0 by now.
    cancel: () => {
      if (queued) {
        queued = null
        return
      }
      if (preview?.phase !== 'following') return
      preview.phase = 'restoring'
      // The browser drops both steps if the one back has not been made yet.
      if (indexOf() !== preview.index) history.forward()
    },

    commit,

    isPending: () =>
      queued !== null || (preview !== null && preview.phase !== 'completing'),

    transitionMode: () => {
      if (!preview || isCompleting(preview)) {
        return 'slide'
      }
      return indexOf() === preview.index ? 'none' : 'follow'
    },

    enter: (page) => {
      page.style.visibility = ''
      const current = preview
      const follows = current !== null && !current.entering
      const scrolls = entries.get(indexOf())?.scrolls
      for (const viewport of viewportsIn(document)) {
        const scrollTop = scrolls?.get(scrollKey(viewport))
        // A viewport both pages share would take a sliding page along.
        if (
          scrollTop !== undefined &&
          (page.contains(viewport) || (follows && viewport.contains(page)))
        ) {
          viewport.scrollTop = scrollTop
        }
      }
      if (follows) current.entering = page
    },

    leave: (page, remove) => {
      // `popLayout` measures the page, and AnimatePresence learns that it
      // leaves, after this; a microtask later still comes before the paint.
      const current = preview
      queueMicrotask(() => hold(current, page, remove))
    },

    restore: (page) => {
      // It may have been on its way out.
      page.style.visibility = ''
      const current = preview
      if (current?.stage?.page !== page) return

      current.stage.clear()
      current.stage.release()
      if (current.phase === 'restoring') {
        for (const [viewport, scrollTop] of current.scrolls) {
          viewport.scrollTop = scrollTop
        }
        // The page going away again stays hidden until it is unmounted.
        if (current.entering) current.entering.style.visibility = 'hidden'
      }
      end()
    },

    leavePage: () => {
      const { pathname } = history.location
      const index = indexOf()
      let target = index - 1
      while (entries.get(target)?.path === pathname) target -= 1
      if (!entries.has(target)) return false
      history.go(target - index)
      return true
    },

    returnTo: (path) => {
      const index = indexOf()
      let target = index - 1
      while (target >= 0 && entries.get(target)?.path !== path) target -= 1
      if (target < 0) return false
      history.go(target - index)
      return true
    },
  }
}
