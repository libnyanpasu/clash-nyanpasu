import Close from '~icons/material-symbols/close-rounded'
import { cva } from 'class-variance-authority'
import type { ReactNode } from 'react'
import { Badge } from './badge'
import { Button } from './button'

const iconVariants = cva(
  'grid size-9 shrink-0 place-items-center rounded-full',
  {
    variants: {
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
  onClose: () => void
}
export function NoticeCard({
  tone,
  icon,
  title,
  body,
  meta,
  count,
  progress,
  secondaryAction,
  primaryAction,
  closeLabel,
  onClose,
}: NoticeCardProps) {
  return (
    <article
      data-slot="notice-card"
      data-tone={tone}
      role={tone === 'error' ? 'alert' : 'status'}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
      className="rounded-large bg-surface-container-high text-on-surface flex gap-3 p-4 shadow-md"
    >
      <span className={iconVariants({ tone })} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1 wrap-anywhere">
        <div className="flex items-start gap-1">
          <div className="flex-1">
            {meta && (
              <div className="text-on-surface-variant text-xs">{meta}</div>
            )}
            <strong className="text-sm font-semibold">{title}</strong>
            {count != null && count > 1 && (
              <Badge className="ms-1" size="count">
                ×{count}
              </Badge>
            )}
          </div>
          <Button
            icon
            size="xs"
            className="-me-1 -mt-1"
            variant="basic"
            aria-label={closeLabel}
            onClick={onClose}
          >
            <Close />
          </Button>
        </div>
        {body && (
          <div className="text-on-surface-variant mt-1 text-sm">{body}</div>
        )}
        {progress && <div className="mt-2">{progress}</div>}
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
