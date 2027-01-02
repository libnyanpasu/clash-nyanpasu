import { useReducedMotion } from 'motion/react'
import { ScrollArea as ScrollAreaPrimitive } from 'radix-ui'
import * as React from 'react'
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cn } from '@nyanpasu/utils'

export type ScrollAreaFade = 'none' | 'top' | 'bottom' | 'vertical'

export interface ScrollAreaFadeProps {
  /** Soft CSS `mask-image` edge fade applied directly on the viewport. */
  fade?: ScrollAreaFade
  /** Length in pixels of the soft edge fade gradient. Defaults to `32`. */
  fadeSize?: number
  /** Transparent clearance in pixels above the top fade (e.g. pinned header pill). */
  fadeTopOffset?: number
  /** Transparent clearance in pixels below the bottom fade (e.g. floating shelf/dock). */
  fadeBottomOffset?: number
  /** Hide visual scrollbars when floating chrome already conveys scroll position. */
  hideScrollbar?: boolean
  /** Optional ref forwarded to the underlying scrollable viewport element. */
  viewportRef?: React.Ref<HTMLDivElement>
  /** Extra classes forwarded to the underlying scrollable viewport element. */
  viewportClassName?: string
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (!ref) return
  if (typeof ref === 'function') {
    ref(value)
  } else {
    ;(ref as React.MutableRefObject<T | null>).current = value
  }
}

type ViewportElementListener = (element: HTMLDivElement | null) => void

interface ViewportElementStore {
  get: () => HTMLDivElement | null
  set: (element: HTMLDivElement | null) => void
  subscribe: (listener: ViewportElementListener) => () => void
}

function createViewportElementStore(): ViewportElementStore {
  let current: HTMLDivElement | null = null
  const listeners = new Set<ViewportElementListener>()

  return {
    get: () => current,
    set: (element) => {
      if (current === element) return
      current = element
      for (const listener of listeners) {
        listener(element)
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      if (current !== null) {
        listener(current)
      }
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

function buildScrollFadeGradient({
  fade,
  topSpan,
  bottomSpan,
  fadeTopOffset,
  fadeBottomOffset,
  reducedMotion,
}: {
  fade: ScrollAreaFade
  topSpan: number
  bottomSpan: number
  fadeTopOffset: number
  fadeBottomOffset: number
  reducedMotion: boolean
}): string {
  const wantsTop = fade === 'top' || fade === 'vertical'
  const wantsBottom = fade === 'bottom' || fade === 'vertical'
  const stops: string[] = []

  if (wantsTop && (fadeTopOffset > 0 || topSpan > 0)) {
    if (reducedMotion) {
      const cut = fadeTopOffset > 0 ? fadeTopOffset + topSpan : 0
      stops.push(`transparent ${cut}px`, `black ${cut}px`)
    } else {
      const t0 = fadeTopOffset
      const t1 = Math.round(t0 + topSpan * 0.4)
      const t2 = Math.round(t0 + topSpan * 0.75)
      const t3 = t0 + topSpan
      if (t0 > 0) {
        stops.push('transparent 0px', `transparent ${t0}px`)
      } else {
        stops.push('transparent 0px')
      }
      stops.push(
        `rgb(0 0 0 / 0.28) ${t1}px`,
        `rgb(0 0 0 / 0.72) ${t2}px`,
        `black ${t3}px`,
      )
    }
  } else {
    stops.push('black 0px')
  }

  if (wantsBottom && (fadeBottomOffset > 0 || bottomSpan > 0)) {
    if (reducedMotion) {
      const cut = fadeBottomOffset > 0 ? fadeBottomOffset + bottomSpan : 0
      stops.push(
        `black calc(100% - ${cut}px)`,
        `transparent calc(100% - ${cut}px)`,
      )
    } else {
      const b0 = fadeBottomOffset
      const b1 = Math.round(b0 + bottomSpan * 0.4)
      const b2 = Math.round(b0 + bottomSpan * 0.75)
      const b3 = b0 + bottomSpan
      stops.push(
        `black calc(100% - ${b3}px)`,
        `rgb(0 0 0 / 0.72) calc(100% - ${b2}px)`,
        `rgb(0 0 0 / 0.28) calc(100% - ${b1}px)`,
        `transparent calc(100% - ${b0}px)`,
      )
      if (b0 > 0) {
        stops.push('transparent 100%')
      }
    }
  } else {
    stops.push('black 100%')
  }

  return `linear-gradient(to bottom, ${stops.join(', ')})`
}

/**
 * Updates the viewport's CSS `mask-image` directly in `rAF` without triggering
 * React re-renders. Offset-free fades widen 1:1 with `scrollTop` so edges
 * never pop in abruptly at 1px; offset fades stay active for pinned chrome.
 */
function useScrollFadeMask(
  viewportRef: React.RefObject<HTMLDivElement | null>,
  {
    fade,
    fadeSize,
    fadeTopOffset,
    fadeBottomOffset,
    reducedMotion,
  }: {
    fade: ScrollAreaFade
    fadeSize: number
    fadeTopOffset: number
    fadeBottomOffset: number
    reducedMotion: boolean
  },
) {
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    if (fade === 'none') {
      viewport.style.removeProperty('mask-image')
      viewport.style.removeProperty('-webkit-mask-image')
      return
    }

    const apply = () => {
      const maxScroll = Math.max(
        0,
        viewport.scrollHeight - viewport.clientHeight,
      )
      const topSpan =
        fadeTopOffset > 0
          ? fadeSize
          : Math.min(fadeSize, Math.max(0, viewport.scrollTop))
      const bottomSpan =
        fadeBottomOffset > 0
          ? fadeSize
          : Math.min(fadeSize, Math.max(0, maxScroll - viewport.scrollTop))

      const needsMask =
        fadeTopOffset > 0 ||
        fadeBottomOffset > 0 ||
        (fade !== 'bottom' && topSpan > 0) ||
        (fade !== 'top' && bottomSpan > 0)

      if (!needsMask) {
        viewport.style.removeProperty('mask-image')
        viewport.style.removeProperty('-webkit-mask-image')
        return
      }

      const gradient = buildScrollFadeGradient({
        fade,
        topSpan,
        bottomSpan,
        fadeTopOffset,
        fadeBottomOffset,
        reducedMotion,
      })
      viewport.style.setProperty('mask-image', gradient)
      viewport.style.setProperty('-webkit-mask-image', gradient)
    }

    let rafId = 0
    const schedule = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        apply()
      })
    }

    viewport.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(viewport)
    const content = viewport.firstElementChild
    if (content) observer.observe(content)

    return () => {
      cancelAnimationFrame(rafId)
      viewport.removeEventListener('scroll', schedule)
      observer.disconnect()
    }
  }, [
    viewportRef,
    fade,
    fadeSize,
    fadeTopOffset,
    fadeBottomOffset,
    reducedMotion,
  ])
}

interface ScrollAreaContextValue {
  isScrolling: boolean
  isTop: boolean
  isBottom: boolean
  scrollDirection: 'up' | 'down' | 'left' | 'right' | 'none'
  // Scrolled far enough that a page header's title has left the view.
  isPastHeader: boolean
}

interface ScrollAreaViewportContextValue {
  viewportRef: React.RefObject<HTMLDivElement | null>
}

// Scroll state holds only flags, so it changes a few times per scroll gesture,
// while the viewport ref never changes. Separate contexts keep consumers that
// only need the ref (virtual lists) from re-rendering at all.
const ScrollAreaContext = createContext<ScrollAreaContextValue | null>(null)

const ScrollAreaViewportContext =
  createContext<ScrollAreaViewportContextValue | null>(null)

// Store for consumers that must re-render once the viewport DOM node is
// attached, without re-rendering ScrollArea itself or unsubscribed children.
const ScrollAreaViewportElementContext =
  createContext<ViewportElementStore | null>(null)

export function useScrollArea() {
  const context = useContext(ScrollAreaContext)

  if (!context) {
    throw new Error('useScrollArea must be used within a ScrollArea component')
  }

  return context
}

export function useScrollAreaViewport() {
  const context = useContext(ScrollAreaViewportContext)

  if (!context) {
    throw new Error(
      'useScrollAreaViewport must be used within a ScrollArea component',
    )
  }

  return context
}

/**
 * The viewport element, for a virtual list's `getScrollElement`. A child's
 * layout effects run before React attaches the viewport ref, so a virtualizer
 * reading `viewportRef` on mount sees `null` and never observes the viewport
 * unless something else re-renders it. This value re-renders its consumers
 * once, when the viewport is attached.
 */
export function useScrollAreaViewportElement() {
  const store = useContext(ScrollAreaViewportElementContext)

  if (!store) {
    throw new Error(
      'useScrollAreaViewportElement must be used within a ScrollArea component',
    )
  }

  const [element, setElement] = useState(store.get)

  useLayoutEffect(() => store.subscribe(setElement), [store])

  return element
}

// Provides the viewport to both contexts. Neither ScrollArea nor unsubscribed
// consumers re-render when the viewport ref attaches.
function useViewportProvider(externalRef?: React.Ref<HTMLDivElement>) {
  const viewportRef = useRef<HTMLDivElement>(null)

  const [viewportElementStore] = useState(createViewportElementStore)

  const viewport = useMemo(() => ({ viewportRef }), [])

  const attachViewport = useCallback(
    (element: HTMLDivElement | null) => {
      viewportRef.current = element
      viewportElementStore.set(element)
      assignRef(externalRef, element)
    },
    [externalRef, viewportElementStore],
  )

  return { viewport, viewportRef, viewportElementStore, attachViewport }
}

function useScrollTracking(threshold = 50) {
  const [isScrolling, setIsScrolling] = useState(false)
  const [isTop, setIsTop] = useState(true)
  const [isBottom, setIsBottom] = useState(false)
  const [scrollDirection, setScrollDirection] = useState<
    'up' | 'down' | 'left' | 'right' | 'none'
  >('none')

  const [isPastHeader, setIsPastHeader] = useState(false)

  const lastScrollTop = useRef(0)
  const lastScrollLeft = useRef(0)

  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget as HTMLElement
    const { scrollTop, scrollLeft, scrollHeight, clientHeight } = target

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
    }

    setIsScrolling(true)

    setIsTop(scrollTop === 0)

    setIsPastHeader(scrollTop > 40)

    // check if is at bottom, allow a small threshold
    const isAtBottom = scrollHeight - scrollTop - clientHeight < threshold
    setIsBottom(isAtBottom)

    const deltaY = scrollTop - lastScrollTop.current
    const deltaX = scrollLeft - lastScrollLeft.current

    // Determine primary scroll direction
    if (Math.abs(deltaY) > Math.abs(deltaX)) {
      if (deltaY > 0) {
        setScrollDirection('down')
      } else if (deltaY < 0) {
        setScrollDirection('up')
      }
    } else if (Math.abs(deltaX) > Math.abs(deltaY)) {
      if (deltaX > 0) {
        setScrollDirection('right')
      } else if (deltaX < 0) {
        setScrollDirection('left')
      }
    }

    lastScrollTop.current = scrollTop
    lastScrollLeft.current = scrollLeft

    timeoutRef.current = setTimeout(() => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
      }

      setIsScrolling(false)
    }, threshold)
  }

  return {
    isTop,
    isBottom,
    scrollDirection,
    handleScroll,
    isScrolling,
    isPastHeader,
  }
}

type ScrollAreaScrollbars = 'vertical' | 'horizontal' | 'both'

export function Viewport({
  className,
  children,
  scrollbars = 'vertical',
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Viewport> & {
  scrollbars?: ScrollAreaScrollbars
}) {
  return (
    <ScrollAreaPrimitive.Viewport
      data-slot="scroll-area-viewport"
      className={cn(
        'flex min-h-0 w-full flex-1 flex-col',
        'rounded-[inherit] transition-[color,box-shadow] outline-none',
        '[&>div]:block!',
        // Horizontal-only viewports hide vertical overflow, so their wrapper
        // must clamp to the viewport height rather than expanding vertically.
        scrollbars === 'horizontal'
          ? '[&>div]:min-h-0! [&>div]:flex-1!'
          : '[&>div]:min-h-full! [&>div]:shrink-0!',
        className,
      )}
      {...props}
    >
      {children}
    </ScrollAreaPrimitive.Viewport>
  )
}

export const Corner = ScrollAreaPrimitive.Corner

export const Root = ScrollAreaPrimitive.Root

export function ScrollArea({
  className,
  children,
  scrollbars = 'vertical',
  fade = 'none',
  fadeSize = 32,
  fadeTopOffset = 0,
  fadeBottomOffset = 0,
  hideScrollbar = false,
  viewportRef,
  viewportClassName,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  scrollbars?: ScrollAreaScrollbars
} & ScrollAreaFadeProps) {
  const reducedMotion = Boolean(useReducedMotion())
  const {
    viewport,
    viewportRef: internalViewportRef,
    viewportElementStore,
    attachViewport,
  } = useViewportProvider(viewportRef)

  const {
    isTop,
    isBottom,
    scrollDirection,
    handleScroll,
    isScrolling,
    isPastHeader,
  } = useScrollTracking()

  const scrollState = useMemo(
    () => ({ isScrolling, isTop, isBottom, scrollDirection, isPastHeader }),
    [isScrolling, isTop, isBottom, scrollDirection, isPastHeader],
  )

  useScrollFadeMask(internalViewportRef, {
    fade,
    fadeSize,
    fadeTopOffset,
    fadeBottomOffset,
    reducedMotion,
  })

  return (
    <ScrollAreaViewportContext.Provider value={viewport}>
      <ScrollAreaViewportElementContext.Provider value={viewportElementStore}>
        <ScrollAreaContext.Provider value={scrollState}>
          <Root
            data-slot="scroll-area"
            type="scroll"
            scrollHideDelay={600}
            className={cn('relative flex min-h-0 flex-col', className)}
            data-top={String(isTop)}
            data-bottom={String(isBottom)}
            data-fade={fade !== 'none' ? fade : undefined}
            data-scroll-direction={scrollDirection}
            {...props}
          >
            <Viewport
              ref={attachViewport}
              scrollbars={scrollbars}
              onScroll={handleScroll}
              className={viewportClassName}
            >
              {children}
            </Viewport>

            {/* Keep ScrollBar mounted so Radix enables viewport overflow; hide visually when requested */}
            {(scrollbars === 'vertical' || scrollbars === 'both') && (
              <ScrollBar
                orientation="vertical"
                className={hideScrollbar ? 'hidden!' : undefined}
              />
            )}
            {(scrollbars === 'horizontal' || scrollbars === 'both') && (
              <ScrollBar
                orientation="horizontal"
                className={hideScrollbar ? 'hidden!' : undefined}
              />
            )}
            {!hideScrollbar && <Corner />}
          </Root>
        </ScrollAreaContext.Provider>
      </ScrollAreaViewportElementContext.Provider>
    </ScrollAreaViewportContext.Provider>
  )
}

export function ScrollBar({
  className,
  orientation = 'vertical',
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Scrollbar>) {
  return (
    <ScrollAreaPrimitive.ScrollAreaScrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={cn(
        'z-50 flex touch-none p-px select-none',
        'transition-opacity duration-300 ease-out',
        'data-[state=hidden]:opacity-0 data-[state=visible]:opacity-100',
        orientation === 'vertical' &&
          'h-full w-3.5 border-l border-l-transparent px-0.75 py-1.5',
        orientation === 'horizontal' &&
          'h-3.5 flex-col border-t border-t-transparent px-1.5 py-0.75',
        className,
      )}
      {...props}
    >
      <ScrollAreaPrimitive.ScrollAreaThumb
        data-slot="scroll-area-thumb"
        className="bg-on-surface-variant/40 hover:bg-on-surface-variant/60 relative flex-1 rounded-full"
      />
    </ScrollAreaPrimitive.ScrollAreaScrollbar>
  )
}

export function AppContentScrollArea({
  className,
  children,
  scrollbars = 'vertical',
  fade = 'none',
  fadeSize = 32,
  fadeTopOffset = 0,
  fadeBottomOffset = 0,
  hideScrollbar = false,
  viewportRef,
  viewportClassName,
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  scrollbars?: ScrollAreaScrollbars
} & ScrollAreaFadeProps) {
  const reducedMotion = Boolean(useReducedMotion())
  const {
    viewport,
    viewportRef: internalViewportRef,
    viewportElementStore,
    attachViewport,
  } = useViewportProvider(viewportRef)

  const {
    isTop,
    isBottom,
    scrollDirection,
    handleScroll,
    isScrolling,
    isPastHeader,
  } = useScrollTracking()

  const scrollState = useMemo(
    () => ({ isScrolling, isTop, isBottom, scrollDirection, isPastHeader }),
    [isScrolling, isTop, isBottom, scrollDirection, isPastHeader],
  )

  useScrollFadeMask(internalViewportRef, {
    fade,
    fadeSize,
    fadeTopOffset,
    fadeBottomOffset,
    reducedMotion,
  })

  return (
    <ScrollAreaViewportContext.Provider value={viewport}>
      <ScrollAreaViewportElementContext.Provider value={viewportElementStore}>
        <ScrollAreaContext.Provider value={scrollState}>
          <Root
            className={cn(
              'relative',
              'flex flex-1 flex-col',
              'min-h-0',
              'max-w-screen min-w-0',
              className,
            )}
            data-slot="app-content-scroll-area"
            // Callers rename the slot; this marks the app's content surface.
            data-app-content-scroll-area=""
            type="scroll"
            scrollHideDelay={600}
            data-scrolling={String(isScrolling)}
            data-top={String(isTop)}
            data-bottom={String(isBottom)}
            data-fade={fade !== 'none' ? fade : undefined}
            data-scroll-direction={scrollDirection}
            {...props}
          >
            <Viewport
              ref={attachViewport}
              scrollbars={scrollbars}
              onScroll={handleScroll}
              className={viewportClassName}
            >
              {children}
            </Viewport>

            {/* Keep ScrollBar mounted so Radix enables viewport overflow; hide visually when requested */}
            {(scrollbars === 'vertical' || scrollbars === 'both') && (
              <ScrollBar
                orientation="vertical"
                className={hideScrollbar ? 'hidden!' : undefined}
              />
            )}
            {(scrollbars === 'horizontal' || scrollbars === 'both') && (
              <ScrollBar
                orientation="horizontal"
                className={hideScrollbar ? 'hidden!' : undefined}
              />
            )}
            {!hideScrollbar && <Corner />}
          </Root>
        </ScrollAreaContext.Provider>
      </ScrollAreaViewportElementContext.Provider>
    </ScrollAreaViewportContext.Provider>
  )
}
