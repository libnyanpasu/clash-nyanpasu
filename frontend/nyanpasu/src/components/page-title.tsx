import ArrowBackIosNewRounded from '~icons/material-symbols/arrow-back-ios-new-rounded'
import { useReducedMotion } from 'motion/react'
import {
  ComponentProps,
  ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
} from 'react'
import { Button } from '@nyanpasu/ui/button'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { Link, LinkProps } from '@tanstack/react-router'
import {
  useCrumbParent,
  useIsHubOnScreen,
  useLeafCrumb,
} from './router/route-crumbs'

const HEADER_COLLAPSE_DISTANCE = 88
const EXPANDED_TITLE_LEFT_PX = 24
const EXPANDED_TITLE_OFFSET_Y_PX = 64
const COLLAPSED_TITLE_SCALE = 0.6667

export const BackButton = ({
  to,
  params,
  label,
  search,
  onBack,
  className,
  variant = 'raised',
  ...props
}: {
  to?: LinkProps['to']
  params?: LinkProps['params']
  /** The accessible name of the link, since it shows only an arrow. */
  label?: string
  search?: LinkProps['search']
  /** Custom back handler when returning through history instead of a static parent link. */
  onBack?: () => void
} & Omit<ComponentProps<typeof Button>, 'asChild' | 'children' | 'icon'>) => {
  const parent = useCrumbParent()

  const target = to ?? parent?.to

  // A way back to the hub beside the page leads nowhere the user is not.
  const isBackOnScreen = useIsHubOnScreen(target)

  if (!onBack && (!target || isBackOnScreen)) {
    return null
  }

  const targetParams = to ? params : parent?.params
  const accessibleLabel =
    label ??
    (parent ? m.navigation_return_to({ page: parent.title }) : m.profile_back())

  if (onBack) {
    return (
      <Button
        icon
        variant={variant}
        className={cn(
          'flex shrink-0 items-center justify-center',
          to !== undefined && 'md:hidden',
          className,
        )}
        aria-label={accessibleLabel}
        onClick={onBack}
        {...props}
      >
        <ArrowBackIosNewRounded className="size-4" aria-hidden />
      </Button>
    )
  }

  return (
    <Button
      icon
      variant={variant}
      className={cn(
        'flex shrink-0 items-center justify-center',
        to !== undefined && 'md:hidden',
        className,
      )}
      asChild
      {...props}
    >
      <Link
        to={target as LinkProps['to']}
        params={targetParams as LinkProps['params']}
        search={search}
        aria-label={accessibleLabel}
      >
        <ArrowBackIosNewRounded className="size-4" />
      </Link>
    </Button>
  )
}

export function PageTitle({
  title,
  start,
  actions,
  backTo,
  backSearch,
  backLabel,
  onBack,
  className,
  ...props
}: ComponentProps<'div'> & {
  /** Overrides the crumb title for a name that only the loaded data knows. */
  title?: ReactNode
  /** Controls after the back button, such as `ReturnButton`. */
  start?: ReactNode
  /** Controls at the end of the sticky bar, which stay while the page scrolls. */
  actions?: ReactNode
  /** Explicit route for the mobile back button when the parent is a sibling hub. */
  backTo?: LinkProps['to']
  /** The search the back link opens its target with; by default it keeps the current one. */
  backSearch?: LinkProps['search']
  /** Accessible label for the explicit back button. */
  backLabel?: string
  /** Custom back handler when returning through history instead of a static parent link. */
  onBack?: () => void
}) {
  const viewport = useScrollAreaViewportElement()
  const reducedMotion = Boolean(useReducedMotion())
  const leaf = useLeafCrumb()

  const headerRef = useRef<HTMLDivElement>(null)
  const barBgRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const shownTitle =
    title ??
    (leaf
      ? leaf.crumb.title({ params: leaf.params, search: leaf.search })
      : null)

  // Drives the collapsing large title and bar backdrop directly in rAF using
  // untransformed layout coordinates (`offsetLeft`, `scrollTop`) so scrolling
  // never triggers React re-renders.
  const applyScroll = useCallback(
    (scrollTop: number) => {
      const header = headerRef.current
      const barBg = barBgRef.current
      const titleEl = titleRef.current
      const raw = Math.min(1, Math.max(0, scrollTop / HEADER_COLLAPSE_DISTANCE))
      const inv = 1 - raw
      const collapsed = raw >= 0.5

      if (header) {
        header.dataset.showTitle = String(collapsed)
      }

      if (barBg) {
        const bgAlpha = Math.min(1, Math.max(0, (raw - 0.3) / 0.7))
        barBg.style.opacity = String(
          reducedMotion ? Number(collapsed) : bgAlpha,
        )
      }

      if (titleEl) {
        const restOffsetX = EXPANDED_TITLE_LEFT_PX - titleEl.offsetLeft
        if (reducedMotion) {
          titleEl.style.transform = collapsed
            ? `translate3d(0px, 0px, 0) scale(${COLLAPSED_TITLE_SCALE})`
            : `translate3d(${restOffsetX}px, ${EXPANDED_TITLE_OFFSET_Y_PX}px, 0) scale(1)`
        } else {
          const scale =
            COLLAPSED_TITLE_SCALE + inv * (1 - COLLAPSED_TITLE_SCALE)
          const y = inv * EXPANDED_TITLE_OFFSET_Y_PX
          const x = inv * restOffsetX
          titleEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`
        }
      }
    },
    [reducedMotion],
  )

  useLayoutEffect(() => {
    const header = headerRef.current
    if (!viewport || !header) {
      applyScroll(0)
      return
    }

    let rafId = 0
    const schedule = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        applyScroll(viewport.scrollTop)
      })
    }

    const forwardWheel = (event: WheelEvent) => {
      event.preventDefault()
      viewport.scrollBy({ top: event.deltaY })
    }

    applyScroll(viewport.scrollTop)
    viewport.addEventListener('scroll', schedule, { passive: true })
    header.addEventListener('wheel', forwardWheel, { passive: false })

    const observer = new ResizeObserver(schedule)
    observer.observe(viewport)
    observer.observe(header)

    return () => {
      cancelAnimationFrame(rafId)
      viewport.removeEventListener('scroll', schedule)
      header.removeEventListener('wheel', forwardWheel)
      observer.disconnect()
    }
  }, [applyScroll, viewport, shownTitle])

  return (
    <>
      <div
        ref={headerRef}
        className={cn(
          // A flex column parent must not squeeze the title below its height.
          'group sticky top-0 z-50 shrink-0',
          'flex items-center gap-4',
          'px-4 md:px-6',
          'h-[calc(4rem+var(--safe-area-top,0px))] pt-(--safe-area-top,0px)',
          className,
        )}
        data-show-title="false"
        data-slot="page-title"
        data-safe-area="top"
        {...props}
      >
        <div
          ref={barBgRef}
          aria-hidden
          data-glass-surface="true"
          className={cn(
            'pointer-events-none absolute inset-0 -z-10 opacity-0',
            'bg-surface-container-low/82 dark:bg-surface/82',
            'supports-[backdrop-filter]:backdrop-blur-xl motion-reduce:backdrop-blur-none',
            '[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-low',
            'dark:[@media(prefers-reduced-transparency:reduce)]:bg-surface',
          )}
        />

        <BackButton
          to={backTo}
          search={backSearch}
          label={backLabel}
          onBack={onBack}
        />

        {start}

        <h1
          ref={titleRef}
          data-slot="page-title-heading"
          className="text-on-surface pointer-events-none min-w-0 origin-left truncate text-3xl leading-9 font-bold tracking-tight whitespace-nowrap"
        >
          {shownTitle}
        </h1>

        {actions && (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {actions}
          </div>
        )}
      </div>

      {/* Preserves the resting breathing room under the expanded large title */}
      <div aria-hidden className="h-24 shrink-0" />
    </>
  )
}
