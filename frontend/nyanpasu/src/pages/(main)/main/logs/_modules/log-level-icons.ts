import ArticleRounded from '~icons/material-symbols/article-rounded'
import BugReportRounded from '~icons/material-symbols/bug-report-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import InfoRounded from '~icons/material-symbols/info-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import StopCircleRounded from '~icons/material-symbols/stop-circle-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { LogLevel } from './consts'

export const ALL_LEVELS_ICON = ArticleRounded

export const LOG_LEVEL_ICONS = {
  [LogLevel.Trace]: SearchRounded,
  [LogLevel.Debug]: BugReportRounded,
  [LogLevel.Info]: InfoRounded,
  [LogLevel.Warning]: WarningRounded,
  [LogLevel.Error]: ErrorRounded,
  [LogLevel.Fatal]: StopCircleRounded,
  [LogLevel.Unknown]: HelpRounded,
} satisfies Record<LogLevel, typeof ArticleRounded>
