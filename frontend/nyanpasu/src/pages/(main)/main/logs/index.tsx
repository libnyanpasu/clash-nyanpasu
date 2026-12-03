import {
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
  type NavigationListItemColor,
} from '@nyanpasu/ui/navigation-list'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Navigate, useLinkProps } from '@tanstack/react-router'
import { LOG_LEVELS, LogLevel, logLevelLabel } from './_modules/consts'
import { ALL_LEVELS_ICON, LOG_LEVEL_ICONS } from './_modules/log-level-icons'
import { logSourceLabel, type LogsSource } from './_modules/log-sources'
import { Route as LogsRoute } from './route'

export const Route = createFileRoute('/(main)/main/logs/')({
  component: RouteComponent,
})

const LOG_LEVEL_COLORS = {
  [LogLevel.Trace]: 'neutral',
  [LogLevel.Debug]: 'blue',
  [LogLevel.Info]: 'cyan',
  [LogLevel.Warning]: 'orange',
  [LogLevel.Error]: 'red',
  [LogLevel.Fatal]: 'red',
  [LogLevel.Unknown]: 'neutral',
} satisfies Record<LogLevel, NavigationListItemColor>

function LogsNavigationItem({
  level,
  source,
}: {
  level?: LogLevel
  source: LogsSource
}) {
  const Icon = level ? LOG_LEVEL_ICONS[level] : ALL_LEVELS_ICON
  const label = level ? logLevelLabel(level) : m.logs_all_levels()
  const linkProps = useLinkProps({
    to: '/main/logs/list',
    search: { source, level },
    activeOptions: { includeSearch: true },
  })
  const isActive = linkProps['aria-current'] === 'page'

  return (
    <NavigationListItem active={isActive} asChild>
      <a {...linkProps}>
        <NavigationListItemIcon
          color={level ? LOG_LEVEL_COLORS[level] : 'purple'}
        >
          <Icon />
        </NavigationListItemIcon>

        <NavigationListItemText
          headline={label}
          supporting={logSourceLabel(source)}
        />
      </a>
    </NavigationListItem>
  )
}

function LogsNavigation({ source }: { source: LogsSource }) {
  const showLevels = source !== 'logbook'

  return (
    <NavigationList aria-label={m.navbar_label_logs()}>
      <LogsNavigationItem source={source} />

      {showLevels && (
        <NavigationListGroup label={m.logs_level_sidebar()}>
          {LOG_LEVELS.map((level) => (
            <LogsNavigationItem key={level} level={level} source={source} />
          ))}
        </NavigationListGroup>
      )}
    </NavigationList>
  )
}

function RouteComponent() {
  const isMobile = useIsMobile()
  const { source = 'core' } = LogsRoute.useSearch()

  if (!isMobile) {
    return <Navigate to="/main/logs/list" search replace />
  }

  return (
    <AppContentScrollArea
      className={cn(
        // Opaque, unlike the desktop sidebar: route transitions overlap pages.
        'bg-surface-container-low dark:bg-surface',
        'z-50 w-full flex-1 [&>div>div]:block!',
      )}
      data-slot="logs-levels-scroll-area"
    >
      <PageTitle
        backTo="/main/more"
        backLabel={m.navigation_return_to({ page: m.navbar_label_more() })}
      />

      <LogsNavigation source={source} />
    </AppContentScrollArea>
  )
}
