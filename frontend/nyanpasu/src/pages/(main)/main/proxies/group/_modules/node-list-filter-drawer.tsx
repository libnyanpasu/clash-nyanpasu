import {
  Item,
  ItemContent,
  ItemGroup,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import {
  FilterDrawer,
  FilterRadioSection,
} from '../../../_modules/filter-drawer'
import { NODE_SORTS, type NodeView } from './node-list'
import { NODE_SORT_LABELS } from './node-list-toolbar'

/** The node list's sort and filter below the desktop layout. */
export default function NodeListFilterDrawer({
  view,
  onViewChange,
  ...props
}: Omit<Parameters<typeof FilterDrawer>[0], 'slot' | 'title' | 'children'> & {
  view: NodeView
  onViewChange: (view: NodeView) => void
}) {
  return (
    <FilterDrawer
      slot="proxies-node-filter"
      title={m.common_filter_and_sort()}
      {...props}
    >
      <FilterRadioSection
        heading={m.proxies_node_sort_label()}
        value={view.sort}
        choices={NODE_SORTS.map((sort) => ({
          value: sort,
          label: NODE_SORT_LABELS[sort](),
        }))}
        onValueChange={(sort) => onViewChange({ ...view, sort })}
      />

      <ItemGroup className="px-3">
        <Item asChild className="min-h-12 py-2">
          <label>
            <ItemContent>
              <ItemTitle>{m.proxies_node_hide_unavailable()}</ItemTitle>
            </ItemContent>

            <ItemTrailing>
              <Switch
                checked={view.hideUnavailable}
                onCheckedChange={(hideUnavailable) =>
                  onViewChange({ ...view, hideUnavailable })
                }
              />
            </ItemTrailing>
          </label>
        </Item>
      </ItemGroup>
    </FilterDrawer>
  )
}
