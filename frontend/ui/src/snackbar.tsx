import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import {
  ToastPill,
  ToastProvider,
  toastSurfaceVariants,
  useToast,
  type ToastOptions,
  type ToastProviderProps,
  type ToastTone,
} from './toast'

/** Alias of `toastSurfaceVariants` — legacy Snackbar styling has been removed. */
export const snackbarVariants = toastSurfaceVariants

export type SnackbarTone = ToastTone

export interface SnackbarEnqueueOptions {
  /** Optional title displayed inline before the message. */
  title?: ReactNode
  /** Primary toast message content. */
  message: ReactNode
  /** Optional action button text. */
  actionLabel?: string
  /** Screen-reader alternative text describing the action; defaults to `actionLabel`. */
  actionAltText?: string
  /** Callback invoked when the action button is activated. */
  onAction?: () => void
  /** Auto-dismiss duration in milliseconds. */
  duration?: number
  /** Visual tone (`'default'` inverse-surface or `'error'` error-container). */
  tone?: SnackbarTone
}

export interface SnackbarManager {
  /** Alias for `useToast().snackbar(...)` — returns the assigned toast id. */
  enqueue: (options: SnackbarEnqueueOptions) => string
  /** Alias for `enqueue`. */
  show: (options: SnackbarEnqueueOptions) => string
  /** Dismiss one toast by id, or the active toast when omitted. */
  dismiss: (id?: string) => void
}

/**
 * Legacy compatibility alias for `useToast()`.
 * Renders through the single unified Android-pill `ToastProvider`.
 */
export function useSnackbar(): SnackbarManager {
  const { snackbar, dismiss } = useToast()

  return useMemo<SnackbarManager>(
    () => ({
      enqueue: (options) => {
        const mapped: ToastOptions = {
          title: options.title,
          message: options.message,
          actionLabel: options.actionLabel,
          actionAltText: options.actionAltText,
          onAction: options.onAction,
          duration: options.duration,
          tone: options.tone,
        }
        return snackbar(mapped).id ?? ''
      },
      show: (options) => {
        const mapped: ToastOptions = {
          title: options.title,
          message: options.message,
          actionLabel: options.actionLabel,
          actionAltText: options.actionAltText,
          onAction: options.onAction,
          duration: options.duration,
          tone: options.tone,
        }
        return snackbar(mapped).id ?? ''
      },
      dismiss: (id) => dismiss(id),
    }),
    [snackbar, dismiss],
  )
}

export type SnackbarProviderProps = Partial<ToastProviderProps> & {
  children: ReactNode
}

/**
 * Legacy compatibility alias for `ToastProvider`.
 * No separate Snackbar viewport or surface is mounted.
 */
export function SnackbarProvider({
  children,
  maxQueue,
  viewportClassName,
}: SnackbarProviderProps) {
  return (
    <ToastProvider maxQueue={maxQueue} viewportClassName={viewportClassName}>
      {children}
    </ToastProvider>
  )
}

export interface SnackbarProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  duration?: number
  tone?: SnackbarTone
  onExitComplete?: () => void
  className?: string
  children?: ReactNode
}

/**
 * Legacy compatibility wrapper forwarding controlled `<Snackbar open>` calls
 * directly to the unified `Toast` pill host (with no separate Snackbar styles).
 */
export function Snackbar({
  open = false,
  onOpenChange,
  duration,
  tone = 'default',
  onExitComplete,
  children,
}: SnackbarProps) {
  const { show, dismiss } = useToast()
  const activeIdRef = useRef<string | null>(null)
  const onOpenChangeRef = useRef(onOpenChange)
  const onExitCompleteRef = useRef(onExitComplete)
  const childrenRef = useRef(children)

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
    onExitCompleteRef.current = onExitComplete
    childrenRef.current = children
  })

  useEffect(() => {
    if (!open) {
      if (activeIdRef.current) {
        dismiss(activeIdRef.current)
        activeIdRef.current = null
        onExitCompleteRef.current?.()
      }
      return
    }

    const res = show({
      message: childrenRef.current,
      duration,
      tone,
      strategy: 'replace',
    })
    activeIdRef.current = res.id

    const timeoutMs =
      typeof duration === 'number' ? duration : tone === 'error' ? 3500 : 2000
    const timer = window.setTimeout(() => {
      activeIdRef.current = null
      onOpenChangeRef.current?.(false)
      onExitCompleteRef.current?.()
    }, timeoutMs)

    return () => {
      window.clearTimeout(timer)
    }
  }, [open, duration, tone, show, dismiss])

  return null
}

/** Lightweight alias helpers preserved for existing imports. */
export function SnackbarTitle({ children }: { children?: ReactNode }) {
  return <span className="font-semibold text-current">{children}</span>
}

export function SnackbarDescription({ children }: { children?: ReactNode }) {
  return <span>{children}</span>
}

export { ToastPill as SnackbarSurface }
