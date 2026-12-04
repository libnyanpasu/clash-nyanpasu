import { memo, type ReactNode } from 'react'
import { GlassControlGroup } from '@nyanpasu/ui/glass-control-group'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { BackButton } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { LogLevel, logLevelLabel } from '../../_modules/consts'
import { logSourceLabel, type LogsSource } from '../../_modules/log-sources'
import {
  DataPage,
  DataPageSurface,
  DataPageToolbar,
} from '../../../_modules/data-page'
import { Route as LogsRoute } from '../../route'

const standardSources = ['core', 'app', 'service'] as const

// The page re-renders for every incoming log; the tabs only change with the
// source.
const LogsSourceTabs = memo(function LogsSourceTabs({
  source,
  showLogbook,
}: {
  source: LogsSource
  showLogbook: boolean
}) {
  const navigate = LogsRoute.useNavigate()
  const sources = showLogbook
    ? (['core', 'logbook', 'app', 'service'] as const)
    : standardSources
  return (
    <SegmentedButton
      variant="glass"
      size="sm"
      aria-label={m.logs_source_label()}
      value={source}
      onValueChange={(item) => {
        // Selecting the selected segment again clears a toggle group.
        const next = sources.find((source) => source === item)
        if (next)
          navigate({
            to: '/main/logs/list',
            search: (previous) => ({ ...previous, source: next }),
          })
      }}
    >
      {sources.map((item) => (
        <SegmentedButtonItem key={item} value={item}>
          {logSourceLabel(item)}
        </SegmentedButtonItem>
      ))}
    </SegmentedButton>
  )
})

export function LogsLayout({
  source,
  showLogbook = false,
  search,
  actions,
  children,
}: {
  source: LogsSource
  showLogbook?: boolean
  search: ReactNode
  actions: ReactNode
  children: ReactNode
}) {
  const { level } = LogsRoute.useSearch()
  const levelTitle =
    typeof level === 'string' &&
    Object.values(LogLevel).some((value) => value === level)
      ? logLevelLabel(level as LogLevel)
      : m.logs_all_levels()

  return (
    <DataPage
      title={levelTitle}
      toolbar={
        <DataPageToolbar data-slot="logs-toolbar">
          <BackButton
            variant="glass"
            className="shrink-0"
            to="/main/logs"
            // The hub keeps the source; a level would redirect back here.
            search={(previous) => ({ source: previous.source })}
          />
          {search}
          <GlassControlGroup
            className="max-w-full overflow-x-auto"
            data-slot="data-page-controls"
          >
            <LogsSourceTabs source={source} showLogbook={showLogbook} />
          </GlassControlGroup>
          <GlassControlGroup
            className="max-w-full flex-wrap"
            data-slot="logs-actions"
          >
            {actions}
          </GlassControlGroup>
        </DataPageToolbar>
      }
    >
      <DataPageSurface>{children}</DataPageSurface>
    </DataPage>
  )
}
