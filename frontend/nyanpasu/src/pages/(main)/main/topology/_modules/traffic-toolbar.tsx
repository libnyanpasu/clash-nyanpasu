import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import LanOutlineRounded from '~icons/material-symbols/lan-outline-rounded'
import PauseRounded from '~icons/material-symbols/pause-rounded'
import PlayArrowRounded from '~icons/material-symbols/play-arrow-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { memo, type ComponentProps, type PropsWithChildren } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { floatingSurfaceVariants } from '@nyanpasu/ui/glass-surface'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { beyondRetention } from '@/utils/traffic-retention'
import { dimensionName } from '@/utils/traffic-usage'
import { useIsMobile } from '@nyanpasu/hooks'
import type { Metric, TrafficRange, TrafficScope } from '@nyanpasu/rpc/types'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { DataPageToolbar } from '../../_modules/data-page'
import FilterChips from '../../_modules/filter-chips'
import {
  rangeName,
  RANGES,
  type SearchFilter,
} from '../../_modules/traffic-filters'
import { useTrafficPage } from './traffic-context'

export const SCOPES = {
  all: m.traffic_scope_all,
  active: m.traffic_scope_active,
  closed: m.traffic_scope_closed,
} satisfies Record<TrafficScope, () => string>

export const METRICS = {
  bytes: m.traffic_metric_bytes,
  connections: m.traffic_metric_connections,
} satisfies Record<Metric, () => string>

/** Viewing the connections and pausing the updates, which read only the page context. */
export const TrafficActions = memo(function TrafficActions({
  variant,
}: {
  variant?: ComponentProps<typeof Button>['variant']
}) {
  const { paused, onPausedChange, onViewConnections } = useTrafficPage()

  return (
    <>
      {onViewConnections && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={variant}
              icon
              size="xs"
              aria-label={m.traffic_view_connections()}
              data-slot="traffic-view-connections"
              onClick={onViewConnections}
              className="text-on-surface hover:bg-on-surface/8 size-8 rounded-full"
            >
              <LanOutlineRounded className="size-4" />
            </Button>
          </TooltipTrigger>

          <TooltipContent>{m.traffic_view_connections()}</TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant={variant}
            icon
            size="xs"
            aria-label={paused ? m.topology_resume() : m.topology_pause()}
            aria-pressed={paused}
            onClick={() => onPausedChange(!paused)}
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

        <TooltipContent>
          {paused ? m.topology_resume() : m.topology_pause()}
        </TooltipContent>
      </Tooltip>
    </>
  )
})

/** Reads only the page context, so a switch between pages skips it. */
export default memo(function TrafficToolbar({ children }: PropsWithChildren) {
  const { search, retention, labelOf, onSearchChange } = useTrafficPage()
  const { scope, metric, range, filters } = search
  const reducedMotion = Boolean(useReducedMotion())

  // A narrow window has the actions in the page title and the scope, metric
  // and range in the filter drawer, which leaves the dock the filter chips.
  const isCompact = useIsMobile()

  const removeFilter = (filter: SearchFilter) =>
    onSearchChange({ filters: filters.filter((item) => item !== filter) })

  const dockPillClass = cn(
    floatingSurfaceVariants({ surface: 'glass' }),
    'shadow-shadow/15 dark:shadow-shadow/40 border-0 shadow-lg',
  )

  return (
    <DataPageToolbar
      className="@container flex-col items-center gap-2"
      data-slot="traffic-toolbar"
    >
      <AnimatePresence initial={false}>
        {filters.length > 0 && (
          <motion.div
            key="traffic-filter-strip"
            initial={
              reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }
            }
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : M3E_MOTION.expressive.fastSpatial
            }
            data-glass-surface="true"
            className={cn(
              'max-w-full rounded-full px-2.5 py-1.5',
              dockPillClass,
            )}
          >
            <FilterChips
              className="min-h-7"
              data-slot="traffic-filters"
              items={filters.map((filter) => {
                const label = labelOf(filter.d, filter.v)

                return {
                  key: filter.d,
                  label: `${dimensionName(filter.d)}: ${label.text}`,
                  title: label.title,
                  onRemove: () => removeFilter(filter),
                }
              })}
              onClearAll={() => onSearchChange({ filters: [] })}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {!isCompact && (
        <div
          data-glass-surface="true"
          className={cn(
            'flex max-w-full flex-wrap items-center justify-center gap-1 rounded-full px-2 py-1.5',
            dockPillClass,
          )}
        >
          {children}

          <div data-slot="traffic-scope" className="flex items-center">
            <SegmentedButton
              size="sm"
              variant="glass"
              aria-label={m.traffic_scope_label()}
              value={scope}
              onValueChange={(next) => {
                // Selecting the selected segment again clears a toggle group.
                if (next === 'all' || next === 'active' || next === 'closed') {
                  onSearchChange({ scope: next })
                }
              }}
            >
              {(Object.keys(SCOPES) as TrafficScope[]).map((value) => (
                <SegmentedButtonItem key={value} value={value}>
                  {SCOPES[value]()}
                </SegmentedButtonItem>
              ))}
            </SegmentedButton>
          </div>

          <span
            aria-hidden
            className="bg-outline-variant/45 mx-0.5 hidden h-5 w-px sm:block"
          />

          <div
            className="flex max-w-full flex-wrap items-center justify-center gap-0.5"
            data-slot="traffic-controls"
          >
            <div
              className="flex max-w-full flex-wrap items-center justify-center gap-0.5"
              data-slot="traffic-metric-range"
            >
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="xs"
                    variant="basic"
                    className="text-on-surface hover:bg-on-surface/8 h-8 rounded-full px-3 text-xs font-medium"
                    aria-label={m.traffic_metric_label()}
                    title={METRICS[metric]()}
                  >
                    <span className="min-w-0 truncate text-left">
                      {METRICS[metric]()}
                    </span>
                    <ArrowDropDownRounded
                      aria-hidden
                      className="size-4 shrink-0"
                    />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="end"
                  sideOffset={8}
                  collisionPadding={8}
                >
                  <DropdownMenuRadioGroup
                    value={metric}
                    onValueChange={(next) => {
                      if (next === 'bytes' || next === 'connections') {
                        onSearchChange({ metric: next })
                      }
                    }}
                  >
                    {(Object.keys(METRICS) as Metric[]).map((value) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {METRICS[value]()}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="xs"
                    variant="basic"
                    className="text-on-surface hover:bg-on-surface/8 h-8 rounded-full px-3 text-xs font-medium"
                    aria-label={m.traffic_range_label()}
                    title={rangeName(range)}
                  >
                    <span className="min-w-0 truncate text-left">
                      {rangeName(range)}
                    </span>
                    <ArrowDropDownRounded
                      aria-hidden
                      className="size-4 shrink-0"
                    />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="end"
                  sideOffset={8}
                  collisionPadding={8}
                  className="min-w-64"
                >
                  <DropdownMenuRadioGroup
                    value={range}
                    onValueChange={(next) =>
                      onSearchChange({ range: next as TrafficRange })
                    }
                  >
                    {RANGES.map((value) => {
                      const disabled = beyondRetention(value, retention)

                      return (
                        <DropdownMenuRadioItem
                          key={value}
                          value={value}
                          disabled={disabled}
                          className="data-disabled:pointer-events-none data-disabled:opacity-50"
                        >
                          <span>{rangeName(value)}</span>
                          {disabled && (
                            <span className="text-on-surface-variant text-xs">
                              {m.traffic_range_beyond_retention()}
                            </span>
                          )}
                        </DropdownMenuRadioItem>
                      )
                    })}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <span
              aria-hidden
              className="bg-outline-variant/45 mx-0.5 hidden h-5 w-px sm:block"
            />
            <div
              className="flex items-center gap-0.5"
              data-slot="traffic-actions"
            >
              <TrafficActions variant="basic" />
            </div>
          </div>
        </div>
      )}
    </DataPageToolbar>
  )
})
