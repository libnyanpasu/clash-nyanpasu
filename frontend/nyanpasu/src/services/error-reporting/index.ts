import { rpc } from '@/services/rpc'
import { getInAppNavigator } from '@/utils/in-app-navigation'
import { detectRuntime } from '@nyanpasu/platform'
import { installErrorReporting } from './install'
import { createReporter } from './reporter'

// Browser sessions wait for `rpc_describe` in `AuthBootstrapGate` to confirm
// `report_frontend_events` is offered before sending batches, avoiding 403/501
// noise under read-only/operator tokens or restricted HTTP hosts (e.g. OpenWrt).
let frontendEventReportingEnabled =
  detectRuntime().platform.surface === 'desktop'

export function setFrontendEventReportingEnabled(enabled: boolean) {
  frontendEventReportingEnabled = enabled
}

// This webview's reporter; frontend events go to the application log.
const reporter = createReporter({
  send: async (batch) => {
    if (!frontendEventReportingEnabled) {
      return
    }
    await rpc.reportFrontendEvents(batch)
  },
  now: Date.now,
  // A LuCI dialog keeps its route in memory, not in the address bar.
  route: () => getInAppNavigator()?.currentPath() ?? window.location.pathname,
  schedule: (callback, ms) => {
    const id = setTimeout(callback, ms)
    return () => clearTimeout(id)
  },
})

const reporting = installErrorReporting(reporter)

export const reactRootErrorOptions = reporting.rootOptions

if (import.meta.hot) {
  import.meta.hot.dispose(() => reporting.uninstall())
}
