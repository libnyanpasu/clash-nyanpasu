import { capitalize } from 'es-toolkit'
import {
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
} from '@nyanpasu/ui/item-group'
import CLASH_FIELD from '@/assets/json/clash-field.json'
import { RequireCapability } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute, notFound } from '@tanstack/react-router'
import {
  isControlFieldGroup,
  isFieldGroup,
  useEnabledFields,
} from '../_modules/field-filter'
import FieldFilterRow from './_modules/field-filter-row'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/runtime/$group/',
)({
  params: {
    parse: ({ group }) => {
      if (!isFieldGroup(group)) throw notFound()

      return { group }
    },
    stringify: ({ group }) => ({ group }),
  },
  component: RouteComponent,
  staticData: {
    crumb: { title: ({ params }) => capitalize(params.group) },
  },
})

function RouteComponent() {
  const { group } = Route.useParams()
  const enabledFields = useEnabledFields()

  const fields = Object.entries(CLASH_FIELD[group])
  const isControlGroup = isControlFieldGroup(group)

  return (
    <>
      <PageTitle />

      <RequireCapability
        permissions={['settings:read', 'profile:read']}
        fallback={<RestrictedContent />}
      >
        <ReadOnlyScope permissions={['settings:write', 'system:write']}>
          <div className="space-y-4 px-4 pb-4">
            <ItemSection data-slot="field-filter-group-container">
              {isControlGroup && (
                <ItemSectionDescription>
                  {m.settings_clash_settings_field_filter_nyanpasu_control_fields()}
                </ItemSectionDescription>
              )}

              <ItemGroup>
                {fields.map(([name, url]) => (
                  <FieldFilterRow
                    key={name}
                    name={name}
                    url={url}
                    enabled={enabledFields.includes(name)}
                    disabled={isControlGroup}
                  />
                ))}
              </ItemGroup>
            </ItemSection>
          </div>
        </ReadOnlyScope>
      </RequireCapability>
    </>
  )
}
