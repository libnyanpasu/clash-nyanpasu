import {
  AnimatePresence,
  motion,
  PresenceContext,
  usePresence,
  Variants,
} from 'motion/react'
import {
  Component,
  ComponentProps,
  createContext,
  use,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type RefCallback,
  type RefObject,
} from 'react'
import {
  ClashConnectionDetailsFreezeBoundary,
  ClashWSFreezeBoundary,
} from '@nyanpasu/query'
import {
  Outlet,
  RouterContextProvider,
  useMatch,
  useMatches,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { historyDirection } from './cross-navigation'
import {
  backgroundBehind,
  PageBackGestureContext,
  type PageTransitionMode,
} from './page-back-gesture'
import type { TabSwipe } from './tab-swipe'

type TransitionDirection = 1 | -1

type ExitBox = {
  top: number
  left: number
  width: number
  height: number
}

// Native cubic-bezier tuples compile directly to Core Animation's GPU
// compositor (`CAMediaTimingFunction`) on macOS WKWebView as well as Blink's
// compositor on Windows. Spring generators and JS easing functions emit
// piecewise `linear(...)` keyframes, which WebKit ticks on the main thread.
const slideMove = { duration: 0.26, ease: [0.2, 0, 0, 1] } as const

// A whole `transform` value (not `translateX`) lets Motion run the slide as a
// browser animation off the main thread; independent transforms are driven
// from the JS frame loop, which stalls while the incoming page mounts. The
// settled page drops the transform so it is not the containing block of
// `position: fixed` descendants.
const directionalSlideVariants = {
  forward: {
    initial: {
      transform: 'translateX(12%)',
      opacity: 0,
    },
    visible: {
      transform: 'translateX(0%)',
      opacity: 1,
      transitionEnd: { transform: 'none' },
    },
    hidden: {
      transform: 'translateX(-12%)',
      opacity: 0,
    },
  },
  backward: {
    initial: {
      transform: 'translateX(-12%)',
      opacity: 0,
    },
    visible: {
      transform: 'translateX(0%)',
      opacity: 1,
      transitionEnd: { transform: 'none' },
    },
    hidden: {
      transform: 'translateX(12%)',
      opacity: 0,
    },
  },
} satisfies Record<'forward' | 'backward', Variants>

const windowMove = { duration: 0.45, ease: [0.2, 0, 0, 1] } as const

// How Android opens and closes an activity (`activity_open_enter` and its
// siblings): both pages move 96px, and the upper one, which is opaque, fades.
const windowVariants = {
  forward: {
    initial: { transform: 'translateX(96px)', opacity: 0 },
    visible: {
      transform: 'translateX(0px)',
      opacity: 1,
      transition: {
        transform: windowMove,
        opacity: { delay: 0.05, duration: 0.083, ease: 'linear' },
      },
      transitionEnd: { transform: 'none' },
    },
    hidden: {
      transform: 'translateX(-96px)',
      // Out of sight as soon as it is covered: it is unmounted only after the
      // page above has let go of its background.
      opacity: 0,
      transition: {
        transform: windowMove,
        opacity: { delay: 0.133, duration: 0.05, ease: 'linear' },
      },
    },
  },
  backward: {
    initial: { transform: 'translateX(-96px)', opacity: 1 },
    visible: {
      transform: 'translateX(0px)',
      opacity: 1,
      transition: { transform: windowMove },
      transitionEnd: { transform: 'none' },
    },
    hidden: {
      transform: 'translateX(96px)',
      opacity: 0,
      transition: {
        transform: windowMove,
        opacity: { delay: 0.035, duration: 0.083, ease: 'linear' },
      },
    },
  },
} satisfies Record<'forward' | 'backward', Variants>

const tabMove = { duration: 0.3, ease: [0.2, 0, 0, 1] } as const

const tabRest = {
  transform: 'translateX(0%)',
  opacity: 1,
  transition: tabMove,
  transitionEnd: { transform: 'none' },
}

const tabAt = (side: 'left' | 'right') => ({
  transform: `translateX(${side === 'left' ? '-100%' : '100%'})`,
  opacity: 1,
  transition: tabMove,
})

// The pages of a tab bar lie side by side, as they do under a swipe.
const tabVariants = {
  forward: {
    initial: tabAt('right'),
    visible: tabRest,
    hidden: tabAt('left'),
  },
  backward: {
    initial: tabAt('left'),
    visible: tabRest,
    hidden: tabAt('right'),
  },
} satisfies Record<'forward' | 'backward', Variants>

const variantsByStyle = {
  slide: directionalSlideVariants,
  window: windowVariants,
  tabs: tabVariants,
}

/** Puts a page above the other one, and covers the gap it leaves at the left. */
const raisePage = (page: HTMLElement) => {
  const background = backgroundBehind(page)
  Object.assign(page.style, {
    zIndex: '1',
    backgroundColor: background,
    boxShadow: `-96px 0 0 ${background}`,
  })
}

const lowerPage = (page: HTMLElement) => {
  Object.assign(page.style, { zIndex: '', backgroundColor: '', boxShadow: '' })
}

function getDirectionalVariant({ direction, style }: PageTransition) {
  const variants = variantsByStyle[style]
  return direction === 1 ? variants.forward : variants.backward
}

type PageTransition = {
  direction: TransitionDirection
  mode: PageTransitionMode | 'swipe'
  /**
   * `window` in the mobile shell, whose pages change as Android's windows do,
   * and `tabs` between the tabs of its navbar.
   */
  style: keyof typeof variantsByStyle
}

/** A page a gesture moves is at rest for Motion, which leaves it alone. */
const restVariants = {
  initial: { transform: 'translateX(0%)', opacity: 1 },
  hidden: {},
} satisfies Variants

function getTransitionVariants(transition: PageTransition) {
  return transition.mode === 'slide'
    ? getDirectionalVariant(transition)
    : restVariants
}

function mergeRefs<T>(...refs: (Ref<T> | undefined)[]): RefCallback<T> {
  return (element) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    }
  }
}

const PageEnteredContext = createContext(true)

/**
 * Whether the routed page, and every page it is nested in, has finished
 * sliding in; true for a page shown without the slide. It turns true once
 * and stays so.
 *
 * A page that mounts a large subtree as it opens makes the slide start late
 * or stutter, however the subtree is split: committing it and laying it out
 * holds the main thread. Such a subtree mounts once the page has entered
 * instead.
 */
export function usePageEntered() {
  return use(PageEnteredContext)
}

export type AnimatedOutletProps = ComponentProps<typeof motion.div> & {
  /**
   * Wraps the routed page, for example in a provider of the parent layout's
   * context. A leaving page keeps the wrapper it had when it started leaving,
   * so a value given here does not change, nor re-render it, during the slide.
   */
  renderOutlet?: (outlet: ReactNode) => ReactNode
}

/**
 * Captures the leaving outlet's clean cached layout box before React mutates
 * the DOM (`getSnapshotBeforeUpdate`), so the outlet can pop itself out of
 * layout via inline styles in `useInsertionEffect` without Motion's `PopChild`
 * injecting `<style>` tags into `document.head` (which invalidates WebKit's
 * global stylesheet cascade on every route switch).
 */
class OutletExitSnapshot extends Component<{
  isPresent: boolean
  pageRef: RefObject<HTMLDivElement | null>
  snapshotRef: RefObject<ExitBox | null>
  children: ReactNode
}> {
  override getSnapshotBeforeUpdate(prevProps: { isPresent: boolean }) {
    if (prevProps.isPresent && !this.props.isPresent) {
      const el = this.props.pageRef.current
      if (el) {
        this.props.snapshotRef.current = {
          top: el.offsetTop,
          left: el.offsetLeft,
          width: el.offsetWidth,
          height: el.offsetHeight,
        }
      }
    }
    return null
  }

  override componentDidUpdate() {}

  override render() {
    return this.props.children
  }
}

export function AnimatedOutlet({
  ref,
  renderOutlet,
  onAnimationComplete,
  tabs,
  style: styleProp,
  ...props
}: AnimatedOutletProps & { tabs?: TabSwipe | null }) {
  const [isPresent, remove] = usePresence()
  const backGesture = use(PageBackGestureContext)
  const pageRef = useRef<HTMLDivElement>(null)
  const exitBoxRef = useRef<ExitBox | null>(null)
  const composedRef = useMemo(() => mergeRefs(ref, pageRef), [ref])
  // AnimatePresence gives a leaving child a new presence with each of its
  // renders. The page is told once that it leaves, or every AnimatePresence
  // and motion component in it renders again with each render of the layout
  // during the slide.
  const presence = use(PresenceContext)
  const pagePresence = useMemo(() => presence, [presence?.isPresent])
  const { mode, direction, style } =
    (presence?.custom as PageTransition | undefined) ?? {}

  // Runs before any entering page `useLayoutEffect` measures its container,
  // taking the leaving page out of flex flow without mutating `document.head`.
  useInsertionEffect(() => {
    const page = pageRef.current
    if (!page) return

    if (!isPresent) {
      const box = exitBoxRef.current
      page.inert = true
      if (box) {
        Object.assign(page.style, {
          position: 'absolute',
          top: `${box.top}px`,
          left: `${box.left}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
          margin: '0',
          pointerEvents: 'none',
        })
      }
    } else {
      page.inert = false
      if (exitBoxRef.current) {
        exitBoxRef.current = null
        Object.assign(page.style, {
          position: '',
          top: '',
          left: '',
          width: '',
          height: '',
          margin: '',
          pointerEvents: '',
        })
      }
    }
  }, [isPresent])

  // A page change is over once it is committed, so only the mode the page came
  // in, left or came back with matters.
  useLayoutEffect(() => {
    const page = pageRef.current
    if (!backGesture || !page) return
    if (!remove) tabs?.restore(page)

    const slides = mode === 'slide' && style === 'window'
    if (remove) {
      if (mode === 'follow') backGesture.leave(page, remove)
      else if (mode === 'swipe') tabs?.leave(remove)
      else if (slides && direction === -1) raisePage(page)
      else lowerPage(page)
    } else {
      if (mode !== 'follow') backGesture.restore(page)
      if (mode === 'none') return
      if (presence?.initial !== false) backGesture.enter(page)
      if (mode === 'swipe') tabs?.enter(page)
      if (slides && direction === 1 && presence?.initial !== false) {
        raisePage(page)
      }
    }
  }, [isPresent])

  // A gesture unmounts the page it moves; otherwise only Motion holds it.
  useEffect(() => {
    const held = mode === 'follow' || mode === 'swipe'
    if (!isPresent && (!backGesture || !held)) remove?.()
  }, [isPresent])

  // The page that the outlet shows with the layout does not slide in.
  const [slidIn, setSlidIn] = useState(
    presence?.initial === false || (mode ?? 'slide') !== 'slide',
  )
  const entered = usePageEntered() && slidIn

  const matches = useMatches()
  const prevMatches = useRef(matches)

  const router = useRouter()
  const prevState = useRef(router.state)

  // Frozen router for the exit animation, created once when isPresent becomes false
  const frozenRouterRef = useRef<typeof router | null>(null)

  let renderedRouter = router

  if (isPresent) {
    prevMatches.current = matches
    prevState.current = router.state
    frozenRouterRef.current = null
  } else {
    if (!frozenRouterRef.current) {
      // The leaving page's matches and the router state it last rendered.
      // The router sets the next location as it starts loading and commits
      // the matches after, so the location they were resolved for is the
      // page's.
      const frozenMatches = prevMatches.current
      const { resolvedLocation, location } = prevState.current
      const frozenState = {
        ...prevState.current,
        location: resolvedLocation ?? location,
        matches: frozenMatches,
      }

      // Helper: create a static frozen store for the exit animation.
      // useSelector (@tanstack/react-store) needs .get() and .subscribe(); a
      // no-op unsubscribe means the frozen store never triggers re-renders.
      // Use function syntax to avoid <T> being parsed as JSX in .tsx files.
      function frozenStore<T>(value: T) {
        return {
          state: value,
          get: () => value,
          subscribe: () => ({ unsubscribe: () => {} }),
        }
      }

      // Outlet and Match render the published snapshot. Hooks can also read
      // the stores keyed by route ID. Freeze both views of the leaving page.
      const byRoute = new Map<string, ReturnType<typeof frozenStore>>(
        frozenMatches.map((match) => [match.routeId, frozenStore(match)]),
      )
      const value = (store: unknown) => ({ value: store, configurable: true })
      const fakeStores = Object.create(router.stores, {
        ids: value(frozenStore(frozenMatches.map((match) => match.routeId))),
        matches: value(frozenStore(frozenMatches)),
        published: value(frozenStore(frozenMatches)),
        byRoute: value(byRoute),
        getMatchStore: value(
          (routeId: string) => byRoute.get(routeId) ?? frozenStore(undefined),
        ),
        status: value(frozenStore(frozenState.status)),
        location: value(frozenStore(frozenState.location)),
        resolvedLocation: value(frozenStore(frozenState.resolvedLocation)),
        __store: value(frozenStore(frozenState)),
      })

      // A router that delegates everything to the real one but its stores and state
      const fakeRouter = Object.create(router, {
        stores: value(fakeStores),
        state: { get: () => frozenState, configurable: true },
      })

      frozenRouterRef.current = fakeRouter
    }

    // force type safety
    renderedRouter = frozenRouterRef.current!
  }

  return (
    <OutletExitSnapshot
      isPresent={isPresent}
      pageRef={pageRef}
      snapshotRef={exitBoxRef}
    >
      <motion.div
        ref={composedRef}
        style={styleProp}
        onAnimationComplete={(definition) => {
          if (definition === 'visible') {
            setSlidIn(true)
            if (pageRef.current && isPresent) lowerPage(pageRef.current)
          }
          onAnimationComplete?.(definition)
        }}
        // Lets the layout tell a page that leaves or enters from one at rest.
        data-outlet-leaving={isPresent ? undefined : ''}
        data-outlet-entering={isPresent && !slidIn ? '' : undefined}
        {...props}
      >
        <RouterContextProvider router={renderedRouter}>
          <PresenceContext value={pagePresence}>
            <PageEnteredContext value={entered}>
              {/* The exiting page keeps the stream samples it had when it
                  started leaving, so live updates do not re-render it during
                  the slide. */}
              <ClashWSFreezeBoundary frozen={!isPresent}>
                <ClashConnectionDetailsFreezeBoundary frozen={!isPresent}>
                  {renderOutlet ? renderOutlet(<Outlet />) : <Outlet />}
                </ClashConnectionDetailsFreezeBoundary>
              </ClashWSFreezeBoundary>
            </PageEnteredContext>
          </PresenceContext>
        </RouterContextProvider>
      </motion.div>
    </OutletExitSnapshot>
  )
}

/**
 * Renders child routes with the shared, history-aware slide transition. In the
 * mobile shell the pages change as Android's own windows do instead: they open
 * and close with the system's animation, follow the back gesture, and are
 * scrolled to where they were when they are returned to.
 *
 * Layout contract: the animated page must fill the available content height,
 * including when the route contains little content. Give the parent a resolved
 * height or viewport-derived minimum height and a column flex layout; make this
 * outlet grow with `flex-1`. Preserve that height chain through any scroll-area
 * content wrappers. Clip the surrounding scroll surface so sliding pages cannot
 * overflow into adjacent navigation. Content must still be able to grow and
 * scroll; `h-full` alone is insufficient when an ancestor has an auto height.
 *
 * Fill exception: a layout may give a tool page the whole height with
 * `staticData: { layout: 'fill' }` (see `route-layout.ts`). The layout wrapper
 * outside this outlet flips with the route commit, but a leaving page is
 * rendered from its own frozen route and keeps the class names it had, and
 * `popLayout` pins its width and height, so it keeps its size for the whole
 * slide. One thing does not carry over: a scrolled page that leaves for a fill
 * page loses its scroll offset, because the clipped viewport is no longer a
 * scroll container, so it slides out from its top. The layout still has to
 * give a fill page a resolved height and make every region scroll internally.
 *
 * @example
 * ```tsx
 * <div className="flex min-h-full flex-col overflow-clip">
 *   <AnimatedOutletPreset className="flex flex-1 flex-col" />
 * </div>
 * ```
 */
export function AnimatedOutletPreset({
  tabs,
  ...props
}: AnimatedOutletProps & {
  /** The tabs among the pages, which lie side by side and can be swiped. */
  tabs?: TabSwipe | null
}) {
  const matches = useMatches()
  const match = useMatch({ strict: false })
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  // A jump that can be returned from opens a page, even if it is a tab's.
  const isJump = useRouterState({
    select: (state) => state.location.state.returnTo !== undefined,
  })
  const historyIndex = useRouterState({
    select: (state) => state.location.state.__TSR_index,
  })
  const nextMatchIndex = matches.findIndex((d) => d.id === match.id) + 1
  const nextMatch = matches[nextMatchIndex]

  const id = nextMatch ? nextMatch.id : ''
  const prevPathRef = useRef(pathname)
  const prevHistoryIndexRef = useRef(historyIndex)
  const directionRef = useRef<TransitionDirection>(1)
  const betweenTabsRef = useRef(false)
  const backGesture = use(PageBackGestureContext)
  const prevIdRef = useRef(id)
  const modeRef = useRef<PageTransition['mode']>('slide')

  if (prevPathRef.current !== pathname) {
    const prevPath = prevPathRef.current
    const nextPath = pathname

    const from = tabs?.paths.indexOf(prevPath) ?? -1
    const to = tabs?.paths.indexOf(nextPath) ?? -1
    betweenTabsRef.current = !isJump && from !== -1 && to !== -1

    if (betweenTabsRef.current) {
      directionRef.current = to < from ? -1 : 1
    } else if (
      historyDirection(prevHistoryIndexRef.current, historyIndex) === -1
    ) {
      // A step back through history slides back, whatever the paths are.
      directionRef.current = -1
    } else if (nextPath.startsWith(`${prevPath}/`)) {
      directionRef.current = 1
    } else if (prevPath.startsWith(`${nextPath}/`)) {
      directionRef.current = -1
    } else {
      // Non-ancestor navigation (including sibling routes) uses forward animation.
      directionRef.current = 1
    }

    prevPathRef.current = pathname
  }

  prevHistoryIndexRef.current = historyIndex

  if (prevIdRef.current !== id) {
    modeRef.current =
      tabs?.transitionMode() ?? backGesture?.transitionMode() ?? 'slide'
    prevIdRef.current = id
  }

  const transition: PageTransition = {
    direction: directionRef.current,
    mode: modeRef.current,
    style: betweenTabsRef.current ? 'tabs' : backGesture ? 'window' : 'slide',
  }

  return (
    <AnimatePresence initial={false} custom={transition}>
      <AnimatedOutlet
        key={id}
        tabs={tabs}
        custom={transition}
        initial="initial"
        animate="visible"
        exit="hidden"
        variants={{
          initial: (custom: PageTransition) =>
            getTransitionVariants(custom).initial,
          visible: getDirectionalVariant(transition).visible,
          hidden: (custom: PageTransition) =>
            getTransitionVariants(custom).hidden,
        }}
        transition={slideMove}
        {...props}
      />
    </AnimatePresence>
  )
}
