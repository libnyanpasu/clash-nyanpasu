import { memo } from 'react'
import { z } from 'zod'
import {
  NavigationSidebar,
  NavigationSidebarContent,
  NavigationSidebarItem,
  NavigationSidebarToggle,
} from '@nyanpasu/ui/navigation-sidebar'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { SidebarProvider } from '@nyanpasu/ui/slider-sidebar'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { dataPageLayoutVariants } from '../_modules/data-page'
import { LOG_LEVELS, LogLevel, logLevelLabel } from './_modules/consts'
import { ALL_LEVELS_ICON, LOG_LEVEL_ICONS } from './_modules/log-level-icons'
import { LOGS_SOURCES } from './_modules/log-sources'

const logsSearchSchema = z.object({
  source: z.enum(LOGS_SOURCES).optional(),
  view: z.literal('process').optional().catch(undefined),
  stream: z.enum(['stderr', 'stdout']).optional().catch(undefined),
  at: z
    .number()
    .int()
    .min(60_000)
    .max(8_640_000_000_000_000 - 60_000)
    .optional()
    .catch(undefined),
  level: z.enum(LogLevel).nullable().optional(),
})

export const Route = createFileRoute('/(main)/main/logs')({
  component: RouteComponent,
  validateSearch: logsSearchSchema,
  staticData: {
    crumb: { title: () => m.navbar_label_logs(), hub: true },
  },
  beforeLoad: ({ location, search }) => {
    // Existing shared URLs choose a level through the parent route's search.
    // The source alone stays on the hub, which lists that source's levels.
    if (
      location.pathname.replace(/\/$/, '') !== '/main/logs' ||
      search.level == null
    ) {
      return
    }

    throw redirect({
      to: '/main/logs/list',
      search,
      replace: true,
      state: keepReturn,
    })
  },
})

const LogLevelButton = ({ level: inputLevel }: { level?: LogLevel }) => {
  const { level, ...search } = Route.useSearch()

  const Icon = inputLevel ? LOG_LEVEL_ICONS[inputLevel] : ALL_LEVELS_ICON

  return (
    <NavigationSidebarItem
      active={(inputLevel ?? null) === (level ?? null)}
      icon={<Icon className="size-6" />}
      renderLink={(content) => (
        <Link
          to="/main/logs/list"
          search={{
            ...search,
            level: inputLevel,
          }}
        >
          {content}
        </Link>
      )}
    >
      <span>
        {inputLevel ? logLevelLabel(inputLevel) : m.logs_all_levels()}
      </span>
    </NavigationSidebarItem>
  )
}

// The sidebar holds its own open state, so the page above it can re-render
// for every log without re-rendering the level buttons.
const LogLevelsSidebar = memo(function LogLevelsSidebar() {
  return (
    <SidebarProvider defaultOpen={false}>
      <NavigationSidebar data-slot="logs-levels-sidebar">
        <ScrollArea className="min-h-0 w-full flex-1 [&>div>div]:block!">
          <NavigationSidebarContent className="pb-16">
            <LogLevelButton />

            {LOG_LEVELS.map((item) => (
              <LogLevelButton key={item} level={item} />
            ))}
          </NavigationSidebarContent>
        </ScrollArea>

        <NavigationSidebarToggle aria-label={m.logs_level_sidebar()}>
          {m.navigation_sidebar_collapse()}
        </NavigationSidebarToggle>
      </NavigationSidebar>
    </SidebarProvider>
  )
})

function RouteComponent() {
  const isMobile = useIsMobile()
  const { source } = Route.useSearch()

  const showLevels = source !== 'logbook'

  return (
    <div className={dataPageLayoutVariants()} data-slot="logs-container">
      {!isMobile && showLevels && <LogLevelsSidebar />}

      <AnimatedOutletPreset className="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip" />
    </div>
  )
}
