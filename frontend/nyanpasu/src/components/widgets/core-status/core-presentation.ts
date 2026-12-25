import type { StatusShapeState } from '@nyanpasu/ui/status-shape'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import type { CoreView, CoreViewKind, ServiceView } from '@nyanpasu/query'
import type { ControllerKind } from '@nyanpasu/rpc/types'

export type CoreTone =
  'neutral' | 'primary' | 'secondary' | 'tertiary' | 'error'

export type CorePillIcon =
  'check' | 'spinner' | 'error' | 'pause' | 'help' | 'none'

export type CoreIssueIcon = 'spinner' | 'warning' | 'error' | 'pause' | 'help'

export type CoreActionId =
  | 'retry_status'
  | 'start_core'
  | 'restart_core'
  | 'restart_core_again'
  | 'open_core_logs'
  | 'open_service_logs'
  | 'open_service_settings'
  | 'open_channel_settings'
  | 'open_core_manager'
  | 'service_install'
  | 'service_start'
  | 'service_restart'
  | 'service_update'

export interface CorePresentationSpec {
  pillTone: CoreTone
  pillIcon: CorePillIcon
  pillLabel: () => string
  issueTone: CoreTone | null
  issueIcon: CoreIssueIcon | null
  announceIssue: boolean
  shapeState: StatusShapeState
}

/**
 * Static lookup table for all 14 core view kinds. Components read tones,
 * icons, and announcement urgency from this table instead of nested branches.
 */
export const CORE_PRESENTATION: Record<CoreViewKind, CorePresentationSpec> = {
  loading: {
    pillTone: 'neutral',
    pillIcon: 'none',
    pillLabel: () => '',
    issueTone: null,
    issueIcon: null,
    announceIssue: false,
    shapeState: 'idle',
  },
  unreadable: {
    pillTone: 'neutral',
    pillIcon: 'help',
    pillLabel: m.dashboard_widget_core_status_unknown,
    issueTone: 'error',
    issueIcon: 'error',
    announceIssue: true,
    shapeState: 'idle',
  },
  host_unreachable: {
    pillTone: 'neutral',
    pillIcon: 'help',
    pillLabel: m.dashboard_widget_core_status_unknown,
    issueTone: 'error',
    issueIcon: 'error',
    announceIssue: true,
    shapeState: 'idle',
  },
  handing_off: {
    pillTone: 'secondary',
    pillIcon: 'spinner',
    pillLabel: m.dashboard_widget_core_status_switching,
    issueTone: 'secondary',
    issueIcon: 'spinner',
    announceIssue: false,
    shapeState: 'running',
  },
  starting: {
    pillTone: 'secondary',
    pillIcon: 'spinner',
    pillLabel: m.dashboard_widget_core_status_starting,
    issueTone: 'secondary',
    issueIcon: 'spinner',
    announceIssue: false,
    shapeState: 'running',
  },
  switching: {
    pillTone: 'secondary',
    pillIcon: 'spinner',
    pillLabel: m.dashboard_widget_core_status_switching,
    issueTone: 'secondary',
    issueIcon: 'spinner',
    announceIssue: false,
    shapeState: 'running',
  },
  restarting: {
    pillTone: 'tertiary',
    pillIcon: 'spinner',
    pillLabel: m.dashboard_widget_core_status_restarting,
    issueTone: 'tertiary',
    issueIcon: 'warning',
    announceIssue: true,
    shapeState: 'running',
  },
  stopping: {
    pillTone: 'secondary',
    pillIcon: 'spinner',
    pillLabel: m.dashboard_widget_core_status_stopping,
    issueTone: 'secondary',
    issueIcon: 'spinner',
    announceIssue: false,
    shapeState: 'running',
  },
  stopped_error: {
    pillTone: 'error',
    pillIcon: 'error',
    pillLabel: m.dashboard_widget_core_status_stopped,
    issueTone: 'error',
    issueIcon: 'error',
    announceIssue: true,
    shapeState: 'error',
  },
  stopped: {
    pillTone: 'neutral',
    pillIcon: 'pause',
    pillLabel: m.dashboard_widget_core_status_not_running,
    issueTone: 'neutral',
    issueIcon: 'pause',
    announceIssue: true,
    shapeState: 'idle',
  },
  unknown: {
    pillTone: 'neutral',
    pillIcon: 'help',
    pillLabel: m.dashboard_widget_core_status_unknown,
    issueTone: 'neutral',
    issueIcon: 'help',
    announceIssue: true,
    shapeState: 'idle',
  },
  unresponsive: {
    pillTone: 'error',
    pillIcon: 'error',
    pillLabel: m.dashboard_widget_core_status_unresponsive,
    issueTone: 'error',
    issueIcon: 'error',
    announceIssue: true,
    shapeState: 'error',
  },
  fallback: {
    pillTone: 'primary',
    pillIcon: 'check',
    pillLabel: m.dashboard_widget_core_status_running,
    issueTone: 'tertiary',
    issueIcon: 'warning',
    announceIssue: true,
    shapeState: 'active',
  },
  running: {
    pillTone: 'primary',
    pillIcon: 'check',
    pillLabel: m.dashboard_widget_core_status_running,
    issueTone: null,
    issueIcon: null,
    announceIssue: false,
    shapeState: 'active',
  },
}

const stripLeadingV = (version: string) =>
  version.startsWith('v') ? version.slice(1) : version

export function formatControllerLabel(
  controller: ControllerKind | null,
): string {
  switch (controller) {
    case 'Http':
      return 'HTTP'
    case 'NamedPipe':
      return 'IPC · Named Pipe'
    case 'UnixSocket':
      return 'IPC · Unix Socket'
    default:
      return '—'
  }
}

export interface ResolvedCoreIssue {
  tone: CoreTone
  icon: CoreIssueIcon
  headline: string
  detail: string | null
  primaryAction: CoreActionId | null
  secondaryAction: CoreActionId | null
  announce: boolean
}

const resolveNetworkRiskText = (view: CoreView): string | null => {
  if (view.networkAtRisk === 'tun') {
    return m.dashboard_widget_core_issue_network_at_risk_tun()
  }

  if (view.networkAtRisk === 'system_proxy') {
    return m.dashboard_widget_core_issue_network_at_risk_proxy()
  }

  return null
}

const resolveFallbackCopy = (
  service: ServiceView,
): {
  headline: string
  detail: string
  primaryAction: CoreActionId
} => {
  const baseDetail = m.dashboard_widget_core_issue_fallback_detail()

  switch (service.kind) {
    case 'incompatible': {
      const versionNote =
        service.serviceVersion && service.requiredVersion
          ? m.settings_system_proxy_system_service_ctrl_summary_incompatible({
              version: stripLeadingV(service.serviceVersion),
              required: stripLeadingV(service.requiredVersion),
            })
          : null

      return {
        headline: m.dashboard_widget_core_issue_fallback_incompatible(),
        detail: versionNote ? `${baseDetail} · ${versionNote}` : baseDetail,
        primaryAction: 'service_update',
      }
    }
    case 'not_installed':
      return {
        headline: m.dashboard_widget_core_issue_fallback_not_installed(),
        detail: baseDetail,
        primaryAction: 'service_install',
      }
    case 'stopped':
      return {
        headline: m.dashboard_widget_core_issue_fallback_stopped(),
        detail: baseDetail,
        primaryAction: 'service_start',
      }
    default:
      return {
        headline: m.dashboard_widget_core_issue_fallback_unavailable(),
        detail: baseDetail,
        primaryAction: 'service_restart',
      }
  }
}

export function resolveCoreIssue(
  view: CoreView,
  options: {
    summaryError?: unknown
    restartFailed?: boolean
    notInstalled?: boolean
  } = {},
): ResolvedCoreIssue | null {
  const spec = CORE_PRESENTATION[view.kind]

  if (!spec.issueTone || !spec.issueIcon) {
    return null
  }

  // Starting it again cannot help until its binary exists.
  if (
    options.notInstalled &&
    (view.kind === 'stopped' ||
      view.kind === 'stopped_error' ||
      view.kind === 'unknown')
  ) {
    return {
      tone: 'neutral',
      icon: 'pause',
      headline: m.dashboard_widget_core_issue_not_installed(),
      detail: m.dashboard_widget_core_issue_not_installed_detail(),
      primaryAction: 'open_core_manager',
      secondaryAction: null,
      announce: true,
    }
  }

  if (options.restartFailed) {
    return {
      tone: 'error',
      icon: 'error',
      headline: m.dashboard_widget_core_issue_restart_failed(),
      detail: resolveNetworkRiskText(view),
      primaryAction:
        view.kind === 'stopped' ? 'start_core' : 'restart_core_again',
      secondaryAction: 'open_core_logs',
      announce: true,
    }
  }

  const riskText = resolveNetworkRiskText(view)

  switch (view.kind) {
    case 'unreadable':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_unreadable(),
        detail:
          options.summaryError != null
            ? formatError(options.summaryError)
            : null,
        primaryAction: 'retry_status',
        secondaryAction: 'open_core_logs',
        announce: spec.announceIssue,
      }
    case 'host_unreachable': {
      const isService = view.host === 'service'

      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: isService
          ? m.dashboard_widget_core_issue_service_unreachable()
          : m.dashboard_widget_core_issue_unreadable(),
        detail:
          riskText ??
          m.dashboard_widget_core_issue_service_unreachable_detail(),
        primaryAction: isService ? 'open_service_settings' : 'restart_core',
        secondaryAction: isService ? 'open_service_logs' : 'open_core_logs',
        announce: spec.announceIssue,
      }
    }
    case 'handing_off':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline:
          view.handingOffTo === 'service'
            ? m.dashboard_widget_core_issue_handing_off_service()
            : m.dashboard_widget_core_issue_handing_off_local(),
        detail: m.dashboard_widget_core_issue_brief_interrupt(),
        primaryAction: null,
        secondaryAction: null,
        announce: spec.announceIssue,
      }
    case 'starting':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_starting(),
        detail: m.dashboard_widget_core_issue_starting_detail(),
        primaryAction: null,
        secondaryAction: null,
        announce: spec.announceIssue,
      }
    case 'switching':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_switching(),
        detail: m.dashboard_widget_core_issue_brief_interrupt(),
        primaryAction: null,
        secondaryAction: null,
        announce: spec.announceIssue,
      }
    case 'restarting':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_restarting(),
        detail:
          riskText ??
          (view.restartAttempt != null
            ? m.dashboard_widget_core_issue_restarting_detail({
                attempt: view.restartAttempt,
              })
            : m.dashboard_widget_core_issue_brief_interrupt()),
        primaryAction: 'open_core_logs',
        secondaryAction: null,
        announce: spec.announceIssue,
      }
    case 'stopping':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_stopping(),
        detail: null,
        primaryAction: null,
        secondaryAction: null,
        announce: spec.announceIssue,
      }
    case 'stopped_error': {
      const crashedDetail = m.dashboard_widget_core_issue_crashed_detail()

      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_crashed(),
        detail: riskText ? `${crashedDetail} · ${riskText}` : crashedDetail,
        primaryAction: 'restart_core_again',
        secondaryAction: 'open_core_logs',
        announce: spec.announceIssue,
      }
    }
    case 'stopped':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_not_running(),
        detail: riskText ?? m.dashboard_widget_core_issue_not_running_detail(),
        primaryAction: 'start_core',
        secondaryAction: view.hasStopReason ? 'open_core_logs' : null,
        announce: spec.announceIssue,
      }
    case 'unknown':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_unknown(),
        detail: null,
        primaryAction: null,
        secondaryAction: 'open_core_logs',
        announce: spec.announceIssue,
      }
    case 'unresponsive':
      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: m.dashboard_widget_core_issue_unresponsive(),
        detail:
          riskText ??
          m.dashboard_widget_core_issue_unresponsive_detail({
            channel: formatControllerLabel(view.controller),
          }),
        primaryAction: 'restart_core',
        secondaryAction: 'open_channel_settings',
        announce: spec.announceIssue,
      }
    case 'fallback': {
      const fallback = resolveFallbackCopy(view.service)

      return {
        tone: spec.issueTone,
        icon: spec.issueIcon,
        headline: fallback.headline,
        detail: fallback.detail,
        primaryAction: fallback.primaryAction,
        secondaryAction: 'open_service_settings',
        announce: spec.announceIssue,
      }
    }
    default:
      return null
  }
}
