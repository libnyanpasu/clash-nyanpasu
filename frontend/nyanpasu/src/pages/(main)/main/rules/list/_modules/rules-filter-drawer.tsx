import { m } from '@/paraglide/messages'
import {
  FilterDrawer,
  FilterRadioSection,
} from '../../../_modules/filter-drawer'
import { useOutbounds } from '../../../_modules/use-outbounds'
import { RULE_SORTS, type RuleSort } from './rule-row'

const SORT_LABELS = {
  index: m.rules_column_rule,
  connections: m.rules_column_connections,
  speed: m.rules_column_speed,
  total: m.rules_column_total,
} satisfies Record<RuleSort, () => string>

/** The rules' outbound and sort choices below the desktop layout. */
export default function RulesFilterDrawer({
  outbound,
  onOutboundChange,
  sort,
  onSortChange,
  ...props
}: Omit<Parameters<typeof FilterDrawer>[0], 'slot' | 'title' | 'children'> & {
  outbound?: string | null
  onOutboundChange: (outbound: string | undefined) => void
  sort: RuleSort
  onSortChange: (sort: RuleSort) => void
}) {
  const outbounds = useOutbounds()

  return (
    <FilterDrawer
      slot="rules-filter"
      title={m.common_filter_and_sort()}
      {...props}
    >
      <FilterRadioSection
        heading={m.rules_group_outbound()}
        // No outbound is named by the empty string.
        value={outbound ?? ''}
        choices={[
          { value: '', label: m.rules_list_all_proxies() },
          ...outbounds.map((name) => ({ value: name, label: name })),
        ]}
        onValueChange={(next) => onOutboundChange(next || undefined)}
      />

      <FilterRadioSection
        heading={m.rules_sort_label()}
        value={sort}
        choices={RULE_SORTS.map((value) => ({
          value,
          label: SORT_LABELS[value](),
        }))}
        onValueChange={onSortChange}
      />
    </FilterDrawer>
  )
}
