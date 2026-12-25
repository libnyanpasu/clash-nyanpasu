import { coreBlockMessage } from '@/utils/core-compatibility'
import type {
  ActivityMessage,
  SummaryArea,
  TaskStep,
} from '@nyanpasu/rpc/types'
import type { MessageRef, Source } from './types'

export const summaryAreas = {
  runtime: ['core', 'dashboard_widget_core_issue_not_running'],
  health: ['core', 'dashboard_widget_core_issue_unresponsive'],
  service: ['service', 'dashboard_widget_core_issue_service_unreachable'],
  proxy: ['effect', 'activity_proxy'],
  tun: ['effect', 'activity_tun'],
  guard: ['effect', 'activity_guard_failed'],
} as const satisfies Record<
  SummaryArea,
  [Source, Extract<MessageRef, { key: unknown }>['key']]
>

const stepLabels = {
  verifying: 'settings_about_update_verifying',
  cancelling: 'settings_about_update_cancelling',
  restarting: 'settings_clash_core_manager_card_restarting',
  decompressing: 'settings_clash_core_manager_card_decompressing',
  replacing: 'settings_clash_core_manager_card_replacing',
} as const satisfies Partial<Record<TaskStep, string>>

export function taskTitle(
  message: ActivityMessage,
  step: TaskStep,
  running: boolean,
  name?: string,
): MessageRef {
  if (running && Object.hasOwn(stepLabels, step)) {
    return { key: stepLabels[step as keyof typeof stepLabels] }
  }
  return activityTitle(message, name)
}

/** Keep the wire vocabulary closed. Only application-owned keys reach Paraglide. */
export function activityTitle(
  message: ActivityMessage,
  name?: string,
  version?: string | null,
): MessageRef {
  switch (message.kind) {
    case 'restarting':
      return { key: 'dashboard_widget_core_issue_restarting' }
    case 'restart_requested':
      return { key: 'activity_restarting' }
    case 'recovered':
      return { key: 'activity_recovered' }
    case 'crashed':
      return { key: 'dashboard_widget_core_issue_crashed' }
    case 'exhausted':
      return { key: 'activity_exhausted' }
    case 'unresponsive':
      return { key: 'dashboard_widget_core_issue_unresponsive' }
    case 'host_lost':
      return { key: 'dashboard_widget_core_issue_service_unreachable' }
    case 'service_exhausted':
      return { key: 'activity_service_failed' }
    case 'service_incompatible':
      return { key: 'activity_service_update' }
    case 'service_fallback':
      return { key: 'activity_fallback' }
    case 'service_ready':
      return { key: 'activity_service_ready' }
    case 'service_busy':
      return { key: 'activity_service_busy' }
    case 'refresh_failed':
      return name
        ? { key: 'activity_subscription', params: { name } }
        : { key: 'profile_card_update_failed' }
    case 'refreshed':
      return { key: 'activity_refresh' }
    case 'effect_blocked':
      if (message.effect === 'system_proxy') return { key: 'activity_proxy' }
      if (message.effect === 'proxy_guard')
        return { key: 'activity_guard_failed' }
      return { key: 'activity_apply_failed' }
    case 'effect_applied':
      return { key: 'activity_applied' }
    case 'guard_write_failed':
      return { key: 'activity_guard_failed' }
    case 'guard_recovered':
      return { key: 'activity_applied' }
    case 'syncing':
      return { key: 'settings_sync_status_running' }
    case 'sync_conflicts':
      return { key: 'activity_conflicts', params: { count: message.count } }
    case 'sync_failed':
      return { key: 'settings_sync_status_failed' }
    case 'synced':
      return { key: 'settings_sync_status_up_to_date' }
    case 'update_available':
      return { key: 'activity_update_available' }
    case 'update_checking':
      return { key: 'settings_about_update_checking' }
    case 'update_downloading':
      return { key: 'settings_about_update_downloading' }
    case 'update_installing':
      return { key: 'settings_about_update_installing_description' }
    case 'update_installed':
      return { key: 'activity_installed' }
    case 'update_cancelled':
      return { key: 'settings_about_update_cancelled' }
    case 'up_to_date':
      return { key: 'settings_sync_status_up_to_date' }
    case 'update_ready':
      return version
        ? { key: 'activity_ready', params: { version } }
        : { key: 'settings_about_update_ready' }
    case 'update_blocked':
      return { text: coreBlockMessage(message.reason) }
    case 'update_failed':
      return { key: 'settings_about_update_failed' }
    case 'install_failed':
      return { key: 'activity_install_failed' }
    case 'core_downloading':
      return name
        ? { key: 'activity_core_download', params: { name } }
        : { key: 'settings_about_update_downloading' }
    case 'core_updated':
      return { key: 'activity_core_updated_name', params: { name: name ?? '' } }
    case 'core_download_failed':
      return {
        key: 'activity_core_download_failed',
        params: { name: name ?? '' },
      }
    case 'network_switched':
      return { key: 'activity_network_switched' }
    default:
      return message satisfies never
  }
}
