import TextMarquee from '@nyanpasu/ui/text-marquee'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatElapsedDuration } from '@/utils/date'
import type { CoreView } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import { CoreChannelRow } from './core-channel-row'
import { CoreStatusPill } from './core-status-pill'

export interface CoreIdentityProps {
  view: CoreView
  coreName: string | undefined
  coreVersion: string | undefined
  showVersion: boolean
  showChannel: boolean
  now: number
  interactive: boolean
}

export function formatCoreUptime(view: CoreView, now: number): string | null {
  const duration =
    view.runningSince != null
      ? formatElapsedDuration(view.runningSince, now, getLocale())
      : null

  return duration ? m.dashboard_widget_core_status_uptime({ duration }) : null
}

function CoreSubtitle({
  versionText,
  uptime,
}: {
  versionText: string | null
  uptime: string | null
}) {
  if (versionText && uptime) {
    const fullText = `${versionText} · ${uptime}`

    // Keep version intact on line 1; if uptime does not fit alongside it,
    // flex-wrap drops uptime as a whole unit instead of clipping mid-character.
    return (
      <div
        className="flex max-h-4 min-w-0 flex-wrap items-center gap-x-1 overflow-hidden"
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

  const singleText = versionText ?? uptime

  if (!singleText) {
    return null
  }

  return (
    <div
      className="min-w-0 truncate"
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
  showVersion,
  showChannel,
  now,
  interactive,
}: CoreIdentityProps) {
  // A simply running core states its uptime on the bottom line, and needs no
  // status pill: the shape and that line already say it runs.
  const isHealthy = view.kind === 'running'
  const versionText = showVersion ? (coreVersion ?? '—') : null
  const uptime = isHealthy ? null : formatCoreUptime(view, now)
  const hasSubtitle = versionText != null || uptime != null

  const name = (
    <div
      className={cn(
        'flex min-w-0 flex-1 items-center',
        'text-[length:clamp(1.75rem,var(--w-text-metric),2.75rem)] leading-[1.15] font-medium tracking-tight',
      )}
      title={coreName || undefined}
      data-slot="core-name"
    >
      <TextMarquee className="min-w-0">{coreName || '—'}</TextMarquee>
    </div>
  )

  return (
    // The identity link stretches over this block; the channel link sits above it.
    <div className="relative min-w-0 shrink-0" data-slot="core-info">
      <div className="flex min-w-0 items-center gap-2">
        {interactive ? (
          <Link
            to="/main/settings/clash/core-manager"
            className={cn(
              'flex min-w-0 flex-1 outline-none',
              'after:rounded-medium after:absolute after:inset-0 after:transition-colors after:duration-150',
              'hover:after:bg-on-surface/8 focus-visible:after:outline-primary focus-visible:after:outline-2 focus-visible:after:-outline-offset-2',
            )}
            data-slot="core-identity"
          >
            {name}
          </Link>
        ) : (
          <div className="flex min-w-0 flex-1" data-slot="core-identity">
            {name}
          </div>
        )}

        {!isHealthy && <CoreStatusPill kind={view.kind} />}
      </div>

      <div className="text-on-surface-variant flex min-w-0 items-center gap-1 text-[13px] leading-4 font-normal">
        <CoreSubtitle versionText={versionText} uptime={uptime} />

        {isHealthy && showChannel && (
          <>
            {hasSubtitle && <span aria-hidden="true">·</span>}

            <CoreChannelRow
              controller={view.controller}
              interactive={interactive}
            />
          </>
        )}
      </div>
    </div>
  )
}
