import CableRounded from '~icons/material-symbols/cable-rounded'
import SpeedRounded from '~icons/material-symbols/speed-rounded'
import SwapVertRounded from '~icons/material-symbols/swap-vert-rounded'
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type SVGProps,
} from 'react'
import { Sparkline } from '@nyanpasu/ui/sparkline'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { usePageEntered } from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import parseTraffic from '@/utils/parse-traffic'
import { dimensionName } from '@/utils/traffic-usage'
import type { TrafficReport } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import { RANKINGS, withoutTrafficView } from './traffic-context'

const SPARKLINE_SAMPLES = 12

function pushSample(prev: number[], value: number): number[] {
  const next = [...prev, value].slice(-SPARKLINE_SAMPLES)
  if (next.length < SPARKLINE_SAMPLES) {
    return Array(SPARKLINE_SAMPLES - next.length)
      .fill(0)
      .concat(next)
  }
  return next
}

/** Upload and download breakdown line beneath a primary KPI figure. */
function UpDown({
  upload,
  download,
  className,
}: {
  upload: string
  download: string
  className?: string
}) {
  return (
    <p
      className={cn(
        'text-on-surface-variant mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs leading-snug tabular-nums text-shadow-xs',
        className,
      )}
    >
      <span className="whitespace-nowrap">↑ {upload}</span>
      <span className="whitespace-nowrap">↓ {download}</span>
    </p>
  )
}

function WidgetKpiCard({
  icon: Icon,
  label,
  value,
  meta,
  hint,
  series,
  showSparkline,
  className,
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  label: string
  value: string
  meta?: React.ReactNode
  hint?: string
  series: number[]
  showSparkline: boolean
  className?: string
}) {
  const card = (
    <article
      className={cn(
        'bg-surface-container-lowest dark:bg-surface-container rounded-extra-large relative flex min-h-34 flex-col justify-between gap-3 overflow-hidden p-5',
        hint && 'focus-visible:ring-primary outline-none focus-visible:ring-2',
        className,
      )}
      data-slot="traffic-stat"
      tabIndex={hint ? 0 : undefined}
    >
      {showSparkline && (
        <Sparkline
          data={series}
          className="pointer-events-none absolute inset-0 z-0"
        />
      )}

      <div className="text-on-surface relative z-10 flex min-w-0 items-center gap-2 text-sm leading-tight font-bold">
        <Icon aria-hidden className="size-5 shrink-0" />
        <span className="truncate" title={label}>
          {label}
        </span>
      </div>

      <div className="relative z-10 min-w-0">
        <p className="text-on-surface truncate text-3xl leading-none font-bold tracking-tight tabular-nums text-shadow-md">
          {value}
        </p>

        {meta}
      </div>
    </article>
  )

  return hint ? (
    <Tooltip>
      <TooltipTrigger asChild>{card}</TooltipTrigger>

      <TooltipContent className="rounded-large max-w-80">{hint}</TooltipContent>
    </Tooltip>
  ) : (
    card
  )
}

function historyFromReport(
  prev: { total: number[]; connections: number[]; rate: number[] },
  report?: TrafficReport,
) {
  if (!report) return prev
  const nextTotal = report.total.bytes.upload + report.total.bytes.download
  const nextConnections = report.total.connections
  const nextRate = report.current_rate
    ? report.current_rate.upload + report.current_rate.download
    : 0

  return {
    total: pushSample(prev.total, nextTotal),
    connections: pushSample(prev.connections, nextConnections),
    rate: pushSample(prev.rate, nextRate),
  }
}

export default function StatCards({ report }: { report?: TrafficReport }) {
  const pageEntered = usePageEntered()
  const [history, setHistory] = useState(() =>
    historyFromReport({ total: [], connections: [], rate: [] }, report),
  )
  const seededReportRef = useRef(report)

  const traffic = (bytes?: number) =>
    bytes === undefined ? '—' : parseTraffic(bytes).join(' ')
  const speed = (bytes?: number) =>
    bytes === undefined ? '—' : `${traffic(bytes)}/s`

  const bytes = report?.total.bytes
  const totalBytes = bytes ? bytes.upload + bytes.download : undefined
  const totalConnections = report?.total.connections
  // Closed connections have no rate.
  const rate = report?.current_rate ?? undefined
  const totalRate = rate ? rate.upload + rate.download : undefined

  useEffect(() => {
    if (!report || report === seededReportRef.current) return
    seededReportRef.current = report
    setHistory((prev) => historyFromReport(prev, report))
  }, [report])

  const hasData =
    pageEntered &&
    report !== undefined &&
    (report.total.connections > 0 || (totalBytes ?? 0) > 0)

  return (
    <div
      data-slot="traffic-stat-grid"
      className="grid grid-cols-1 gap-3 @xl:grid-cols-2 @4xl:grid-cols-12"
    >
      {/* Row 1: Primary KPI trio aligned to 12 columns (6 + 3 + 3), reusing @nyanpasu/ui Sparkline directly */}
      <WidgetKpiCard
        icon={SwapVertRounded}
        label={m.traffic_stat_total()}
        value={traffic(totalBytes)}
        series={history.total}
        showSparkline={hasData && history.total.length > 0}
        className="@xl:col-span-2 @4xl:col-span-6"
        meta={
          bytes && (
            <UpDown
              upload={traffic(bytes.upload)}
              download={traffic(bytes.download)}
            />
          )
        }
      />

      <WidgetKpiCard
        icon={CableRounded}
        label={m.traffic_stat_connections()}
        value={totalConnections?.toLocaleString() ?? '—'}
        hint={m.traffic_stat_connections_hint()}
        series={history.connections}
        showSparkline={hasData && history.connections.length > 0}
        className="@4xl:col-span-3"
      />

      <WidgetKpiCard
        icon={SpeedRounded}
        label={m.traffic_stat_rate()}
        value={speed(totalRate)}
        series={history.rate}
        showSparkline={hasData && rate !== undefined && history.rate.length > 0}
        className="@4xl:col-span-3"
        meta={
          rate && (
            <UpDown
              upload={speed(rate.upload)}
              download={speed(rate.download)}
            />
          )
        }
      />

      {/* Row 2: One unified 5-segment dimension strip — outer edges align to 6 + 3 + 3 */}
      <div
        data-slot="traffic-dimension-strip"
        className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large grid grid-cols-2 gap-1 p-1.5 sm:grid-cols-3 lg:grid-cols-5 @xl:col-span-2 @4xl:col-span-12"
      >
        {RANKINGS.map(({ dimension, icon: Icon }) => {
          const count =
            report?.rankings
              .find((ranking) => ranking.dimension === dimension)
              ?.distinct.toLocaleString() ?? '—'

          return (
            <Link
              key={dimension}
              from="/main/topology"
              to="/main/topology/$dimension"
              params={{ dimension }}
              search={withoutTrafficView}
              state={keepReturn}
              data-slot="traffic-stat"
              className="hover:bg-on-surface/8 focus-visible:ring-primary rounded-large-increased flex min-w-0 cursor-pointer flex-col gap-1.5 px-3.5 py-2.5 text-left transition-colors outline-none focus-visible:ring-2"
            >
              <span className="text-on-surface-variant flex min-w-0 items-center gap-1.5 text-xs font-medium">
                <Icon aria-hidden className="size-4 shrink-0" />
                <span className="truncate">{dimensionName(dimension)}</span>
              </span>
              <span className="text-on-surface text-xl leading-none font-bold tabular-nums">
                {count}
              </span>
            </Link>
          )
        })}
      </div>
    </div>
  )
}
