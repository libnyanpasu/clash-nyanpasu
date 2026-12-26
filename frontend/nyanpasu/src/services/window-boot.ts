import { canCallCommand } from '@/components/auth/capabilities'
import { reconcilePrincipalMarker } from '@/components/auth/principal-marker'
import { setLocale } from '@/paraglide/runtime'
import { setFrontendEventReportingEnabled } from '@/services/error-reporting'
import { queries, queryClient } from '@/services/rpc'
import { normalizeLanguage } from '@/utils/language'
import { setCachedTheme, setCachedThemeMode } from '@/utils/theme-cache'
import type { takeWindowBoot } from '@/utils/window-boot'
import type { ThemeMode } from '@nyanpasu/theme'

/**
 * Puts what the shell handed this window into the caches the app starts from,
 * so nothing else needs to know of it. Call it before any of them is read.
 */
export function applyWindowBoot({
  constants,
  state,
}: ReturnType<typeof takeWindowBoot>) {
  if (!constants) {
    return
  }

  // First: another principal's state is cleared here, and would take what
  // follows with it.
  reconcilePrincipalMarker(constants.describe, queryClient)
  setFrontendEventReportingEnabled(
    canCallCommand(constants.describe, 'report_frontend_events'),
  )
  queryClient.setQueryData(queries.isAppimage().queryKey, constants.is_appimage)

  if (!state) {
    return
  }

  // Dated as old as can be, so a query that refetches stale data on mount does.
  // The settings are kept until an event, and `MutationProvider` reads them
  // again once it listens for one.
  const stale = { updatedAt: 0 }
  queryClient.setQueryData(
    queries.getAppSettings().queryKey,
    state.settings,
    stale,
  )
  queryClient.setQueryData(
    queries.getFirstRunStatus().queryKey,
    state.first_run,
    stale,
  )
  queryClient.setQueryData(
    queries.getUsageNoticeRequired().queryKey,
    state.usage_notice_required,
    stale,
  )

  const language = normalizeLanguage(state.settings.language)

  if (language) {
    setLocale(language, { reload: false })
  }

  setCachedThemeMode(state.settings.theme_mode as ThemeMode)

  if (state.palette) {
    setCachedTheme(state.palette)
  }
}
