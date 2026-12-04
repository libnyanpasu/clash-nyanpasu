import { InputChip } from '@nyanpasu/ui/chip'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { RULE_SORTS, type RuleSort } from './rule-row'

const sortLabels: Record<RuleSort, () => string> = {
  index: m.rules_column_rule,
  connections: m.rules_column_connections,
  speed: m.rules_column_speed,
  total: m.rules_column_total,
}

/** The sorts of a narrow list, which has no column header to choose them. */
export function RulesSortChips({
  sort,
  onSortChange,
}: {
  sort: RuleSort
  onSortChange: (sort: RuleSort) => void
}) {
  return (
    <div
      className={cn(
        'flex shrink-0 gap-2 overflow-x-auto px-3 py-2',
        // Pinned under the page title's bar while the cards scroll.
        'bg-surface-container-low dark:bg-surface sticky top-16 z-30',
      )}
      data-slot="rules-sort-chips"
    >
      {RULE_SORTS.map((value) => (
        <InputChip
          key={value}
          className="h-9"
          selected={sort === value}
          // Selecting the sorted chip again returns to the rule order.
          onClick={() => onSortChange(sort === value ? 'index' : value)}
        >
          {sortLabels[value]()}
        </InputChip>
      ))}
    </div>
  )
}
