import { m } from '@/paraglide/messages'

export const LOGS_SOURCES = ['core', 'app', 'service', 'logbook'] as const

export type LogsSource = (typeof LOGS_SOURCES)[number]

export const logSourceLabel = (source: LogsSource) =>
  ({
    core: m.logs_source_core,
    app: m.logs_source_app,
    service: m.logs_source_service,
    logbook: m.logs_source_logbook,
  })[source]()
