import { m } from '@/paraglide/messages'

export const LOGS_SOURCES = ['core', 'app', 'service', 'logbook'] as const

export type LogsSource = (typeof LOGS_SOURCES)[number]

export type LogsTab = 'core' | 'process' | 'logbook' | 'app' | 'service'

export const logSourceLabel = (source: LogsSource) =>
  ({
    core: m.logs_source_core,
    app: m.logs_source_app,
    service: m.logs_source_service,
    logbook: m.logs_source_logbook,
  })[source]()

export const logTabLabel = (tab: LogsTab) =>
  tab === 'process' ? m.logs_process() : logSourceLabel(tab)

export const resolveLogsTab = ({
  source = 'core',
  view,
  showLogbook,
  showFiles,
}: {
  source?: LogsSource
  view?: 'process'
  showLogbook: boolean
  showFiles: boolean
}): LogsTab => {
  if (source === 'logbook' && showLogbook) return 'logbook'
  if (showFiles && source === 'core' && view === 'process') return 'process'
  if (showFiles && (source === 'app' || source === 'service')) return source
  return 'core'
}
