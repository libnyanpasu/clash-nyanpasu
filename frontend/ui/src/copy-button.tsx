import CheckRounded from '~icons/material-symbols/check-rounded'
import ContentCopyRounded from '~icons/material-symbols/content-copy-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { Button, type ButtonProps } from './button'
import { copyText } from './copy-text'
import { M3E_MOTION } from './m3e-motion'

export interface CopyButtonProps extends Omit<ButtonProps, 'onCopy'> {
  /** Plain text written to the clipboard when `onCopy` is not provided. */
  value?: string
  /** Custom sync or async copy handler; takes precedence over `value`. */
  onCopy?: () => Promise<void> | void
  /** Duration in milliseconds to display the copied state. Defaults to 1500. */
  copiedDurationMs?: number
  /** Accessible label in the idle state. Defaults to `'Copy to clipboard'`. */
  copyLabel?: string
  /** Accessible label while in the copied state. Defaults to `'Copied'`. */
  copiedLabel?: string
  /** Called if writing to the clipboard or `onCopy` rejects. */
  onCopyError?: (error: unknown) => void
}

export function CopyButton({
  value,
  onCopy,
  copiedDurationMs = 1500,
  copyLabel = 'Copy to clipboard',
  copiedLabel = 'Copied',
  onCopyError,
  variant = 'basic',
  icon,
  type = 'button',
  onClick,
  children,
  className,
  'aria-label': ariaLabel,
  ...props
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  const reducedMotion = useReducedMotion()

  useEffect(() => {
    return () => {
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  const handleClick = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      onClick?.(event)

      if (event.defaultPrevented) {
        return
      }

      try {
        if (onCopy) {
          await onCopy()
        } else if (value != null) {
          await copyText(value)
        } else {
          return
        }

        setCopied(true)

        if (timerRef.current != null) {
          window.clearTimeout(timerRef.current)
        }

        timerRef.current = window.setTimeout(() => {
          setCopied(false)
          timerRef.current = null
        }, copiedDurationMs)
      } catch (error) {
        onCopyError?.(error)
      }
    },
    [onClick, onCopy, value, copiedDurationMs, onCopyError],
  )

  const isIconOnly = icon ?? children == null
  const resolvedAriaLabel =
    ariaLabel ?? (isIconOnly ? (copied ? copiedLabel : copyLabel) : undefined)

  const iconTransition = reducedMotion
    ? M3E_MOTION.instant
    : {
        scale: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  return (
    <>
      <Button
        data-slot="copy-button"
        data-copied={copied ? 'true' : 'false'}
        type={type}
        variant={variant}
        icon={isIconOnly}
        aria-label={resolvedAriaLabel}
        onClick={handleClick}
        className={cn(className)}
        {...props}
      >
        <span
          data-slot="copy-button-icon"
          aria-hidden="true"
          className="relative inline-grid size-4 place-items-center"
        >
          <AnimatePresence mode="wait" initial={false}>
            {copied ? (
              <motion.span
                key="copied"
                className="inline-flex items-center justify-center"
                initial={{ scale: reducedMotion ? 1 : 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: reducedMotion ? 1 : 0.6, opacity: 0 }}
                transition={iconTransition}
              >
                <CheckRounded className="size-4" />
              </motion.span>
            ) : (
              <motion.span
                key="copy"
                className="inline-flex items-center justify-center"
                initial={{ scale: reducedMotion ? 1 : 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: reducedMotion ? 1 : 0.6, opacity: 0 }}
                transition={iconTransition}
              >
                <ContentCopyRounded className="size-4" />
              </motion.span>
            )}
          </AnimatePresence>
        </span>

        {children}
      </Button>

      {!isIconOnly && (
        <span className="sr-only" role="status" aria-live="polite">
          {copied ? copiedLabel : null}
        </span>
      )}
    </>
  )
}
