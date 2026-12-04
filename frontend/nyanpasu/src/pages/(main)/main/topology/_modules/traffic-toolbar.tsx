import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import LanOutlineRounded from '~icons/material-symbols/lan-outline-rounded'
import PauseRounded from '~icons/material-symbols/pause-rounded'
import PlayArrowRounded from '~icons/material-symbols/play-arrow-rounded'
import { memo, type ComponentProps, type PropsWithChildren } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import {
  GlassControlGroup,
  glassControlGroupVariants,
} from '@nyanpasu/ui/glass-control-group'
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
import { cn } from '@nyanpasu/utils'
import { DataPageToolbar } from '../../_modules/data-page'
import FilterChips from '../../_modules/filter-chips'
import {
  rangeName,
  RANGES,
  type SearchFilter,
} from '../../_modules/traffic-filters'
import { useTrafficPage } from './traffic-context'

const SCOPES = {
  all: m.traffic_scope_all,
  active: m.traffic_scope_active,
  closed: m.traffic_scope_closed,
} satisfies Record<TrafficScope, () => string>

const METRICS = {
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
              aria-label={m.traffic_view_connections()}
              data-slot="traffic-view-connections"
              onClick={onViewConnections}
            >
              <LanOutlineRounded />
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
            aria-label={paused ? m.topology_resume() : m.topology_pause()}
            aria-pressed={paused}
            onClick={() => onPausedChange(!paused)}
          >
            {paused ? <PlayArrowRounded /> : <PauseRounded />}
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

  // A narrow window has the actions in the page title.
  const isCompact = useIsMobile()

  const removeFilter = (filter: SearchFilter) =>
    onSearchChange({ filters: filters.filter((item) => item !== filter) })

  return (
    <DataPageToolbar className="@container" data-slot="traffic-toolbar">
      {children}

      <GlassControlGroup data-slot="traffic-scope">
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
      </GlassControlGroup>

      <div
        className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2"
        data-slot="traffic-controls"
      >
        <GlassControlGroup
          className="max-w-full flex-wrap justify-end"
          data-slot="traffic-metric-range"
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="glass"
                className="w-28"
                aria-label={m.traffic_metric_label()}
                title={METRICS[metric]()}
              >
                <span className="min-w-0 flex-1 truncate text-left">
                  {METRICS[metric]()}
                </span>
                <ArrowDropDownRounded aria-hidden className="size-5 shrink-0" />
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
                variant="glass"
                className="w-32"
                aria-label={m.traffic_range_label()}
                title={rangeName(range)}
              >
                <span className="min-w-0 flex-1 truncate text-left">
                  {rangeName(range)}
                </span>
                <ArrowDropDownRounded aria-hidden className="size-5 shrink-0" />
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
        </GlassControlGroup>

        {!isCompact && (
          <GlassControlGroup data-slot="traffic-actions">
            <TrafficActions variant="glass" />
          </GlassControlGroup>
        )}
      </div>

      {filters.length > 0 && (
        <FilterChips
          className={cn(
            glassControlGroupVariants(),
            'order-last min-h-11 basis-full',
          )}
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
      )}
    </DataPageToolbar>
  )
})
