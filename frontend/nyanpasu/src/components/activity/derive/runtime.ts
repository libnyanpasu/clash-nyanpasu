import type { CoreView, ServiceView } from '@nyanpasu/query'
import type { Action, Change, EventData } from '../types'

type Core = Pick<
  CoreView,
  'kind' | 'restartAttempt' | 'networkAtRisk' | 'controller'
>
type Service = Pick<
  ServiceView,
  | 'kind'
  | 'busy'
  | 'modeEnabled'
  | 'fallback'
  | 'hostSwitching'
  | 'serviceVersion'
  | 'requiredVersion'
>
const logs: Action = { kind: 'logs' }
const service: Action = { kind: 'service' }
const restart: Action = { kind: 'restart' }
const key = 'core.runtime'

export function coreNotices(prev: Core | undefined, next: Core): Change[] {
  const { kind, restartAttempt, networkAtRisk } = next
  if (
    prev?.kind === kind &&
    prev.restartAttempt === restartAttempt &&
    prev.networkAtRisk === networkAtRisk
  )
    return []
  const base = { source: 'core', key } as const
  const changes: Change[] = []
  if (prev?.kind === 'unresponsive')
    changes.push({ type: 'remove', key: 'core.health' })
  if (prev?.kind === 'host_unreachable')
    changes.push({ type: 'remove', key: 'service.connection' })
  if (kind === 'running' || kind === 'fallback')
    changes.push({
      type: 'resolve',
      key,
      title: { key: 'activity_recovered' },
      body:
        prev?.kind === 'restarting' && prev.restartAttempt
          ? {
              key: 'activity_recovery_detail',
              params: { count: prev.restartAttempt },
            }
          : undefined,
    })
  if (kind === 'stopped' || kind === 'switching' || kind === 'stopping')
    changes.push({ type: 'remove', key })
  if (kind === 'stopped_error') {
    const title =
      prev?.kind === 'restarting'
        ? 'activity_exhausted'
        : 'dashboard_widget_core_issue_crashed'
    changes.push({
      type: 'upsert',
      notice: {
        ...base,
        severity: 'error',
        title: { key: title },
        body: networkAtRisk
          ? {
              key: 'activity_risk',
              params: {
                mode: networkAtRisk,
              },
            }
          : undefined,
        actions: [logs, restart],
      },
    })
  } else if (
    prev?.kind === 'stopped_error' &&
    (kind === 'starting' || kind === 'restarting')
  ) {
    changes.push({
      type: 'upsert',
      notice: {
        ...base,
        severity: 'warning',
        title: { key: 'activity_restarting' },
        busy: true,
      },
    })
  } else if (kind === 'restarting') {
    changes.push({
      type: 'upsert',
      notice: {
        ...base,
        severity: 'warning',
        count: restartAttempt ?? 1,
        silent: !prev,
        title: { key: 'activity_crash' },
        body: {
          key: 'dashboard_widget_core_issue_restarting_detail',
          params: { attempt: restartAttempt ?? 1 },
        },
        busy: true,
        actions: [logs],
      },
    })
  }
  return changes
}
export function delayedCore(next: Core): EventData | undefined {
  if (next.kind === 'unresponsive')
    return {
      key: 'core.health',
      source: 'core',
      severity: 'warning',
      title: { key: 'dashboard_widget_core_issue_unresponsive' },
      body: {
        key: 'dashboard_widget_core_issue_unresponsive_detail',
        params: { channel: next.controller ?? 'API' },
      },
      actions: [{ kind: 'channel' }, restart],
    }
  if (next.kind === 'host_unreachable')
    return {
      key: 'service.connection',
      source: 'service',
      severity: 'error',
      title: { key: 'dashboard_widget_core_issue_service_unreachable' },
      body: { key: 'dashboard_widget_core_issue_service_unreachable_detail' },
      actions: [service],
    }
}
/**
 * TUN mode is on but the core could not start its TUN listener: the toggle
 * reads as on while TUN captures no traffic. The usual cause is missing
 * privileges, which service mode provides; the core log has the exact error.
 * An unsettled state changes nothing, so a short core interruption does not
 * bring back a dismissed notice.
 */
export function tunNotices(inactive: boolean | null): Change[] {
  if (inactive === null) return []
  if (!inactive) return [{ type: 'remove', key: 'core.tun' }]
  return [
    {
      type: 'upsert',
      notice: {
        key: 'core.tun',
        source: 'core',
        severity: 'error',
        persistent: true,
        title: { key: 'activity_tun_inactive' },
        body: { key: 'activity_tun_inactive_detail' },
        actions: [service, logs],
      },
    },
  ]
}
export function serviceNotices(s: Service): Change[] {
  const base = {
    source: 'service',
    key: 'service.host',
    severity: 'warning',
    actions: [service],
  } as const
  const add = (notice: EventData): Change[] => [{ type: 'upsert', notice }]
  if (s.kind === 'exhausted')
    return add({
      ...base,
      severity: 'error',
      title: { key: 'activity_service_failed' },
      actions: [logs, service],
    })
  const common = { ...base, actions: [service] }
  if (s.kind === 'incompatible' && s.modeEnabled)
    return add({
      ...common,
      title: { key: 'activity_service_update' },
      body: {
        key: 'settings_system_proxy_system_service_ctrl_summary_incompatible',
        params: {
          version: s.serviceVersion ?? '—',
          required: s.requiredVersion ?? '—',
        },
      },
    })
  // Until the core has moved, a standing notice is neither settled nor news.
  if (s.hostSwitching) return []
  if (s.fallback) return add({ ...common, title: { key: 'activity_fallback' } })
  if (s.kind === 'busy' && s.busy === 'restarting')
    return add({
      ...common,
      severity: 'info',
      busy: true,
      title: { key: 'activity_service_busy' },
    })
  if (s.kind === 'ready')
    return [
      {
        type: 'resolve',
        key: base.key,
        title: { key: 'activity_service_ready' },
      },
    ]
  return [{ type: 'remove', key: base.key }]
}
