export enum LogLevel {
  Trace = 'trace',
  Debug = 'debug',
  Info = 'info',
  Warning = 'warning',
  Error = 'error',
  Fatal = 'fatal',
  Unknown = 'unknown',
}

export const LOG_LEVELS = Object.values(LogLevel)

export const logLevelLabel = (level: LogLevel) =>
  level.charAt(0).toUpperCase() + level.slice(1)
