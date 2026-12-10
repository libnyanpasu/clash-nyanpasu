import { ItemAction, ItemGroup } from '@nyanpasu/ui/item-group'
import CLASH_FIELD from '@/assets/json/clash-field.json'
import { Link } from '@tanstack/react-router'
import { FIELD_GROUPS, useEnabledFields } from './field-filter'

export default function FieldFilterGroups() {
  const enabledFields = useEnabledFields()

  return (
    <ItemGroup data-slot="field-filter-groups">
      {FIELD_GROUPS.map((group) => {
        const names = Object.keys(CLASH_FIELD[group])
        const enabled = names.filter((name) => enabledFields.includes(name))

        return (
          <ItemAction
            key={group}
            asChild
            className="capitalize"
            title={group}
            description={enabled.length > 0 ? enabled.join(' ') : undefined}
            value={`${enabled.length}/${names.length}`}
          >
            <Link
              to="/main/settings/clash/runtime/$group"
              params={{ group }}
              data-slot="field-filter-group-entry"
            />
          </ItemAction>
        )
      })}
    </ItemGroup>
  )
}
