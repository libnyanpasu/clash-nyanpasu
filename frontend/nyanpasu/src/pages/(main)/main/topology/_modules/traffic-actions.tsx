import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import LanOutlineRounded from '~icons/material-symbols/lan-outline-rounded'
import PauseRounded from '~icons/material-symbols/pause-rounded'
import PlayArrowRounded from '~icons/material-symbols/play-arrow-rounded'
import { memo } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { beyondRetention } from '@/utils/traffic-retention'
import type { Metric, TrafficRange } from '@nyanpasu/rpc/types'
import { rangeName, RANGES } from '../../_modules/traffic-filters'
import { useTrafficPage } from './traffic-context'

const METRICS = {
  bytes: m.traffic_metric_bytes,
  connections: m.traffic_metric_connections,
} satisfies Record<Metric, () => string>

/**
 * The page actions in the traffic header. Reads only the page context, so a
 * switch between pages skips it.
 */
export default memo(function TrafficActions() {
  const {
    search,
    retention,
    paused,
    onSearchChange,
    onPausedChange,
    onViewConnections,
  } = useTrafficPage()
  const { metric, range } = search

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="stroked"
            className="w-28 px-3"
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
          side="bottom"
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
            variant="stroked"
            className="w-32 px-3"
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
          side="bottom"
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

      {onViewConnections && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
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
