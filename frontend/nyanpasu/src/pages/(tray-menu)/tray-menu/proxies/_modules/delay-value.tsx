import type { ReactNode } from 'react'
import DelayChip from '@/components/proxies/delay-chip'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'

/** Displays a resolved delay value, distinguishing failed tests (`<= 0`) from untested ones (`undefined`). */
export default function DelayValue({
  delay,
  fallback = null,
  className,
}: {
  delay: number | undefined
  fallback?: ReactNode
  className?: string
}) {
  if (delay === undefined) {
    return fallback
  }

  if (delay <= 0) {
    return (
      <span
        className={cn(
          'text-error shrink-0 text-[10px] font-medium tabular-nums',
          className,
        )}
        title={m.proxies_delay_history_failed()}
      >
        <span aria-hidden="true">∞</span>
        <span className="sr-only">{m.proxies_delay_history_failed()}</span>
      </span>
    )
  }

  return (
    <DelayChip
      delay={delay}
      className={cn('shrink-0 tabular-nums', className)}
    />
  )
}
