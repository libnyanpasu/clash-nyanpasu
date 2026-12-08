import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import { BadgeDot } from '@nyanpasu/ui/badge'
import { m } from '@/paraglide/messages'
import type { ControllerKind } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import { formatControllerLabel } from './core-presentation'

export interface CoreChannelRowProps {
  controller: ControllerKind | null
  interactive: boolean
}

export function CoreChannelRow({
  controller,
  interactive,
}: CoreChannelRowProps) {
  const label = formatControllerLabel(controller)

  const content = (
    <>
      <span className="min-w-0 truncate">
        {m.settings_clash_control_channel_label()}
      </span>

      <span className="text-on-surface ml-auto inline-flex shrink-0 items-center gap-1.5 font-medium">
        <BadgeDot variant={controller ? 'primary' : 'neutral'} />
        <span>{label}</span>
      </span>

      <ChevronRightRounded className="size-4 shrink-0" aria-hidden="true" />
    </>
  )

  const rowClass = cn(
    'border-outline-variant/40 text-on-surface-variant mt-auto flex min-h-7.5 w-full min-w-0 shrink-0 items-center gap-2 border-t px-1 pt-1.5 text-xs leading-4 font-normal',
    'rounded-b-medium transition-colors duration-150',
  )

  if (!interactive) {
    return (
      <div className={rowClass} data-slot="core-control-channel">
        {content}
      </div>
    )
  }

  return (
    <Link
      to="/main/settings/clash/control"
      className={cn(
        rowClass,
        'hover:bg-on-surface/8 focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
      )}
      data-slot="core-control-channel"
    >
      {content}
    </Link>
  )
}
