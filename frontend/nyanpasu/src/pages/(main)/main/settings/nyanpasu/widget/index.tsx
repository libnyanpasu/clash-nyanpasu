import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useSetting } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { SettingsGroup, SettingsLabel } from '../../../_modules/settings-card'
import NetworkStatisticWidgetIconConfig from './_modules/network-statistic-widget-icon-config'
import NetworkStatisticWidgetLogoFollowStateSwitch from './_modules/network-statistic-widget-logo-follow-state-switch'
import NetworkStatisticWidgetLogoSourceSelector from './_modules/network-statistic-widget-logo-source-selector'
import NetworkStatisticWidgetSelector from './_modules/network-statistic-widget-selector'
import NetworkStatisticWidgetStyleSelector from './_modules/network-statistic-widget-style-selector'

export const Route = createFileRoute('/(main)/main/settings/nyanpasu/widget/')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_widget() } },
})

function RouteComponent() {
  const { value: widget } = useSetting('network_statistic_widget')
  const { value: logo } = useSetting('network_statistic_widget_logo')

  // The style and logo settings only matter while a widget shows.
  const enabled = widget?.kind === 'enabled'

  return (
    <>
      <PageTitle />

      <ReadOnlyScope permissions={['settings:write']}>
        <div className="space-y-4 px-4 pb-4">
          <div data-slot="widget-settings-container">
            <SettingsLabel>
              {m.settings_nyanpasu_network_statistic_widget_label()}
            </SettingsLabel>

            <SettingsGroup>
              <NetworkStatisticWidgetSelector />

              {enabled && <NetworkStatisticWidgetStyleSelector />}

              {enabled && <NetworkStatisticWidgetLogoFollowStateSwitch />}

              {enabled && <NetworkStatisticWidgetLogoSourceSelector />}
            </SettingsGroup>

            {enabled && logo?.source === 'widget' && (
              <NetworkStatisticWidgetIconConfig />
            )}
          </div>
        </div>
      </ReadOnlyScope>
    </>
  )
}
