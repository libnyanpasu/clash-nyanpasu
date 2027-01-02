import { cva } from 'class-variance-authority'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { useFloatingObstacle } from '@nyanpasu/ui/floating-inset'
import { cn } from '@nyanpasu/utils'

export const dataPageLayoutVariants = cva(
  'relative flex min-h-0 w-full flex-1 overflow-hidden',
)

const DataPageBottomInsetContext = createContext(0)

/** Space below the last row so it can scroll clear of the floating controls. */
export function useDataPageBottomInset() {
  return useContext(DataPageBottomInsetContext)
}

export function DataPageToolbar({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'pointer-events-auto flex min-w-0 flex-wrap items-center gap-2',
        className,
      )}
      data-slot="data-page-toolbar"
      {...props}
    />
  )
}

export function DataPage({
  title,
  toolbar,
  children,
}: {
  title: string
  toolbar?: ReactNode
  children: ReactNode
}) {
  const sectionRef = useRef<HTMLElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)

  // A layout keeps its page across views with and without a dock.
  const hasToolbar = Boolean(toolbar)

  // From the top of the dock to the bottom of the page, which follows the
  // dock's offset as well as its height. Seeded to the standard desktop dock
  // height so initial mount avoids a synchronous reflow + second render.
  const [dockSpace, setDockSpace] = useState(hasToolbar ? 56 : 0)
  const bottomInset = dockSpace + 32

  useFloatingObstacle('data-page-dock', toolbarRef, {
    active: hasToolbar,
    tier: 'dock',
    gap: 12,
  })

  useLayoutEffect(() => {
    const section = sectionRef.current
    const toolbar = toolbarRef.current
    if (!section || !toolbar) {
      setDockSpace(0)
      return
    }

    const measure = () => setDockSpace(section.clientHeight - toolbar.offsetTop)
    const observer = new ResizeObserver(measure)
    observer.observe(section)
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [hasToolbar])

  return (
    <DataPageBottomInsetContext.Provider value={bottomInset}>
      <section
        ref={sectionRef}
        className="bg-surface-container-low dark:bg-surface @container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        data-slot="data-page"
        aria-label={title}
        style={
          {
            // The dock plus an 8px gap; row padding is independent.
            '--data-page-scrollbar-inset': `${dockSpace + 8}px`,
          } as CSSProperties
        }
      >
        {children}

        {toolbar && (
          <div
            ref={toolbarRef}
            className={cn(
              'pointer-events-none absolute z-30',
              // A narrow window hides the navbar on a data page, so the dock
              // takes its place and its margins.
              'inset-x-4 bottom-[calc(1rem+var(--safe-area-bottom,0px))]',
              'md:inset-x-3 md:bottom-[calc(0.5rem+var(--safe-area-bottom,0px))]',
            )}
            data-slot="data-page-dock"
          >
            {toolbar}
          </div>
        )}
      </section>
    </DataPageBottomInsetContext.Provider>
  )
}

export function DataPageSurface({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col',
        // Radix pins tracks with inline styles; keep them clear of the dock.
        '[&_[data-slot=scroll-area-scrollbar][data-orientation=horizontal]]:bottom-(--data-page-scrollbar-inset)!',
        '[&_[data-slot=scroll-area-scrollbar][data-orientation=horizontal]]:ml-3',
        '[&_[data-slot=scroll-area-scrollbar][data-orientation=vertical]]:h-auto',
        '[&_[data-slot=scroll-area-scrollbar][data-orientation=vertical]]:bottom-(--data-page-scrollbar-inset)!',
        '[&:has([data-slot=scroll-area-scrollbar][data-orientation=horizontal])_[data-slot=scroll-area-scrollbar][data-orientation=vertical]]:bottom-[calc(var(--data-page-scrollbar-inset)+1.5rem)]!',
        className,
      )}
      data-slot="data-page-surface"
      {...props}
    />
  )
}
