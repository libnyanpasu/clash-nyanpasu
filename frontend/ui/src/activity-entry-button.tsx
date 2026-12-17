import Bell from '~icons/material-symbols/notifications-outline-rounded'
import { cn } from '@nyanpasu/utils'
import { Badge, BadgeDot } from './badge'
import { Button, type ButtonProps } from './button'
import { CircularProgress } from './progress'

export interface ActivityEntryButtonProps extends ButtonProps {
  label: string
  expanded: boolean
  running?: boolean
  value?: number
  count?: number
  unread?: boolean
}
export function ActivityEntryButton({
  label,
  expanded,
  running,
  value,
  count = 0,
  unread,
  className,
  ...props
}: ActivityEntryButtonProps) {
  return (
    <Button
      data-slot="activity-entry-button"
      icon
      variant="basic"
      size="sm"
      aria-label={label}
      aria-expanded={expanded}
      className={cn(
        'relative overflow-visible',
        expanded && 'bg-secondary-container text-on-secondary-container',
        className,
      )}
      {...props}
    >
      <Bell className={running ? 'size-4' : 'size-5'} />
      {running && (
        <CircularProgress
          aria-hidden
          className="pointer-events-none absolute size-8"
          size="sm"
          indeterminate={value == null}
          value={value}
        />
      )}
      {count > 0 && (
        <Badge className="absolute -end-1 top-0" variant="error" size="count">
          {count > 99 ? '99+' : count}
        </Badge>
      )}
      {count === 0 && unread && (
        <BadgeDot className="absolute end-1 top-1" variant="primary" />
      )}
    </Button>
  )
}
