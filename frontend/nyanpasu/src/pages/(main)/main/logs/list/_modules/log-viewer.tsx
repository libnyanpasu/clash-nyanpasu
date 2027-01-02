import ArrowDownwardRounded from '~icons/material-symbols/arrow-downward-rounded'
import DataObjectRounded from '~icons/material-symbols/data-object-rounded'
import DeleteSweepRounded from '~icons/material-symbols/delete-sweep-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { Button, buttonVariants } from '@nyanpasu/ui/button'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { SearchField } from '@nyanpasu/ui/search-field'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import LogLevelBadge from '../../_modules/log-level-badge'
import LogJson from './log-json'
import { LogsDockLabel } from './logs-chrome'

export const logPanelVariants = cva(
  'relative flex min-h-0 min-w-0 flex-1 flex-col',
)

const logFollowButtonVariants = cva([
  'bg-secondary-container text-on-secondary-container border-outline-variant/40',
  'hover:bg-secondary-container hover:brightness-95 dark:hover:brightness-105',
  'focus-visible:ring-primary focus-visible:ring-2',
  'h-11 min-w-11 shrink-0 gap-0 rounded-full border px-3 text-xs font-semibold shadow-lg',
  'shadow-shadow/15 dark:shadow-shadow/40',
])

export interface LogSearchError {
  title: string
  message: string
  onRetry: () => void
}

export function LogSearch({
  value,
  onChange,
  placeholder,
  loading = false,
  loadingMessage,
  error = null,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  loading?: boolean
  loadingMessage?: string
  error?: LogSearchError | null
}) {
  const reducedMotion = Boolean(useReducedMotion())

  return (
    <SearchField
      variant="glass"
      className="@container/field min-w-0 flex-1"
      data-slot="logs-search"
      aria-label={placeholder}
      placeholder={placeholder}
      value={value}
      maxLength={256}
      onValueChange={onChange}
      clearLabel={m.common_clear()}
      leading={
        <span
          className="relative grid size-5 place-items-center"
          title={loading ? loadingMessage : undefined}
        >
          <AnimatePresence initial={false} mode="popLayout">
            {loading ? (
              <motion.span
                key="loading"
                data-slot="logs-search-loading"
                className="text-primary flex items-center justify-center"
                initial={
                  reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }
                }
                animate={
                  reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }
                }
                exit={
                  reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }
                }
                transition={
                  reducedMotion
                    ? { opacity: M3E_MOTION.expressive.fastEffects }
                    : {
                        scale: M3E_MOTION.expressive.fastSpatial,
                        opacity: M3E_MOTION.expressive.fastEffects,
                      }
                }
              >
                <CircularProgress
                  indeterminate
                  size="sm"
                  showTrack={false}
                  className="size-5"
                  aria-hidden
                />
              </motion.span>
            ) : (
              <motion.span
                key="idle"
                className="text-on-surface-variant flex items-center justify-center"
                initial={
                  reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }
                }
                animate={
                  reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }
                }
                exit={
                  reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6 }
                }
                transition={
                  reducedMotion
                    ? { opacity: M3E_MOTION.expressive.fastEffects }
                    : {
                        scale: M3E_MOTION.expressive.fastSpatial,
                        opacity: M3E_MOTION.expressive.fastEffects,
                      }
                }
              >
                <SearchRounded aria-hidden className="size-5" />
              </motion.span>
            )}
          </AnimatePresence>

          {loading && loadingMessage && (
            <span role="status" className="sr-only">
              {loadingMessage}
            </span>
          )}
        </span>
      }
      trailing={
        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="error"
              data-slot="logs-search-error"
              className="flex shrink-0 items-center overflow-hidden"
              initial={
                reducedMotion
                  ? { opacity: 0, width: 'auto' }
                  : { opacity: 0, width: 0 }
              }
              animate={{ opacity: 1, width: 'auto' }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, width: 0 }}
              transition={
                reducedMotion
                  ? { opacity: M3E_MOTION.expressive.fastEffects }
                  : {
                      width: M3E_MOTION.expressive.defaultSpatial,
                      opacity: M3E_MOTION.expressive.defaultEffects,
                    }
              }
            >
              <div
                role="status"
                title={error.message}
                className={cn(
                  'bg-error-container text-on-error-container',
                  'flex h-9 items-center gap-2 rounded-full pr-0.5 pl-2.5 text-xs whitespace-nowrap',
                )}
              >
                <ErrorRounded aria-hidden className="size-4.5 shrink-0" />
                <span className="@max-[330px]/field:hidden">{error.title}</span>
                {error.message !== error.title && (
                  <span className="sr-only">{error.message}</span>
                )}
                <Button
                  size="xs"
                  variant="basic"
                  className={cn(
                    'bg-on-error-container text-error-container',
                    'hover:bg-on-error-container h-8 min-w-0 rounded-full px-3 text-xs font-semibold',
                    'hover:brightness-95 dark:hover:brightness-105',
                  )}
                  onClick={() => error.onRetry()}
                >
                  {m.logs_retry()}
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      }
    />
  )
}

export function LogErrorState({
  title,
  message,
  onRetry,
  retrying = false,
  actions,
}: {
  title: string
  message: string
  onRetry?: () => void
  retrying?: boolean
  actions?: ReactNode
}) {
  return (
    <div
      data-slot="logs-error-state"
      className="flex min-h-0 flex-1 items-center justify-center p-6 pb-20"
    >
      <EmptyState
        icon={ErrorOutlineRounded}
        message={
          <span className="text-on-surface text-base font-semibold">
            {title}
          </span>
        }
        description={
          <span className="block max-w-sm text-sm leading-relaxed">
            {message}
          </span>
        }
      >
        {onRetry && (
          <Button variant="tonal" disabled={retrying} onClick={onRetry}>
            {m.logs_retry()}
          </Button>
        )}
        {actions}
      </EmptyState>
    </div>
  )
}

export function LogClearButton({
  disabled,
  onClick,
  label = m.logs_clear_display(),
}: {
  disabled: boolean
  onClick: () => void
  label?: string
}) {
  return (
    <Button
      icon
      disabled={disabled}
      aria-disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
      className="focus-visible:ring-primary shrink-0 focus-visible:ring-2"
    >
      <DeleteSweepRounded aria-hidden className="size-5" />
    </Button>
  )
}

export function LogFollowButton({
  onClick,
  unseen = 0,
}: {
  onClick: () => void
  unseen?: number
}) {
  return (
    <Button
      variant="tonal"
      data-slot="logs-follow-button"
      onClick={onClick}
      aria-label={m.logs_follow_latest()}
      title={m.logs_follow_latest()}
      className={logFollowButtonVariants()}
    >
      <ArrowDownwardRounded aria-hidden className="size-5 shrink-0" />
      <LogsDockLabel
        labelKey={unseen > 0 ? 'unseen' : null}
        data-slot="logs-follow-unseen"
      >
        <span className="pr-0.5 pl-1.5 tabular-nums">
          {unseen > 99 ? '99+' : unseen}
        </span>
      </LogsDockLabel>
    </Button>
  )
}

// Most loads finish within a few frames; announcing one sooner only flashes
// the status line and shifts the rows that are about to enter.
const LOG_LOADING_DELAY_MS = 400

/** Whether a load has lasted long enough to announce. */
export function useSlowLoading(loading: boolean) {
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    setSlow(false)
    if (!loading) return
    const timer = setTimeout(() => setSlow(true), LOG_LOADING_DELAY_MS)
    return () => clearTimeout(timer)
  }, [loading])

  return loading && slow
}

// Matches `--animate-log-row-enter`.
const LOG_ROW_ENTER_MS = 300

/**
 * Tells whether a row arrived within the entrance window. A virtual list also
 * mounts rows as it scrolls to them, so mounting alone does not make a row
 * new; the window still covers rows mounted right after they arrive, such as
 * the latest rows the list jumps to after rendering its first page from the
 * top.
 */
export function useEnteringRows<T>(
  rows: readonly T[],
  getKey: (row: T) => string,
) {
  const settled = useRef<ReadonlySet<string>>(new Set())

  useEffect(() => {
    // Each update settles on its own; resetting a single timer would keep
    // a steady stream of logs entering forever.
    setTimeout(() => {
      settled.current = new Set(rows.map(getKey))
    }, LOG_ROW_ENTER_MS)
  }, [rows, getKey])

  return (row: T) => !settled.current.has(getKey(row))
}

const logVirtualItemVariants = cva('absolute top-0 left-0 w-full select-text', {
  variants: {
    entering: {
      true: 'animate-log-row-enter motion-reduce:animate-none',
    },
  },
})

/**
 * A row positioned by the virtual list. A row that arrives with the data
 * rises into place; the choice is kept from mount so later list renders
 * neither cut the entrance short nor replay it.
 */
export function LogVirtualItem({
  entering,
  className,
  ...props
}: ComponentProps<'div'> & { entering: boolean }) {
  const [enter] = useState(entering)

  return (
    <div
      data-slot="logs-virtual-item"
      className={cn(logVirtualItemVariants({ entering: enter }), className)}
      {...props}
    />
  )
}

// Every visible row has two action buttons. The shared Button keeps ripple
// state and motion per instance, which outweighs the rest of a row, so the
// inspect action uses a plain button with the same look.
const rowActionVariants = cva(
  `${buttonVariants({ icon: true })} focus-visible:ring-primary shrink-0 focus-visible:ring-2`,
)

export const LogRecord = memo(function LogRecord({
  time,
  timeTitle,
  level,
  stderr,
  target,
  message,
  raw,
  search,
  incomplete,
  incompleteTitle,
  loadRaw,
  expanded,
  onInspect,
}: {
  time: string
  timeTitle?: string
  level: string
  stderr?: boolean
  target?: string
  message: string
  /** The raw text, or a record to show as JSON when copied or inspected. */
  raw: unknown
  search: string
  incomplete?: boolean
  incompleteTitle?: string
  loadRaw?: () => Promise<unknown>
  expanded?: boolean
  onInspect?: () => void
}) {
  const [showJson, setShowJson] = useState(false)
  const showing = expanded ?? showJson
  const [loadedRaw, setLoadedRaw] = useState<string | null>(null)
  const [loadingRaw, setLoadingRaw] = useState(false)
  const [detailError, setDetailError] = useState(false)
  const loadingRawRef = useRef<Promise<string> | null>(null)
  useEffect(() => {
    if (!showing || !loadRaw) {
      setLoadedRaw(null)
      setDetailError(false)
      setLoadingRaw(false)
      loadingRawRef.current = null
      return
    }
    let disposed = false
    setLoadingRaw(true)
    setLoadedRaw(null)
    setDetailError(false)
    const pending = loadRaw()
    const formatted = pending.then(
      (value) =>
        typeof value === 'string' ? value : JSON.stringify(value, null, 2),
      (error) => {
        if (loadingRawRef.current === formatted) {
          loadingRawRef.current = null
        }
        throw error
      },
    )
    loadingRawRef.current = formatted
    formatted
      .then(
        (text) => {
          if (!disposed) setLoadedRaw(text)
        },
        () => {
          if (!disposed) setDetailError(true)
        },
      )
      .finally(() => {
        if (!disposed) setLoadingRaw(false)
      })
    return () => {
      disposed = true
    }
  }, [showing, loadRaw])
  const jsonId = useId()
  const [copyError, setCopyError] = useState(false)
  const rawText = () =>
    loadedRaw ?? (typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2))
  return (
    <article
      data-stderr={stderr || undefined}
      className="data-stderr:bg-error-container/20 group/log-record border-outline-variant/40 hover:bg-on-surface/4 focus-within:bg-on-surface/4 border-b px-3 py-2 text-sm transition-colors sm:px-4"
    >
      <div className="text-on-surface-variant flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1">
        <time title={timeTitle} className="font-mono text-xs tabular-nums">
          <HighlightText searchText={search}>{time || '—'}</HighlightText>
        </time>
        <LogLevelBadge searchText={search}>{level}</LogLevelBadge>
        {stderr && (
          <span className="bg-error-container text-on-error-container rounded-small px-1.5 py-0.5 font-mono text-xs font-semibold">
            STDERR
          </span>
        )}
        {target && (
          <span className="min-w-0 font-mono text-xs break-all">
            <HighlightText searchText={search}>{target}</HighlightText>
          </span>
        )}
        <div className="ml-auto flex shrink-0 opacity-0 transition-opacity group-focus-within/log-record:opacity-100 group-hover/log-record:opacity-100 [@media(hover:none)]:opacity-100">
          <CopyButton
            variant="basic"
            icon
            className={rowActionVariants()}
            copyLabel={m.logs_copy()}
            copiedLabel={m.logs_copied()}
            disabled={loadingRaw}
            onCopy={async () => {
              try {
                const text =
                  loadRaw && !loadedRaw
                    ? await (loadingRawRef.current ??
                        loadRaw().then((value) =>
                          typeof value === 'string'
                            ? value
                            : JSON.stringify(value, null, 2),
                        ))
                    : rawText()
                await writeClipboardText(text)
                setCopyError(false)
              } catch (error) {
                setCopyError(true)
                throw error
              }
            }}
          />
          <button
            type="button"
            aria-label={m.logs_view_json()}
            title={m.logs_view_json()}
            aria-expanded={showing}
            aria-controls={jsonId}
            className={rowActionVariants()}
            onClick={() => {
              if (expanded !== undefined || !showing) onInspect?.()
              if (expanded === undefined) setShowJson(!showJson)
            }}
          >
            <DataObjectRounded aria-hidden className="size-4" />
          </button>
        </div>
      </div>
      <div className="text-on-surface font-mono leading-relaxed [overflow-wrap:anywhere] break-words whitespace-pre-wrap">
        <HighlightText searchText={search}>{message}</HighlightText>
      </div>
      {incomplete && (
        <span
          className="text-on-surface-variant text-xs"
          title={incompleteTitle ?? m.logs_raw_record()}
        >
          ⚠
        </span>
      )}
      {showing && (
        <div id={jsonId} role="region" aria-label={m.logs_view_json()}>
          {loadingRaw ? (
            <span>{m.logs_loading()}</span>
          ) : detailError ? (
            <p role="alert" className="text-error">
              {m.logs_core_detail_unavailable()}
            </p>
          ) : (
            <LogJson raw={rawText()} />
          )}
        </div>
      )}
      {copyError && (
        <p role="alert" className="text-error mt-2 text-xs">
          {m.logs_copy_failed()}
        </p>
      )}
    </article>
  )
})
