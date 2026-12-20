import AppsRounded from '~icons/material-symbols/apps-rounded'
import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import CableRounded from '~icons/material-symbols/cable-rounded'
import CallSplitRounded from '~icons/material-symbols/call-split-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import DashboardRounded from '~icons/material-symbols/dashboard-rounded'
import DevicesRounded from '~icons/material-symbols/devices-rounded'
import DnsRounded from '~icons/material-symbols/dns-rounded'
import LanOutlineRounded from '~icons/material-symbols/lan-outline-rounded'
import LoginRounded from '~icons/material-symbols/login-rounded'
import PauseRounded from '~icons/material-symbols/pause-rounded'
import PlayArrowRounded from '~icons/material-symbols/play-arrow-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import SpeedRounded from '~icons/material-symbols/speed-rounded'
import SwapVertRounded from '~icons/material-symbols/swap-vert-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState, type ComponentType, type SVGProps } from 'react'
import {
  Badge,
  Button,
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  EmptyState,
  floatingSurfaceVariants,
  M3E_MOTION,
  NavigationSidebar,
  NavigationSidebarContent,
  NavigationSidebarItem,
  NavigationSidebarToggle,
  ScrollArea,
  SegmentedButton,
  SegmentedButtonItem,
  SidebarProvider,
  Sparkline,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useSidebar,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { PageHeader, SpecimenCard } from '../studio/stage'

type DataMode = 'populated' | 'empty'
type DockSurface = 'glass' | 'solid'
type TrafficScope = 'all' | 'active' | 'closed'
type TrafficMetric = 'bytes' | 'connections'
type TrafficRange = '1h' | '24h' | '7d'
type TrafficViewId =
  | 'overview'
  | 'flow'
  | 'map'
  | 'process'
  | 'target'
  | 'exit'
  | 'source'
  | 'inbound'

interface ActiveFilter {
  dimension: 'process' | 'target' | 'exit'
  label: string
  value: string
}

interface SidebarEntry {
  id: TrafficViewId
  label: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
}

const SIDEBAR_GROUPS: readonly {
  id: string
  label: string
  items: readonly SidebarEntry[]
}[] = [
  {
    id: 'primary',
    label: 'Overview',
    items: [{ id: 'overview', label: 'Overview', icon: DashboardRounded }],
  },
  {
    id: 'analysis',
    label: 'Analysis',
    items: [
      { id: 'flow', label: 'Flow Path', icon: LanOutlineRounded },
      { id: 'map', label: 'Geo Map', icon: PublicRounded },
    ],
  },
  {
    id: 'rankings',
    label: 'Rankings',
    items: [
      { id: 'process', label: 'Process', icon: AppsRounded },
      { id: 'target', label: 'Host', icon: DnsRounded },
      { id: 'exit', label: 'Exit', icon: CallSplitRounded },
      { id: 'source', label: 'Device', icon: DevicesRounded },
      { id: 'inbound', label: 'Inbound', icon: LoginRounded },
    ],
  },
] as const

const DIMENSION_STATS: readonly {
  id: Extract<
    TrafficViewId,
    'process' | 'target' | 'exit' | 'source' | 'inbound'
  >
  label: string
  count: number
  icon: ComponentType<SVGProps<SVGSVGElement>>
}[] = [
  { id: 'process', label: 'Process', count: 18, icon: AppsRounded },
  { id: 'target', label: 'Host', count: 64, icon: DnsRounded },
  { id: 'exit', label: 'Exit', count: 9, icon: CallSplitRounded },
  { id: 'source', label: 'Device', count: 4, icon: DevicesRounded },
  { id: 'inbound', label: 'Inbound', count: 3, icon: LoginRounded },
] as const

const RANKING_CARDS: readonly {
  dimension: 'process' | 'target' | 'exit'
  title: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  rows: readonly { name: string; value: string; share: number }[]
}[] = [
  {
    dimension: 'process',
    title: 'Process',
    icon: AppsRounded,
    rows: [
      { name: 'Chrome', value: '2.14 GB', share: 76 },
      { name: 'Code', value: '980 MB', share: 35 },
      { name: 'Docker', value: '620 MB', share: 22 },
    ],
  },
  {
    dimension: 'target',
    title: 'Host',
    icon: DnsRounded,
    rows: [
      { name: 'github.com', value: '1.42 GB', share: 68 },
      { name: 'cdn.jsdelivr.net', value: '840 MB', share: 40 },
      { name: 'api.anthropic.com', value: '510 MB', share: 24 },
    ],
  },
  {
    dimension: 'exit',
    title: 'Exit',
    icon: CallSplitRounded,
    rows: [
      { name: 'Tokyo-01', value: '2.86 GB', share: 82 },
      { name: 'Singapore-02', value: '1.12 GB', share: 32 },
      { name: 'DIRECT', value: '840 MB', share: 24 },
    ],
  },
] as const

const RANGE_LABELS: Record<TrafficRange, string> = {
  '1h': 'Last 1 hour',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
}

const INITIAL_TOTAL_SPARKLINE = [18, 24, 21, 32, 38, 35, 49, 44, 58, 53, 62, 68]
const INITIAL_CONNECTIONS_SPARKLINE = [
  42, 48, 45, 56, 61, 58, 64, 59, 67, 63, 71, 69,
]
const INITIAL_RATE_SPARKLINE = [12, 19, 14, 26, 22, 18, 30, 27, 21, 34, 28, 25]

function nextSeries(prev: number[], min: number, max: number): number[] {
  const last = prev.at(-1) ?? min
  const delta = Math.round((Math.random() - 0.48) * ((max - min) * 0.28))
  const next = Math.min(max, Math.max(min, last + delta))
  return [...prev.slice(1), next]
}

function TrafficRailGroup({
  label,
  isFirst,
  items,
  activeView,
  onSelect,
}: {
  label: string
  isFirst: boolean
  items: readonly SidebarEntry[]
  activeView: TrafficViewId
  onSelect: (id: TrafficViewId) => void
}) {
  const { open } = useSidebar()

  return (
    <div className="flex flex-col gap-0.5">
      {!isFirst &&
        (open ? (
          <div className="text-on-surface-variant px-3 pt-3 pb-1 text-[10px] font-semibold tracking-wider uppercase">
            {label}
          </div>
        ) : (
          <div aria-hidden className="bg-outline-variant/45 mx-4 my-1.5 h-px" />
        ))}

      {items.map((item) => {
        const Icon = item.icon
        return (
          <NavigationSidebarItem
            key={item.id}
            active={activeView === item.id}
            icon={<Icon />}
            onClick={() => onSelect(item.id)}
          >
            {item.label}
          </NavigationSidebarItem>
        )
      })}
    </div>
  )
}

function RedesignKpiGrid({
  empty,
  totalSeries,
  connectionsSeries,
  rateSeries,
  onSelectView,
  onAddFilter,
  onExpandRange,
  onClearFilters,
  onLoadSample,
  hasFilters,
  rangeLabel,
}: {
  empty: boolean
  totalSeries: number[]
  connectionsSeries: number[]
  rateSeries: number[]
  onSelectView: (id: TrafficViewId) => void
  onAddFilter: (filter: ActiveFilter) => void
  onExpandRange: () => void
  onClearFilters: () => void
  onLoadSample: () => void
  hasFilters: boolean
  rangeLabel: string
}) {
  return (
    <div
      data-slot="traffic-redesigned-grid"
      className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-12"
    >
      {/* Row 1: Primary KPI trio aligned to 12 columns (6 + 3 + 3), reusing @nyanpasu/ui Sparkline directly */}
      <article className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large relative flex min-h-34 flex-col justify-between gap-3 overflow-hidden p-5 md:col-span-2 xl:col-span-6">
        {!empty && (
          <Sparkline
            data={totalSeries}
            className="pointer-events-none absolute inset-0 z-0"
          />
        )}

        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="text-on-surface flex min-w-0 items-center gap-2 text-sm leading-tight font-bold">
            <SwapVertRounded aria-hidden className="size-5 shrink-0" />
            <span className="truncate">Total Traffic</span>
          </div>

          <span className="text-on-surface-variant shrink-0 text-xs tabular-nums">
            {rangeLabel}
          </span>
        </div>

        <div className="relative z-10 min-w-0">
          <div className="text-on-surface text-3xl leading-none font-bold tracking-tight tabular-nums text-shadow-md">
            {empty ? '0 B' : '4.82 GB'}
          </div>
          <div className="text-on-surface-variant mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs leading-snug tabular-nums text-shadow-xs">
            <span>↑ {empty ? '0 B' : '1.14 GB'}</span>
            <span>↓ {empty ? '0 B' : '3.68 GB'}</span>
          </div>
        </div>
      </article>

      <article className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large relative flex min-h-34 flex-col justify-between gap-3 overflow-hidden p-5 xl:col-span-3">
        {!empty && (
          <Sparkline
            data={connectionsSeries}
            className="pointer-events-none absolute inset-0 z-0"
          />
        )}

        <div className="text-on-surface relative z-10 flex min-w-0 items-center gap-2 text-sm leading-tight font-bold">
          <CableRounded aria-hidden className="size-5 shrink-0" />
          <span className="truncate">Connections</span>
        </div>

        <div className="relative z-10">
          <div className="text-on-surface text-3xl leading-none font-bold tracking-tight tabular-nums text-shadow-md">
            {empty ? '0' : '142'}
          </div>
          <div className="text-on-surface-variant mt-2 text-xs leading-snug tabular-nums text-shadow-xs">
            {empty ? 'No active sessions' : '38 active · 104 closed'}
          </div>
        </div>
      </article>

      <article className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large relative flex min-h-34 flex-col justify-between gap-3 overflow-hidden p-5 xl:col-span-3">
        {!empty && (
          <Sparkline
            data={rateSeries}
            className="pointer-events-none absolute inset-0 z-0"
          />
        )}

        <div className="text-on-surface relative z-10 flex min-w-0 items-center gap-2 text-sm leading-tight font-bold">
          <SpeedRounded aria-hidden className="size-5 shrink-0" />
          <span className="truncate">Current Rate</span>
        </div>

        <div className="relative z-10 min-w-0">
          <div className="text-on-surface text-3xl leading-none font-bold tracking-tight tabular-nums text-shadow-md">
            {empty ? '—' : '12.4 MB/s'}
          </div>
          <div className="text-on-surface-variant mt-2 truncate text-xs leading-snug tabular-nums text-shadow-xs">
            {empty ? 'Idle' : '↑ 2.1 · ↓ 10.3 MB/s'}
          </div>
        </div>
      </article>

      {/* Row 2: One unified 5-segment dimension strip — outer edges match 6+3+3 exactly */}
      <div
        data-slot="traffic-dimension-strip"
        className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large grid grid-cols-2 gap-1 p-1.5 sm:grid-cols-3 md:col-span-2 lg:grid-cols-5 xl:col-span-12"
      >
        {DIMENSION_STATS.map((stat) => {
          const Icon = stat.icon
          return (
            <button
              key={stat.id}
              type="button"
              onClick={() => onSelectView(stat.id)}
              className="hover:bg-on-surface/8 focus-visible:ring-primary rounded-large-increased flex min-w-0 cursor-pointer flex-col gap-1.5 px-3.5 py-2.5 text-left transition-colors outline-none focus-visible:ring-2"
            >
              <span className="text-on-surface-variant flex min-w-0 items-center gap-1.5 text-xs font-medium">
                <Icon aria-hidden className="size-4 shrink-0" />
                <span className="truncate">{stat.label}</span>
              </span>
              <span className="text-on-surface text-xl leading-none font-bold tabular-nums">
                {empty ? '0' : stat.count}
              </span>
            </button>
          )
        })}
      </div>

      {/* Row 3: Aligned 4+4+4 ranking cards OR balanced framed empty state */}
      {empty ? (
        <div className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large md:col-span-2 xl:col-span-12">
          <EmptyState
            className="min-h-56"
            message={
              hasFilters
                ? 'No traffic matches the active filters.'
                : `No traffic recorded in ${rangeLabel.toLowerCase()}.`
            }
            description={
              hasFilters
                ? 'Remove one or more filter chips below to widen the results.'
                : 'Try expanding the time window or load sample traffic to inspect the layout.'
            }
          >
            {hasFilters ? (
              <Button size="xs" variant="tonal" onClick={onClearFilters}>
                Clear filters
              </Button>
            ) : (
              <Button size="xs" variant="tonal" onClick={onExpandRange}>
                Expand to 24 hours
              </Button>
            )}
            <Button size="xs" variant="basic" onClick={onLoadSample}>
              Show sample data
            </Button>
          </EmptyState>
        </div>
      ) : (
        RANKING_CARDS.map((card) => {
          const Icon = card.icon
          return (
            <section
              key={card.dimension}
              className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large flex flex-col gap-3 p-5 xl:col-span-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-on-surface flex min-w-0 items-center gap-2 text-sm leading-tight font-bold">
                  <Icon aria-hidden className="size-4.5 shrink-0" />
                  <h3 className="truncate">{card.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectView(card.dimension)}
                  className="text-primary hover:bg-primary/10 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors"
                >
                  View all
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                {card.rows.map((row) => (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() =>
                      onAddFilter({
                        dimension: card.dimension,
                        label: card.title,
                        value: row.name,
                      })
                    }
                    className="hover:bg-on-surface/8 rounded-medium group relative flex h-9 cursor-pointer items-center justify-between gap-2 overflow-hidden px-2.5 text-left text-xs transition-colors"
                  >
                    <span
                      aria-hidden
                      className="bg-primary/12 group-hover:bg-primary/18 rounded-r-small pointer-events-none absolute inset-y-0 left-0 transition-colors"
                      style={{ width: `${row.share}%` }}
                    />
                    <span className="text-on-surface relative z-10 truncate font-medium">
                      {row.name}
                    </span>
                    <span className="text-on-surface-variant relative z-10 shrink-0 tabular-nums">
                      {row.value}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}

export function TrafficOverviewPage() {
  const reducedMotion = Boolean(useReducedMotion())
  const [dataMode, setDataMode] = useState<DataMode>('populated')
  const [dockSurface, setDockSurface] = useState<DockSurface>('glass')
  const [activeView, setActiveView] = useState<TrafficViewId>('overview')
  const [scope, setScope] = useState<TrafficScope>('all')
  const [metric, setMetric] = useState<TrafficMetric>('bytes')
  const [range, setRange] = useState<TrafficRange>('1h')
  const [paused, setPaused] = useState(false)
  const [filters, setFilters] = useState<readonly ActiveFilter[]>([])
  const [totalSeries, setTotalSeries] = useState(INITIAL_TOTAL_SPARKLINE)
  const [connectionsSeries, setConnectionsSeries] = useState(
    INITIAL_CONNECTIONS_SPARKLINE,
  )
  const [rateSeries, setRateSeries] = useState(INITIAL_RATE_SPARKLINE)

  const isEmpty = dataMode === 'empty'

  // Drive @nyanpasu/ui Sparkline's built-in sliding-window animation while live.
  useEffect(() => {
    if (paused || isEmpty || reducedMotion) return
    const timer = window.setInterval(() => {
      setTotalSeries((prev) => nextSeries(prev, 12, 84))
      setConnectionsSeries((prev) => nextSeries(prev, 28, 82))
      setRateSeries((prev) => nextSeries(prev, 8, 52))
    }, 1200)
    return () => window.clearInterval(timer)
  }, [paused, isEmpty, reducedMotion])

  const activeEntry =
    SIDEBAR_GROUPS.flatMap((group) => group.items).find(
      (item) => item.id === activeView,
    ) ?? SIDEBAR_GROUPS[0].items[0]

  const dockPillClass =
    dockSurface === 'glass'
      ? cn(
          floatingSurfaceVariants({ surface: 'glass' }),
          'border-0 shadow-lg shadow-shadow/15 dark:shadow-shadow/40',
        )
      : 'bg-surface-container-high text-on-surface border-0 shadow-md shadow-shadow/15 dark:shadow-shadow/40'

  const handleAddFilter = (next: ActiveFilter) => {
    setFilters((prev) => {
      if (prev.some((item) => item.dimension === next.dimension)) {
        return prev.map((item) =>
          item.dimension === next.dimension ? next : item,
        )
      }
      return [...prev, next]
    })
  }

  const handleRemoveFilter = (dimension: ActiveFilter['dimension']) => {
    setFilters((prev) => prev.filter((item) => item.dimension !== dimension))
  }

  const renderScopeSegment = () => (
    <SegmentedButton
      size="sm"
      variant="glass"
      aria-label="Connection scope"
      value={scope}
      onValueChange={(next) => {
        if (next === 'all' || next === 'active' || next === 'closed') {
          setScope(next)
        }
      }}
    >
      <SegmentedButtonItem value="all">All</SegmentedButtonItem>
      <SegmentedButtonItem value="active">Active</SegmentedButtonItem>
      <SegmentedButtonItem value="closed">Closed</SegmentedButtonItem>
    </SegmentedButton>
  )

  const renderMetricAndRange = () => (
    <>
      <DropdownMenu surface={dockSurface} density="compact">
        <DropdownMenuTrigger asChild>
          <Button
            size="xs"
            variant="basic"
            aria-label="Metric"
            className="text-on-surface hover:bg-on-surface/8 h-8 rounded-full px-3 text-xs font-medium"
          >
            <span>{metric === 'bytes' ? 'Bytes' : 'Connections'}</span>
            <ArrowDropDownRounded className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={8}>
          <DropdownMenuRadioGroup
            value={metric}
            onValueChange={(next) => setMetric(next as TrafficMetric)}
          >
            <DropdownMenuRadioItem value="bytes">Bytes</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="connections">
              Connections
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu surface={dockSurface} density="compact">
        <DropdownMenuTrigger asChild>
          <Button
            size="xs"
            variant="basic"
            aria-label="Time range"
            className="text-on-surface hover:bg-on-surface/8 h-8 rounded-full px-3 text-xs font-medium"
          >
            <span>{RANGE_LABELS[range]}</span>
            <ArrowDropDownRounded className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={8}>
          <DropdownMenuRadioGroup
            value={range}
            onValueChange={(next) => setRange(next as TrafficRange)}
          >
            <DropdownMenuRadioItem value="1h">
              Last 1 hour
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="24h">
              Last 24 hours
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="7d">
              Last 7 days
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )

  const renderDockActions = () => (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            icon
            size="xs"
            variant="basic"
            aria-label="Open flow path"
            onClick={() => setActiveView('flow')}
            className="text-on-surface hover:bg-on-surface/8 size-8 rounded-full"
          >
            <LanOutlineRounded className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Flow Path</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            icon
            size="xs"
            variant="basic"
            aria-label={paused ? 'Resume updates' : 'Pause updates'}
            aria-pressed={paused}
            onClick={() => setPaused((prev) => !prev)}
            className={cn(
              'size-8 rounded-full',
              paused
                ? 'bg-primary-container text-on-primary-container'
                : 'text-on-surface hover:bg-on-surface/8',
            )}
          >
            {paused ? (
              <PlayArrowRounded className="size-4" />
            ) : (
              <PauseRounded className="size-4" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{paused ? 'Resume' : 'Pause'}</TooltipContent>
      </Tooltip>
    </>
  )

  return (
    <div
      className="flex flex-col gap-6"
      data-slot="gallery-traffic-overview-page"
    >
      <PageHeader
        eyebrow="Patterns · Traffic & Analytics"
        title="Traffic Overview & Data Dock"
        description="Redesign showcase for the Traffic overview workspace: grouped collapsible NavigationSidebar, unified 12-column KPI bento grid (fixing the 4-vs-5 seam mismatch and cramped 48px stadium pills), clickable ranking breakdowns, and one cohesive centered floating filter dock."
        badges={[
          'NavigationSidebar',
          'Sparkline',
          'SegmentedButton',
          'FilterChip',
          'EmptyState',
        ]}
      />

      <SpecimenCard
        title="Interactive Traffic Workspace"
        description="Unified 12-column aligned grid using dashboard Widget headers and live @nyanpasu/ui Sparkline background waves. Expand/collapse the sidebar rail, switch Populated vs Empty states, pause the rolling stream, or click any ranking row to inject active filter chips into the floating dock."
        defaultSurface="canvas"
        slots={[
          'navigation-sidebar',
          'traffic-redesigned-grid',
          'traffic-dimension-strip',
          'traffic-filter-dock',
        ]}
        controls={
          <div className="flex w-full flex-wrap items-center justify-between gap-3 text-xs font-medium">
            <div className="flex flex-wrap items-center gap-2.5">
              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={dataMode}
                onValueChange={(next) => {
                  if (next === 'populated' || next === 'empty') {
                    setDataMode(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="populated">
                  Populated
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="empty">
                  Empty
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>

              <ConnectedButtonGroup
                type="single"
                size="xs"
                value={dockSurface}
                onValueChange={(next) => {
                  if (next === 'glass' || next === 'solid') {
                    setDockSurface(next)
                  }
                }}
              >
                <ConnectedButtonGroupItem value="glass">
                  A17 Glass
                </ConnectedButtonGroupItem>
                <ConnectedButtonGroupItem value="solid">
                  Solid
                </ConnectedButtonGroupItem>
              </ConnectedButtonGroup>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="basic"
                onClick={() =>
                  handleAddFilter({
                    dimension: 'process',
                    label: 'Process',
                    value: 'Chrome',
                  })
                }
              >
                + Sample filter
              </Button>
            </div>
          </div>
        }
      >
        <div className="border-outline-variant/40 bg-surface-container-low dark:bg-surface rounded-extra-large relative flex h-[600px] overflow-hidden border">
          <SidebarProvider defaultOpen={false}>
            <NavigationSidebar
              aria-label="Traffic navigation"
              className="h-full"
            >
              <ScrollArea
                hideScrollbar
                viewportClassName="overscroll-none"
                className="min-h-0 flex-1"
              >
                <NavigationSidebarContent className="pb-2">
                  {SIDEBAR_GROUPS.map((group, index) => (
                    <TrafficRailGroup
                      key={group.id}
                      label={group.label}
                      isFirst={index === 0}
                      items={group.items}
                      activeView={activeView}
                      onSelect={setActiveView}
                    />
                  ))}
                </NavigationSidebarContent>
              </ScrollArea>

              <NavigationSidebarToggle aria-label="Toggle traffic sidebar">
                Collapse
              </NavigationSidebarToggle>
            </NavigationSidebar>

            {/* Main content viewport */}
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              <ScrollArea
                fade="bottom"
                fadeSize={64}
                fadeBottomOffset={12}
                viewportClassName="overscroll-none"
                className="min-h-0 flex-1"
              >
                <div className="px-4 pt-4 pb-28 md:px-5 md:pt-5">
                  <header className="mb-4 flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <h2 className="text-on-surface text-lg font-semibold tracking-tight">
                        {activeEntry.label}
                      </h2>
                      <Badge size="sm" variant={paused ? 'neutral' : 'primary'}>
                        {paused ? 'Paused' : 'Live'}
                      </Badge>
                    </div>

                    <span className="text-on-surface-variant text-xs tabular-nums">
                      {RANGE_LABELS[range]} ·{' '}
                      {isEmpty ? '0 connections' : '142 connections'}
                    </span>
                  </header>

                  {activeView !== 'overview' && (
                    <div className="bg-surface-container-lowest dark:bg-surface-container rounded-large-increased mb-3 flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                      <span className="text-on-surface-variant">
                        Viewing sub-route{' '}
                        <code className="text-on-surface font-medium">
                          /main/topology/{activeView}
                        </code>{' '}
                        — showing shared overview frame.
                      </span>
                      <Button
                        size="xs"
                        variant="tonal"
                        onClick={() => setActiveView('overview')}
                      >
                        Back to Overview
                      </Button>
                    </div>
                  )}

                  <RedesignKpiGrid
                    empty={isEmpty}
                    totalSeries={totalSeries}
                    connectionsSeries={connectionsSeries}
                    rateSeries={rateSeries}
                    hasFilters={filters.length > 0}
                    rangeLabel={RANGE_LABELS[range]}
                    onSelectView={setActiveView}
                    onAddFilter={handleAddFilter}
                    onExpandRange={() => setRange('24h')}
                    onClearFilters={() => setFilters([])}
                    onLoadSample={() => setDataMode('populated')}
                  />
                </div>
              </ScrollArea>

              {/* Pinned bottom floating filter dock — sits outside scroller */}
              <div
                data-slot="traffic-filter-dock"
                className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-col items-center gap-2"
              >
                <AnimatePresence initial={false}>
                  {filters.length > 0 && (
                    <motion.div
                      initial={
                        reducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: 8, scale: 0.96 }
                      }
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={
                        reducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: 6, scale: 0.96 }
                      }
                      transition={
                        reducedMotion
                          ? M3E_MOTION.instant
                          : M3E_MOTION.expressive.fastSpatial
                      }
                      data-glass-surface={
                        dockSurface === 'glass' ? 'true' : undefined
                      }
                      className={cn(
                        'pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5',
                        dockPillClass,
                      )}
                    >
                      {filters.map((filter) => (
                        <span
                          key={filter.dimension}
                          className="bg-secondary-container text-on-secondary-container inline-flex h-7 items-center gap-1 rounded-full pr-1 pl-3 text-xs font-medium"
                        >
                          <span>
                            {filter.label}: {filter.value}
                          </span>
                          <button
                            type="button"
                            aria-label={`Remove ${filter.label} filter`}
                            onClick={() => handleRemoveFilter(filter.dimension)}
                            className="hover:bg-on-secondary-container/12 grid size-5 cursor-pointer place-items-center rounded-full transition-colors"
                          >
                            <CloseRounded className="size-3.5" />
                          </button>
                        </span>
                      ))}
                      <Button
                        size="xs"
                        variant="basic"
                        onClick={() => setFilters([])}
                        className="text-primary hover:bg-primary/10 h-7 rounded-full px-2.5 text-xs font-medium"
                      >
                        Clear all
                      </Button>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div
                  data-glass-surface={
                    dockSurface === 'glass' ? 'true' : undefined
                  }
                  className={cn(
                    'pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-full px-2 py-1.5',
                    dockPillClass,
                  )}
                >
                  {renderScopeSegment()}
                  <span
                    aria-hidden
                    className="bg-outline-variant/45 mx-0.5 hidden h-5 w-px sm:block"
                  />
                  <div className="flex items-center gap-0.5">
                    {renderMetricAndRange()}
                  </div>
                  <span
                    aria-hidden
                    className="bg-outline-variant/45 mx-0.5 hidden h-5 w-px sm:block"
                  />
                  <div className="flex items-center gap-0.5">
                    {renderDockActions()}
                  </div>
                </div>
              </div>
            </div>
          </SidebarProvider>
        </div>
      </SpecimenCard>

      {/* Grid & Rationale Breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SpecimenCard
          title="Grid Alignment Math"
          description="Every row shares the same 12-column outer boundary and gap-3 gutter, eliminating the 4-vs-5 vertical seam clash."
          defaultSurface="nested-well"
        >
          <div className="flex flex-col gap-2 font-mono text-[11px]">
            <div className="grid grid-cols-12 gap-1.5">
              <div className="bg-primary-container text-on-primary-container rounded-medium col-span-6 py-2 text-center font-semibold">
                6 · Total Traffic
              </div>
              <div className="bg-secondary-container text-on-secondary-container rounded-medium col-span-3 py-2 text-center">
                3 · Conn.
              </div>
              <div className="bg-secondary-container text-on-secondary-container rounded-medium col-span-3 py-2 text-center">
                3 · Rate
              </div>
            </div>

            <div className="bg-surface-container-lowest dark:bg-surface-container rounded-medium grid grid-cols-5 gap-1 p-1">
              {['Proc', 'Host', 'Exit', 'Dev', 'In'].map((name) => (
                <div
                  key={name}
                  className="bg-surface-container dark:bg-surface-container-high text-on-surface-variant rounded-small py-1.5 text-center"
                >
                  {name}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-12 gap-1.5">
              <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface rounded-medium col-span-4 py-2 text-center">
                4 · Process
              </div>
              <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface rounded-medium col-span-4 py-2 text-center">
                4 · Host
              </div>
              <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface rounded-medium col-span-4 py-2 text-center">
                4 · Exit
              </div>
            </div>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="Sidebar & Filter Dock Rules"
          description="Key improvements carried over into the design language guidelines."
          defaultSurface="nested-well"
        >
          <ul className="text-on-surface-variant flex flex-col gap-2 text-xs leading-5">
            <li>
              <strong className="text-on-surface">Grouped rail:</strong> render
              subtle hairline dividers while collapsed and compact uppercase
              group labels when expanded (<code>Overview</code>,{' '}
              <code>Analysis</code>, <code>Rankings</code>).
            </li>
            <li>
              <strong className="text-on-surface">Widget card headers:</strong>{' '}
              follow dashboard <code>WidgetTitle</code> /{' '}
              <code>WidgetMetric</code> / <code>WidgetMeta</code> — bare{' '}
              <code>size-5</code> icon + bold title (no square badge box),{' '}
              <code>rounded-extra-large</code> corners, and crisp{' '}
              <code>text-shadow-md</code> tabular figures over full-bleed
              background waves.
            </li>
            <li>
              <strong className="text-on-surface">
                Unified centered dock:
              </strong>{' '}
              keep scope, metric, range, and live actions inside one centered
              glass pill; active <code>FilterChip</code> items float smoothly
              above it without shifting the main controls.
            </li>
            <li>
              <strong className="text-on-surface">
                Framed empty recovery:
              </strong>{' '}
              keep empty states inside the 12-column grid with explicit actions
              (expand range, clear filters, or load sample data).
            </li>
          </ul>
        </SpecimenCard>
      </div>
    </div>
  )
}
