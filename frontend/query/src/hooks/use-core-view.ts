import { useMemo } from 'react'
import type {
  ControllerKind,
  CoreStatusSummary,
  ExecutionHost,
} from '@nyanpasu/rpc/types'
import { useQuery } from '@tanstack/react-query'
import { invokeQuery } from '../ipc/query-options'
import { useServiceStatus } from '../ipc/use-service-status'
import { useClashSetting, useSetting } from '../ipc/use-settings'
import { useQueryApi } from '../provider/rpc-provider'
import { deriveServiceView, type ServiceView } from './use-service-view'

export type CoreViewKind =
  | 'loading'
  | 'unreadable'
  | 'host_unreachable'
  | 'handing_off'
  | 'starting'
  | 'switching'
  | 'restarting'
  | 'stopping'
  | 'stopped_error'
  | 'stopped'
  | 'unknown'
  | 'unresponsive'
  | 'fallback'
  | 'running'

export type CoreNetworkAtRisk = 'system_proxy' | 'tun'

export interface CoreView {
  kind: CoreViewKind
  host: ExecutionHost | null
  handingOffTo: ExecutionHost | null
  controller: ControllerKind | null
  restartAttempt: number | null
  hasStopReason: boolean
  runningSince: number | null
  service: ServiceView
  networkAtRisk: CoreNetworkAtRisk | null
  /**
   * TUN mode is on and the core runs, but the core reports its TUN listener
   * off: it could not create the interface, so traffic is not captured.
   */
  tunInactive: boolean
}

export interface DeriveCoreViewInput {
  summary: CoreStatusSummary | undefined
  summaryError: unknown
  service: ServiceView
  systemProxyOn: boolean
  tunOn: boolean
  /** `tun-enabled` of the live core config; `null` when unknown or not reported. */
  tunListening: boolean | null
}

const resolveNetworkAtRisk = (
  systemProxyOn: boolean,
  tunOn: boolean,
): CoreNetworkAtRisk | null => {
  if (tunOn) {
    return 'tun'
  }

  if (systemProxyOn) {
    return 'system_proxy'
  }

  return null
}

const TUN_LISTENER_POLL_INTERVAL = 5000

const resolveRunningSince = (stateChangedAt: number): number | null =>
  stateChangedAt > 0 ? stateChangedAt : null

export function deriveCoreView(input: DeriveCoreViewInput): CoreView {
  const { summary, summaryError, service, systemProxyOn, tunOn, tunListening } =
    input

  const base: Omit<CoreView, 'kind'> = {
    host: summary?.host ?? null,
    handingOffTo: null,
    controller: null,
    restartAttempt: null,
    hasStopReason: false,
    runningSince: null,
    service,
    networkAtRisk: null,
    tunInactive: false,
  }

  if (summaryError != null) {
    return { ...base, kind: 'unreadable' }
  }

  if (!summary) {
    return { ...base, kind: 'loading' }
  }

  const networkAtRisk = resolveNetworkAtRisk(systemProxyOn, tunOn)
  const connectedController =
    summary.connectivity.kind === 'connected'
      ? (summary.controller ?? null)
      : null

  if (summary.connectivity.kind === 'degraded') {
    return {
      ...base,
      kind: 'host_unreachable',
      host: summary.connectivity.desired,
      networkAtRisk,
    }
  }

  if (summary.connectivity.kind === 'handing_off') {
    return {
      ...base,
      kind: 'handing_off',
      handingOffTo: summary.connectivity.to,
    }
  }

  const state = summary.state

  if (!state) {
    return { ...base, kind: 'unknown' }
  }

  if ('Starting' in state && state.Starting != null) {
    return { ...base, kind: 'starting' }
  }

  if ('Switching' in state && state.Switching != null) {
    return { ...base, kind: 'switching' }
  }

  if ('Restarting' in state && state.Restarting != null) {
    return {
      ...base,
      kind: 'restarting',
      restartAttempt: state.Restarting.attempt,
      networkAtRisk,
    }
  }

  if ('Stopping' in state && state.Stopping != null) {
    return { ...base, kind: 'stopping' }
  }

  if ('Stopped' in state && state.Stopped != null) {
    const kind: CoreViewKind =
      state.Stopped.reason_kind === 'error' ? 'stopped_error' : 'stopped'

    return {
      ...base,
      kind,
      hasStopReason: state.Stopped.has_reason,
      networkAtRisk,
    }
  }

  if ('Running' in state && state.Running != null) {
    if (summary.healthy === false) {
      return {
        ...base,
        kind: 'unresponsive',
        controller: connectedController,
        networkAtRisk,
      }
    }

    const runningSince = resolveRunningSince(summary.state_changed_at)
    const tunInactive = tunOn && tunListening === false

    if (
      service.fallback &&
      service.kind !== 'loading' &&
      summary.host === 'local'
    ) {
      return {
        ...base,
        kind: 'fallback',
        controller: connectedController,
        runningSince,
        tunInactive,
      }
    }

    return {
      ...base,
      kind: 'running',
      controller: connectedController,
      runningSince,
      tunInactive,
    }
  }

  return { ...base, kind: 'unknown' }
}

export function useCoreView() {
  const api = useQueryApi()
  const statusOptions = api.queries.getCoreStatusSummary()

  const summaryQuery = useQuery({
    queryKey: statusOptions.queryKey,
    queryFn: async () => await invokeQuery(statusOptions),
  })

  const serviceMode = useSetting('enable_service_mode')

  const { data: serviceStatus } = useServiceStatus()

  const { value: enableSystemProxy } = useSetting('enable_system_proxy')

  const { value: enableTunMode } = useClashSetting('enable_tun_mode')

  // The core reports a failed TUN listener only in its live config. It is
  // polled while TUN is on and the listener is not confirmed, because a
  // listener that fails after the start leaves no state event behind.
  const liveSettingsQuery = useQuery({
    ...api.queries.clashApiGetSettings(),
    refetchInterval: (query) =>
      enableTunMode && query.state.data?.['tun-enabled'] !== true
        ? TUN_LISTENER_POLL_INTERVAL
        : false,
  })

  const tunListening = liveSettingsQuery.data?.['tun-enabled'] ?? null

  const service = useMemo(
    () =>
      deriveServiceView({
        modeEnabled: serviceMode.value ?? undefined,
        coreHost: summaryQuery.data?.host,
        service: serviceStatus,
      }),
    [serviceMode.value, summaryQuery.data?.host, serviceStatus],
  )

  const view = useMemo(
    () =>
      deriveCoreView({
        summary: summaryQuery.data,
        summaryError: summaryQuery.error,
        service,
        systemProxyOn: Boolean(enableSystemProxy),
        tunOn: Boolean(enableTunMode),
        tunListening,
      }),
    [
      summaryQuery.data,
      summaryQuery.error,
      service,
      enableSystemProxy,
      enableTunMode,
      tunListening,
    ],
  )

  return {
    view,
    summaryError: summaryQuery.error,
    refetch: summaryQuery.refetch,
    isRefetching: summaryQuery.isRefetching,
  }
}
