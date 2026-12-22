import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { LOG_LEVELS, logLevelLabel } from '../../_modules/consts'
import { type LogsSource } from '../../_modules/log-sources'
import {
  FilterDrawer,
  FilterRadioSection,
  FilterSection,
  FilterSlot,
} from '../../../_modules/filter-drawer'
import { Route as LogsRoute } from '../../route'
import { LogsSourceTabs } from './logs-layout'

/**
 * The logs' source and filters below the desktop layout. It lives above the
 * sources, which remount when the source changes; each portals its own
 * filters in.
 */
export default function LogsFilterDrawer({
  source,
  showLogbook,
  showFiles,
  ...props
}: Omit<
  Parameters<typeof FilterDrawer>[0],
  'slot' | 'title' | 'children' | 'onEscapeKeyDown'
> & {
  source: LogsSource
  showLogbook: boolean
  showFiles: boolean
}) {
  const { level } = LogsRoute.useSearch()
  const navigate = LogsRoute.useNavigate()

  return (
    <FilterDrawer
      slot="logs-filter"
      title={m.logs_filters()}
      // Escape closes an open calendar, not the drawer around it.
      onEscapeKeyDown={(event) => {
        if (document.querySelector('[data-slot="date-picker-popover"]')) {
          event.preventDefault()
        }
      }}
      {...props}
    >
      {(showLogbook || showFiles) && (
        <FilterSection heading={m.logs_source_label()}>
          <div className="overflow-x-auto px-4">
            <LogsSourceTabs
              source={source}
              showLogbook={showLogbook}
              showFiles={showFiles}
            />
          </div>
        </FilterSection>
      )}

      {/* The logbook lists events of every level. */}
      {source !== 'logbook' && (
        <FilterRadioSection
          heading={m.logs_level_sidebar()}
          // Every level is named by the empty string.
          value={level ?? ''}
          choices={[
            { value: '', label: m.logs_all_levels() },
            ...LOG_LEVELS.map((value) => ({
              value,
              label: logLevelLabel(value),
            })),
          ]}
          onValueChange={(next) =>
            navigate({
              to: '/main/logs/list',
              search: (previous) => ({
                ...previous,
                level: next || undefined,
              }),
              state: keepReturn,
            })
          }
        />
      )}

      <FilterSlot />
    </FilterDrawer>
  )
}
