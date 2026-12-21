import Close from '~icons/material-symbols/close-rounded'
import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@nyanpasu/utils'
import { Badge } from './badge'
import { Button } from './button'
import { type FloatingSurfaceVariant } from './glass-surface'
import { M3E_MOTION } from './m3e-motion'

export const noticeIconVariants = cva(
  'grid shrink-0 place-items-center rounded-full',
  {
    variants: {
      size: { card: 'size-8', row: 'size-7' },
      tone: {
        error: 'bg-error-container text-on-error-container',
        warning: 'bg-tertiary-container text-on-tertiary-container',
        success: 'bg-primary-container text-on-primary-container',
        info: 'bg-secondary-container text-on-secondary-container',
      },
    },
  },
)
export interface NoticeCardProps {
  contentKey?: string
  tone: 'error' | 'warning' | 'info' | 'success'
  icon: ReactNode
  title: ReactNode
  meta?: ReactNode
  body?: ReactNode
  count?: number
  progress?: ReactNode
  secondaryAction?: ReactNode
  primaryAction?: ReactNode
  closeLabel: string
  surface?: FloatingSurfaceVariant
  onClose: () => void
}
export function NoticeCard({
  tone,
  contentKey,
  icon,
  title,
  body,
  meta,
  count,
  progress,
  secondaryAction,
  primaryAction,
  closeLabel,
  surface = 'solid',
  onClose,
}: NoticeCardProps) {
  const reduced = useReducedMotion()
  return (
    <article
      data-slot="notice-card"
      data-tone={tone}
      data-surface={surface}
      data-glass-surface={surface === 'glass' ? 'true' : undefined}
      role={tone === 'error' ? 'alert' : 'status'}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
      className={cn(
        'flex gap-3 p-4',
        surface === 'glass'
          ? [
              // Borderless Android 17 frosted notification card: separation comes
              // from tonal translucency and blur, never wireframe outlines.
              'rounded-extra-large text-on-surface shadow-shadow/10 border-0 shadow-sm',
              'bg-surface-container-high',
              'supports-[backdrop-filter]:bg-surface-container-lowest/74 dark:supports-[backdrop-filter]:bg-surface-container-high/72',
              'supports-[backdrop-filter]:backdrop-blur-xl motion-reduce:backdrop-blur-none',
              '[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-high',
              'contrast-more:bg-surface-container-high contrast-more:border-outline-variant contrast-more:border',
            ]
          : 'rounded-extra-large bg-surface-container-high text-on-surface shadow-sm',
      )}
    >
      <span className={noticeIconVariants({ tone, size: 'card' })} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1 wrap-anywhere">
        <div className="relative">
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={reduced ? 'static' : contentKey}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={M3E_MOTION.expressive.fastEffects}
            >
              <div className="me-8 flex items-start gap-1">
                <strong className="min-w-0 flex-1 text-sm font-semibold">
                  {title}
                </strong>
                {count != null && count > 1 && (
                  <Badge className="shrink-0" size="count">
                    ×{count}
                  </Badge>
                )}
              </div>
              {meta && (
                <div className="text-on-surface-variant me-8 text-xs">
                  {meta}
                </div>
              )}
              {body && (
                <div className="text-on-surface-variant mt-1 line-clamp-1 text-[13px] sm:line-clamp-none">
                  {body}
                </div>
              )}
              {progress && <div className="mt-2">{progress}</div>}
            </motion.div>
          </AnimatePresence>
          <Button
            icon
            size="xs"
            className="absolute -end-1 -top-1"
            variant="basic"
            aria-label={closeLabel}
            onClick={onClose}
          >
            <Close />
          </Button>
        </div>
        {(secondaryAction || primaryAction) && (
          <div className="mt-2 flex flex-wrap items-center justify-end gap-1">
            {secondaryAction}
            {primaryAction}
          </div>
        )}
      </div>
    </article>
  )
}
