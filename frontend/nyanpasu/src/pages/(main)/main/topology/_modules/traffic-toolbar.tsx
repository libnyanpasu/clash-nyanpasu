import { memo } from 'react'
import {
  GlassControlGroup,
  glassControlGroupVariants,
} from '@nyanpasu/ui/glass-control-group'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { m } from '@/paraglide/messages'
import { dimensionName } from '@/utils/traffic-usage'
import type { TrafficScope } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { DataPageToolbar } from '../../_modules/data-page'
import FilterChips from '../../_modules/filter-chips'
import { type SearchFilter } from '../../_modules/traffic-filters'
import { useTrafficPage } from './traffic-context'

const SCOPES = {
  all: m.traffic_scope_all,
  active: m.traffic_scope_active,
  closed: m.traffic_scope_closed,
} satisfies Record<TrafficScope, () => string>

/** Reads only the page context, so a switch between pages skips it. */
export default memo(function TrafficToolbar() {
  const { search, labelOf, onSearchChange } = useTrafficPage()
  const { scope, filters } = search

  const removeFilter = (filter: SearchFilter) =>
    onSearchChange({ filters: filters.filter((item) => item !== filter) })

  return (
    <DataPageToolbar className="@container" data-slot="traffic-toolbar">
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
