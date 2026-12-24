import Check from '~icons/material-symbols/check-circle-outline-rounded'
import Close from '~icons/material-symbols/close-rounded'
import DoneAll from '~icons/material-symbols/done-all-rounded'
import Download from '~icons/material-symbols/download-rounded'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import Chevron from '~icons/material-symbols/expand-more-rounded'
import Info from '~icons/material-symbols/info-outline-rounded'
import Clock from '~icons/material-symbols/schedule-rounded'
import Warning from '~icons/material-symbols/warning-outline-rounded'
import { cva } from 'class-variance-authority'
import { motion, useIsPresent, useReducedMotion } from 'motion/react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatBytes } from '@/utils/format-bytes'
import {
  Badge,
  BadgeDot,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuPillTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  LinearProgress,
  M3E_MOTION,
  noticeIconVariants,
  ScrollArea,
  useToast,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { ActivityAction } from './activity-action'
import { useActivityControls } from './activity-controls'
import {
  activityTime,
  groupNames,
  sourceName,
  translate,
} from './activity-messages'
import { useActivity, usePublish } from './activity-provider'
import {
  attention,
  clearable as canClear,
  freezeLocal,
  groupNotices,
  pending,
  selectHistory,
} from './activity-reducer'
import { SubscriptionRetry } from './subscription-retry'
import type { Notice, Source, Task } from './types'

/** Gap between the shelf capsule and the line where cards start tucking. */
const SHELF_GAP = 8
/** Width of one shelf icon slot: a 24px icon plus 4px spacing. */
const SHELF_ICON_SLOT = 28

/**
 * Shared enter/exit motion for floating shade surfaces. Only the always-mounted
 * header sets `trackExit` so dynamic items (cards, section pills, empty state)
 * can never leave `AnimatePresence` waiting if content changes mid-close (e.g.
 * clearing history swaps the list to the empty state while closing).
 */
function getShadeItemReveal(
  animate: boolean,
  isPresent: boolean,
  delay = 0,
  trackExit = false,
) {
  if (!animate) return {}
  return {
    variants: {
      closed: {
        opacity: 0,
        y: -12,
        scale: 0.94,
        transition: {
          y: M3E_MOTION.expressive.fastSpatial,
          scale: M3E_MOTION.expressive.fastSpatial,
          opacity: M3E_MOTION.expressive.fastEffects,
        },
      },
      open: {
        opacity: 1,
        y: 0,
        scale: 1,
        transition: {
          y: { ...M3E_MOTION.expressive.defaultSpatial, delay },
          scale: { ...M3E_MOTION.expressive.defaultSpatial, delay },
          opacity: { ...M3E_MOTION.expressive.defaultEffects, delay },
        },
      },
    },
    initial: 'closed' as const,
    animate: trackExit || isPresent ? ('open' as const) : ('closed' as const),
    ...(trackExit ? { exit: 'closed' as const } : {}),
  }
}

const staggerDelay = (order: number) => Math.min(order * 0.024, 0.12)

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))
const clamp01 = (value: number) => clamp(value, 1)

const filters = {
  all: m.activity_all,
  core: m.activity_core,
  profile: m.activity_profile,
  update: m.activity_update,
  sync: m.activity_sync,
  service: m.activity_service,
} as const

const statuses = {
  running: m.activity_running,
  queued: m.activity_queued,
  failed: m.activity_failed,
  succeeded: m.activity_done,
  cancelled: m.activity_cancelled,
}

const icons = {
  error: ErrorIcon,
  warning: Warning,
  info: Info,
  success: Check,
  running: Download,
  queued: Clock,
  cancelled: Info,
  failed: ErrorIcon,
  succeeded: Check,
}

const tones = {
  running: 'info',
  queued: 'info',
  failed: 'error',
  succeeded: 'success',
  cancelled: 'info',
  error: 'error',
  warning: 'warning',
  info: 'info',
  success: 'success',
} as const

const floatingSurfaceItemVariants = cva('border-0', {
  variants: {
    surface: {
      glass: [
        'shadow-shadow/12 dark:shadow-shadow/40 shadow-md',
        'bg-surface-container-lowest dark:bg-surface-container-high',
        'supports-[backdrop-filter]:bg-surface-container-lowest/68 dark:supports-[backdrop-filter]:bg-surface-container-high/62',
        'supports-[backdrop-filter]:backdrop-blur-2xl motion-reduce:backdrop-blur-none',
        '[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-lowest',
        'dark:[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-high',
        'contrast-more:bg-surface-container-lowest dark:contrast-more:bg-surface-container-high',
        'contrast-more:border-outline-variant contrast-more:border',
      ],
      solid: [
        'bg-surface-container-lowest dark:bg-surface-container-high',
        'shadow-shadow/15 dark:shadow-shadow/40 shadow-sm',
        'contrast-more:border-outline-variant contrast-more:border',
      ],
    },
  },
  defaultVariants: {
    surface: 'glass',
  },
})

function stackedCardRadius(index: number, total: number): string {
  if (total <= 1) return 'rounded-extra-large'
  if (index === 0) return 'rounded-t-extra-large rounded-b-small'
  if (index === total - 1) return 'rounded-t-small rounded-b-extra-large'
  return 'rounded-small'
}

interface ShelfIconEntry {
  id: string
  status: keyof typeof icons
  title: string
}

function StatusIcon({
  status,
  slot,
  className,
}: {
  status: keyof typeof icons
  slot?: string
  className?: string
}) {
  const Icon = icons[status]
  return (
    <span
      aria-hidden
      data-slot={slot}
      className={cn(
        noticeIconVariants({ tone: tones[status], size: 'row' }),
        'mt-0.5 size-9 shrink-0 rounded-full',
        className,
      )}
    >
      <Icon className="size-4.5" />
    </span>
  )
}

function TargetDetails({
  id,
  label,
  children,
}: {
  id: string
  label: ReactNode
  children: ReactNode
}) {
  const { target } = useActivity()
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const element = ref.current
    if (element && target === id) {
      element.open = true
      element.scrollIntoView({ block: 'nearest' })
      element.querySelector('summary')?.focus({ preventScroll: true })
    }
  }, [id, target])
  return (
    <details ref={ref} className="group">
      <summary className="flex cursor-pointer list-none items-start gap-1">
        {label}
        <Chevron className="mt-1 size-4 shrink-0 group-open:rotate-180" />
      </summary>
      {children}
    </details>
  )
}

function TaskCard({
  task,
  index,
  total,
  surface,
  animate,
  isPresent,
  revealOrder,
  clearable,
  registerRef,
}: {
  task: Task
  index: number
  total: number
  surface: 'solid' | 'glass'
  animate: boolean
  isPresent: boolean
  revealOrder: number
  clearable?: boolean
  registerRef: (el: HTMLElement | null) => void
}) {
  const { tasks } = useActivity()
  const children = tasks
    .filter((t) => t.parentId === task.id)
    .sort((a, b) => a.startedAt - b.startedAt)
  const p = task.progress
  const title = translate(task.title)
  let result: string = statuses[task.status]()
  if (p?.bytes) result = formatBytes(p.done) + ' / ' + formatBytes(p.total)
  else if (p) result = m.activity_completed({ done: p.done, total: p.total })

  const label = (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      <StatusIcon status={task.status} slot="activity-event-icon" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-sm leading-5 font-semibold">
          {!task.seen && !pending(task) && <BadgeDot variant="primary" />}
          <span className="min-w-0 flex-1">{title}</span>
        </div>
        <div className="text-on-surface-variant flex flex-wrap items-center gap-x-2 text-xs leading-4 tabular-nums">
          <span>{result}</span>
          {!!p?.rate && pending(task) && <span>{formatBytes(p.rate)}/s</span>}
          {!!p?.failed && (
            <span className="text-error">
              {m.activity_failed()} {p.failed}
            </span>
          )}
        </div>
        {task.detail && (
          <p className="text-error mt-0.5 text-xs leading-4">{task.detail}</p>
        )}
        {(pending(task) || !!p?.failed) && (
          <div className="mt-2.5">
            <LinearProgress
              aria-label={title}
              indeterminate={!p?.total}
              value={p?.total ? (100 * p.done) / p.total : 0}
            />
          </div>
        )}
      </div>
    </div>
  )

  return (
    <motion.article
      ref={registerRef}
      {...getShadeItemReveal(animate, isPresent, staggerDelay(revealOrder))}
      data-slot="activity-task"
      data-shade-item
      data-shade-id={task.id}
      data-clearable={clearable ? 'true' : undefined}
      data-glass-surface={surface === 'glass' ? 'true' : undefined}
      className={cn(
        'flex origin-top flex-col gap-2 px-4 py-3.5 transition-colors',
        stackedCardRadius(index, total),
        floatingSurfaceItemVariants({ surface }),
      )}
    >
      {children.length > 0 ? (
        <TargetDetails id={task.id} label={label}>
          <ul className="mt-2 space-y-1.5 ps-11">
            {children.map((t) => (
              <li key={t.id} className="flex items-center gap-2 text-xs">
                <StatusIcon
                  status={t.status}
                  className="mt-0 size-6 [&>svg]:size-3.5"
                />
                <div className="min-w-0 flex-1">
                  {translate(t.title)}
                  {t.detail && <p className="text-error">{t.detail}</p>}
                </div>
                {t.action && <ActivityAction action={t.action} />}
                <span className="text-on-surface-variant">
                  {statuses[t.status]()}
                </span>
              </li>
            ))}
          </ul>
        </TargetDetails>
      ) : (
        label
      )}
      {task.action && (
        <div className="flex justify-end pt-0.5">
          <ActivityAction action={task.action} />
        </div>
      )}
    </motion.article>
  )
}

function EventCard({
  group,
  index,
  total,
  surface,
  animate,
  isPresent,
  revealOrder,
  clearable,
  registerRef,
}: {
  group: Notice[]
  index: number
  total: number
  surface: 'solid' | 'glass'
  animate: boolean
  isPresent: boolean
  revealOrder: number
  clearable?: boolean
  registerRef: (el: HTMLElement | null) => void
}) {
  const notice = group[0]
  const controls = useActivityControls()
  const publish = usePublish()
  const canDismiss =
    controls?.canDismiss &&
    group.some((n) => n.version && !n.dismissedRevision && attention(n))
  const batch = useActivity().tasks.find(
    (t) => t.id === notice.key && !t.parentId,
  )
  if (batch && attention(notice)) {
    return (
      <TaskCard
        task={batch}
        index={index}
        total={total}
        surface={surface}
        animate={animate}
        isPresent={isPresent}
        revealOrder={revealOrder}
        clearable={clearable}
        registerRef={registerRef}
      />
    )
  }

  const cardId = notice.groupKey ?? notice.key
  const grouped = group.length > 1
  const unread = group.some((n) => n.seenRevision < n.revision)
  const title = grouped
    ? m.activity_group({ count: group.length })
    : translate(notice.title)
  const body = grouped
    ? groupNames(group)
    : notice.body && translate(notice.body)

  const label = (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      <StatusIcon status={notice.severity} slot="activity-event-icon" />
      <div className="min-w-0 flex-1">
        <div className="text-on-surface-variant flex min-w-0 items-center justify-between gap-2 text-xs leading-4">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{sourceName(notice.source)}</span>
            <span aria-hidden>·</span>
            <time className="shrink-0 tabular-nums">
              {activityTime(notice.updatedAt)}
            </time>
            {!grouped && notice.count > 1 && notice.state !== 'resolved' && (
              <span className="shrink-0 tabular-nums">×{notice.count}</span>
            )}
            {unread && <BadgeDot variant="primary" />}
          </div>
        </div>

        <div
          className={cn(
            'mt-0.5 text-sm leading-5',
            unread
              ? 'text-on-surface font-semibold'
              : 'text-on-surface font-medium',
          )}
        >
          {title}
        </div>

        {body && (
          <p className="text-on-surface-variant mt-0.5 text-xs leading-4">
            {body}
          </p>
        )}
      </div>
    </div>
  )

  const hasActions =
    canDismiss ||
    (!grouped && Boolean(notice.actions?.length)) ||
    (Boolean(notice.subscription) && attention(notice))

  return (
    <motion.article
      ref={registerRef}
      {...getShadeItemReveal(animate, isPresent, staggerDelay(revealOrder))}
      data-slot="activity-event"
      data-shade-item
      data-shade-id={cardId}
      data-clearable={clearable ? 'true' : undefined}
      data-glass-surface={surface === 'glass' ? 'true' : undefined}
      className={cn(
        'flex origin-top flex-col gap-2 px-4 py-3.5 transition-colors',
        stackedCardRadius(index, total),
        floatingSurfaceItemVariants({ surface }),
      )}
    >
      {grouped ? (
        <TargetDetails id={cardId} label={label}>
          <div className="mt-1.5 space-y-1">
            {group.map((n) => (
              <div
                key={n.key}
                className="flex items-center justify-between gap-2 ps-12 text-xs"
              >
                <span className="min-w-0 truncate">
                  {n.subscription?.name ?? translate(n.title)}
                </span>
                {n.actions?.map((action) => (
                  <ActivityAction
                    key={action.kind}
                    notice={n}
                    action={action}
                  />
                ))}
              </div>
            ))}
          </div>
        </TargetDetails>
      ) : (
        label
      )}

      {hasActions && (
        <div className="flex flex-wrap justify-end gap-1.5 pt-0.5">
          {!grouped &&
            notice.actions?.map((action) => (
              <ActivityAction
                key={action.kind}
                notice={notice}
                action={action}
              />
            ))}
          {canDismiss && (
            <Button
              size="xs"
              variant="basic"
              onClick={() => {
                for (const n of group)
                  if (n.version && !n.dismissedRevision)
                    publish({ type: 'dismiss', key: n.key })
              }}
            >
              {m.activity_silence()}
            </Button>
          )}
          {notice.subscription && attention(notice) && (
            <SubscriptionRetry group={group} />
          )}
        </div>
      )}
    </motion.article>
  )
}

function Section({
  id,
  title,
  surface,
  animate,
  isPresent,
  revealOrder,
  allClearable,
  children,
}: {
  id: string
  title: string
  surface: 'solid' | 'glass'
  animate: boolean
  isPresent: boolean
  revealOrder: number
  allClearable?: boolean
  children: ReactNode
}) {
  return (
    <section
      data-slot="activity-section"
      data-section={id}
      className="mb-3 last:mb-0"
    >
      <motion.h3
        {...getShadeItemReveal(animate, isPresent, staggerDelay(revealOrder))}
        data-shade-item
        data-clearable={allClearable ? 'true' : undefined}
        data-glass-surface={surface === 'glass' ? 'true' : undefined}
        className={cn(
          'text-on-surface-variant mb-1.5 inline-flex w-fit origin-top items-center rounded-full px-3 py-1 text-[11px] font-medium',
          floatingSurfaceItemVariants({ surface }),
        )}
      >
        {title}
      </motion.h3>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  )
}

export function ActivityPanel({
  running,
  surface = 'glass',
}: {
  running: Task[]
  surface?: 'solid' | 'glass'
}) {
  const state = useActivity()
  const controls = useActivityControls()
  const publish = usePublish()
  const { snackbar } = useToast()
  const reducedMotion = Boolean(useReducedMotion())
  const isPresent = useIsPresent()
  const animateItems = surface === 'glass' && !reducedMotion
  const [filter, setFilter] = useState<keyof typeof filters>('all')
  const [clearing, setClearing] = useState(false)
  const [canScroll, setCanScroll] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  const shelfRef = useRef<HTMLElement>(null)
  const historyLabelRef = useRef<HTMLSpanElement>(null)
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map())
  const shelfIconRefs = useRef<Map<string, HTMLElement>>(new Map())
  const clearTimerRef = useRef<number | null>(null)
  const commitClearRef = useRef<(() => void) | null>(null)

  const match = ({ source }: { source: Source }) =>
    filter === 'all' || filter === source
  const needs = state.notices.filter(attention).filter(match)
  const groups = groupNotices(needs)
  const active = running
    .filter(match)
    .filter((t) => !needs.some((n) => n.key === t.id))
  const history = selectHistory(state, Date.now()).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  )
  const today = new Date().toLocaleDateString(getLocale())
  const days = Object.groupBy(history.filter(match), (item) =>
    new Date(item.updatedAt).toLocaleDateString(getLocale()),
  )
  const clearable =
    controls &&
    (controls.readOnly ||
      controls.state !== 'ready' ||
      controls.canClear === false)
      ? 0
      : history.filter(canClear).length

  const close = () => publish({ type: 'panel', open: false })

  // Ordered icon metadata mirrored inside the pinned NotificationShelf.
  const shelfEntries: ShelfIconEntry[] = [
    ...groups.map((group) => {
      const first = group[0]
      const batch = state.tasks.find((t) => t.id === first.key && !t.parentId)
      if (batch && attention(first)) {
        return {
          id: batch.id,
          status: batch.status,
          title: translate(batch.title),
        }
      }
      return {
        id: first.groupKey ?? first.key,
        status: first.severity,
        title:
          group.length > 1
            ? m.activity_group({ count: group.length })
            : translate(first.title),
      }
    }),
    ...active.map((task) => ({
      id: task.id,
      status: task.status,
      title: translate(task.title),
    })),
    ...Object.values(days).flatMap((items) =>
      (items ?? []).map((item) =>
        'id' in item
          ? {
              id: item.id,
              status: item.status,
              title: translate(item.title),
            }
          : {
              id: item.groupKey ?? item.key,
              status: item.severity,
              title: translate(item.title),
            },
      ),
    ),
  ]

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

  // Scroll-driven shelf choreography (AOSP NotificationShelf). Runs once per
  // frame and writes styles directly, so scrolling never re-renders React.
  // Geometry comes from untransformed offsets so popover reveals and tuck
  // scaling cannot feed back into the calculation.
  // Tuck writes individual `scale` (not `transform`) so it composes cleanly
  // with motion.article's reveal `transform` and Clear all's `translate`.
  const layoutShelf = useCallback(() => {
    const viewport = scrollRef.current
    const content = contentRef.current
    const shelf = shelfRef.current
    if (!viewport || !content || !shelf) return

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
        item.style.scale = String(1 - tuck * 0.04)
        item.dataset.tucked = ''
      } else if (item.dataset.tucked !== undefined) {
        item.style.opacity = ''
        item.style.scale = ''
        delete item.dataset.tucked
      }

      const id = item.dataset.shadeId
      const slot = id ? shelfIconRefs.current.get(id) : undefined
      if (!slot) continue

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
    const updateCanScroll = () => {
      const next = viewport.scrollHeight - viewport.clientHeight > 1
      setCanScroll((prev) => (prev === next ? prev : next))
    }

    const schedule = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        layoutShelf()
      })
    }

    const handleResize = () => {
      updateCanScroll()
      schedule()
    }

    // Header and shelf sit outside the scroller, so forward wheel input over
    // them back into the viewport instead of scrolling anything behind.
    const forwardWheel = (event: WheelEvent) => {
      event.preventDefault()
      viewport.scrollBy({ top: event.deltaY })
    }
    const pinned = [headerRef.current, shelfRef.current]

    updateCanScroll()
    layoutShelf()
    viewport.addEventListener('scroll', schedule, { passive: true })
    for (const element of pinned) {
      element?.addEventListener('wheel', forwardWheel, { passive: false })
    }
    const observer = new ResizeObserver(handleResize)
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
  }, [layoutShelf, state, filter, running])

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

  const commitClear = (snapshot: typeof state, count: number) => {
    close()
    if (controls) {
      controls.clear(snapshot)
      return
    }
    publish({ type: 'clear', selection: snapshot })
    snackbar({
      message: m.activity_cleared({ count }),
      actionLabel: m.activity_undo(),
      onAction: () => publish({ type: 'restore', snapshot }),
    })
  }

  const handleClearClick = () => {
    if (clearing || clearTimerRef.current !== null || clearable === 0) return
    const snapshot = freezeLocal(state, Date.now())
    const count = clearable
    const runCommit = () => commitClear(snapshot, count)

    if (reducedMotion) {
      runCommit()
      return
    }

    const sweep = Array.from(
      contentRef.current?.querySelectorAll<HTMLElement>(
        '[data-clearable="true"]',
      ) ?? [],
    ).reverse()

    if (sweep.length === 0) {
      runCommit()
      return
    }

    setClearing(true)
    const staggerMs = 45
    const durationMs = 260
    const easing = 'cubic-bezier(0.3, 0, 0.8, 0.15)'

    // Sweep bottom-to-top using individual `translate` so it composes with
    // `layoutShelf()`'s `transform: scale()` instead of overwriting it.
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
    shelfRef.current
      ?.querySelector<HTMLElement>('[data-action="clear-history"]')
      ?.animate(
        [
          { opacity: 1, scale: 1 },
          { opacity: 0, scale: 0.85 },
        ],
        {
          duration: 200,
          delay: Math.max(0, totalMs - 200),
          easing,
          fill: 'forwards',
        },
      )

    commitClearRef.current = runCommit
    clearTimerRef.current = window.setTimeout(() => {
      clearTimerRef.current = null
      commitClearRef.current = null
      setClearing(false)
      runCommit()
    }, totalMs)
  }

  const activeFilterLabel = filters[filter]()
  const hasAnyItem =
    needs.length > 0 || active.length > 0 || Object.keys(days).length > 0
  let revealCursor = 1

  return (
    <div
      data-slot="activity-panel"
      className="text-on-surface relative flex min-h-34 flex-auto flex-col"
    >
      {/* Fixed floating header pill — pinned outside the scroller so overscroll never moves it */}
      <motion.header
        ref={headerRef}
        {...getShadeItemReveal(animateItems, isPresent, 0, true)}
        data-glass-surface={surface === 'glass' ? 'true' : undefined}
        className={cn(
          'absolute inset-x-2 top-2 z-20 flex h-12 items-center justify-between gap-2 rounded-full pr-2 pl-4',
          floatingSurfaceItemVariants({ surface }),
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-base font-semibold tracking-tight">
            {m.activity_title()}
          </h2>
          {groups.length > 0 && (
            <Badge size="sm" variant="primary">
              {groups.length}
            </Badge>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <DropdownMenu align="end" surface={surface} density="compact">
            <DropdownMenuPillTrigger
              aria-label={m.traffic_filters_label()}
              className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest h-8 px-3 text-xs font-medium"
            >
              <span>{activeFilterLabel}</span>
            </DropdownMenuPillTrigger>
            <DropdownMenuContent className="min-w-36 border-0">
              <DropdownMenuRadioGroup
                value={filter}
                onValueChange={(next) =>
                  setFilter(next as keyof typeof filters)
                }
              >
                {(Object.keys(filters) as (keyof typeof filters)[]).map(
                  (id) => (
                    <DropdownMenuRadioItem key={id} value={id}>
                      {filters[id]()}
                    </DropdownMenuRadioItem>
                  ),
                )}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            size="xs"
            variant="basic"
            icon
            aria-label={m.activity_read()}
            title={m.activity_read()}
            disabled={controls?.state === 'stale'}
            className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest size-8 rounded-full"
            onClick={() => publish({ type: 'read' })}
          >
            <DoneAll className="size-4" />
          </Button>
          <Button
            size="xs"
            variant="basic"
            icon
            aria-label={m.common_close()}
            className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest size-8 rounded-full"
            onClick={close}
          >
            <Close className="size-4" />
          </Button>
        </div>
      </motion.header>

      {/* Enable viewport edge fade only while overflowing so resting cards keep real backdrop-blur */}
      <ScrollArea
        fade={canScroll ? 'vertical' : 'none'}
        fadeSize={52}
        fadeTopOffset={12}
        fadeBottomOffset={14}
        hideScrollbar
        viewportRef={scrollRef}
        viewportClassName="relative scroll-pt-16 scroll-pb-18 overflow-x-hidden overscroll-none wrap-anywhere"
        className="min-h-0 flex-auto"
      >
        <div ref={contentRef} className="px-2 pt-16 pb-18">
          {controls && (controls.state !== 'ready' || controls.readOnly) && (
            <div
              role="status"
              className="bg-surface-container-high text-on-surface rounded-large mb-2 flex items-center justify-between gap-2 px-4 py-3 text-sm"
            >
              {controls.state === 'loading' && m.activity_loading()}
              {controls.state === 'ready' && m.activity_read_only()}
              {controls.state === 'stale' && (
                <>
                  <span>{m.activity_stale()}</span>
                  <Button
                    variant="tonal"
                    size="xs"
                    onClick={() => controls.refresh()}
                  >
                    {m.activity_retry()}
                  </Button>
                </>
              )}
            </div>
          )}
          {needs.length > 0 && (
            <Section
              id="attention"
              title={m.activity_attention() + ' · ' + groups.length}
              surface={surface}
              animate={animateItems}
              isPresent={isPresent}
              revealOrder={revealCursor++}
            >
              {groups.map((group, idx) => {
                const key = group[0].groupKey ?? group[0].key
                const batch = state.tasks.find(
                  (t) => t.id === group[0].key && !t.parentId,
                )
                const refId = batch && attention(group[0]) ? batch.id : key
                return (
                  <EventCard
                    key={key}
                    group={group}
                    index={idx}
                    total={groups.length}
                    surface={surface}
                    animate={animateItems}
                    isPresent={isPresent}
                    revealOrder={revealCursor++}
                    registerRef={registerRef(cardRefs, refId)}
                  />
                )
              })}
            </Section>
          )}

          {active.length > 0 && (
            <Section
              id="running"
              title={m.activity_running() + ' · ' + active.length}
              surface={surface}
              animate={animateItems}
              isPresent={isPresent}
              revealOrder={revealCursor++}
            >
              {active.map((task, idx) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  index={idx}
                  total={active.length}
                  surface={surface}
                  animate={animateItems}
                  isPresent={isPresent}
                  revealOrder={revealCursor++}
                  registerRef={registerRef(cardRefs, task.id)}
                />
              ))}
            </Section>
          )}

          {Object.entries(days).map(([date, items]) => {
            const list = items ?? []
            const allClearable = list.length > 0 && list.every(canClear)
            return (
              <Section
                key={date}
                id={`day-${date}`}
                title={date === today ? m.activity_today() : date}
                surface={surface}
                animate={animateItems}
                isPresent={isPresent}
                revealOrder={revealCursor++}
                allClearable={allClearable}
              >
                {list.map((item, idx) =>
                  'id' in item ? (
                    <TaskCard
                      key={item.id}
                      task={item}
                      index={idx}
                      total={list.length}
                      surface={surface}
                      animate={animateItems}
                      isPresent={isPresent}
                      revealOrder={revealCursor++}
                      clearable={canClear(item)}
                      registerRef={registerRef(cardRefs, item.id)}
                    />
                  ) : (
                    <EventCard
                      key={item.key}
                      group={[item]}
                      index={idx}
                      total={list.length}
                      surface={surface}
                      animate={animateItems}
                      isPresent={isPresent}
                      revealOrder={revealCursor++}
                      clearable={canClear(item)}
                      registerRef={registerRef(cardRefs, item.key)}
                    />
                  ),
                )}
              </Section>
            )
          })}

          {!hasAnyItem &&
            isPresent &&
            (!controls || controls.state === 'ready') && (
              <motion.p
                {...getShadeItemReveal(
                  animateItems,
                  isPresent,
                  staggerDelay(revealCursor),
                )}
                data-shade-item
                data-glass-surface={surface === 'glass' ? 'true' : undefined}
                className={cn(
                  'text-on-surface-variant rounded-extra-large py-12 text-center text-sm',
                  floatingSurfaceItemVariants({ surface }),
                )}
              >
                {filter === 'all' ? m.activity_empty() : m.activity_filtered()}
              </motion.p>
            )}
        </div>
      </ScrollArea>

      {/* Scroll-driven AOSP NotificationShelf — pinned outside scroller like the header */}
      <motion.footer
        ref={shelfRef}
        {...getShadeItemReveal(
          animateItems,
          isPresent,
          staggerDelay(revealCursor + 1),
        )}
        data-slot="activity-notification-shelf"
        data-glass-surface={surface === 'glass' ? 'true' : undefined}
        className={cn(
          'absolute inset-x-2 bottom-2 z-20 flex min-h-11 items-center justify-between gap-2 rounded-full px-3 py-1.5',
          floatingSurfaceItemVariants({ surface }),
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
            {history.length} · {m.activity_history()}
          </span>
          {shelfEntries.map((entry) => {
            const Icon = icons[entry.status]
            return (
              <span
                key={entry.id}
                ref={registerRef(shelfIconRefs, entry.id)}
                inert
                className="flex w-0 shrink-0 justify-center opacity-0"
              >
                <button
                  type="button"
                  title={entry.title}
                  aria-label={entry.title}
                  onClick={() => scrollToCard(entry.id)}
                  className={cn(
                    noticeIconVariants({
                      tone: tones[entry.status],
                      size: 'row',
                    }),
                    'size-6 shrink-0 cursor-pointer rounded-full',
                  )}
                >
                  <Icon className="size-3.5" />
                </button>
              </span>
            )
          })}
        </div>

        {clearable > 0 && (
          <Button
            data-action="clear-history"
            variant="basic"
            size="xs"
            aria-disabled={clearing || undefined}
            onClick={handleClearClick}
            className="bg-surface-container-highest/65 text-on-surface hover:bg-surface-container-highest rounded-large active:rounded-small h-8 shrink-0 px-3.5 text-xs font-medium"
          >
            {m.activity_clear({ count: clearable })}
          </Button>
        )}
      </motion.footer>
    </div>
  )
}
