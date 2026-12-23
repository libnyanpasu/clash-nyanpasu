import { m } from '@/paraglide/messages'
import type { ControllerKind } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import { formatControllerLabel } from './core-presentation'

export interface CoreChannelRowProps {
  controller: ControllerKind | null
  interactive: boolean
}

/** The control channel, as compact text joined to the version line. */
export function CoreChannelRow({
  controller,
  interactive,
}: CoreChannelRowProps) {
  const label = formatControllerLabel(controller)
  const title = `${m.settings_clash_control_channel_label()}: ${label}`

  const content = (
    <>
      <span className="sr-only">
        {m.settings_clash_control_channel_label()}
      </span>{' '}
      {label}
    </>
  )

  const rowClass = 'min-w-0 flex-1 truncate'

  if (!interactive) {
    return (
      <span className={rowClass} title={title} data-slot="core-control-channel">
        {content}
      </span>
    )
  }

  return (
    <Link
      to="/main/settings/clash/control"
      className={cn(
        rowClass,
        'rounded-extra-small relative z-10 hover:underline hover:underline-offset-2',
        'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
      )}
      title={title}
      data-slot="core-control-channel"
    >
      {content}
    </Link>
  )
}
