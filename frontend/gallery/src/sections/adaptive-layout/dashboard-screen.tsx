import AltRouteRounded from '~icons/material-symbols/alt-route-rounded'
import Apps from '~icons/material-symbols/apps'
import ArrowDownwardRounded from '~icons/material-symbols/arrow-downward-rounded'
import ArrowUpwardRounded from '~icons/material-symbols/arrow-upward-rounded'
import BoltRounded from '~icons/material-symbols/bolt-rounded'
import MemoryOutlineRounded from '~icons/material-symbols/memory-outline-rounded'
import MonitoringRounded from '~icons/material-symbols/monitoring-rounded'
import RouteRounded from '~icons/material-symbols/route-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import type { ReactNode } from 'react'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
  Sparkline,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import {
  cardSurfaceVariants,
  PaneScroll,
  ProxyToggles,
  ROUTING_MODES,
} from './parts'
import { useSpecimen } from './specimen-context'

const DOWNLOAD = [3, 4, 3, 5, 6, 5, 7, 4, 6, 8, 7, 9, 6, 7, 5, 8, 6, 7, 8, 6]
const UPLOAD = [2, 2, 3, 2, 2, 3, 4, 3, 2, 3, 2, 2, 3, 3, 2, 3, 4, 3, 2, 3]
const DAILY = [32, 41, 28, 56, 62, 38, 47, 70, 54, 81, 66, 48, 59, 74]

const PROCESSES = [
  ['firefox', '9.2 GB', 72],
  ['pacman', '4.1 GB', 46],
  ['node', '2.7 GB', 32],
  ['cargo', '1.4 GB', 19],
  ['Other', '2.2 GB', 26],
] as const

const OUTBOUND_TRAFFIC = [
  ['Hong Kong 03', '7.6 GB', 74],
  ['DIRECT', '5.3 GB', 55],
  ['Singapore 02', '3.9 GB', 42],
  ['Japan 01', '2.0 GB', 24],
  ['Other', '0.8 GB', 12],
] as const

function Widget({
  icon,
  title,
  chart,
  className,
  children,
}: {
  icon: ReactNode
  title: string
  chart?: number[]
  className?: string
  children: ReactNode
}) {
  return (
    <section
      data-slot="adaptive-layout-widget"
      className={cn(
        'relative flex min-h-0 min-w-0 flex-col overflow-hidden',
        'rounded-extra-large px-5 py-4',
        cardSurfaceVariants(),
        className,
      )}
    >
      {chart && (
        <Sparkline
          data={chart}
          className="pointer-events-none absolute inset-0 z-0"
        />
      )}

      <h4 className="relative flex items-center gap-2 text-sm font-bold [&_svg]:size-5 [&_svg]:shrink-0">
        {icon}
        <span className="truncate">{title}</span>
      </h4>

      {children}
    </section>
  )
}

function Metric({ value, meta }: { value: string; meta: string }) {
  return (
    <div className="relative mt-auto">
      <div className="text-2xl font-bold tabular-nums text-shadow-md">
        {value}
      </div>
      <div className="text-on-surface-variant truncate text-xs text-shadow-xs">
        {meta}
      </div>
    </div>
  )
}

function Ranking({
  rows,
}: {
  rows: readonly (readonly [string, string, number])[]
}) {
  return (
    <ul className="mt-3 flex min-h-0 flex-1 flex-col gap-1.5">
      {rows.map(([name, value, share]) => (
        <li
          key={name}
          className="bg-surface-container dark:bg-surface-container-high rounded-medium relative flex min-h-0 flex-1 items-center justify-between gap-2 overflow-hidden px-3.5 text-sm"
        >
          <span
            aria-hidden
            className="bg-primary/16 absolute inset-y-0 left-0"
            style={{ width: `${share}%` }}
          />
          <span className="relative truncate">{name}</span>
          <span className="relative shrink-0 text-xs tabular-nums">
            {value}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function DashboardScreen() {
  const { tier, routingMode, setRoutingMode } = useSpecimen()

  const columns = {
    compact: 'grid-cols-2',
    medium: 'grid-cols-4',
    expanded: 'grid-flow-row-dense grid-cols-6',
  }[tier]

  // Every widget spans two columns of the compact grid except the two counters.
  const half = 'col-span-2'
  const full = tier === 'compact' ? 'col-span-2' : 'col-span-4'
  // Six columns: the rankings share a row, and routing mode fills beside the
  // traffic chart.
  const ranking = tier === 'expanded' ? 'col-span-3' : half
  const routing = tier === 'expanded' ? half : full

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h3 className="sr-only">Dashboard</h3>

      <PaneScroll className="min-h-full">
        <div
          data-slot="adaptive-layout-dashboard"
          className={cn(
            'grid auto-rows-[minmax(8rem,1fr)] gap-3 p-3 pb-0',
            columns,
          )}
        >
          <Widget
            icon={<ArrowDownwardRounded />}
            title="Download"
            chart={DOWNLOAD}
            className={half}
          >
            <Metric value="5.8 MB/s" meta="Total: 18.4 GB" />
          </Widget>

          <Widget
            icon={<ArrowUpwardRounded />}
            title="Upload"
            chart={UPLOAD}
            className={half}
          >
            <Metric value="214 KB/s" meta="Total: 1.2 GB" />
          </Widget>

          <Widget
            icon={<SettingsEthernetRounded />}
            title="Active"
            chart={UPLOAD}
          >
            <Metric value="86" meta="Connections" />
          </Widget>

          <Widget
            icon={<MemoryOutlineRounded />}
            title="Memory"
            chart={DOWNLOAD}
          >
            <Metric value="74 MB" meta="Core" />
          </Widget>

          <Widget icon={<BoltRounded />} title="Proxy status" className={half}>
            <div className="mt-3 flex flex-1">
              <ProxyToggles offClassName="bg-surface-container dark:bg-surface-container-high" />
            </div>
          </Widget>

          <Widget
            icon={<MonitoringRounded />}
            title="Recent traffic"
            className={cn('row-span-2', full)}
          >
            <div className="mt-1.5 text-2xl font-bold tabular-nums">
              19.6 GB
            </div>
            <div className="text-on-surface-variant text-xs">
              Last 14 days, total
            </div>
            <div
              aria-hidden
              className="mt-3 flex min-h-0 flex-1 items-end gap-2"
            >
              {DAILY.map((value, day) => (
                <span
                  key={day}
                  className="bg-primary rounded-t-small rounded-b-extra-small flex-1"
                  style={{ height: `${value}%` }}
                />
              ))}
            </div>
          </Widget>

          <Widget
            icon={<Apps />}
            title="Process traffic"
            className={cn('row-span-2', ranking)}
          >
            <Ranking rows={PROCESSES} />
          </Widget>

          <Widget
            icon={<AltRouteRounded />}
            title="Outbound traffic"
            className={cn('row-span-2', ranking)}
          >
            <Ranking rows={OUTBOUND_TRAFFIC} />
          </Widget>

          <Widget
            icon={<RouteRounded />}
            title="Routing mode"
            className={routing}
          >
            <ConnectedButtonGroup
              type="single"
              size="md"
              aria-label="Routing mode"
              className="mt-auto w-full"
              value={routingMode}
              onValueChange={(next) => next && setRoutingMode(next)}
            >
              {ROUTING_MODES.map((mode) => (
                <ConnectedButtonGroupItem
                  key={mode.id}
                  value={mode.id}
                  className="flex-1"
                >
                  {mode.label}
                </ConnectedButtonGroupItem>
              ))}
            </ConnectedButtonGroup>
          </Widget>
        </div>
      </PaneScroll>
    </div>
  )
}
