import { ScrollArea as ScrollAreaPrimitive } from 'radix-ui'
import * as React from 'react'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'
import { cn } from '@nyanpasu/utils'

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

// The same viewport as state, for consumers that must re-render once it is
// attached. `undefined` means there is no ScrollArea; `null`, not attached yet.
const ScrollAreaViewportElementContext = createContext<
  HTMLDivElement | null | undefined
>(undefined)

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
  const element = useContext(ScrollAreaViewportElementContext)

  if (element === undefined) {
    throw new Error(
      'useScrollAreaViewportElement must be used within a ScrollArea component',
    )
  }

  return element
}

// Provides the viewport to both contexts. The ref context never changes, so
// its consumers never re-render for it.
function useViewportProvider() {
  const viewportRef = useRef<HTMLDivElement>(null)

  const [viewportElement, setViewportElement] = useState<HTMLDivElement | null>(
    null,
  )

  const viewport = useMemo(() => ({ viewportRef }), [])

  const attachViewport = useCallback((element: HTMLDivElement | null) => {
    viewportRef.current = element
    setViewportElement(element)
  }, [])

  return { viewport, viewportElement, attachViewport }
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
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  scrollbars?: ScrollAreaScrollbars
}) {
  const { viewport, viewportElement, attachViewport } = useViewportProvider()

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

  return (
    <ScrollAreaViewportContext.Provider value={viewport}>
      <ScrollAreaViewportElementContext.Provider value={viewportElement}>
        <ScrollAreaContext.Provider value={scrollState}>
          <Root
            data-slot="scroll-area"
            type="scroll"
            scrollHideDelay={600}
            className={cn('relative flex min-h-0 flex-col', className)}
            data-top={String(isTop)}
            data-scroll-direction={scrollDirection}
            {...props}
          >
            <Viewport
              ref={attachViewport}
              scrollbars={scrollbars}
              onScroll={handleScroll}
            >
              {children}
            </Viewport>

            {(scrollbars === 'vertical' || scrollbars === 'both') && (
              <ScrollBar orientation="vertical" />
            )}
            {(scrollbars === 'horizontal' || scrollbars === 'both') && (
              <ScrollBar orientation="horizontal" />
            )}
            <Corner />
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
  ...props
}: React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  scrollbars?: ScrollAreaScrollbars
}) {
  const { viewport, viewportElement, attachViewport } = useViewportProvider()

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

  return (
    <ScrollAreaViewportContext.Provider value={viewport}>
      <ScrollAreaViewportElementContext.Provider value={viewportElement}>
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
            data-scroll-direction={scrollDirection}
            {...props}
          >
            <Viewport
              ref={attachViewport}
              scrollbars={scrollbars}
              onScroll={handleScroll}
            >
              {children}
            </Viewport>

            {(scrollbars === 'vertical' || scrollbars === 'both') && (
              <ScrollBar orientation="vertical" />
            )}
            {(scrollbars === 'horizontal' || scrollbars === 'both') && (
              <ScrollBar orientation="horizontal" />
            )}
            <Corner />
          </Root>
        </ScrollAreaContext.Provider>
      </ScrollAreaViewportElementContext.Provider>
    </ScrollAreaViewportContext.Provider>
  )
}
