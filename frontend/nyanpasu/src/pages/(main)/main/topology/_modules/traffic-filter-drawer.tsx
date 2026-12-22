import { m } from '@/paraglide/messages'
import { beyondRetention } from '@/utils/traffic-retention'
import type {
  Metric,
  TrafficRetention,
  TrafficScope,
} from '@nyanpasu/rpc/types'
import { FilterDrawer, FilterRadioSection } from '../../_modules/filter-drawer'
import { rangeName, RANGES } from '../../_modules/traffic-filters'
import type { TrafficSearch } from './search'
import { METRICS, SCOPES } from './traffic-toolbar'

/** The traffic pages' scope, metric and range below the desktop layout. */
export default function TrafficFilterDrawer({
  search: { scope, metric, range },
  retention,
  onSearchChange,
  ...props
}: Omit<Parameters<typeof FilterDrawer>[0], 'slot' | 'title' | 'children'> & {
  search: TrafficSearch
  retention?: TrafficRetention
  onSearchChange: (update: Partial<TrafficSearch>) => void
}) {
  return (
    <FilterDrawer
      slot="traffic-filter"
      title={m.common_filter_and_sort()}
      {...props}
    >
      <FilterRadioSection
        heading={m.traffic_scope_label()}
        value={scope}
        choices={(Object.keys(SCOPES) as TrafficScope[]).map((value) => ({
          value,
          label: SCOPES[value](),
        }))}
        onValueChange={(scope) => onSearchChange({ scope })}
      />

      <FilterRadioSection
        heading={m.traffic_metric_label()}
        value={metric}
        choices={(Object.keys(METRICS) as Metric[]).map((value) => ({
          value,
          label: METRICS[value](),
        }))}
        onValueChange={(metric) => onSearchChange({ metric })}
      />

      <FilterRadioSection
        heading={m.traffic_range_label()}
        value={range}
        choices={RANGES.map((value) => {
          const disabled = beyondRetention(value, retention)

          return {
            value,
            label: rangeName(value),
            disabled,
            description: disabled
              ? m.traffic_range_beyond_retention()
              : undefined,
          }
        })}
        onValueChange={(range) => onSearchChange({ range })}
      />
    </FilterDrawer>
  )
}
