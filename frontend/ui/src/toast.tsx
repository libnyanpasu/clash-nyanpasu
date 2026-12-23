import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { FLOATING_LAYER_Z, useFloatingBottomInset } from './floating-inset'
import { M3E_MOTION } from './m3e-motion'

/** Fixed Android-aligned durations (`LENGTH_SHORT` / `LENGTH_LONG`). */
export const TOAST_DURATION_MS = {
  short: 2000,
  long: 3500,
} as const

export type ToastDuration = keyof typeof TOAST_DURATION_MS
export type ToastTone = 'default' | 'error'
export type ToastStrategy = 'queue' | 'replace'

export const toastSurfaceVariants = cva(
  [
    'inline-flex max-w-[min(32rem,calc(100vw-2rem))] items-center gap-2 rounded-full',
    'text-xs leading-5 font-medium shadow-lg sm:text-sm',
  ],
  {
    variants: {
      tone: {
        default: [
          'border border-outline-variant/40 bg-surface-container-lowest text-on-surface shadow-shadow/12',
          'dark:border-outline-variant/50 dark:bg-surface-container-highest dark:text-white dark:shadow-shadow/45',
        ],
        error: 'bg-error-container text-on-error-container shadow-shadow/20',
      },
      interactive: {
        true: 'pointer-events-auto ps-4 pe-1.5 py-1.5',
        false: 'pointer-events-none px-4 py-2',
      },
    },
    defaultVariants: {
      tone: 'default',
      interactive: false,
    },
  },
)

const toastActionVariants = cva(
  [
    'inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-full px-3',
    'text-xs font-semibold whitespace-nowrap transition-colors motion-reduce:transition-none',
    'outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
  ],
  {
    variants: {
      tone: {
        default:
          'text-primary hover:bg-primary/12 focus-visible:outline-primary dark:hover:bg-primary/16',
        error:
          'text-on-error-container hover:bg-on-error-container/14 focus-visible:outline-on-error-container',
      },
    },
    defaultVariants: {
      tone: 'default',
    },
  },
)

export interface ToastOptions {
  /** Primary toast message content. */
  message: ReactNode
  /**
   * Optional compact title rendered inline before the message (or above on
   * multi-line). Omit it unless it adds information the message lacks; see
   * "Toast copy" in docs/development/design-language.md.
   */
  title?: ReactNode
  /** Optional small leading icon. */
  icon?: ReactNode
  /** Visual tone (`'default'` inverse-surface or `'error'` error-container). */
  tone?: ToastTone
  /** Optional action button label (switches the pill to interactive mode). */
  actionLabel?: string
  /** Optional screen-reader label describing the action; defaults to `actionLabel`. */
  actionAltText?: string
  /** Callback invoked when the action button is activated. */
  onAction?: () => void
  /** `'short'` (2000ms), `'long'` (3500ms), or an explicit duration in ms. */
  duration?: ToastDuration | number
  /** Deduplication key; defaults to `message` when it is a string. */
  key?: string
  /** `'queue'` (Android default, capped) or `'replace'` current toast immediately. */
  strategy?: ToastStrategy
}

export interface ToastResult {
  id: string | null
  status: 'shown' | 'queued' | 'deduped' | 'dropped'
}

export interface ActiveToast {
  id: string
  key: string | null
  message: ReactNode
  title?: ReactNode
  icon?: ReactNode
  tone: ToastTone
  actionLabel?: string
  actionAltText?: string
  onAction?: () => void
  durationMs: number
  interactive: boolean
}

export interface ToastManager {
  /** Show a transient Android-style pill toast (supports optional action/close/tone). */
  show: (input: string | ToastOptions) => ToastResult
  /** Convenience alias for actionable/replacing toast feedback (replaces legacy Snackbar). */
  snackbar: (options: ToastOptions) => ToastResult
  /**
   * Cancel toast(s):
   * - `dismiss()` dismisses the active toast and advances the queue
   * - `dismiss(true)` clears the queue and dismisses the active toast
   * - `dismiss(id)` removes the matching active or queued toast
   */
  dismiss: (target?: boolean | string) => void
  /** Currently visible toast, or `null` when idle. */
  active: ActiveToast | null
  /** Number of pending toasts waiting behind the active slot. */
  queuedCount: number
  /** Count of bursts dropped by the `maxQueue` anti-spam cap in this provider. */
  droppedCount: number
}

const ToastContext = createContext<ToastManager | null>(null)

export function useToast(): ToastManager {
  const manager = useContext(ToastContext)

  if (!manager) {
    throw new Error('useToast must be used within a ToastProvider')
  }

  return manager
}

/** Pure presentational Toast pill surface (supports passive and actionable variants). */
export function ToastPill({
  message,
  title,
  icon,
  tone = 'default',
  actionLabel,
  actionAltText,
  onAction,
  className,
}: {
  message: ReactNode
  title?: ReactNode
  icon?: ReactNode
  tone?: ToastTone
  actionLabel?: string
  actionAltText?: string
  onAction?: () => void
  className?: string
}) {
  const interactive = Boolean(actionLabel)

  return (
    <div
      data-slot="toast"
      data-tone={tone}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      className={cn(toastSurfaceVariants({ tone, interactive }), className)}
    >
      {icon && (
        <span
          aria-hidden
          className="grid size-4 shrink-0 place-items-center opacity-85 [&>svg]:size-4"
        >
          {icon}
        </span>
      )}

      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        {title != null && (
          <span className="font-semibold text-current">{title}</span>
        )}
        <span className="line-clamp-2 min-w-0 wrap-break-word">{message}</span>
      </div>

      {actionLabel && (
        <button
          type="button"
          data-slot="toast-action"
          aria-label={actionAltText ?? actionLabel}
          onClick={onAction}
          className={toastActionVariants({ tone })}
        >
          {actionLabel}
        </button>
      )}
    </div>
  )
}

export interface ToastProviderProps {
  children: ReactNode
  /** Maximum pending items waiting behind the single active slot. Defaults to `3`. */
  maxQueue?: number
  /** Optional class override for the viewport container. */
  viewportClassName?: string
}

function resolveDurationMs(
  duration: ToastDuration | number | undefined,
  interactive: boolean,
  tone: ToastTone,
): number {
  if (typeof duration === 'number') return duration
  if (duration) return TOAST_DURATION_MS[duration]
  if (interactive) return 6000
  if (tone === 'error') return TOAST_DURATION_MS.long
  return TOAST_DURATION_MS.short
}

/**
 * Unified single-slot Toast host using the Android pill design language.
 *
 * - At most 1 toast is visible at any moment (never stacks a wall of alerts).
 * - Optional `title`, `actionLabel`, and `tone: 'error'` render inside the
 *   same morphing pill (no separate Snackbar surface or viewport).
 * - Replacing an active toast morphs the pill width smoothly via spring `layout`
 *   while cross-sliding inner content (`mode="popLayout"`).
 * - Automatically lifts above active bottom floating obstacles (`bar`, `dock`,
 *   and compact-viewport `fab`) registered through `FloatingInsetProvider`.
 */
export function ToastProvider({
  children,
  maxQueue = 3,
  viewportClassName,
}: ToastProviderProps) {
  const reducedMotion = Boolean(useReducedMotion())
  const { insetPx } = useFloatingBottomInset('toast')
  const [active, setActive] = useState<ActiveToast | null>(null)
  const [queuedCount, setQueuedCount] = useState(0)
  const [droppedCount, setDroppedCount] = useState(0)

  const shellRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<ActiveToast | null>(null)
  const queueRef = useRef<ActiveToast[]>([])
  const timerRef = useRef<number | null>(null)
  const nextIdRef = useRef(0)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const scheduleAdvanceRef = useRef<(durationMs: number) => void>(() => {})

  const showNext = useCallback(() => {
    clearTimer()
    const next = queueRef.current.shift() ?? null
    setQueuedCount(queueRef.current.length)
    activeRef.current = next
    setActive(next)
    if (next) {
      scheduleAdvanceRef.current(next.durationMs)
    }
  }, [clearTimer])

  useEffect(() => {
    scheduleAdvanceRef.current = (durationMs: number) => {
      clearTimer()
      timerRef.current = window.setTimeout(showNext, durationMs)
    }
  }, [clearTimer, showNext])

  useEffect(() => clearTimer, [clearTimer])

  const show = useCallback(
    (input: string | ToastOptions): ToastResult => {
      const options: ToastOptions =
        typeof input === 'string' ? { message: input } : input
      const tone: ToastTone = options.tone ?? 'default'
      const interactive = Boolean(options.actionLabel)
      const durationMs = resolveDurationMs(options.duration, interactive, tone)
      const strategy: ToastStrategy =
        options.strategy ??
        (interactive || tone === 'error' ? 'replace' : 'queue')
      const key =
        options.key ??
        (typeof options.message === 'string' ? options.message : null)

      // Deduplicate against currently visible toast: refresh its timer and give
      // a subtle tactile pulse so the user knows the repeat action registered.
      if (
        key !== null &&
        activeRef.current &&
        activeRef.current.key === key &&
        activeRef.current.tone === tone &&
        !interactive &&
        !activeRef.current.interactive
      ) {
        scheduleAdvanceRef.current(durationMs)
        if (!reducedMotion) {
          shellRef.current?.animate(
            [{ scale: 1 }, { scale: 1.05, offset: 0.4 }, { scale: 1 }],
            { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
          )
        }
        return { id: activeRef.current.id, status: 'deduped' }
      }

      nextIdRef.current += 1
      const entry: ActiveToast = {
        id: `toast-${nextIdRef.current}`,
        key,
        message: options.message,
        title: options.title,
        icon: options.icon,
        tone,
        actionLabel: options.actionLabel,
        actionAltText: options.actionAltText,
        onAction: options.onAction,
        durationMs,
        interactive,
      }

      if (!activeRef.current || strategy === 'replace') {
        activeRef.current = entry
        setActive(entry)
        scheduleAdvanceRef.current(durationMs)
        return { id: entry.id, status: 'shown' }
      }

      // Deduplicate against already queued items.
      if (
        key !== null &&
        queueRef.current.some((item) => item.key === key && item.tone === tone)
      ) {
        return { id: null, status: 'deduped' }
      }

      // Anti-spam cap: drop overflow bursts rather than queuing endlessly.
      if (queueRef.current.length >= maxQueue) {
        setDroppedCount((count) => count + 1)
        return { id: null, status: 'dropped' }
      }

      queueRef.current.push(entry)
      setQueuedCount(queueRef.current.length)
      return { id: entry.id, status: 'queued' }
    },
    [maxQueue, reducedMotion],
  )

  const snackbar = useCallback(
    (options: ToastOptions): ToastResult =>
      show({
        strategy: 'replace',
        ...options,
      }),
    [show],
  )

  const dismiss = useCallback(
    (target?: boolean | string) => {
      if (target === true) {
        queueRef.current = []
        setQueuedCount(0)
        showNext()
        return
      }
      if (typeof target === 'string') {
        if (activeRef.current?.id === target) {
          showNext()
          return
        }
        const nextQueue = queueRef.current.filter((item) => item.id !== target)
        if (nextQueue.length !== queueRef.current.length) {
          queueRef.current = nextQueue
          setQueuedCount(nextQueue.length)
        }
        return
      }
      showNext()
    },
    [showNext],
  )

  const manager = useMemo<ToastManager>(
    () => ({
      show,
      snackbar,
      dismiss,
      active,
      queuedCount,
      droppedCount,
    }),
    [show, snackbar, dismiss, active, queuedCount, droppedCount],
  )

  const shellTransition = reducedMotion
    ? M3E_MOTION.instant
    : {
        layout: M3E_MOTION.expressive.defaultSpatial,
        y: M3E_MOTION.expressive.defaultSpatial,
        scale: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  const contentTransition = reducedMotion
    ? M3E_MOTION.instant
    : {
        y: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  const bottomOffset =
    insetPx > 0
      ? `max(calc(var(--app-bottom-inset, 0px) + 24px), ${insetPx}px)`
      : 'calc(var(--app-bottom-inset, 0px) + 24px)'

  return (
    <ToastContext.Provider value={manager}>
      {children}

      <div
        data-slot="toast-viewport"
        data-floating-inset={insetPx}
        style={{
          bottom: bottomOffset,
          zIndex: FLOATING_LAYER_Z.toast,
        }}
        className={cn(
          'pointer-events-none fixed inset-x-0 flex justify-center px-4',
          'transition-[bottom] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
          viewportClassName,
        )}
      >
        <AnimatePresence>
          {active && (
            <motion.div
              ref={shellRef}
              key="toast-shell"
              layout={!reducedMotion}
              data-slot="toast"
              data-tone={active.tone}
              role={active.tone === 'error' ? 'alert' : 'status'}
              aria-live={active.tone === 'error' ? 'assertive' : 'polite'}
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 20, scale: 0.88 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 12, scale: 0.94 }
              }
              transition={shellTransition}
              style={{ borderRadius: 9999 }}
              className={cn(
                toastSurfaceVariants({
                  tone: active.tone,
                  interactive: active.interactive,
                }),
                'overflow-hidden',
              )}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={active.id}
                  initial={
                    reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }
                  }
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
                  transition={contentTransition}
                  className="flex min-w-0 items-center gap-2"
                >
                  {active.icon && (
                    <span
                      aria-hidden
                      className="grid size-4 shrink-0 place-items-center opacity-85 [&>svg]:size-4"
                    >
                      {active.icon}
                    </span>
                  )}

                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                    {active.title != null && (
                      <span className="font-semibold text-current">
                        {active.title}
                      </span>
                    )}
                    <span className="line-clamp-2 min-w-0 wrap-break-word">
                      {active.message}
                    </span>
                  </div>

                  {active.actionLabel && (
                    <button
                      type="button"
                      data-slot="toast-action"
                      aria-label={active.actionAltText ?? active.actionLabel}
                      onClick={() => {
                        active.onAction?.()
                        dismiss(active.id)
                      }}
                      className={toastActionVariants({ tone: active.tone })}
                    >
                      {active.actionLabel}
                    </button>
                  )}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  )
}
