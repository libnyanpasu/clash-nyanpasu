import TextMarquee from '@nyanpasu/ui/text-marquee'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatElapsedDuration } from '@/utils/date'
import type { CoreView } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import { CoreStatusPill } from './core-status-pill'

export interface CoreIdentityProps {
  view: CoreView
  coreName: string | undefined
  coreVersion: string | undefined
  coreIcon: string
  showVersion: boolean
  now: number
  interactive: boolean
}

function CoreSubtitle({
  showVersion,
  coreVersion,
  uptime,
}: {
  showVersion: boolean
  coreVersion: string | undefined
  uptime: string | null
}) {
  const versionText = coreVersion ?? '—'

  if (!showVersion && !uptime) {
    return null
  }

  if (showVersion && uptime) {
    const fullText = `${versionText} · ${uptime}`

    // Keep version intact on line 1; if uptime does not fit alongside it,
    // flex-wrap drops uptime as a whole unit instead of clipping mid-character.
    return (
      <div
        className="text-on-surface-variant flex max-h-4 flex-wrap items-center gap-x-1 overflow-hidden text-[11px] leading-4 font-normal"
        title={fullText}
        data-slot="core-version"
      >
        <span className="max-w-full truncate" data-slot="core-version-text">
          {versionText}
        </span>

        <span
          className="shrink-0 whitespace-nowrap"
          data-slot="core-uptime-text"
        >
          · {uptime}
        </span>
      </div>
    )
  }

  const singleText = showVersion ? versionText : (uptime ?? '')

  return (
    <div
      className="text-on-surface-variant truncate text-[11px] leading-4 font-normal"
      title={singleText}
      data-slot="core-version"
    >
      {singleText}
    </div>
  )
}

export function CoreIdentity({
  view,
  coreName,
  coreVersion,
  coreIcon,
  showVersion,
  now,
  interactive,
}: CoreIdentityProps) {
  const duration =
    view.runningSince != null
      ? formatElapsedDuration(view.runningSince, now, getLocale())
      : null
  const uptime = duration
    ? m.dashboard_widget_core_status_uptime({ duration })
    : null

  const content = (
    <>
      <div className="bg-surface/60 rounded-medium grid size-10 shrink-0 place-items-center">
        <img
          src={coreIcon}
          alt=""
          className="size-8 object-contain"
          data-slot="core-icon"
        />
      </div>

      <div className="min-w-0 flex-1" data-slot="core-info">
        <div
          className="flex min-w-0 items-center gap-2 text-base leading-5 font-semibold"
          title={coreName || undefined}
          data-slot="core-name"
        >
          <TextMarquee className="min-w-0">{coreName || '—'}</TextMarquee>
        </div>

        <CoreSubtitle
          showVersion={showVersion}
          coreVersion={coreVersion}
          uptime={uptime}
        />
      </div>

      <CoreStatusPill kind={view.kind} />
    </>
  )

  const containerClass = cn(
    'flex min-h-11 w-full min-w-0 flex-1 items-center gap-2 rounded-medium px-0.5 py-0.5 text-left',
    'text-on-surface transition-colors duration-150',
  )

  if (!interactive) {
    return (
      <div className={containerClass} data-slot="core-identity">
        {content}
      </div>
    )
  }

  return (
    <Link
      to="/main/settings/clash/core-manager"
      className={cn(
        containerClass,
        'hover:bg-on-surface/8 focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
      )}
      data-slot="core-identity"
    >
      {content}
    </Link>
  )
}
