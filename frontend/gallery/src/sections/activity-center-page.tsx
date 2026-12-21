import CheckCircleOutlineRounded from '~icons/material-symbols/check-circle-outline-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import DoneAllRounded from '~icons/material-symbols/done-all-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import EditRounded from '~icons/material-symbols/edit-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import HorizontalRuleRounded from '~icons/material-symbols/horizontal-rule-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import SettingsRounded from '~icons/material-symbols/settings-rounded'
import ShareRounded from '~icons/material-symbols/share-rounded'
import WarningOutlineRounded from '~icons/material-symbols/warning-outline-rounded'
import { useReducedMotion } from 'motion/react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  ActivityEntryButton,
  Badge,
  BadgeDot,
  Button,
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuPillTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  LinearProgress,
  NoticeCard,
  noticeIconVariants,
  NoticeStack,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SplitButton,
  SplitButtonAction,
  SplitButtonMenuContent,
  SplitButtonMenuItem,
  SplitButtonMenuTrigger,
  useToast,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { PageHeader, SpecimenCard } from '../studio/stage'

type ActivityFilter = 'all' | 'core' | 'profile' | 'update' | 'sync' | 'service'

interface DemoActivityItem {
  id: string
  source: Exclude<ActivityFilter, 'all'>
  section: 'attention' | 'today'
  severity: 'error' | 'warning' | 'success' | 'info'
  title: string
  body?: string
  subtitle: string
  time: string
  unread: boolean
  primaryAction?: string
  secondaryAction?: string
}

const FILTER_OPTIONS: readonly { id: ActivityFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'core', label: 'Core' },
  { id: 'profile', label: 'Profile' },
  { id: 'update', label: 'Update' },
  { id: 'sync', label: 'Sync' },
  { id: 'service', label: 'Service' },
]

const INITIAL_ITEMS: readonly DemoActivityItem[] = [
  {
    id: 'update-failed',
    source: 'update',
    section: 'attention',
    severity: 'error',
    title: 'Update failed',
    body: 'Network timeout while downloading release manifest.',
    subtitle: 'Update',
    time: '18:14',
    unread: true,
    secondaryAction: 'Details',
    primaryAction: 'Retry update',
  },
  {
    id: 'profile-auto-update',
    source: 'profile',
    section: 'today',
    severity: 'warning',
    title: 'Subscription "Remote Profile" auto-update failed',
    subtitle: 'Profile',
    time: '18:14',
    unread: false,
    secondaryAction: 'Open',
  },
  {
    id: 'core-ready',
    source: 'core',
    section: 'today',
    severity: 'success',
    title: 'Mihomo core restarted smoothly',
    subtitle: 'Core',
    time: '17:52',
    unread: false,
  },
  {
    id: 'sync-completed',
    source: 'sync',
    section: 'today',
    severity: 'info',
    title: 'Cloud profile sync finished',
    body: '3 configs and 2 transform chains verified.',
    subtitle: 'Sync',
    time: '17:20',
    unread: false,
  },
  {
    id: 'service-connected',
    source: 'service',
    section: 'today',
    severity: 'success',
    title: 'System service daemon healthy',
    subtitle: 'Service',
    time: '16:45',
    unread: false,
  },
  {
    id: 'profile-updated',
    source: 'profile',
    section: 'today',
    severity: 'info',
    title: 'Subscription "Primary" refreshed',
    body: '42 nodes available · 4 rules updated.',
    subtitle: 'Profile',
    time: '16:10',
    unread: false,
  },
]

/** Transparent outer shell matching `menuContentVariants({ variant: 'launcher' })` — no enclosing shade card. */
const SHADE_SHELL_CLASS = [
  'overflow-visible rounded-none border-0 bg-transparent shadow-none backdrop-blur-none',
  'supports-[backdrop-filter]:bg-transparent supports-[backdrop-filter]:backdrop-blur-none',
  '[@media(prefers-reduced-transparency:reduce)]:bg-transparent',
  'contrast-more:border-0 contrast-more:bg-transparent',
].join(' ')

function stackedCardRadius(index: number, total: number): string {
  if (total <= 1) return 'rounded-extra-large'
  if (index === 0) return 'rounded-t-extra-large rounded-b-small'
  if (index === total - 1) return 'rounded-t-small rounded-b-extra-large'
  return 'rounded-small'
}

/** Gap between the shelf capsule and the line where cards start tucking. */
const SHELF_GAP = 8
/** Width of one shelf icon slot: a 24px icon plus 4px spacing. */
const SHELF_ICON_SLOT = 28

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))
const clamp01 = (value: number) => clamp(value, 1)

const SEVERITY_ICON = {
  error: ErrorOutlineRounded,
  warning: WarningOutlineRounded,
  success: CheckCircleOutlineRounded,
  info: InfoOutlineRounded,
} as const

function ActivityPanelPreview({
  items,
  filter,
  onFilterChange,
  running,
  surface,
  onMarkAllRead,
  onClearHistory,
  onClose,
}: {
  items: readonly DemoActivityItem[]
  filter: ActivityFilter
  onFilterChange: (next: ActivityFilter) => void
  running: boolean
  surface: 'solid' | 'glass'
  onMarkAllRead: () => void
  onClearHistory: () => void
  onClose?: () => void
}) {
  const reducedMotion = Boolean(useReducedMotion())
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const shelfRef = useRef<HTMLElement>(null)
  const historyLabelRef = useRef<HTMLSpanElement>(null)
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map())
  const shelfIconRefs = useRef<Map<string, HTMLElement>>(new Map())
  const clearTimerRef = useRef<number | null>(null)
  const commitClearRef = useRef<(() => void) | null>(null)
  const [clearing, setClearing] = useState(false)

  // If the panel unmounts mid-sweep (e.g. the popover is dismissed), commit
  // the clear the user already confirmed instead of silently dropping it.
  useEffect(() => {
    return () => {
      if (clearTimerRef.current === null) return
      window.clearTimeout(clearTimerRef.current)
      clearTimerRef.current = null
      commitClearRef.current?.()
    }
  }, [])

  const isGlass = surface === 'glass'
  const matches = (item: DemoActivityItem) =>
    filter === 'all' || item.source === filter
  const attentionItems = items.filter(
    (item) => item.section === 'attention' && matches(item),
  )
  const todayItems = items.filter(
    (item) => item.section === 'today' && matches(item),
  )
  const showRunning = running && (filter === 'all' || filter === 'core')
  const visibleOrderedItems = [...attentionItems, ...todayItems]

  // Scroll-driven shelf choreography (AOSP NotificationShelf). Runs once per
  // frame and writes styles directly, so scrolling never re-renders React.
  // Geometry comes from offsets, not client rects, so the popover reveal
  // transform and the cards' own tuck scale cannot skew the measurements.
  // Edge fading lives on `scrollRef` itself via CSS `mask-image`, so cards
  // dissolve cleanly behind the pinned header and shelf without conflicting
  // with per-card `backdrop-filter` or lagging a frame behind scroll.
  const layoutShelf = useCallback(() => {
    const viewport = scrollRef.current
    const content = contentRef.current
    const shelf = shelfRef.current
    if (!viewport || !content || !shelf) return
    // Shelf and scroller share the `activity-panel` containing block; convert
    // the shelf line into the scroller's content coordinates.
    const origin = viewport.scrollTop - viewport.offsetTop
    const shelfLine = shelf.offsetTop - SHELF_GAP + origin
    let shelfFill = 0

    for (const item of content.querySelectorAll<HTMLElement>(
      '[data-shade-item]',
    )) {
      const top = item.offsetTop
      const height = item.offsetHeight
      const hiddenBottom = clamp(top + height - shelfLine, height)
      const tuck = height > 0 ? hiddenBottom / height : 0

      if (hiddenBottom > 0 && !reducedMotion) {
        item.style.opacity = String(1 - tuck * 0.5)
        item.style.transform = `scale(${1 - tuck * 0.04})`
        item.dataset.tucked = ''
      } else if (item.dataset.tucked !== undefined) {
        item.style.opacity = ''
        item.style.transform = ''
        delete item.dataset.tucked
      }

      const id = item.dataset.shadeId
      const slot = id ? shelfIconRefs.current.get(id) : undefined
      if (!slot) continue
      // The icon starts entering the shelf once a quarter of the card is
      // tucked and has fully landed by three quarters.
      const progress = reducedMotion
        ? Number(tuck >= 0.5)
        : clamp01((tuck - 0.25) / 0.5)
      shelfFill = Math.max(shelfFill, progress)

      slot.style.width = `${progress * SHELF_ICON_SLOT}px`
      slot.style.opacity = String(progress)
      slot.inert = progress < 0.5
      const cardIcon = item.querySelector<HTMLElement>(
        '[data-slot="activity-event-icon"]',
      )
      if (!reducedMotion) {
        slot.style.transform = `translateY(${(1 - progress) * 10}px) scale(${0.5 + progress * 0.5})`
        if (cardIcon) {
          cardIcon.style.opacity = String(1 - progress)
          cardIcon.style.transform = `scale(${1 - progress * 0.4})`
        }
      }
    }

    const historyLabel = historyLabelRef.current
    if (historyLabel) {
      historyLabel.style.opacity = String(1 - shelfFill)
      historyLabel.style.transform = reducedMotion
        ? ''
        : `translateX(${shelfFill * -8}px)`
    }
  }, [reducedMotion])

  useLayoutEffect(() => {
    const viewport = scrollRef.current
    const content = contentRef.current
    if (!viewport || !content) return
    let rafId = 0
    const schedule = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        layoutShelf()
      })
    }

    // The header and shelf sit outside the scroller, so route wheel input
    // over them back into it instead of scrolling the page behind.
    const forwardWheel = (event: WheelEvent) => {
      event.preventDefault()
      viewport.scrollBy({ top: event.deltaY })
    }
    const pinned = [headerRef.current, shelfRef.current]

    layoutShelf()
    viewport.addEventListener('scroll', schedule, { passive: true })
    for (const element of pinned) {
      element?.addEventListener('wheel', forwardWheel, { passive: false })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(viewport)
    observer.observe(content)

    return () => {
      cancelAnimationFrame(rafId)
      viewport.removeEventListener('scroll', schedule)
      for (const element of pinned) {
        element?.removeEventListener('wheel', forwardWheel)
      }
      observer.disconnect()
    }
  }, [layoutShelf, items, filter, running])

  const registerRef =
    (refs: { current: Map<string, HTMLElement> }, id: string) =>
    (el: HTMLElement | null) => {
      if (el) {
        refs.current.set(id, el)
      } else {
        refs.current.delete(id)
      }
    }

  const scrollToCard = (id: string) => {
    cardRefs.current.get(id)?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'center',
    })
  }

  const floatingSurfaceClass = isGlass
    ? [
        'border-0 shadow-md shadow-shadow/12 dark:shadow-shadow/40',
        'bg-surface-container-lowest dark:bg-surface-container-high',
        'supports-[backdrop-filter]:bg-surface-container-lowest/82 dark:supports-[backdrop-filter]:bg-surface-container-high/80',
        'supports-[backdrop-filter]:backdrop-blur-2xl motion-reduce:backdrop-blur-none',
        '[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-lowest',
        'dark:[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-high',
        'contrast-more:bg-surface-container-lowest dark:contrast-more:bg-surface-container-high',
        'contrast-more:border contrast-more:border-outline-variant',
      ]
    : [
        'border-0 bg-surface-container-lowest dark:bg-surface-container-high shadow-sm shadow-shadow/15 dark:shadow-shadow/40',
        'contrast-more:border contrast-more:border-outline-variant',
      ]

  const renderSection = (id: string, title: string, children: ReactNode) => (
    <section
      data-slot="activity-section"
      data-section={id}
      className="mb-3 last:mb-0"
    >
      <h3
        data-shade-item
        data-glass-surface={isGlass ? 'true' : undefined}
        className={cn(
          'text-on-surface-variant mb-1.5 inline-flex w-fit origin-top items-center rounded-full px-3 py-1 text-[11px] font-medium',
          floatingSurfaceClass,
        )}
      >
        {title}
      </h3>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  )

  const renderEventCard = (
    item: DemoActivityItem,
    index: number,
    total: number,
  ) => {
    const Icon = SEVERITY_ICON[item.severity]
    return (
      <article
        key={item.id}
        ref={registerRef(cardRefs, item.id)}
        data-slot="activity-event"
        data-shade-item
        data-shade-id={item.id}
        data-glass-surface={isGlass ? 'true' : undefined}
        className={cn(
          'flex origin-top flex-col gap-2 px-4 py-3.5 transition-colors',
          stackedCardRadius(index, total),
          floatingSurfaceClass,
        )}
      >
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden
            data-slot="activity-event-icon"
            className={cn(
              noticeIconVariants({ tone: item.severity, size: 'row' }),
              'mt-0.5 size-9 shrink-0 rounded-full',
            )}
          >
            <Icon className="size-4.5" />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="text-on-surface-variant flex min-w-0 items-center gap-1.5 text-xs leading-4">
                <span className="truncate">{item.subtitle}</span>
                <span aria-hidden>·</span>
                <time className="shrink-0 tabular-nums">{item.time}</time>
                {item.unread && <BadgeDot variant="primary" />}
              </div>

              {item.secondaryAction && !item.primaryAction && (
                <Button
                  size="xs"
                  variant="basic"
                  className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest h-6 shrink-0 rounded-full px-2.5 text-[11px]"
                >
                  {item.secondaryAction}
                </Button>
              )}
            </div>

            <div
              className={cn(
                'mt-0.5 text-sm leading-5',
                item.unread
                  ? 'text-on-surface font-semibold'
                  : 'text-on-surface font-medium',
              )}
            >
              {item.title}
            </div>

            {item.body && (
              <p className="text-on-surface-variant mt-0.5 text-xs leading-4">
                {item.body}
              </p>
            )}
          </div>
        </div>

        {item.primaryAction && (
          <div className="flex flex-wrap justify-end gap-1.5 pt-0.5">
            {item.secondaryAction && (
              <Button
                size="xs"
                variant="basic"
                className="h-7 rounded-full px-3"
              >
                {item.secondaryAction}
              </Button>
            )}
            <Button
              size="xs"
              variant="tonal"
              className="h-7 rounded-full px-3.5"
            >
              {item.primaryAction}
            </Button>
          </div>
        )}
      </article>
    )
  }

  const handleClearClick = () => {
    if (clearing || clearTimerRef.current !== null || todayItems.length === 0)
      return
    if (reducedMotion) {
      onClearHistory()
      return
    }

    setClearing(true)
    const staggerMs = 45
    const durationMs = 260
    const easing = 'cubic-bezier(0.3, 0, 0.8, 0.15)'
    // Sweep bottom-to-top in Android notification shade order, ending with the
    // `Today` label. Individual `translate` composes with `layoutShelf()`'s
    // `transform: scale()` instead of overwriting it; `fill: forwards` holds
    // the end state until React removes the nodes (Undo remounts fresh ones).
    const sweep: HTMLElement[] = [...todayItems]
      .reverse()
      .flatMap((item) => cardRefs.current.get(item.id) ?? [])
    const todayLabel = contentRef.current?.querySelector<HTMLElement>(
      '[data-section="today"] > [data-shade-item]',
    )
    if (todayLabel) sweep.push(todayLabel)

    sweep.forEach((element, order) => {
      const delay = order * staggerMs
      element.animate(
        [
          { translate: '0 0', opacity: element.style.opacity || 1 },
          { translate: '110% 0', opacity: 0 },
        ],
        { duration: durationMs, delay, easing, fill: 'forwards' },
      )
      const slot = element.dataset.shadeId
        ? shelfIconRefs.current.get(element.dataset.shadeId)
        : undefined
      slot?.animate(
        [
          { translate: '0 0', opacity: slot.style.opacity || 1 },
          { translate: '0 10px', opacity: 0 },
        ],
        { duration: 200, delay, easing, fill: 'forwards' },
      )
    })

    const totalMs = Math.max(0, sweep.length - 1) * staggerMs + durationMs
    // The button leaves with the last item; it unmounts once history is empty,
    // so Undo remounts it without the held end state.
    shelfRef.current
      ?.querySelector<HTMLElement>('[data-action="clear-history"]')
      ?.animate(
        [
          { opacity: 1, scale: 1 },
          { opacity: 0, scale: 0.85 },
        ],
        { duration: 200, delay: totalMs - 200, easing, fill: 'forwards' },
      )

    commitClearRef.current = onClearHistory
    clearTimerRef.current = window.setTimeout(() => {
      clearTimerRef.current = null
      commitClearRef.current = null
      setClearing(false)
      onClearHistory()
    }, totalMs)
  }

  const activeFilterLabel =
    FILTER_OPTIONS.find((option) => option.id === filter)?.label ?? 'All'

  return (
    <div
      data-slot="activity-panel"
      className="text-on-surface relative flex min-h-0 flex-1 flex-col"
    >
      {/* Fixed floating header pill — lives outside scrollRef so trackpad overscroll never moves it */}
      <header
        ref={headerRef}
        data-glass-surface={isGlass ? 'true' : undefined}
        className={cn(
          'absolute inset-x-2 top-2 z-20 flex h-12 items-center justify-between gap-2 rounded-full pr-2 pl-4',
          floatingSurfaceClass,
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight">Activity</h2>
          {attentionItems.length > 0 && (
            <Badge size="sm" variant="primary">
              {attentionItems.length}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu align="end" surface={surface} density="compact">
            <DropdownMenuPillTrigger
              aria-label="Filter activity source"
              className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest h-8 px-3 text-xs font-medium"
            >
              <span>{activeFilterLabel}</span>
            </DropdownMenuPillTrigger>
            <DropdownMenuContent className="min-w-36 border-0">
              <DropdownMenuRadioGroup
                value={filter}
                onValueChange={(next) => onFilterChange(next as ActivityFilter)}
              >
                {FILTER_OPTIONS.map((option) => (
                  <DropdownMenuRadioItem key={option.id} value={option.id}>
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            size="xs"
            variant="basic"
            icon
            aria-label="Mark all as read"
            title="Mark all as read"
            className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest size-8 rounded-full"
            onClick={onMarkAllRead}
          >
            <DoneAllRounded className="size-4" />
          </Button>
          {onClose && (
            <Button
              size="xs"
              variant="basic"
              icon
              aria-label="Close activity panel"
              className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest size-8 rounded-full"
              onClick={onClose}
            >
              <CloseRounded className="size-4" />
            </Button>
          )}
        </div>
      </header>

      {/* Full-bleed ScrollArea — built-in viewport mask fades items smoothly under header & shelf */}
      <ScrollArea
        fade="vertical"
        fadeSize={52}
        fadeTopOffset={12}
        fadeBottomOffset={14}
        hideScrollbar
        viewportRef={scrollRef}
        viewportClassName="relative scroll-pt-16 scroll-pb-18 overflow-x-hidden overscroll-none wrap-anywhere"
        className="min-h-0 flex-1"
      >
        <div ref={contentRef} className="px-2 pt-16 pb-18">
          {attentionItems.length > 0 &&
            renderSection(
              'attention',
              `Needs attention · ${attentionItems.length}`,
              attentionItems.map((item, idx) =>
                renderEventCard(item, idx, attentionItems.length),
              ),
            )}

          {showRunning &&
            renderSection(
              'running',
              'Running · 1',
              <article
                ref={registerRef(cardRefs, 'running-task')}
                data-slot="activity-task"
                data-shade-item
                data-glass-surface={isGlass ? 'true' : undefined}
                className={cn(
                  'rounded-extra-large origin-top px-4 py-3.5',
                  floatingSurfaceClass,
                )}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    aria-hidden
                    className={cn(
                      noticeIconVariants({ tone: 'info', size: 'row' }),
                      'mt-0.5 size-8 shrink-0 rounded-full',
                    )}
                  >
                    <DownloadRounded className="size-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-on-surface-variant text-[11px] font-medium">
                      Core · Downloading
                    </div>
                    <div className="mt-0.5 text-sm font-semibold">
                      Updating Mihomo core
                    </div>
                    <div className="text-on-surface-variant text-xs tabular-nums">
                      18.4 MB / 29.2 MB · 3.1 MB/s
                    </div>
                    <div className="mt-2.5">
                      <LinearProgress
                        aria-label="Updating Mihomo core"
                        value={63}
                      />
                    </div>
                  </div>
                </div>
              </article>,
            )}

          {todayItems.length > 0 &&
            renderSection(
              'today',
              'Today',
              todayItems.map((item, idx) =>
                renderEventCard(item, idx, todayItems.length),
              ),
            )}

          {!attentionItems.length && !todayItems.length && !showRunning && (
            <p
              data-shade-item
              data-glass-surface={isGlass ? 'true' : undefined}
              className={cn(
                'text-on-surface-variant rounded-extra-large py-12 text-center text-sm',
                floatingSurfaceClass,
              )}
            >
              No matching activity items.
            </p>
          )}
        </div>
      </ScrollArea>

      {/* Scroll-driven AOSP NotificationShelf — pinned outside scrollRef like the header */}
      <footer
        ref={shelfRef}
        data-slot="activity-notification-shelf"
        data-glass-surface={isGlass ? 'true' : undefined}
        className={cn(
          'absolute inset-x-2 bottom-2 z-20 flex min-h-11 items-center justify-between gap-2 rounded-full px-3 py-1.5',
          floatingSurfaceClass,
        )}
      >
        <div
          data-slot="notification-icon-container"
          className="relative flex h-7 min-w-0 flex-1 items-center overflow-hidden"
        >
          <span
            ref={historyLabelRef}
            className="text-on-surface-variant pointer-events-none absolute inset-y-0 left-0 flex items-center truncate px-1.5 text-xs tabular-nums"
          >
            {todayItems.length} in history
          </span>
          {visibleOrderedItems.map((item) => {
            const Icon = SEVERITY_ICON[item.severity]
            return (
              <span
                key={item.id}
                ref={registerRef(shelfIconRefs, item.id)}
                inert
                className="flex w-0 shrink-0 justify-center opacity-0"
              >
                <button
                  type="button"
                  title={item.title}
                  aria-label={`Scroll to ${item.title}`}
                  onClick={() => scrollToCard(item.id)}
                  className={cn(
                    noticeIconVariants({ tone: item.severity, size: 'row' }),
                    'size-6 shrink-0 cursor-pointer rounded-full',
                  )}
                >
                  <Icon className="size-3.5" />
                </button>
              </span>
            )
          })}
        </div>

        {todayItems.length > 0 && (
          <Button
            data-action="clear-history"
            variant="basic"
            size="xs"
            aria-disabled={clearing || undefined}
            onClick={handleClearClick}
            className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest rounded-large active:rounded-small h-8 shrink-0 px-3.5 text-xs font-medium"
          >
            Clear all
          </Button>
        )}
      </footer>
    </div>
  )
}

type EntryDemoMode = 'idle' | 'alert' | 'flip' | 'progress'

export function ActivityCenterPage() {
  const toast = useToast()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [entryMode, setEntryMode] = useState<EntryDemoMode>('alert')
  const [popupSurface, setPopupSurface] = useState<'solid' | 'glass'>('glass')
  const [items, setItems] = useState<readonly DemoActivityItem[]>(INITIAL_ITEMS)
  const [selectValue, setSelectValue] = useState('rule')

  const running = entryMode === 'flip' || entryMode === 'progress'
  const attentionCount = items.filter(
    (item) => item.section === 'attention',
  ).length
  const hasUnread = items.some((item) => item.unread)
  const entryProps =
    entryMode === 'idle'
      ? { count: 0, unread: false, running: false, value: undefined }
      : entryMode === 'alert'
        ? {
            count: Math.max(1, attentionCount),
            unread: true,
            running: false,
            value: undefined,
          }
        : entryMode === 'flip'
          ? {
              count: attentionCount,
              unread: hasUnread,
              running: true,
              value: undefined,
            }
          : {
              count: attentionCount,
              unread: hasUnread,
              running: true,
              value: 63,
            }

  const handleMarkAllRead = () => {
    setItems((prev) => prev.map((item) => ({ ...item, unread: false })))
  }

  const handleClearHistory = () => {
    const previous = items
    const removedCount = items.filter((item) => item.section === 'today').length
    if (removedCount === 0) return

    setItems((prev) => prev.filter((item) => item.section !== 'today'))
    setPopoverOpen(false)
    toast.snackbar({
      message: `Cleared ${removedCount} history item(s)`,
      actionLabel: 'Undo',
      onAction: () => setItems(previous),
    })
  }

  const handleResetDemo = () => {
    setItems(INITIAL_ITEMS)
    setFilter('all')
    setEntryMode('alert')
  }

  return (
    <div
      className="flex flex-col gap-6"
      data-slot="gallery-activity-center-page"
    >
      <PageHeader
        eyebrow="Patterns · Activity & Overlays"
        title="Activity Center & Synced Pop Motion"
        description="Living reference for the titlebar Activity Center (bell entry + filterable Popover panel + floating NoticeStack) and the shared anchor-origin transform + opacity pop reveal synced across Popover, DropdownMenu, ContextMenu, Menubar, SplitButton, Select, and HoverCard without clipping superellipse(1.25) borders."
        badges={[
          'ActivityEntryButton',
          'PopoverContent',
          'NoticeCard',
          'getPopupRevealMotion()',
        ]}
      />

      {/* Interactive Titlebar Popover + Inline Anatomy */}
      <SpecimenCard
        title="Titlebar Activity Center (Desktop Popover)"
        description="Click the bell in the simulated titlebar to test the anchor-aligned Popover reveal emerging from the top-right edge (`align='end'`, `shape='largeIncreased'`). On mobile viewports, the app swaps this Popover for a bottom Drawer."
        slots={[
          'activity-entry-button',
          'popover-content',
          'activity-panel',
          'activity-section',
          'activity-event',
        ]}
        defaultSurface="canvas"
        controls={
          <div className="flex w-full flex-wrap items-center justify-between gap-4 text-xs font-medium">
            <div className="flex flex-wrap items-center gap-3">
              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={entryMode}
                onValueChange={(next) => {
                  if (
                    next === 'idle' ||
                    next === 'alert' ||
                    next === 'flip' ||
                    next === 'progress'
                  ) {
                    setEntryMode(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="idle">
                  Idle Bell
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="alert">
                  Alert (Ring)
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="flip">
                  Running (Flip)
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="progress">
                  Running (63%)
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>

              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={popupSurface}
                onValueChange={(next) => {
                  if (next === 'solid' || next === 'glass') {
                    setPopupSurface(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="solid">
                  Solid Surface
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="glass">
                  A17 Glass
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>
            </div>

            <Button size="xs" variant="basic" onClick={handleResetDemo}>
              <RefreshRounded className="size-3.5" />
              <span>Reset Demo Items</span>
            </Button>
          </div>
        }
        code={`<Popover open={open} onOpenChange={setOpen}>
  <PopoverTrigger asChild>
    <ActivityEntryButton
      label="Activity"
      expanded={open}
      count={attentionCount}
      unread={hasUnread}
      running={hasRunningTask}
    />
  </PopoverTrigger>
  {/* Transparent launcher-style shell: only the items float */}
  <PopoverContent
    surface={surface}
    align="end"
    className="h-[min(560px,80dvh)] w-96 overflow-visible rounded-none border-0 bg-transparent shadow-none backdrop-blur-none"
  >
    <ActivityPanel />
  </PopoverContent>
</Popover>`}
      >
        <div className="flex flex-col gap-6">
          {/* Simulated Window Titlebar + AppNavbar */}
          <div className="border-outline-variant/40 rounded-large overflow-hidden border">
            <div className="bg-primary-container text-on-primary-container flex h-10 items-center justify-between gap-3 px-3">
              <span className="truncate text-sm font-bold">Clash Nyanpasu</span>

              <div className="flex items-center gap-1">
                <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
                  <PopoverTrigger asChild>
                    <ActivityEntryButton
                      label="Open activity center"
                      expanded={popoverOpen}
                      {...entryProps}
                      className="text-on-primary-container hover:bg-on-primary-container/10 size-8 rounded-full"
                    />
                  </PopoverTrigger>
                  <PopoverContent
                    surface={popupSurface}
                    shape="extraLarge"
                    align="end"
                    sideOffset={8}
                    className={cn(
                      'h-[min(560px,80dvh)] w-96',
                      SHADE_SHELL_CLASS,
                    )}
                    aria-label="Activity center preview"
                  >
                    <ActivityPanelPreview
                      items={items}
                      filter={filter}
                      onFilterChange={setFilter}
                      running={running}
                      surface={popupSurface}
                      onMarkAllRead={handleMarkAllRead}
                      onClearHistory={handleClearHistory}
                      onClose={() => setPopoverOpen(false)}
                    />
                  </PopoverContent>
                </Popover>

                <span className="grid size-8 place-items-center rounded-full opacity-75">
                  <HorizontalRuleRounded className="size-4" />
                </span>
                <span className="grid size-8 place-items-center rounded-full opacity-75">
                  <CloseRounded className="size-4" />
                </span>
              </div>
            </div>

            <div className="bg-secondary-container text-on-secondary-container flex h-10 items-center gap-3 px-4 text-xs font-medium">
              <span className="opacity-75">Logs</span>
              <span className="bg-primary-container text-on-primary-container rounded-full px-3 py-1">
                Profiles
              </span>
              <span className="opacity-75">Proxies</span>
            </div>

            <div className="bg-surface-container-low dark:bg-surface text-on-surface-variant px-4 py-6 text-center text-xs">
              Click the notification bell in the top-right titlebar to pop open
              the Activity Center anchored to the trigger.
            </div>
          </div>

          {/* Always-visible Android 17 frosted glass shade & heads-up toast stack */}
          <div className="rounded-extra-large relative overflow-hidden p-5 sm:p-6">
            {/* Subtle theme-tinted backdrop so frosted glass blur & translucency read clearly */}
            <div
              aria-hidden
              className="from-primary-container/50 via-surface-container-low to-tertiary-container/45 pointer-events-none absolute inset-0 bg-gradient-to-br"
            />
            <div
              aria-hidden
              className="bg-secondary-container/55 pointer-events-none absolute -top-16 -right-12 size-64 rounded-full blur-3xl"
            />
            <div
              aria-hidden
              className="bg-primary/25 pointer-events-none absolute -bottom-16 left-8 size-72 rounded-full blur-3xl"
            />

            <div className="relative grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,24rem)_1fr]">
              <div className="flex h-[510px] flex-col">
                <ActivityPanelPreview
                  items={items}
                  filter={filter}
                  onFilterChange={setFilter}
                  running={running}
                  surface={popupSurface}
                  onMarkAllRead={handleMarkAllRead}
                  onClearHistory={handleClearHistory}
                />
              </div>

              <div className="flex flex-col gap-3">
                <div className="text-on-surface-variant text-xs font-semibold tracking-wide uppercase">
                  Floating Notice Overlay Stack ({popupSurface})
                </div>
                <NoticeStack>
                  <NoticeCard
                    tone="error"
                    surface={popupSurface}
                    meta="Update · 18:14"
                    icon={<ErrorOutlineRounded className="size-5" />}
                    title="Update failed"
                    body="Network timeout while downloading release manifest."
                    closeLabel="Dismiss"
                    onClose={() => {}}
                    secondaryAction={
                      <Button size="xs" variant="basic">
                        Details
                      </Button>
                    }
                    primaryAction={
                      <Button size="xs" variant="tonal">
                        Retry update
                      </Button>
                    }
                  />
                  <NoticeCard
                    tone="warning"
                    surface={popupSurface}
                    meta="Profile · 18:14"
                    icon={<WarningOutlineRounded className="size-5" />}
                    title='Subscription "Remote Profile" auto-update failed'
                    closeLabel="Dismiss"
                    onClose={() => {}}
                    primaryAction={
                      <Button size="xs" variant="basic">
                        Open
                      </Button>
                    }
                  />
                </NoticeStack>
                <p className="text-on-surface-variant text-xs leading-5">
                  ChromeOS / Launcher-menu style with no outer enclosing card:
                  the header pill, section pills, individual notification items,
                  and bottom <code>NotificationShelf</code> float directly over
                  the backdrop with <code>gap-0.5</code>, asymmetric stacked
                  corners (<code>28px / 8px</code>), pinned non-overscrolling
                  chrome, and solid fallbacks for{' '}
                  <code>prefers-reduced-transparency</code>.
                </p>
              </div>
            </div>
          </div>
        </div>
      </SpecimenCard>

      {/* Synced Pop Animation Playground */}
      <SpecimenCard
        title="Synced Popup Reveal Motion (getPopupRevealMotion)"
        description="Every floating overlay now shares the same anchor-origin scaleX/scaleY/x/y + opacity reveal driven by M3E expressive springs — preserving superellipse(1.25) borders and drop shadows with zero clip-path corner cutting. Popover uses defaultSpatial/Effects; menus, Select, and HoverCard use fastSpatial/Effects."
        slots={[
          'popover-content',
          'dropdown-menu-content',
          'select-content',
          'hover-card-content',
        ]}
        defaultSurface="nested-well"
        code={`// Shared helper in @nyanpasu/ui/m3e-motion
const reveal = getPopupRevealMotion({
  side,   // 'top' | 'bottom' | 'left' | 'right'
  speed: 'fast', // 'fast' (menus/select/hover) | 'default' (popover)
  reducedMotion,
})`}
      >
        <div className="flex flex-wrap items-center gap-4">
          <DropdownMenu align="start" surface={popupSurface}>
            <DropdownMenuTrigger asChild>
              <Button variant="tonal">
                <SettingsRounded className="size-4" />
                <span>DropdownMenu (Start)</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuGroup>
                <DropdownMenuItem>
                  <FolderOpenRounded className="size-4" />
                  <span>Import Local Profile</span>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  <EditRounded className="size-4" />
                  <span>Edit Active Config</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem>
                <ShareRounded className="size-4" />
                <span>Export Bundle</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu variant="launcher" align="end">
            <DropdownMenuTrigger asChild>
              <Button variant="stroked">
                <span>Launcher Menu (End)</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuGroup>
                <DropdownMenuItem>
                  <RefreshRounded className="size-5" />
                  <span>Sync Profiles</span>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  <SettingsRounded className="size-5" />
                  <span>Preferences</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="w-44">
            <Select value={selectValue} onValueChange={setSelectValue}>
              <SelectTrigger aria-label="Proxy mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent surface={popupSurface}>
                <SelectItem value="rule">Rule Mode</SelectItem>
                <SelectItem value="global">Global Mode</SelectItem>
                <SelectItem value="direct">Direct Mode</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <SplitButton variant="flat" size="sm">
            <SplitButtonAction>Apply</SplitButtonAction>
            <SplitButtonMenuTrigger aria-label="More apply options" />
            <SplitButtonMenuContent surface={popupSurface}>
              <SplitButtonMenuItem>Apply &amp; Reload Core</SplitButtonMenuItem>
              <SplitButtonMenuItem>Validate Only</SplitButtonMenuItem>
            </SplitButtonMenuContent>
          </SplitButton>

          <HoverCard>
            <HoverCardTrigger asChild>
              <Button variant="basic">HoverCard Preview</Button>
            </HoverCardTrigger>
            <HoverCardContent surface={popupSurface}>
              <div className="flex flex-col gap-1">
                <span className="text-on-surface text-sm font-semibold">
                  Tokyo-01 · Trojan
                </span>
                <span className="text-on-surface-variant text-xs">
                  Uses the same anchor-origin transform + opacity pop reveal as
                  Popover and DropdownMenu with unclipped superellipse borders.
                </span>
              </div>
            </HoverCardContent>
          </HoverCard>
        </div>
      </SpecimenCard>
    </div>
  )
}
