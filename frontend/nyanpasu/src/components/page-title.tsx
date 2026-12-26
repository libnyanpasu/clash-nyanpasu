import ArrowBackIosNewRounded from '~icons/material-symbols/arrow-back-ios-new-rounded'
import { useReducedMotion } from 'motion/react'
import { ComponentProps, ReactNode, use, useLayoutEffect, useRef } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { sectionOfPath } from '@/utils/sections'
import { cn } from '@nyanpasu/utils'
import { Link, LinkProps } from '@tanstack/react-router'
import { useSectionWindows } from './providers/section-windows-provider'
import { PageBackGestureContext } from './router/page-back-gesture'
import {
  useCrumbParent,
  useIsHubOnScreen,
  useLeafCrumb,
} from './router/route-crumbs'

const HEADER_COLLAPSE_DISTANCE = 88
const EXPANDED_TITLE_LEFT_PX = 24
const EXPANDED_TITLE_OFFSET_Y_PX = 64
const COLLAPSED_TITLE_SCALE = 0.6667

const supportsScrollRange = () =>
  typeof ScrollTimeline === 'function' && 'rangeStart' in Animation.prototype

/**
 * Pads a page that scrolls by less than the collapse distance, so that the
 * title can always finish collapsing instead of resting halfway.
 */
function ensureCollapseRoom(viewport: HTMLElement) {
  const content = viewport.firstElementChild
  if (!(content instanceof HTMLElement)) return

  const padding = parseFloat(content.style.paddingBottom) || 0
  const overflow = viewport.scrollHeight - viewport.clientHeight - padding
  const needed =
    overflow > 0 && overflow < HEADER_COLLAPSE_DISTANCE
      ? HEADER_COLLAPSE_DISTANCE - overflow
      : 0

  if (needed !== padding) {
    content.style.paddingBottom = needed ? `${needed}px` : ''
  }
}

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
  const pageBack = use(PageBackGestureContext)

  const target = to ?? parent?.to

  // A way back to the hub beside the page leads nowhere the user is not.
  const isBackOnScreen = useIsHubOnScreen(target)

  // A page's own window has nothing above the page to go back to.
  const windowSection = useSectionWindows()?.windowSection ?? null
  const leavesWindow =
    windowSection !== null &&
    target !== undefined &&
    sectionOfPath(target) !== windowSection

  if (!onBack && (!target || isBackOnScreen || leavesWindow)) {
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
        onClick={(event) => {
          // On mobile it goes back as the gesture does, or the gesture would
          // then lead from the parent to this page again.
          if (pageBack?.returnTo(event.currentTarget.pathname)) {
            event.preventDefault()
          }
        }}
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

  // Collapses the large title and fades the bar backdrop as the page scrolls,
  // without React re-renders. A native scroll timeline keeps them in step with
  // touch scrolling; elsewhere the scroll listener writes the same styles.
  useLayoutEffect(() => {
    const header = headerRef.current
    const barBg = barBgRef.current
    const titleEl = titleRef.current
    if (!header || !barBg || !titleEl) return

    const timeline =
      viewport && !reducedMotion && supportsScrollRange()
        ? new ScrollTimeline({ source: viewport })
        : null
    const range = {
      fill: 'both',
      rangeStart: '0px',
      rangeEnd: `${HEADER_COLLAPSE_DISTANCE}px`,
    } as const
    const titleAnimation = timeline
      ? titleEl.animate([], { ...range, timeline })
      : null
    const barAnimation = timeline
      ? barBg.animate(
          [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }],
          { ...range, timeline },
        )
      : null

    // `offsetLeft` ignores transforms, so it is safe to read while scrolled.
    let restOffsetX = 0
    const titleTransform = (progress: number) => {
      const rest = 1 - progress
      const scale = COLLAPSED_TITLE_SCALE + rest * (1 - COLLAPSED_TITLE_SCALE)
      return `translate3d(${rest * restOffsetX}px, ${rest * EXPANDED_TITLE_OFFSET_Y_PX}px, 0) scale(${scale})`
    }

    const applyScroll = () => {
      const scrollTop = viewport?.scrollTop ?? 0
      const raw = Math.min(1, Math.max(0, scrollTop / HEADER_COLLAPSE_DISTANCE))
      const collapsed = raw >= 0.5

      header.dataset.showTitle = String(collapsed)

      // The timeline animations override the inline styles, which then only
      // show while the page cannot scroll, so they stay at rest.
      const progress = timeline ? 0 : reducedMotion ? Number(collapsed) : raw
      barBg.style.opacity = String(
        reducedMotion
          ? progress
          : Math.min(1, Math.max(0, (progress - 0.3) / 0.7)),
      )
      titleEl.style.transform = titleTransform(progress)
    }

    const measure = () => {
      if (viewport) ensureCollapseRoom(viewport)
      restOffsetX = EXPANDED_TITLE_LEFT_PX - titleEl.offsetLeft
      const effect = titleAnimation?.effect as KeyframeEffect | undefined
      effect?.setKeyframes([
        { transform: titleTransform(0) },
        { transform: titleTransform(1) },
      ])
      applyScroll()
    }

    measure()
    if (!viewport) return

    let rafId = 0
    const scheduleMeasure = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        measure()
      })
    }

    const forwardWheel = (event: WheelEvent) => {
      event.preventDefault()
      viewport.scrollBy({ top: event.deltaY })
    }

    // Scroll events already fire once per frame; deferring them to another
    // frame would leave the title trailing the content.
    viewport.addEventListener('scroll', applyScroll, { passive: true })
    header.addEventListener('wheel', forwardWheel, { passive: false })

    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(viewport)
    observer.observe(header)
    const content = viewport.firstElementChild
    if (content) observer.observe(content)

    return () => {
      cancelAnimationFrame(rafId)
      viewport.removeEventListener('scroll', applyScroll)
      header.removeEventListener('wheel', forwardWheel)
      observer.disconnect()
      titleAnimation?.cancel()
      barAnimation?.cancel()
      if (content instanceof HTMLElement) content.style.paddingBottom = ''
    }
  }, [reducedMotion, viewport, shownTitle])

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
          data-slot="page-title-backdrop"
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
